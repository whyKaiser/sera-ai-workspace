import assert from "node:assert/strict";
import test from "node:test";

const root = new URL("../", import.meta.url);
const SESSION_COOKIE = "__Host-sera_session";
const TOKEN = "s".repeat(43);

async function builtWorker() {
  const workerUrl = new URL("dist/server/index.js", root);
  workerUrl.searchParams.set("proxy-test", `${process.pid}-${Date.now()}-${Math.random()}`);
  return (await import(workerUrl.href)).default;
}

function context() {
  return { waitUntil() {}, passThroughOnException() {} };
}

test("login stores an opaque HttpOnly session and never exposes the token", async () => {
  const originalFetch = globalThis.fetch;
  let upstream;
  globalThis.fetch = async (request) => {
    upstream = request;
    return Response.json({
      token: TOKEN,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      user: { id: "u1", name: "Owner", email: "owner@example.com", role: "admin" },
    });
  };

  try {
    const worker = await builtWorker();
    const response = await worker.fetch(new Request("https://sera.test/api/auth/login", {
      method: "POST",
      headers: {
        origin: "https://sera.test",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "owner@example.com", password: "not-a-real-password" }),
    }), {}, context());

    assert.equal(response.status, 200);
    assert.equal(new URL(upstream.url).pathname, "/auth/login");
    assert.equal(upstream.headers.get("authorization"), null);
    assert.equal(upstream.headers.get("cookie"), null);

    const body = await response.json();
    assert.equal("token" in body, false);
    assert.equal(body.user.role, "admin");
    const cookie = response.headers.get("set-cookie") ?? "";
    assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=`));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /Path=\//i);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(TOKEN));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the proxy converts the host-only cookie to Bearer and preserves SSE streaming", async () => {
  const originalFetch = globalThis.fetch;
  let upstream;
  globalThis.fetch = async (request) => {
    upstream = request;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"hi"}\n\n'));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
  };

  try {
    const worker = await builtWorker();
    const response = await worker.fetch(new Request("https://sera.test/api/chat/stream", {
      method: "POST",
      headers: {
        origin: "https://sera.test",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE}=${TOKEN}`,
      },
      body: JSON.stringify({ message: "hello" }),
    }), {}, context());

    assert.equal(response.status, 200);
    assert.equal(upstream.headers.get("authorization"), `Bearer ${TOKEN}`);
    assert.equal(upstream.headers.get("cookie"), null);
    assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(await response.text(), /event: delta/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cross-site browser requests are rejected before reaching the API", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response("unexpected");
  };

  try {
    const worker = await builtWorker();
    const response = await worker.fetch(new Request("https://sera.test/api/me", {
      headers: { origin: "https://attacker.invalid", "sec-fetch-site": "cross-site" },
    }), {}, context());
    assert.equal(response.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("logout clears the browser session even if the upstream API is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };

  try {
    const worker = await builtWorker();
    const response = await worker.fetch(new Request("https://sera.test/api/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://sera.test",
        "sec-fetch-site": "same-origin",
        cookie: `${SESSION_COOKIE}=${TOKEN}`,
      },
    }), {}, context());
    assert.equal(response.status, 502);
    assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
