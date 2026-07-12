import assert from "node:assert/strict";
import test from "node:test";

import { parseUpstreamSse, streamedText } from "../ai-worker/src/index.js";

test("extracts the legacy Workers AI response shape", () => {
  assert.equal(streamedText({ response: "hello" }), "hello");
});

test("extracts an OpenAI-compatible delta", () => {
  assert.equal(
    streamedText({ choices: [{ delta: { content: "world" } }] }),
    "world",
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
