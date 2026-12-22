import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { io as createSocket } from "socket.io-client";

const port = 4317;
const baseUrl = `http://127.0.0.1:${port}`;
const allowedOrigin = `http://localhost:${port}`;
let server;

before(async () => {
  server = spawn("npx", ["tsx", "server.ts"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      ALLOWED_ORIGINS: allowedOrigin,
      GEMINI_API_KEY: "",
    },
    stdio: "ignore",
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`API server exited with code ${server.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // Wait until the server is listening.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("API server did not become ready within 30 seconds");
});

after(() => {
  if (server && server.exitCode === null) server.kill("SIGTERM");
});

test("GET /api/health returns a healthy status", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.ok(body.time);
});

test("database endpoint does not expose private or connected wallet data", async () => {
  const response = await fetch(`${baseUrl}/api/database`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(body.wallet, { eth: "0.00", isWalletConnected: false });
  assert.equal("providerCompliance" in body, false);
  assert.equal("receiverCompliance" in body, false);
  assert.equal("gpsLocation" in body, false);
});

test("API rejects an untrusted browser origin", async () => {
  const response = await fetch(`${baseUrl}/api/database`, {
    headers: { Origin: "https://untrusted.example" },
  });
  assert.equal(response.status, 403);
});

test("production database writes remain disabled", async () => {
  const response = await fetch(`${baseUrl}/api/database/update`, {
    method: "POST",
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ lastActiveServiceId: "ride" }),
  });
  assert.equal(response.status, 503);
});

test("translation endpoint rejects invalid language input", async () => {
  const response = await fetch(`${baseUrl}/api/translate`, {
    method: "POST",
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ targetLanguage: "not a language!", texts: { greeting: "Hello" } }),
  });
  assert.equal(response.status, 400);
});

test("translation fallback preserves requested keys when AI is not configured", async () => {
  const response = await fetch(`${baseUrl}/api/translate`, {
    method: "POST",
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ targetLanguage: "pt", texts: { greeting: "Hello", goodbye: "Goodbye" } }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.translated, { greeting: "Hello", goodbye: "Goodbye" });
});


async function createGuestToken() {
  const response = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.role, "GUEST");
  assert.equal(typeof body.token, "string");
  assert.ok(body.token.length >= 40);
  assert.ok(body.expiresAt > Date.now());
  return body.token;
}

function connectGuest(token) {
  return new Promise((resolve, reject) => {
    const socket = createSocket(baseUrl, {
      transports: ["websocket"],
      auth: token ? { token } : {},
      extraHeaders: { Origin: allowedOrigin },
      timeout: 3_000,
      reconnection: false,
    });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", (error) => {
      socket.close();
      reject(error);
    });
  });
}

test("POST /api/session creates a short-lived guest session", async () => {
  await createGuestToken();
});

test("Socket.IO rejects connections without a valid guest token", async () => {
  await assert.rejects(connectGuest("invalid-session-token"), /UNAUTHORIZED|SESSION_EXPIRED/);
});

test("chat derives the sender role on the server and keeps messages private", async () => {
  const [firstToken, secondToken] = await Promise.all([createGuestToken(), createGuestToken()]);
  const first = await connectGuest(firstToken);
  const second = await connectGuest(secondToken);
  try {
    let secondReceivedMessage = false;
    second.on("message", () => { secondReceivedMessage = true; });

    const received = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out waiting for private chat echo")), 3_000);
      first.once("message", (message) => {
        clearTimeout(timeout);
        resolve(message);
      });
    });

    first.emit("message", { sender: "OPERATOR_PRO", text: "private guest test" });
    const message = await received;
    assert.equal(message.sender, "USER");
    assert.equal(message.text, "private guest test");
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(secondReceivedMessage, false);
  } finally {
    first.close();
    second.close();
  }
});
