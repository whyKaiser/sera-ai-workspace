import test from "node:test";
import assert from "node:assert/strict";
import {
  isRetriableModelError,
  modelCandidates,
  runModelWithFallback,
} from "../ai-worker/src/model-runtime.js";

test("uses a configured fallback after a retriable primary failure", async () => {
  const calls = [];
  const ai = {
    async run(model) {
      calls.push(model);
      if (calls.length === 1) throw Object.assign(new Error("temporarily unavailable"), { status: 503 });
      return { response: "ok" };
    },
  };
  const env = {
    AI_MODEL_PRIMARY: "@cf/example/primary",
    AI_MODEL_FALLBACK: "@cf/example/fallback",
  };

  const result = await runModelWithFallback(ai, env, "@cf/default/model", { messages: [] });
  assert.deepEqual(calls, ["@cf/example/primary", "@cf/example/fallback"]);
  assert.equal(result.model, "@cf/example/fallback");
  assert.equal(result.fallbackUsed, true);
});

test("retries the primary once when no fallback is configured", async () => {
  let attempts = 0;
  const ai = {
    async run() {
      attempts += 1;
      if (attempts === 1) throw new Error("network timeout");
      return { response: "ok" };
    },
  };

  const result = await runModelWithFallback(ai, {}, "@cf/default/model", {});
  assert.equal(attempts, 2);
  assert.equal(result.model, "@cf/default/model");
  assert.equal(result.retried, true);
  assert.equal(result.fallbackUsed, false);
});

test("does not retry a non-retriable model error", async () => {
  let attempts = 0;
  const ai = {
    async run() {
      attempts += 1;
      throw Object.assign(new Error("invalid input"), { status: 400 });
    },
  };

  await assert.rejects(() => runModelWithFallback(ai, {}, "@cf/default/model", {}), /invalid input/);
  assert.equal(attempts, 1);
  assert.equal(isRetriableModelError({ status: 429 }), true);
  assert.deepEqual(modelCandidates({}, "@cf/default/model"), ["@cf/default/model", "@cf/default/model"]);
});
