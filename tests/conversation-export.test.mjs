import assert from "node:assert/strict";
import test from "node:test";

import { conversationMarkdown } from "../app/conversation-export.ts";

test("conversationMarkdown exports non-empty turns in readable order", () => {
  const markdown = conversationMarkdown("خطة المشروع", [
    { id: "1", role: "user", content: "رتّب الفكرة" },
    { id: "2", role: "assistant", content: "هذه الخطة." },
    { id: "3", role: "assistant", content: "   " },
  ], "سيرا");

  assert.match(markdown, /^# خطة المشروع/);
  assert.match(markdown, /## You\n\nرتّب الفكرة/);
  assert.match(markdown, /## سيرا\n\nهذه الخطة\./);
  assert.equal(markdown.includes("## سيرا\n\n   "), false);
});
