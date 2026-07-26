export const PRODUCT = {
  name: "SERA",
  nameAr: "سيرا",
  mark: "S",
  model: "SERA One",
} as const;

export const API_BASE = "/api";
export const PREFS_KEY = "sera_preferences";
export const GUEST_LIMIT_KEY = "sera_guest_limit";
export const MAX_MESSAGE_CHARS = 6000;
export const MAX_TEXT_FILE_BYTES = 120_000;

export type Language = "ar" | "en";
export type Theme = "dark" | "light";
export type ChatMode = "fast" | "think" | "code";
export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  state?: "sending" | "streaming" | "complete" | "incomplete" | "stopped" | "error";
};
export type User = { id: string; email: string; name: string; role: string };
export type AccountStatus = "pending" | "approved" | "blocked";
export type AdminUser = User & {
  status: AccountStatus;
  created_at: string;
  messages_today: number;
};
export type AdminStats = {
  users: { total: number; pending: number; approved: number; blocked: number };
  conversations: number;
  messages: number;
  requestsToday: number;
  activeUsersToday: number;
  modelRequestsToday: number;
  modelErrorsToday: number;
  modelRetriesToday: number;
  modelFallbacksToday: number;
  averageModelLatencyMs: number;
};
export type Conversation = {
  id: string;
  title: string;
  created_at?: string;
  updated_at?: string;
};
export type AuthView = "login" | "register" | null;

export const CHAT_MODES: Array<{
  id: ChatMode;
  ar: string;
  en: string;
  descriptionAr: string;
  descriptionEn: string;
}> = [
  { id: "fast", ar: "سيرا سريع", en: "SERA Fast", descriptionAr: "إجابات يومية مباشرة", descriptionEn: "Direct everyday answers" },
  { id: "think", ar: "تفكير عميق", en: "Deep thinking", descriptionAr: "تحليل وخطط أدق", descriptionEn: "Careful analysis and plans" },
  { id: "code", ar: "برمجة", en: "Code", descriptionAr: "بناء ومراجعة وتصحيح", descriptionEn: "Build, review, and debug" },
];

export class StreamUnavailableError extends Error {}
export class StreamIncompleteError extends Error {}

export type ChatStreamResult = {
  conversationId?: string;
  remaining?: number;
  incomplete?: boolean;
  finishReason?: string;
};

export function createId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

export function cleanTitle(value: string) {
  const oneLine = value.replace(/\s+/g, " ").trim();
  return oneLine.length > 38 ? `${oneLine.slice(0, 38)}…` : oneLine;
}

export function looksLikeIncompleteText(value: string) {
  const text = value.trim();
  if (!text) return false;
  if ((text.match(/```/g) || []).length % 2 === 1) return true;
  return /(?:^|\s)[\p{Script=Arabic}]$/u.test(text);
}

export function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocalJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Preferences and guest quota hints are non-authoritative.
  }
}
