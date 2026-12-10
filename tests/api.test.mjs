import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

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
