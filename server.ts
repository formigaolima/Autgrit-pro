import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import fs from "fs";
import crypto from "crypto";

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const MAX_MESSAGE_LENGTH = 2_000;
const MESSAGE_COOLDOWN_MS = 1_000;
const API_WINDOW_MS = 60_000;
const API_MAX_REQUESTS = 30;
const DATABASE_UPDATE_KEYS = new Set(["lastActiveServiceId", "lastServiceUnits"]);
const apiRequests = new Map<string, { count: number; resetAt: number }>();
const GUEST_SESSION_TTL_MS = 30 * 60 * 1_000;
type GuestSession = { id: string; expiresAt: number };
const guestSessions = new Map<string, GuestSession>();

function hashSessionToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createGuestSession() {
  const now = Date.now();
  for (const [key, session] of guestSessions) {
    if (now >= session.expiresAt) guestSessions.delete(key);
  }
  if (guestSessions.size >= 10_000) {
    throw new Error("Guest session capacity reached.");
  }
  const token = crypto.randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const expiresAt = now + GUEST_SESSION_TTL_MS;
  guestSessions.set(hashSessionToken(token), { id, expiresAt });
  return { token, expiresAt };
}

function allowApiRequest(key: string) {
  const now = Date.now();
  const current = apiRequests.get(key);
  if (!current || now >= current.resetAt) {
    apiRequests.set(key, { count: 1, resetAt: now + API_WINDOW_MS });
    return true;
  }
  if (current.count >= API_MAX_REQUESTS) return false;
  current.count += 1;
  return true;
}

function isAllowedOrigin(origin: string | undefined, allowedOrigins: Set<string>) {
  // Browser-originated requests must match the explicit allowlist.
  if (!origin) return false;
  return allowedOrigins.has(origin);
}

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });
  app.use(express.json({ limit: "128kb" }));

  const configuredOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const allowedOrigins = new Set(configuredOrigins);

  app.use("/api", (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin, allowedOrigins)) {
      return res.status(403).json({ error: "Origin not allowed." });
    }
    if (req.method !== "GET" && !isAllowedOrigin(origin, allowedOrigins)) {
      return res.status(403).json({ error: "A trusted browser origin is required." });
    }
    const key = req.ip || "unknown";
    if (!allowApiRequest(key)) {
      return res.status(429).json({ error: "Too many API requests. Please retry later." });
    }
    next();
  });

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin, allowedOrigins)) return callback(null, true);
        return callback(new Error("Origin not allowed by AUTGRIT CORS policy"));
      },
      methods: ["GET", "POST"],
    },
    maxHttpBufferSize: 64 * 1024,
  });

  app.post("/api/session", (_req, res) => {
    // Guest sessions identify a temporary chat connection only; they grant no privileged role.
    try {
      const { token, expiresAt } = createGuestSession();
      res.setHeader("Cache-Control", "no-store");
      return res.status(201).json({ token, expiresAt, role: "GUEST" });
    } catch {
      return res.status(503).json({ error: "Guest chat capacity is temporarily unavailable." });
    }
  });

  io.use((socket, next) => {
    const origin = socket.handshake.headers.origin;
    if (!isAllowedOrigin(origin, allowedOrigins)) {
      return next(new Error("ORIGIN_NOT_ALLOWED"));
    }
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || token.length < 40 || token.length > 100) {
      return next(new Error("UNAUTHORIZED"));
    }
    const key = hashSessionToken(token);
    const session = guestSessions.get(key);
    if (!session || Date.now() >= session.expiresAt) {
      if (session) guestSessions.delete(key);
      return next(new Error("SESSION_EXPIRED"));
    }
    socket.data.guestSessionKey = key;
    next();
  });

  // Gemini Client initialization. Keep the API key exclusively on the server.
  let ai: GoogleGenAI | null = null;
  if (process.env.GEMINI_API_KEY) {
    try {
      ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: { "User-Agent": "aistudio-build" },
        },
      });
    } catch (err) {
      console.error("Failed to initialize Gemini:", err);
    }
  }

  // Chat messages are private to the connected socket; never broadcast user content globally.
  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    let lastMessageAt = 0;
    let aiBusy = false;

    socket.on("message", async (data: unknown) => {
      const sessionKey = socket.data.guestSessionKey as string;
      const activeSession = guestSessions.get(sessionKey);
      if (!activeSession || Date.now() >= activeSession.expiresAt) {
        socket.emit("message_error", { code: "SESSION_EXPIRED", message: "Your guest session has expired. Reconnect to continue." });
        socket.disconnect(true);
        return;
      }
      if (!data || typeof data !== "object") return;
      const payload = data as { text?: unknown };
      if (typeof payload.text !== "string") return;

      const messageText = payload.text.trim();
      if (!messageText || messageText.length > MAX_MESSAGE_LENGTH) return;

      const now = Date.now();
      if (now - lastMessageAt < MESSAGE_COOLDOWN_MS || aiBusy) {
        socket.emit("message_error", { code: "RATE_LIMITED", message: "Please wait before sending another message." });
        return;
      }
      lastMessageAt = now;

      socket.emit("message", {
        id: `${now}-${Math.random().toString(36).slice(2, 9)}`,
        sender: "USER",
        text: messageText,
        timestamp: new Date(now).toISOString(),
        socketId: socket.id,
      });

      if (!ai) return;

      aiBusy = true;
      try {
        const response = await ai.models.generateContent({
          model: process.env.GEMINI_CHAT_MODEL || "gemini-3-flash-preview",
          contents: messageText,
          config: {
            systemInstruction: "You are the AUTGRIT System AI, a high-resilience automated control interface assistant. Your tone is technical, efficient, and concise. Assist with system status, protocol information, or general inquiries about the AUTGRIT Super App. Never claim that simulated features are real.",
          },
        });

        socket.emit("message", {
          id: `ai-${Date.now()}`,
          sender: "SYSTEM_AI",
          text: response.text || "PROTOCOL_ERROR: Unable to generate response.",
          timestamp: new Date().toISOString(),
          socketId: "system",
        });
      } catch (error) {
        console.error("Gemini Error:", error);
        socket.emit("message", {
          id: `err-${Date.now()}`,
          sender: "SYSTEM_AI",
          text: "SYSTEM_ERROR: AI service is temporarily unavailable. Check the server configuration.",
          timestamp: new Date().toISOString(),
          socketId: "system",
        });
      } finally {
        aiBusy = false;
      }
    });

    socket.on("disconnect", () => {
      console.log("Client disconnected:", socket.id);
    });
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", time: new Date().toISOString() });
  });

  const getDatabasePath = () => path.join(process.cwd(), "database.json");

  const readDatabase = () => {
    const dbPath = getDatabasePath();
    try {
      if (fs.existsSync(dbPath)) {
        return JSON.parse(fs.readFileSync(dbPath, "utf-8"));
      }
    } catch (e) {
      console.error("Failed to read database:", e);
    }
    return {
      wallet: { eth: "0.00", isWalletConnected: false },
      rideBooking: null,
      terminalLogs: [],
      systemStats: { load: "04.22%", uptime: "00:00:00", memory: "0.0" },
    };
  };

  const writeDatabase = (data: unknown) => {
    try {
      const dbPath = getDatabasePath();
      const temporaryPath = `${dbPath}.tmp`;
      fs.writeFileSync(temporaryPath, JSON.stringify(data, null, 2), { encoding: "utf-8", mode: 0o600 });
      fs.renameSync(temporaryPath, dbPath);
      return true;
    } catch (e) {
      console.error("Failed to write database:", e);
      return false;
    }
  };

  app.get("/api/database", (_req, res) => {
    const database = readDatabase();
    // Never expose identity/compliance documents, precise GPS, or private provider data publicly.
    res.setHeader("Cache-Control", "no-store");
    res.json({
      systemStats: database.systemStats || { load: "00.00%", uptime: "00:00:00", memory: "0.0" },
      wallet: { eth: "0.00", isWalletConnected: false },
      rideBooking: null,
    });
  });

  app.post("/api/database/update", (req, res) => {
    // This JSON-file store has no user authentication or per-user authorization.
    // Disable writes in production until a real authenticated persistence layer is connected.
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({ error: "Persistent writes are disabled until authenticated storage is configured." });
    }
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Expected a JSON object." });
    }

    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some((key) => !DATABASE_UPDATE_KEYS.has(key))) {
      return res.status(400).json({ error: "Unsupported database field." });
    }

    if (Buffer.byteLength(JSON.stringify(body), "utf8") > 100 * 1024) {
      return res.status(413).json({ error: "Database update is too large." });
    }

    const update = body as Record<string, unknown>;
    if (update.lastActiveServiceId !== undefined &&
        (typeof update.lastActiveServiceId !== "string" || update.lastActiveServiceId.length > 64)) {
      return res.status(400).json({ error: "Invalid service identifier." });
    }
    if (update.gpsLocation !== undefined) {
      const coords = update.gpsLocation as { lat?: unknown; lng?: unknown } | null;
      if (!coords || typeof coords !== "object" ||
          typeof coords.lat !== "number" || typeof coords.lng !== "number" ||
          !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng) ||
          Math.abs(coords.lat) > 90 || Math.abs(coords.lng) > 180) {
        return res.status(400).json({ error: "Invalid GPS coordinates." });
      }
    }
    if (update.wallet !== undefined) {
      const wallet = update.wallet as { eth?: unknown; isWalletConnected?: unknown } | null;
      if (!wallet || typeof wallet !== "object" ||
          typeof wallet.eth !== "string" || !/^\d+(\.\d+)?$/.test(wallet.eth) ||
          typeof wallet.isWalletConnected !== "boolean") {
        return res.status(400).json({ error: "Invalid wallet state." });
      }
    }

    const currentDb = readDatabase();
    const updatedDb = { ...currentDb, ...update };
    if (!writeDatabase(updatedDb)) {
      return res.status(500).json({ error: "Could not persist database update." });
    }
    return res.json(updatedDb);
  });

  app.post("/api/translate", async (req, res) => {
    const { targetLanguage, texts } = req.body || {};
    if (typeof targetLanguage !== "string" || !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(targetLanguage) ||
        !texts || typeof texts !== "object" || Array.isArray(texts)) {
      return res.status(400).json({ error: "Invalid targetLanguage or texts object." });
    }
    if (Buffer.byteLength(JSON.stringify(texts), "utf8") > 20 * 1024 ||
        Object.keys(texts).length > 250 ||
        Object.values(texts).some((value) => typeof value !== "string" || value.length > 2_000)) {
      return res.status(413).json({ error: "Translation request is too large or contains invalid values." });
    }

    if (!ai) {
      return res.json({ translated: texts, warning: "Gemini AI not initialized" });
    }

    try {
      const prompt = `Translate the following dictionary of user interface strings into the language "${targetLanguage}".
Input JSON:
${JSON.stringify(texts, null, 2)}

Return a JSON object with exactly the same keys. Translate values only. Return only JSON.`;

      const response = await ai.models.generateContent({
        model: process.env.GEMINI_TRANSLATION_MODEL || "gemini-3.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          systemInstruction: "You are an expert app translator. Translate JSON values only. Preserve every key exactly and return valid JSON without explanation.",
        },
      });

      const parsed = JSON.parse((response.text || "{}").trim());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Gemini returned an invalid translation object.");
      }
      const expectedKeys = Object.keys(texts);
      const returnedKeys = Object.keys(parsed);
      if (expectedKeys.length !== returnedKeys.length ||
          expectedKeys.some((key) => typeof parsed[key] !== "string" || !(key in parsed))) {
        throw new Error("Gemini translation keys do not match the requested dictionary.");
      }
      return res.json({ translated: parsed });
    } catch (error) {
      console.error("Translation error:", error);
      return res.status(500).json({ error: "Failed to translate strings." });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
