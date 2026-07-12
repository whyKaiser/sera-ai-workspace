/**
 * Non-destructive live API contract checks.
 *
 * These checks never call the AI model with a valid prompt, never consume the
 * guest allowance, and never create users or other persistent records.
 * Override API_BASE / APP_ORIGIN to test another deployment.
 *
 * Run:
 *   node --test tests/api-smoke.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

const API_BASE = process.env.API_BASE ??
  "https://our-ai-core.songokualshareef.workers.dev";
const APP_ORIGIN = process.env.APP_ORIGIN ??
  "https://our-ai-app.songokualshareef.workers.dev";

const timeoutMs = 15_000;

async function request(path, init = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  return fetch(`${API_BASE}${path}`, { redirect: "error", signal, ...init });
}

async function json(response) {
  const body = await response.text();
  assert.doesNotThrow(() => JSON.parse(body), `Expected JSON, received: ${body.slice(0, 160)}`);
  return JSON.parse(body);
}

test("health endpoint responds without invoking the model", async () => {
  const response = await request("/health");
  assert.equal(response.status, 200);
  const body = await json(response);
  assert.equal(body.ok, true);
  assert.equal(body.service, "our-ai-core");
  assert.ok(Number(body.version) >= 2);
});

test("rejects an untrusted browser origin", async () => {
  const response = await request("/me", {
    headers: { origin: "https://attacker.invalid" },
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("authenticated browser CORS contract allows GET, PATCH and Authorization", async () => {
  const response = await request("/me", {
    method: "OPTIONS",
    headers: {
      origin: APP_ORIGIN,
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization,content-type",
    },
  });

  assert.ok(response.ok, `Preflight failed with ${response.status}`);
  assert.equal(response.headers.get("access-control-allow-origin"), APP_ORIGIN);

  const methods = (response.headers.get("access-control-allow-methods") ?? "")
    .toUpperCase()
    .split(",")
    .map((value) => value.trim());
  assert.ok(methods.includes("GET"), "GET is missing from Access-Control-Allow-Methods");
  assert.ok(methods.includes("PATCH"), "PATCH is missing from Access-Control-Allow-Methods");

  const headers = (response.headers.get("access-control-allow-headers") ?? "")
    .toLowerCase()
    .split(",")
    .map((value) => value.trim());
  assert.ok(headers.includes("authorization"),
    "Authorization is missing from Access-Control-Allow-Headers");
});

test("protected endpoints reject anonymous callers", async () => {
  const options = { headers: { origin: APP_ORIGIN } };
  const [me, conversations, admin] = await Promise.all([
    request("/me", options),
    request("/conversations", options),
    request("/admin/users", options),
  ]);
  assert.equal(me.status, 401);
  assert.equal(conversations.status, 401);
  assert.ok([401, 403].includes(admin.status));
});

test("malformed JSON is a safe 400 and does not leak exception details", async () => {
  const response = await request("/chat", {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json" },
    body: "{",
  });
  const body = await json(response);
  assert.equal(response.status, 400);
  assert.equal("detail" in body, false, "Internal exception details were exposed");
});

test("empty chat prompt is rejected without consuming the daily allowance", async () => {
  const response = await request("/chat", {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ message: "   " }),
  });
  assert.equal(response.status, 400);
  const body = await json(response);
  assert.match(String(body.error), /required|invalid/i);
});

test("the live streaming route validates before invoking the model", async () => {
  const response = await request("/chat/stream", {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ message: "   " }),
  });
  assert.equal(response.status, 400);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/i);
  const body = await json(response);
  assert.match(String(body.error), /required|invalid/i);
});

test("unknown route returns JSON 404", async () => {
  const response = await request("/__qa_missing_route__", {
    headers: { origin: APP_ORIGIN },
  });
  assert.equal(response.status, 404);
  await json(response);
});
