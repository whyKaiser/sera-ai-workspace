import test from "node:test";
import assert from "node:assert/strict";
import { handleFiles } from "../ai-worker/src/files.js";

class FileStatement {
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
    if (this.sql.includes("FROM conversations")) return { id: this.values[0] };
    return null;
  }
  async run() {
    this.db.runs.push({ sql: this.sql, values: this.values });
    return { meta: { changes: 1 } };
  }
  async all() {
    return { results: [] };
  }
}

test("stores approved uploads under an opaque user-owned R2 key", async () => {
  const db = {
    runs: [],
    prepare(sql) {
      return new FileStatement(this, sql);
    },
  };
  const puts = [];
  const env = {
    DB: db,
    ENABLE_R2_UPLOADS: "true",
    FILES: {
      async put(key, stream, options) {
        puts.push({ key, stream, options });
      },
      async delete() {},
    },
  };
  const form = new FormData();
  form.append("file", new Blob(["hello"], { type: "text/plain" }), "notes.txt");
  form.append("conversationId", "11111111-1111-4111-8111-111111111111");
  const request = new Request("https://api.test/files", { method: "POST", body: form });

  const response = await handleFiles(
    request,
    env,
    new URL(request.url),
    {},
    "request-id",
    { id: "22222222-2222-4222-8222-222222222222" },
  );
  const payload = await response.json();

  assert.equal(response.status, 201);
  assert.equal(payload.file.filename, "notes.txt");
  assert.equal(payload.file.size_bytes, 5);
  assert.equal(puts.length, 1);
  assert.match(puts[0].key, /^users\/22222222-2222-4222-8222-222222222222\/[0-9a-f-]{36}$/);
  assert.equal(puts[0].key.includes("notes.txt"), false);
  assert.equal(db.runs.some((item) => item.sql.includes("INSERT INTO file_uploads")), true);
});

test("fails closed when the R2 binding is unavailable", async () => {
  const request = new Request("https://api.test/files", { method: "POST" });
  await assert.rejects(
    () => handleFiles(request, { DB: {} }, new URL(request.url), {}, "request-id", { id: "user-id" }),
    (error) => error?.code === "FILE_STORAGE_UNAVAILABLE" && error?.status === 503,
  );
});
