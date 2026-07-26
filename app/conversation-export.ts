import type { Message } from "./sera-config";

export function conversationMarkdown(title: string, messages: Message[], assistantName = "SERA") {
  const sections = messages
    .filter((message) => message.content.trim())
    .map((message) => `## ${message.role === "user" ? "You" : assistantName}\n\n${message.content.trim()}`);
  return `# ${title.trim() || "SERA conversation"}\n\n${sections.join("\n\n---\n\n")}\n`;
}

export function downloadConversation(title: string, messages: Message[], assistantName = "SERA") {
  const markdown = conversationMarkdown(title, messages, assistantName);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeFilename(title) || "sera-conversation"}.md`;
  link.click();
  URL.revokeObjectURL(url);
}

function safeFilename(value: string) {
  return value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80);
}
