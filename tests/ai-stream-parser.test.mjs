import assert from "node:assert/strict";
import test from "node:test";

import { likelyIncompleteReply, parseUpstreamSse, streamedText } from "../ai-worker/src/index.js";

test("extracts the legacy Workers AI response shape", () => {
  assert.equal(streamedText({ response: "hello" }), "hello");
});

test("extracts an OpenAI-compatible delta", () => {
  assert.equal(
    streamedText({ choices: [{ delta: { content: "world" } }] }),
    "world",
  );
});

test("extracts OpenAI-compatible synchronous message content", () => {
  assert.equal(
    streamedText({ choices: [{ message: { content: "complete answer" } }] }),
    "complete answer",
  );
});

test("parses SSE frames split across arbitrary chunks", () => {
  let state = parseUpstreamSse("", 'data: {"response":"hel');
  assert.deepEqual(state.deltas, []);
  assert.equal(state.done, false);

  state = parseUpstreamSse(
    state.buffer,
    'lo"}\n\ndata: {"choices":[{"delta":{"content":" world"}}]}\n\ndata: [DO',
  );
  assert.deepEqual(state.deltas, ["hello", " world"]);
  assert.equal(state.done, false);

  state = parseUpstreamSse(state.buffer, "NE]\n\n");
  assert.deepEqual(state.deltas, []);
  assert.equal(state.done, true);
  assert.equal(state.buffer, "");
});

test("retains the final finish reason and usage chunk", () => {
  const state = parseUpstreamSse(
    "",
    'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"completion_tokens":2000}}\n\n' +
      "data: [DONE]\n\n",
  );

  assert.deepEqual(state.deltas, ["partial"]);
  assert.equal(state.done, true);
  assert.equal(state.finishReason, "length");
  assert.equal(state.usage.completion_tokens, 2000);
});

test("detects token-limit and obvious mid-word truncation", () => {
  assert.equal(likelyIncompleteReply("A complete answer.", "stop", null, 2000), false);
  assert.equal(likelyIncompleteReply("A partial answer", "model_length", null, 2000), true);
  assert.equal(likelyIncompleteReply("تشغيل المضخة عند ج", "", null, 2000), true);
  assert.equal(likelyIncompleteReply("```js\nconst open = true;", "", null, 2000), true);
});
