import test from "node:test";
import assert from "node:assert/strict";
import { handleConversationShare, handlePublicShare } from "../ai-worker/src/shares.js";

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
    if (this.sql.includes("FROM conversation_shares")) {
      return {
        id: "share-id",
        conversation_id: "11111111-1111-4111-8111-111111111111",
        expires_at: "2099-01-01T00:00:00.000Z",
        title: "Shared plan",
      };
    }
    return null;
  }
  async all() {
    return {
      results: [
        { id: "message-id", role: "assistant", content: "Ready", created_at: "2026-01-01T00:00:00.000Z" },
      ],
    };
  }
  async run() {
    this.db.runs.push({ sql: this.sql, values: this.values });
    return { meta: { changes: 1 } };
  }
}

class ShareDb {
  constructor() {
    this.runs = [];
  }
  prepare(sql) {
    return new Statement(this, sql);
  }
  async batch(statements) {
    for (const statement of statements) await statement.run();
    return statements.map(() => ({ meta: { changes: 1 } }));
  }
}

test("creates one expiring opaque share and revokes older links", async () => {
  const db = new ShareDb();
  const conversation = { id: "11111111-1111-4111-8111-111111111111" };
  const user = { id: "22222222-2222-4222-8222-222222222222" };
  const response = await handleConversationShare(
    new Request("https://api.test/conversations/11111111-1111-4111-8111-111111111111/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expiresDays: 7 }),
    }),
    db,
    new URL("https://api.test/conversations/11111111-1111-4111-8111-111111111111/share"),
    {},
    "request-id",
    user,
    conversation,
  );
  const payload = await response.json();

  assert.equal(response.status, 201);
  assert.match(payload.share.token, /^[A-Za-z0-9_-]{32,200}$/);
  assert.equal(payload.share.path, `/shared/${payload.share.token}`);
  assert.equal(db.runs.some((item) => item.sql.includes("UPDATE conversation_shares SET revoked_at")), true);
  assert.equal(db.runs.some((item) => item.sql.includes("INSERT INTO conversation_shares")), true);
  assert.equal(db.runs.some((item) => item.values.includes(payload.share.token)), false);
});

test("reads an active shared conversation without exposing its owner", async () => {
  const db = new ShareDb();
  const token = "a".repeat(43);
  const response = await handlePublicShare(
    new Request(`https://api.test/shared/${token}`),
    db,
    new URL(`https://api.test/shared/${token}`),
    {},
    "request-id",
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.conversation.title, "Shared plan");
  assert.equal(payload.messages[0].content, "Ready");
  assert.equal("user_id" in payload.conversation, false);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
