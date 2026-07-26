import assert from "node:assert/strict";
import test from "node:test";

import worker from "../ai-worker/src/index.js";

const ORIGIN = "https://our-ai-app.songokualshareef.workers.dev";
const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "a".repeat(43);

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async first() {
    if (this.sql.includes("FROM sessions JOIN users")) {
      return {
        id: "user-1",
        email: "user@example.com",
        name: "User",
        status: "approved",
        role: "user",
        expires_at: "2099-01-01T00:00:00.000Z",
      };
    }
    if (this.sql.includes("INSERT INTO rate_windows")) {
      this.db.rateWindowStarts.push(this.values[1]);
      return { request_count: 1 };
    }
    if (this.sql.includes("INSERT INTO usage_counters")) {
      if (this.values[0] === "system" && this.db.denyGlobal) return null;
      return { message_count: 1 };
    }
    if (this.sql.includes("FROM conversations WHERE id")) {
      return { id: CONVERSATION_ID, user_id: "user-1", title: "Saved" };
    }
    return null;
  }

  async all() {
    if (this.sql.includes("FROM messages WHERE conversation_id")) {
      return {
        results: [
          { id: "user-old", role: "user", content: "Earlier" },
          { id: "assistant-old", role: "assistant", content: "Earlier answer" },
          { id: "user-repeat", role: "user", content: "Repeat this" },
          { id: "assistant-repeat", role: "assistant", content: "Old answer" },
        ],
      };
    }
    return { results: [] };
  }

  async run() {
    if (this.sql.includes("UPDATE usage_counters SET message_count")) this.db.refunds += 1;
    if (this.sql.includes("DELETE FROM rate_windows")) this.db.cleanupCutoffs.push(this.values[0]);
    return { meta: { changes: 1 } };
  }
}

class FakeDb {
  constructor() {
    this.writeBatches = [];
    this.refunds = 0;
    this.rateWindowStarts = [];
    this.cleanupCutoffs = [];
    this.denyGlobal = false;
  }

  prepare(sql) {
    return new Statement(this, sql);
  }

  async batch(statements) {
    if (!statements.every((statement) => statement.sql.startsWith("CREATE "))) {
      this.writeBatches.push(statements);
    }
    return statements.map(() => ({ results: [] }));
  }
}

function request(path, body, authenticated = true) {
  return new Request(`https://api.test${path}`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "cf-connecting-ip": "127.0.0.1",
      ...(authenticated ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function assertRegeneratePersistence(db) {
  const persistence = db.writeBatches.find((batch) =>
    batch.some((statement) => statement.sql.includes("UPDATE messages SET content")));
  assert.ok(persistence, "expected an assistant replacement batch");
  assert.equal(persistence.length, 2);
  assert.equal(persistence.some((statement) => statement.sql.includes("INSERT INTO messages")), false);
  assert.equal(persistence[0].values[2], "assistant-repeat");
}

function assertSingleCurrentPrompt(messages) {
  const prompts = messages.filter((item) => item.role === "user" && item.content.startsWith("Repeat this"));
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].content, "Repeat this\n\n/no_think");
  assert.equal(messages.some((item) => item.content === "Old answer"), false);
  assert.deepEqual(messages.slice(1, -1), [
    { role: "user", content: "Earlier" },
    { role: "assistant", content: "Earlier answer" },
  ]);
}

test("API responses include HSTS and the retired site origin is rejected", async () => {
  const response = await worker.fetch(new Request("https://api.test/health", {
    headers: { origin: "https://nabd-ai-chat.kaiser-12k.chatgpt.site" },
  }), {});
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
});

test("sync regenerate replaces the prior assistant without duplicating the user", async () => {
  const db = new FakeDb();
  let modelMessages;
  const response = await worker.fetch(request("/chat", {
    message: "Repeat this",
    conversation_id: CONVERSATION_ID,
    regenerate: true,
  }), {
    DB: db,
    AI: { run: async (_model, options) => { modelMessages = options.messages; return { response: "New answer" }; } },
  });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.messages, { userId: "user-repeat", assistantId: "assistant-repeat" });
  assertSingleCurrentPrompt(modelMessages);
  assertRegeneratePersistence(db);
  assert.ok(db.rateWindowStarts.every((value) => value > Date.now() - 60 * 60 * 1000));
  assert.ok(db.cleanupCutoffs[0] > Date.now() - 3 * 24 * 60 * 60 * 1000);
});

test("stream regenerate uses the same history and replacement contract", async () => {
  const db = new FakeDb();
  let modelMessages;
  const response = await worker.fetch(request("/chat/stream", {
    message: "Repeat this",
    conversation_id: CONVERSATION_ID,
    regenerate: true,
  }), {
    DB: db,
    AI: { run: async (_model, options) => {
      modelMessages = options.messages;
      return new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"response":"New answer"}\n\ndata: [DONE]\n\n'));
          controller.close();
        },
      });
    } },
  });

  assert.equal(response.status, 200);
  const events = await response.text();
  assert.match(events, /event: done/);
  assert.match(events, /"userId":"user-repeat","assistantId":"assistant-repeat"/);
  assertSingleCurrentPrompt(modelMessages);
  assertRegeneratePersistence(db);
});

test("guest history defensively removes a duplicated current prompt", async () => {
  const db = new FakeDb();
  let modelMessages;
  const response = await worker.fetch(request("/chat", {
    message: "Repeat this",
    history: [
      { role: "user", content: "Earlier" },
      { role: "assistant", content: "Earlier answer" },
      { role: "user", content: "Repeat this" },
    ],
  }, false), {
    DB: db,
    AI: { run: async (_model, options) => { modelMessages = options.messages; return { response: "Answer" }; } },
  });

  assert.equal(response.status, 200);
  assert.equal(modelMessages.filter((item) => item.role === "user" && item.content.startsWith("Repeat this")).length, 1);
  assert.equal(modelMessages.at(-1).content, "Repeat this\n\n/no_think");
});

test("code mode changes model behavior and returns the resolved mode", async () => {
  const db = new FakeDb();
  let modelOptions;
  const response = await worker.fetch(request("/chat", {
    message: "Build a parser",
    mode: "code",
  }, false), {
    DB: db,
    AI: { run: async (_model, options) => { modelOptions = options; return { response: "```js\nconst ok = true;\n```" }; } },
  });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.mode, "code");
  assert.match(modelOptions.messages[0].content, /senior software engineering assistant/);
  assert.match(modelOptions.messages[0].content, /GitHub-flavored Markdown/);
  assert.equal(modelOptions.max_tokens, 3200);
  assert.equal(modelOptions.temperature, 0.3);
  assert.equal(modelOptions.messages.at(-1).content, "Build a parser\n\n/think");
});

test("a length-limited stream is persisted and marked incomplete for continuation", async () => {
  const db = new FakeDb();
  const response = await worker.fetch(request("/chat/stream", { message: "Long answer" }), {
    DB: db,
    AI: { run: async () => new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          'data: {"response":"Partial answer"}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"completion_tokens":2000}}\n\n' +
          "data: [DONE]\n\n",
        ));
        controller.close();
      },
    }) },
  });

  assert.equal(response.status, 200);
  const events = await response.text();
  assert.match(events, /event: done/);
  assert.match(events, /"finishReason":"length"/);
  assert.match(events, /"incomplete":true/);
  assert.equal(db.refunds, 0);
  assert.equal(db.writeBatches.some((batch) => batch.some((statement) => statement.sql.includes("INSERT INTO messages"))), true);
});

test("a stream that closes after a delta without a terminal marker is rejected and refunded", async () => {
  const db = new FakeDb();
  const response = await worker.fetch(request("/chat/stream", { message: "Interrupted" }, false), {
    DB: db,
    AI: { run: async () => new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"response":"Partial"}\n\n'));
        controller.close();
      },
    }) },
  });

  assert.equal(response.status, 200);
  const events = await response.text();
  assert.match(events, /event: error/);
  assert.match(events, /"code":"STREAM_INCOMPLETE"/);
  assert.doesNotMatch(events, /event: done/);
  assert.equal(db.refunds, 2);
  assert.equal(db.writeBatches.some((batch) => batch.some((statement) => statement.sql.includes("INSERT INTO messages"))), false);
});

test("a stream failure refunds the reservation and reports corrected remaining", async () => {
  const db = new FakeDb();
  const response = await worker.fetch(request("/chat/stream", { message: "Failure" }, false), {
    DB: db,
    AI: { run: async () => new ReadableStream({ start(controller) { controller.error(new Error("upstream failed")); } }) },
  });

  assert.equal(response.status, 200);
  const events = await response.text();
  assert.match(events, /event: error/);
  assert.match(events, /"remaining":5,"limit":5/);
  assert.equal(db.refunds, 2);
});

test("the global free-tier guard stops before invoking the model", async () => {
  const db = new FakeDb();
  db.denyGlobal = true;
  let invoked = false;
  const response = await worker.fetch(request("/chat", { message: "Do not charge" }, false), {
    DB: db,
    AI: { run: async () => { invoked = true; return { response: "no" }; } },
  });
  const payload = await response.json();

  assert.equal(response.status, 429);
  assert.equal(payload.code, "FREE_TIER_DAILY_LIMIT");
  assert.equal(invoked, false);
  assert.equal(db.refunds, 1);
});

test("an intentional client cancellation keeps the quota reservation", async () => {
  const db = new FakeDb();
  const response = await worker.fetch(request("/chat/stream", { message: "Cancel" }, false), {
    DB: db,
    AI: { run: async () => new ReadableStream({ start() {} }) },
  });

  const reader = response.body.getReader();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /event: meta/);
  await reader.cancel("user stopped generation");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(db.refunds, 0);
});
