import test from "node:test";
import assert from "node:assert/strict";
import worker, { cleanupExpiredData } from "../ai-worker/src/index.js";

class Statement {
  constructor(sql) {
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }
}

class Database {
  constructor() {
    this.batches = [];
  }

  prepare(sql) {
    return new Statement(sql);
  }

  async batch(statements) {
    this.batches.push(statements);
    return statements.map(() => ({ success: true }));
  }
}

test("scheduled maintenance removes only expired operational data", async () => {
  const db = new Database();
  const now = new Date("2026-07-26T12:00:00.000Z");

  await cleanupExpiredData(db, now);

  const statements = db.batches[0];
  assert.equal(statements.length, 5);
  assert.match(statements[0].sql, /DELETE FROM sessions/);
  assert.deepEqual(statements[0].values, ["2026-07-26T12:00:00.000Z"]);
  assert.match(statements[1].sql, /DELETE FROM conversation_shares/);
  assert.deepEqual(statements[1].values, [
    "2026-07-26T12:00:00.000Z",
    "2026-07-19T12:00:00.000Z",
  ]);
  assert.match(statements[2].sql, /DELETE FROM rate_windows/);
  assert.equal(statements[2].values[0], now.getTime() - 2 * 86_400_000);
  assert.match(statements[3].sql, /DELETE FROM system_events/);
  assert.deepEqual(statements[3].values, ["2026-06-26T12:00:00.000Z"]);
  assert.match(statements[4].sql, /DELETE FROM usage_counters/);
  assert.deepEqual(statements[4].values, ["2026-06-21"]);
});

test("cron handler initializes schema and waits for cleanup", async () => {
  const db = new Database();
  let pending;

  await worker.scheduled({}, { DB: db }, {
    waitUntil(value) {
      pending = value;
    },
  });
  await pending;

  assert.equal(db.batches.length, 2);
  assert.ok(db.batches[0].some((statement) => statement.sql.includes("CREATE TABLE IF NOT EXISTS users")));
  assert.ok(db.batches[1].some((statement) => statement.sql.includes("DELETE FROM sessions")));
});
