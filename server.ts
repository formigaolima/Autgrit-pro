import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import fs from "fs";

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const MAX_MESSAGE_LENGTH = 4000;
const MAX_TRANSLATION_BYTES = 48 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 60;

function createRateLimiter(limit: number, windowMs: number) {
  const requests = new Map<string, { count: number; resetAt: number }>();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const current = requests.get(key);
    if (!current || current.resetAt <= now) {
      requests.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    current.count += 1;
    if (current.count > limit) {
      return res.status(429).json({ error: "Too many requests. Please try again later." });
    }
    return next();
  };
}

function isAuthorized(req: express.Request) {
  const token = process.env.ADMIN_API_TOKEN;
  const authorization = req.headers.authorization || "";
  return Boolean(token && authorization === `Bearer ${token}`);
}

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use("/api", createRateLimiter(RATE_LIMIT, RATE_WINDOW_MS));

  const allowedOrigins = [
    "http://localhost:3000",
    "http://localhost:5173",
    process.env.APP_URL,
  ].filter((value): value is string => Boolean(value));

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      methods: ["GET", "POST"],
    },
    maxHttpBufferSize: 64 * 1024,
  });

  let ai: GoogleGenAI | null = null;
  try {
    if (process.env.GEMINI_API_KEY) {
      ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: { headers: { "User-Agent": "autgrit-pro" } },
      });
    }
  } catch (err) {
    console.error("Failed to initialize Gemini:", err);
  }

  io.on("connection", (socket) => {
    socket.on("message", async (data: unknown) => {
      if (!data || typeof data !== "object") return;
      const incoming = data as { text?: unknown; sender?: unknown };
      if (typeof incoming.text !== "string") return;
      const messageText = incoming.text.trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!messageText) return;

      const sender = typeof incoming.sender === "string" && incoming.sender !== "OPERATOR_PRO"
        ? incoming.sender.slice(0, 40)
        : "USER";
      const userMessage = {
        id: `msg-${Date.now()}-${socket.id}`,
        sender,
        text: messageText,
        timestamp: new Date().toISOString(),
        socketId: socket.id,
      };
      io.emit("message", userMessage);

      // Operator privileges are never inferred from a client-supplied sender label.
      if (
        incoming.sender === "OPERATOR_PRO" &&
        process.env.OPERATOR_SOCKET_TOKEN &&
        socket.handshake.auth?.operatorToken === process.env.OPERATOR_SOCKET_TOKEN &&
        ai
      ) {
        try {
          const response = await ai.models.generateContent({
            model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
            contents: messageText,
            config: {
              systemInstruction: "You are the AUTGRIT System AI, a concise technical assistant for the AUTGRIT application. Do not claim access to live systems, payments, vehicles, or user accounts unless verified by connected services.",
            },
          });
          io.emit("message", {
            id: `ai-${Date.now()}`,
            sender: "SYSTEM_AI",
            text: (response.text || "Unable to generate a response.").slice(0, MAX_MESSAGE_LENGTH),
            timestamp: new Date().toISOString(),
            socketId: "system",
          });
        } catch (error) {
          console.error("Gemini Error:", error);
          socket.emit("message", {
            id: `err-${Date.now()}`,
            sender: "SYSTEM_AI",
            text: "AI service unavailable. Check the server configuration.",
            timestamp: new Date().toISOString(),
            socketId: "system",
          });
        }
      }
    });
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      time: new Date().toISOString(),
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  const getDatabasePath = () => path.join(process.cwd(), "database.json");
  const readDatabase = () => {
    try {
      const dbPath = getDatabasePath();
      if (fs.existsSync(dbPath)) return JSON.parse(fs.readFileSync(dbPath, "utf-8"));
    } catch (error) {
      console.error("Failed to read database:", error);
    }
    return {
      wallet: { eth: "0", isWalletConnected: false },
      rideBooking: null,
      terminalLogs: [],
      systemStats: { load: "—", uptime: "—", memory: "—" },
    };
  };

  app.get("/api/database", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(readDatabase());
  });

  app.post("/api/database/update", (req, res) => {
    if (!isAuthorized(req)) {
      return res.status(401).json({ error: "Admin authorization required." });
    }
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ error: "A JSON object is required." });
    }
    const currentDb = readDatabase();
    const updatedDb = { ...currentDb, ...req.body };
    try {
      fs.writeFileSync(getDatabasePath(), JSON.stringify(updatedDb, null, 2), "utf-8");
      return res.json({ success: true });
    } catch (error) {
      console.error("Failed to write database:", error);
      return res.status(500).json({ error: "Database update failed." });
    }
  });

  app.post("/api/translate", async (req, res) => {
    const bodyBytes = Buffer.byteLength(JSON.stringify(req.body ?? {}), "utf8");
    const { targetLanguage, texts } = req.body ?? {};
    if (
      bodyBytes > MAX_TRANSLATION_BYTES ||
      typeof targetLanguage !== "string" ||
      targetLanguage.length > 80 ||
      !texts ||
      typeof texts !== "object" ||
      Array.isArray(texts)
    ) {
      return res.status(400).json({ error: "Invalid or oversized translation request." });
    }

    const entries = Object.entries(texts);
    if (entries.length > 150 || entries.some(([key, value]) =>
      key.length > 160 || typeof value !== "string" || value.length > 2000
    )) {
      return res.status(400).json({ error: "Translation dictionary exceeds allowed limits." });
    }
    if (!ai) return res.json({ translated: texts, warning: "Gemini AI not initialized" });

    try {
      const prompt = `Translate this UI dictionary into "${targetLanguage}". Preserve every key exactly and translate only string values. Return only valid JSON.\n${JSON.stringify(texts)}`;
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          systemInstruction: "You are an expert UI translator. Preserve all JSON keys exactly. Return only a valid JSON object.",
        },
      });
      const parsed = JSON.parse((response.text || "{}").trim());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid translation response");
      }
      return res.json({ translated: parsed });
    } catch (error) {
      console.error("Translation error:", error);
      return res.status(502).json({ error: "Translation service unavailable." });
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
    app.use(express.static(distPath, { index: false }));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`AUTGRIT PRO server listening on port ${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start AUTGRIT PRO server:", error);
  process.exit(1);
});
