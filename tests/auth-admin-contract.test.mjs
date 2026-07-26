import assert from "node:assert/strict";
import test from "node:test";

import worker from "../ai-worker/src/index.js";
import { hash } from "../ai-worker/src/auth-crypto.js";

const ORIGIN = "https://our-ai-app.songokualshareef.workers.dev";
const TARGET_ID = "22222222-2222-4222-8222-222222222222";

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
    if (this.sql.includes("INSERT INTO rate_windows")) return { request_count: 1 };
    if (this.sql.includes("SELECT id, email, name, password_hash, salt, status, role FROM users WHERE email")) {
      return this.db.userByEmail(this.values[0]);
    }
    if (this.sql.includes("FROM sessions JOIN users")) {
      const session = this.db.sessions.get(this.values[0]);
      if (!session) return null;
      const user = this.db.users.get(session.userId);
      return user ? { ...user, expires_at: session.expiresAt } : null;
    }
    if (this.sql.includes("SELECT message_count FROM usage_counters")) return null;
    if (this.sql.includes("SELECT id FROM users WHERE id")) return this.db.users.get(this.values[0]) || null;
    return null;
  }

  async run() {
    if (this.sql.startsWith("INSERT INTO users")) {
      const [id, email, name, passwordHash, salt, createdAt] = this.values;
      if (this.db.userByEmail(email)) throw new Error("UNIQUE constraint failed: users.email");
      this.db.users.set(id, {
        id,
        email,
        name,
        password_hash: passwordHash,
        salt,
        status: "pending",
        role: "user",
        created_at: createdAt,
      });
      return { meta: { changes: 1 } };
    }
    if (this.sql.startsWith("INSERT INTO sessions")) {
      const [tokenHash, userId, expiresAt] = this.values;
      this.db.sessions.set(tokenHash, { userId, expiresAt });
      return { meta: { changes: 1 } };
    }
    if (this.sql.startsWith("UPDATE users SET status")) {
      const [status, id] = this.values;
      const user = this.db.users.get(id);
      if (!user) return { meta: { changes: 0 } };
      user.status = status;
      return { meta: { changes: 1 } };
    }
    if (this.sql.startsWith("DELETE FROM sessions WHERE user_id")) {
      for (const [key, session] of this.db.sessions) {
        if (session.userId === this.values[0]) this.db.sessions.delete(key);
      }
    }
    if (this.sql.startsWith("DELETE FROM sessions WHERE token_hash")) {
      this.db.sessions.delete(this.values[0]);
    }
    return { meta: { changes: 1 } };
  }
}

class AuthDb {
  constructor() {
    this.users = new Map();
    this.sessions = new Map();
  }

  userByEmail(email) {
    return [...this.users.values()].find((user) => user.email === email) || null;
  }

  prepare(sql) {
    return new Statement(this, sql);
  }

  async batch(statements) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

function jsonRequest(path, body, token) {
  return new Request(`https://api.test${path}`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "cf-connecting-ip": "127.0.0.1",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

test("registration, approval, login and session restore share one contract", async () => {
  const db = new AuthDb();
  const env = { DB: db };
  const registration = await worker.fetch(jsonRequest("/auth/register", {
    name: "SERA User",
    email: "user@example.com",
    password: "correct-horse-battery",
  }), env);

  assert.equal(registration.status, 201);
  assert.equal((await registration.json()).status, "pending");
  const user = db.userByEmail("user@example.com");
  assert.ok(user);
  user.status = "approved";

  const login = await worker.fetch(jsonRequest("/auth/login", {
    email: "user@example.com",
    password: "correct-horse-battery",
  }), env);
  assert.equal(login.status, 200);
  const loginBody = await login.json();
  assert.match(loginBody.token, /^[A-Za-z0-9_-]{32,200}$/);
  assert.equal(loginBody.user.email, "user@example.com");

  const me = await worker.fetch(new Request("https://api.test/me", {
    headers: {
      origin: ORIGIN,
      authorization: `Bearer ${loginBody.token}`,
    },
  }), env);
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.name, "SERA User");
});

test("an administrator can block another account and revoke its sessions", async () => {
  const db = new AuthDb();
  const adminId = "11111111-1111-4111-8111-111111111111";
  db.users.set(adminId, { id: adminId, email: "admin@example.com", name: "Admin", status: "approved", role: "admin" });
  db.users.set(TARGET_ID, { id: TARGET_ID, email: "target@example.com", name: "Target", status: "approved", role: "user" });
  const adminToken = "z".repeat(43);
  const targetToken = "y".repeat(43);
  db.sessions.set(await hash(adminToken), { userId: adminId, expiresAt: "2099-01-01T00:00:00.000Z" });
  db.sessions.set(await hash(targetToken), { userId: TARGET_ID, expiresAt: "2099-01-01T00:00:00.000Z" });

  const response = await worker.fetch(new Request(`https://api.test/admin/users/${TARGET_ID}`, {
    method: "PATCH",
    headers: {
      origin: ORIGIN,
      authorization: `Bearer ${adminToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ status: "blocked" }),
  }), { DB: db });

  assert.equal(response.status, 200);
  assert.equal(db.users.get(TARGET_ID).status, "blocked");
  assert.equal(db.sessions.has(await hash(targetToken)), false);
  assert.equal(db.sessions.has(await hash(adminToken)), true);
});
