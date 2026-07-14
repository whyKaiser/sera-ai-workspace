"use client";

import {
  FormEvent,
  KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BrainCircuit,
  ChevronDown,
  Code2,
  Copy,
  FileText,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import { AssistantMarkdown } from "./assistant-markdown";

const PRODUCT = {
  name: "SERA",
  nameAr: "سيرا",
  mark: "S",
  model: "SERA One",
} as const;

const API_BASE = "/api";
const PREFS_KEY = "sera_preferences";

type Language = "ar" | "en";
type Theme = "dark" | "light";
type ChatMode = "fast" | "think" | "code";
type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  state?: "sending" | "streaming" | "complete" | "incomplete" | "stopped" | "error";
};
type User = { id: string; email: string; name: string; role: string };
type AccountStatus = "pending" | "approved" | "blocked";
type AdminUser = User & {
  status: AccountStatus;
  created_at: string;
  messages_today: number;
};
type AdminStats = {
  users: { total: number; pending: number; approved: number; blocked: number };
  conversations: number;
  messages: number;
  requestsToday: number;
  activeUsersToday: number;
};
type Conversation = {
  id: string;
  title: string;
  created_at?: string;
  updated_at?: string;
};
type AuthView = "login" | "register" | null;

const CHAT_MODES: Array<{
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

class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(status: number, data: Record<string, unknown>) {
    super(String(data.error || "Request failed"));
    this.status = status;
    this.data = data;
  }
}

class StreamUnavailableError extends Error {}
class StreamIncompleteError extends Error {}

type ChatStreamResult = {
  conversationId?: string;
  remaining?: number;
  incomplete?: boolean;
  finishReason?: string;
};

function id() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

function ModeIcon({ mode, size = 15 }: { mode: ChatMode; size?: number }) {
  if (mode === "think") return <BrainCircuit size={size} aria-hidden="true" />;
  if (mode === "code") return <Code2 size={size} aria-hidden="true" />;
  return <Zap size={size} aria-hidden="true" />;
}

function cleanTitle(value: string) {
  const oneLine = value.replace(/\s+/g, " ").trim();
  return oneLine.length > 38 ? `${oneLine.slice(0, 38)}…` : oneLine;
}

function looksLikeIncompleteText(value: string) {
  const text = value.trim();
  if (!text) return false;
  if ((text.match(/```/g) || []).length % 2 === 1) return true;
  return /(?:^|\s)[\p{Script=Arabic}]$/u.test(text);
}

export default function Home() {
  const [lang, setLang] = useState<Language>("ar");
  const [theme, setTheme] = useState<Theme>("dark");
  const [chatMode, setChatMode] = useState<ChatMode>("fast");
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [conversationSearch, setConversationSearch] = useState("");
  const [conversationMenu, setConversationMenu] = useState<string | null>(null);
  const [conversationAction, setConversationAction] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(5);
  const [user, setUser] = useState<User | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [authView, setAuthView] = useState<AuthView>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [toast, setToast] = useState("");
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminStats, setAdminStats] = useState<AdminStats | null>(null);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [adminFilter, setAdminFilter] = useState<AccountStatus>("pending");
  const [adminSearch, setAdminSearch] = useState("");
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState("");
  const [adminAction, setAdminAction] = useState<string | null>(null);
  const [passwordPanelOpen, setPasswordPanelOpen] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordNotice, setPasswordNotice] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const conversationRequestRef = useRef(0);
  const autoScrollRef = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const ar = lang === "ar";
  const tr = useCallback((arabic: string, english: string) => (ar ? arabic : english), [ar]);
  const selectedMode = CHAT_MODES.find((item) => item.id === chatMode) || CHAT_MODES[0];

  const request = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const response = await fetch(`${API_BASE}${path}`, {
        ...init,
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          ...(init.headers || {}),
        },
      });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) throw new ApiError(response.status, data);
      return data;
    },
    [],
  );

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        // Remove tokens created by pre-cookie versions of SERA.
        localStorage.removeItem("sera_auth_token");
        const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
        const storedTheme = prefs.theme === "light" ? "light" : "dark";
        const storedLang = prefs.lang === "en" ? "en" : "ar";
        const storedMode: ChatMode = prefs.mode === "think" || prefs.mode === "code" ? prefs.mode : "fast";
        setTheme(storedTheme);
        setLang(storedLang);
        setChatMode(storedMode);
        const savedLimit = JSON.parse(localStorage.getItem("sera_guest_limit") || "null");
        if (savedLimit?.date === new Date().toISOString().slice(0, 10)) {
          setRemaining(Number(savedLimit.remaining ?? 5));
        }
      } catch {
        // Local preferences are optional.
      }
      setReady(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    document.documentElement.dir = ar ? "rtl" : "ltr";
    localStorage.setItem(PREFS_KEY, JSON.stringify({ theme, lang, mode: chatMode }));
  }, [ar, chatMode, lang, ready, theme]);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    request("/me")
      .then(async (me) => {
        if (!live) return;
        setUser(me.user as User);
        try {
          const history = await request("/conversations");
          if (live) setConversations((history.conversations as Conversation[]) || []);
        } catch {
          if (live) setConversations([]);
        }
      })
      .catch((error) => {
        if (!live) return;
        // A 401 is the expected startup state for a guest.
        if (!(error instanceof ApiError) || error.status !== 401) {
          console.warn("Session restore failed");
        }
        setUser(null);
        setConversations([]);
      })
      .finally(() => live && setSessionLoading(false));
    return () => {
      live = false;
    };
  }, [ready, request]);

  useEffect(() => {
    if (!autoScrollRef.current) return;
    endRef.current?.scrollIntoView({ behavior: busy ? "auto" : "smooth", block: "end" });
  }, [busy, messages]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visibleConversations = useMemo(() => {
    const query = conversationSearch.trim().toLocaleLowerCase();
    return query
      ? conversations.filter((conversation) => conversation.title.toLocaleLowerCase().includes(query))
      : conversations;
  }, [conversationSearch, conversations]);

  const visibleAdminUsers = useMemo(() => {
    const query = adminSearch.trim().toLocaleLowerCase();
    return adminUsers.filter((account) => {
      if (account.status !== adminFilter) return false;
      return !query || account.name.toLocaleLowerCase().includes(query) || account.email.toLocaleLowerCase().includes(query);
    });
  }, [adminFilter, adminSearch, adminUsers]);

  const loadAdmin = useCallback(async () => {
    setAdminLoading(true);
    setAdminError("");
    try {
      const [statsData, usersData] = await Promise.all([
        request("/admin/stats"),
        request("/admin/users?limit=100"),
      ]);
      setAdminStats(statsData as unknown as AdminStats);
      setAdminUsers((usersData.users as AdminUser[]) || []);
    } catch {
      setAdminError(tr("تعذّر تحميل لوحة الإدارة. حاول مرة أخرى.", "Could not load the admin dashboard. Please try again."));
    } finally {
      setAdminLoading(false);
    }
  }, [request, tr]);

  function openAdmin() {
    setAdminOpen(true);
    void loadAdmin();
  }

  async function changeAccountStatus(account: AdminUser, status: AccountStatus) {
    const verb = status === "approved" ? tr("قبول", "approve") : status === "blocked" ? tr("حظر", "block") : tr("إعادة للمراجعة", "move back to pending");
    if (!window.confirm(tr(`هل تريد ${verb} حساب ${account.name}؟`, `Are you sure you want to ${verb} ${account.name}'s account?`))) return;
    setAdminAction(account.id);
    setAdminError("");
    try {
      await request(`/admin/users/${account.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      setAdminUsers((current) => current.map((item) => item.id === account.id ? { ...item, status } : item));
      setAdminStats((current) => {
        if (!current) return current;
        return {
          ...current,
          users: {
            ...current.users,
            [account.status]: Math.max(0, Number(current.users[account.status] || 0) - 1),
            [status]: Number(current.users[status] || 0) + 1,
          },
        };
      });
      setToast(status === "approved" ? tr("تم قبول المستخدم", "User approved") : status === "blocked" ? tr("تم حظر المستخدم", "User blocked") : tr("أُعيد الحساب للمراجعة", "Account moved to pending"));
    } catch {
      setAdminError(tr("لم يكتمل الإجراء. أعد المحاولة.", "The action could not be completed. Try again."));
    } finally {
      setAdminAction(null);
    }
  }

  async function deleteAccount(account: AdminUser) {
    if (!window.confirm(tr(`حذف حساب ${account.name} نهائيًا مع محادثاته؟ لا يمكن التراجع.`, `Permanently delete ${account.name}'s account and conversations? This cannot be undone.`))) return;
    setAdminAction(account.id);
    setAdminError("");
    try {
      await request(`/admin/users/${account.id}`, { method: "DELETE" });
      setAdminUsers((current) => current.filter((item) => item.id !== account.id));
      setAdminStats((current) => current ? {
        ...current,
        users: {
          ...current.users,
          total: Math.max(0, Number(current.users.total || 0) - 1),
          [account.status]: Math.max(0, Number(current.users[account.status] || 0) - 1),
        },
      } : current);
      setToast(tr("تم حذف الحساب", "Account deleted"));
    } catch {
      setAdminError(tr("تعذّر حذف الحساب. أعد المحاولة.", "Could not delete the account. Try again."));
    } finally {
      setAdminAction(null);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const currentPassword = String(data.get("currentPassword") || "");
    const newPassword = String(data.get("newPassword") || "");
    const confirmPassword = String(data.get("confirmPassword") || "");
    setPasswordError("");
    setPasswordNotice("");
    if (newPassword !== confirmPassword) {
      setPasswordError(tr("كلمتا المرور الجديدتان غير متطابقتين.", "The new passwords do not match."));
      return;
    }
    setPasswordBusy(true);
    try {
      await request("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      form.reset();
      setPasswordNotice(tr("تم تحديث كلمة المرور بنجاح.", "Your password was updated successfully."));
    } catch (error) {
      setPasswordError(error instanceof ApiError && error.status === 401
        ? tr("كلمة المرور الحالية غير صحيحة.", "Your current password is incorrect.")
        : tr("تعذّر تحديث كلمة المرور. حاول مرة أخرى.", "Could not update your password. Try again."));
    } finally {
      setPasswordBusy(false);
    }
  }

  function updateRemaining(value: number) {
    setRemaining(value);
    localStorage.setItem(
      "sera_guest_limit",
      JSON.stringify({ date: new Date().toISOString().slice(0, 10), remaining: value }),
    );
  }

  function cancelGeneration() {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages((current) => current.flatMap((message) => {
      if (message.state !== "streaming") return [message];
      return message.content ? [{ ...message, state: "stopped" as const }] : [];
    }));
    setBusy(false);
  }

  function handleConversationScroll() {
    const container = conversationRef.current;
    if (!container) return;
    const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;
    autoScrollRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom && messages.length > 0);
  }

  function jumpToLatest() {
    autoScrollRef.current = true;
    setShowJumpToLatest(false);
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }

  function newChat() {
    cancelGeneration();
    conversationRequestRef.current += 1;
    setMessages([]);
    setActiveConversation(null);
    setConversationMenu(null);
    setModeMenuOpen(false);
    setLoadingConversation(false);
    autoScrollRef.current = true;
    setShowJumpToLatest(false);
    setSidebarOpen(false);
    window.setTimeout(() => textareaRef.current?.focus(), 80);
  }

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        newChat();
      }
      if (event.key === "Escape") {
        setModeMenuOpen(false);
        setConversationMenu(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function openConversation(conversation: Conversation) {
    cancelGeneration();
    const requestId = ++conversationRequestRef.current;
    setConversationMenu(null);
    setModeMenuOpen(false);
    setSidebarOpen(false);
    if (conversation.id.startsWith("local-")) {
      if (conversation.id !== activeConversation) {
        setToast(tr("هذه المحادثة لم تُحفظ بعد", "This conversation has not been saved yet"));
      }
      return;
    }
    autoScrollRef.current = true;
    setShowJumpToLatest(false);
    setActiveConversation(conversation.id);
    setLoadingConversation(true);
    try {
      const data = await request(`/conversations/${conversation.id}`);
      if (requestId !== conversationRequestRef.current) return;
      const items = ((data.messages as Array<{ id?: string; role: string; content: string }>) || []).map(
        (message) => ({
          id: message.id || id(),
          role: message.role === "user" ? "user" : "assistant",
          content: message.content,
          state: "complete",
        }) as Message,
      );
      const lastAssistantIndex = items.findLastIndex((message) => message.role === "assistant");
      if (lastAssistantIndex >= 0 && looksLikeIncompleteText(items[lastAssistantIndex].content)) {
        items[lastAssistantIndex] = { ...items[lastAssistantIndex], state: "incomplete" };
      }
      setMessages(items);
    } catch {
      if (requestId !== conversationRequestRef.current) return;
      setMessages([]);
      setToast(tr("تعذّر تحميل هذه المحادثة الآن", "Could not load this conversation"));
    } finally {
      if (requestId === conversationRequestRef.current) setLoadingConversation(false);
    }
  }

  async function renameConversation(conversation: Conversation) {
    const proposed = window.prompt(
      tr("اكتب الاسم الجديد للمحادثة", "Rename conversation"),
      conversation.title,
    );
    if (proposed === null) return;
    const title = proposed.trim().replace(/\s+/g, " ").slice(0, 100);
    if (!title) {
      setToast(tr("اسم المحادثة لا يمكن يكون فارغًا", "Conversation name cannot be empty"));
      return;
    }

    setConversationAction(conversation.id);
    try {
      if (!conversation.id.startsWith("local-")) {
        await request(`/conversations/${conversation.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title }),
        });
      }
      setConversations((current) => current.map((item) =>
        item.id === conversation.id ? { ...item, title } : item,
      ));
      setToast(tr("تم تغيير اسم المحادثة", "Conversation renamed"));
    } catch {
      setToast(tr("تعذّر تغيير اسم المحادثة", "Could not rename the conversation"));
    } finally {
      setConversationAction(null);
      setConversationMenu(null);
    }
  }

  async function deleteConversation(conversation: Conversation) {
    if (!window.confirm(tr("حذف هذه المحادثة نهائيًا؟", "Permanently delete this conversation?"))) return;
    setConversationAction(conversation.id);
    try {
      if (!conversation.id.startsWith("local-")) {
        await request(`/conversations/${conversation.id}`, { method: "DELETE" });
      }
      setConversations((current) => current.filter((item) => item.id !== conversation.id));
      if (activeConversation === conversation.id) newChat();
      setToast(tr("تم حذف المحادثة", "Conversation deleted"));
    } catch {
      setToast(tr("تعذّر حذف المحادثة", "Could not delete the conversation"));
    } finally {
      setConversationAction(null);
      setConversationMenu(null);
    }
  }

  async function revealAssistant(text: string, messageId: string, signal: AbortSignal, runId: number) {
    const parts = text.split(/(\s+)/);
    let rendered = "";
    for (let index = 0; index < parts.length; index += 4) {
      if (signal.aborted || generationRef.current !== runId) break;
      rendered += parts.slice(index, index + 4).join("");
      const snapshot = rendered;
      if (generationRef.current === runId) setMessages((current) =>
        current.map((message) =>
          message.id === messageId ? { ...message, content: snapshot } : message,
        ),
      );
      await new Promise((resolve) => window.setTimeout(resolve, 16));
    }
    if (generationRef.current === runId) setMessages((current) =>
      current.map((message) =>
        message.id === messageId ? { ...message, content: signal.aborted ? rendered : text } : message,
      ),
    );
  }

  async function streamAssistant(
    body: { message: string; conversation_id: string | null; history: Array<{ role: Message["role"]; content: string }>; regenerate: boolean; mode: ChatMode },
    messageId: string,
    signal: AbortSignal,
    runId: number,
  ): Promise<ChatStreamResult> {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/chat/stream`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new StreamUnavailableError("The streaming endpoint could not be reached");
    }

    if ([404, 405, 406, 501].includes(response.status)) {
      throw new StreamUnavailableError(`Streaming is unavailable (${response.status})`);
    }
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiError(response.status, data);
    }
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
      throw new StreamUnavailableError("The response is not an event stream");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const result: ChatStreamResult = {};
    let buffer = "";
    let receivedDelta = false;
    let receivedDone = false;
    let queuedDelta = "";
    let animationFrame: number | null = null;

    const flushDelta = () => {
      animationFrame = null;
      if (!queuedDelta || generationRef.current !== runId) {
        queuedDelta = "";
        return;
      }
      const chunk = queuedDelta;
      queuedDelta = "";
      setMessages((current) => current.map((message) => message.id === messageId
        ? { ...message, content: `${message.content}${chunk}`, state: "streaming" }
        : message));
    };

    const queueDelta = (delta: string) => {
      queuedDelta += delta;
      if (animationFrame === null) animationFrame = window.requestAnimationFrame(flushDelta);
    };

    const mergeMeta = (value: Record<string, unknown>) => {
      const conversationId = value.conversation_id ?? value.conversationId;
      if (typeof conversationId === "string" && conversationId) result.conversationId = conversationId;
      if (value.remaining !== undefined && Number.isFinite(Number(value.remaining))) result.remaining = Number(value.remaining);
      if (typeof value.incomplete === "boolean") result.incomplete = value.incomplete;
      const finishReason = value.finish_reason ?? value.finishReason;
      if (typeof finishReason === "string" && finishReason) result.finishReason = finishReason;
    };

    const dispatch = (block: string) => {
      const lines = block.replace(/\r\n/g, "\n").split("\n");
      let eventName = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") eventName = value;
        if (field === "data") dataLines.push(value);
      }
      if (!dataLines.length) return;
      const raw = dataLines.join("\n");
      if (raw === "[DONE]") {
        receivedDone = true;
        setMessages((current) => current.map((message) => message.id === messageId
          ? { ...message, state: result.incomplete ? "incomplete" : "complete" }
          : message));
        return;
      }
      let payload: unknown = raw;
      try {
        payload = JSON.parse(raw);
      } catch {
        // Plain-text deltas are valid SSE payloads too.
      }
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const kind = eventName === "message" && typeof record.type === "string" ? record.type : eventName;

      if (kind === "meta") {
        mergeMeta(record);
        return;
      }
      if (kind === "done") {
        mergeMeta(record);
        receivedDone = true;
        if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
        flushDelta();
        const finalText = record.reply ?? record.content;
        if (!receivedDelta && typeof finalText === "string" && finalText && generationRef.current === runId) {
          receivedDelta = true;
          setMessages((current) => current.map((message) => message.id === messageId ? { ...message, content: finalText } : message));
        }
        setMessages((current) => current.map((message) => message.id === messageId
          ? { ...message, state: result.incomplete ? "incomplete" : "complete" }
          : message));
        return;
      }
      if (kind === "error") {
        mergeMeta(record);
        throw new ApiError(Number(record.status || 500), record);
      }

      const delta = typeof payload === "string"
        ? payload
        : String(record.delta ?? record.text ?? record.content ?? "");
      if (!delta) return;
      receivedDelta = true;
      queueDelta(delta);
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let separator = buffer.match(/\r?\n\r?\n/);
        while (separator?.index !== undefined) {
          const index = separator.index;
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + separator[0].length);
          dispatch(block);
          separator = buffer.match(/\r?\n\r?\n/);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) dispatch(buffer);
    } finally {
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      flushDelta();
    }
    if (!receivedDone) throw new StreamIncompleteError("The stream ended before the done event");
    setMessages((current) => current.map((message) => message.id === messageId
      ? { ...message, state: result.incomplete ? "incomplete" : "complete" }
      : message));
    return result;
  }

  async function runPrompt(prompt: string, baseMessages?: Message[], repeat = false) {
    const clean = prompt.trim();
    if (!clean || busy) return;
    if (!user && remaining <= 0) {
      setToast(tr("انتهت رسائل التجربة اليوم — سجّل الدخول للمتابعة", "Today’s guest messages are finished — sign in to continue"));
      setAuthView("login");
      return;
    }

    const runId = ++generationRef.current;
    autoScrollRef.current = true;
    setShowJumpToLatest(false);

    const currentMessages = baseMessages ?? messages;
    const userMessage: Message = { id: id(), role: "user", content: clean, state: "complete" };
    const nextMessages = repeat ? currentMessages : [...currentMessages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setModeMenuOpen(false);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    });
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let pendingConversationId = activeConversation?.startsWith("local-")
      ? activeConversation
      : null;

    if (!activeConversation) {
      const localConversation = { id: `local-${id()}`, title: cleanTitle(clean), updated_at: new Date().toISOString() };
      pendingConversationId = localConversation.id;
      setActiveConversation(localConversation.id);
      setConversations((current) => [localConversation, ...current]);
    }

    const assistantId = id();
    setMessages((current) => [...current, { id: assistantId, role: "assistant", content: "", state: "streaming" }]);
    const historyMessages = repeat && currentMessages.at(-1)?.role === "user"
      ? currentMessages.slice(0, -1)
      : currentMessages;
    const chatBody = {
      message: clean,
      conversation_id: activeConversation && !activeConversation.startsWith("local-") ? activeConversation : null,
      history: historyMessages.slice(-12).map(({ role, content }) => ({ role, content })),
      regenerate: repeat,
      mode: chatMode,
    };

    try {
      let result: ChatStreamResult;
      try {
        result = await streamAssistant(chatBody, assistantId, controller.signal, runId);
      } catch (error) {
        if (!(error instanceof StreamUnavailableError)) throw error;
        const data = await request("/chat", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify(chatBody),
        });
        if (generationRef.current !== runId) return;
        if (typeof data.remaining === "number") updateRemaining(data.remaining);
        await revealAssistant(String(data.reply || ""), assistantId, controller.signal, runId);
        result = {
          conversationId: typeof data.conversation_id === "string" ? data.conversation_id : undefined,
          remaining: typeof data.remaining === "number" ? data.remaining : undefined,
          incomplete: data.incomplete === true,
          finishReason: typeof data.finishReason === "string" ? data.finishReason : undefined,
        };
      }
      if (generationRef.current !== runId) return;
      setMessages((current) => current.map((message) => message.id === assistantId
        ? { ...message, state: result.incomplete ? "incomplete" : "complete" }
        : message));
      if (typeof result.remaining === "number") updateRemaining(result.remaining);
      if (result.conversationId && result.conversationId !== activeConversation) {
        const serverConversationId = result.conversationId;
        setActiveConversation(serverConversationId);
        setConversations((current) =>
          current.map((conversation) =>
            pendingConversationId && conversation.id === pendingConversationId
              ? { ...conversation, id: serverConversationId }
              : conversation,
          ),
        );
      }
    } catch (error) {
      if (generationRef.current !== runId) return;
      if (error instanceof DOMException && error.name === "AbortError") {
        setMessages((current) => current.flatMap((message) => {
          if (message.id !== assistantId) return [message];
          return message.content ? [{ ...message, state: "stopped" as const }] : [];
        }));
        return;
      }
      if (error instanceof ApiError && typeof error.data.remaining === "number") {
        updateRemaining(error.data.remaining);
      }
      if (error instanceof ApiError && error.status === 429) {
        updateRemaining(0);
        setToast(tr("وصلت للحد اليومي للتجربة", "You reached today’s guest limit"));
        setAuthView("login");
        setMessages((current) => current.map((message) => message.id === assistantId ? {
          ...message,
          content: message.content || tr("وصلت للحد المتاح حاليًا. جرّب لاحقًا.", "You reached the current limit. Please try again later."),
          state: "error",
        } : message));
      } else if (error instanceof StreamIncompleteError || (error instanceof ApiError && error.data.code === "STREAM_INCOMPLETE")) {
        setToast(tr("انقطع الرد قبل ما يكتمل. أعد المحاولة.", "The response was interrupted. Please try again."));
        setMessages((current) => current.map((message) => message.id === assistantId ? {
          ...message,
          content: message.content || tr(
            "انقطع الرد قبل ما يكتمل. أعد المحاولة.",
            "The response stopped before it finished. Please try again.",
          ),
          state: "error",
        } : message));
      } else {
        setMessages((current) => current.map((message) => message.id === assistantId ? {
          ...message,
          content: message.content || tr(
            "واجهت مشكلة في الاتصال. جرّب مرة ثانية بعد لحظات.",
            "I hit a connection issue. Please try again in a moment.",
          ),
          state: "error",
        } : message));
      }
    } finally {
      if (generationRef.current === runId) {
        setBusy(false);
        if (abortRef.current === controller) abortRef.current = null;
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void runPrompt(input);
  }

  function handleComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  async function regenerate() {
    if (busy) return;
    const lastUserIndex = messages.map((message) => message.role).lastIndexOf("user");
    if (lastUserIndex < 0) return;
    const base = messages.slice(0, lastUserIndex + 1);
    const prompt = base[lastUserIndex].content;
    setMessages(base);
    await runPrompt(prompt, base, true);
  }

  async function continueResponse() {
    if (busy || messages.at(-1)?.state !== "incomplete") return;
    await runPrompt(tr(
      "كمّل الرد السابق من نفس النقطة مباشرة، وأكمل الجملة الناقصة بدون تكرار ما سبق.",
      "Continue the previous response exactly where it stopped. Finish the incomplete sentence without repeating earlier content.",
    ));
  }

  function speakMessage(content: string) {
    if (!("speechSynthesis" in window)) {
      setToast(tr("القراءة الصوتية غير متاحة في هذا المتصفح", "Read aloud is unavailable in this browser"));
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      content.replace(/```[\s\S]*?```/g, " ").replace(/[`*_>#|~-]/g, " ").replace(/\s+/g, " ").trim(),
    );
    utterance.lang = ar ? "ar-SA" : "en-US";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
    setToast(tr("بدأت القراءة", "Reading aloud"));
  }

  async function weather() {
    if (busy) return;
    const runId = ++generationRef.current;
    const question = tr("كيف أجواء الرياض الآن؟", "What is Riyadh weather like now?");
    setMessages((current) => [...current, { id: id(), role: "user", content: question }]);
    setBusy(true);
    try {
      const response = await fetch(
        "https://api.open-meteo.com/v1/forecast?latitude=24.7136&longitude=46.6753&current=temperature_2m,apparent_temperature,wind_speed_10m&timezone=Asia%2FRiyadh",
      );
      if (!response.ok) throw new Error();
      const data = (await response.json()) as {
        current: { temperature_2m: number; apparent_temperature: number; wind_speed_10m: number };
      };
      const current = data.current;
      const answer = tr(
        `الرياض الآن ${Math.round(current.temperature_2m)}°، والمحسوسة ${Math.round(current.apparent_temperature)}°، وسرعة الرياح ${Math.round(current.wind_speed_10m)} كم/س.`,
        `Riyadh is ${Math.round(current.temperature_2m)}°C now, feels like ${Math.round(current.apparent_temperature)}°C, with ${Math.round(current.wind_speed_10m)} km/h winds.`,
      );
      if (runId !== generationRef.current) return;
      setMessages((items) => [...items, { id: id(), role: "assistant", content: answer }]);
    } catch {
      if (runId !== generationRef.current) return;
      setMessages((items) => [
        ...items,
        { id: id(), role: "assistant", content: tr("تعذّر جلب الطقس الآن.", "Weather is unavailable right now."), state: "error" },
      ]);
    } finally {
      if (runId === generationRef.current) setBusy(false);
    }
  }

  async function attachTextFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 120_000 || !/\.(txt|md|csv|json)$/i.test(file.name)) {
      setToast(tr("حاليًا ندعم الملفات النصية الصغيرة فقط", "Small text files are supported for now"));
      return;
    }
    const text = await file.text();
    setInput((current) => {
      const next = `${current}${current ? "\n\n" : ""}${tr("حلّل الملف", "Analyze file")} «${file.name}»:\n${text.slice(0, 1400)}`;
      if (next.length > 6000) setToast(tr("تم اقتطاع النص ليتناسب مع الحد", "Text was trimmed to fit the limit"));
      return next.slice(0, 6000);
    });
    textareaRef.current?.focus();
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    setAuthBusy(true);
    const form = new FormData(event.currentTarget);
    const body = {
      name: String(form.get("name") || ""),
      email: String(form.get("email") || ""),
      password: String(form.get("password") || ""),
    };
    try {
      if (authView === "register") {
        await request("/auth/register", { method: "POST", body: JSON.stringify(body) });
        setAuthNotice(tr("وصل طلبك. سنخبرك بعد الموافقة على الحساب.", "Request received. You can sign in after approval."));
      } else {
        const data = await request("/auth/login", { method: "POST", body: JSON.stringify(body) });
        setUser(data.user as User);
        setAuthView(null);
        setToast(tr("أهلًا بعودتك", "Welcome back"));
        try {
          const history = await request("/conversations");
          setConversations((history.conversations as Conversation[]) || []);
        } catch {
          setConversations([]);
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.data.code === "ACCOUNT_PENDING") {
        setAuthError(tr("حسابك بانتظار الموافقة", "Your account is awaiting approval"));
      } else if (error instanceof ApiError && error.data.code === "ACCOUNT_BLOCKED") {
        setAuthError(tr("هذا الحساب موقوف", "This account is blocked"));
      } else if (error instanceof ApiError && error.status === 409) {
        setAuthError(tr("البريد مسجّل مسبقًا", "This email is already registered"));
      } else {
        setAuthError(tr("تحقق من البيانات وحاول مرة أخرى", "Check your details and try again"));
      }
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    try {
      await request("/auth/logout", { method: "POST" });
    } catch {
      // Local sign-out must still succeed if the network is unavailable.
    }
    setUser(null);
    setConversations([]);
    newChat();
    setToast(tr("تم تسجيل الخروج", "Signed out"));
  }

  return (
    <main className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`} dir={ar ? "rtl" : "ltr"}>
      <div className={`mobile-scrim ${sidebarOpen ? "visible" : ""}`} onClick={() => setSidebarOpen(false)} />

      <aside className={`sidebar ${sidebarOpen ? "mobile-open" : ""}`}>
        <div className="sidebar-top">
          <div className="brand-lockup" aria-label={`${PRODUCT.name} AI`}>
            <span className="brand-mark"><i />{PRODUCT.mark}</span>
            <span className="brand-name"><b>{ar ? PRODUCT.nameAr : PRODUCT.name}</b><small>AI workspace</small></span>
          </div>
          <button className="icon-button sidebar-toggle" onClick={() => setSidebarCollapsed((value) => !value)} aria-label={tr("طي القائمة", "Collapse sidebar")}><PanelLeftClose size={17} aria-hidden="true" /></button>
          <button className="icon-button mobile-close" onClick={() => setSidebarOpen(false)} aria-label={tr("إغلاق", "Close")}><X size={18} aria-hidden="true" /></button>
        </div>

        <button className="new-chat" onClick={newChat}><span><Plus size={17} aria-hidden="true" /></span><b>{tr("محادثة جديدة", "New chat")}</b><kbd>Ctrl K</kbd></button>

        <div className="history-search">
          <span><Search size={15} aria-hidden="true" /></span>
          <input value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)} placeholder={tr("ابحث في محادثاتك", "Search conversations")} aria-label={tr("بحث", "Search")} />
        </div>

        <div className="history" aria-label={tr("المحادثات", "Conversations")}>
          <p className="section-label">{tr("الأخيرة", "RECENT")}</p>
          {sessionLoading ? (
            <div className="history-skeleton"><i /><i /><i /></div>
          ) : visibleConversations.length ? (
            visibleConversations.map((conversation) => (
              <div key={conversation.id} className={`history-item ${activeConversation === conversation.id ? "selected" : ""}`}>
                <button className="history-open" onClick={() => void openConversation(conversation)}>
                  <span><MessageSquare size={14} aria-hidden="true" /></span><b>{conversation.title}</b>
                </button>
                <button
                  className="history-more"
                  disabled={conversationAction === conversation.id}
                  aria-expanded={conversationMenu === conversation.id}
                  aria-label={tr("خيارات المحادثة", "Conversation options")}
                  onClick={(event) => {
                    event.stopPropagation();
                    setConversationMenu((current) => current === conversation.id ? null : conversation.id);
                  }}
                >{conversationAction === conversation.id ? "…" : <MoreHorizontal size={16} aria-hidden="true" />}</button>
                {conversationMenu === conversation.id && (
                  <div className="conversation-menu">
                    <button onClick={() => void renameConversation(conversation)}><span><Pencil size={14} aria-hidden="true" /></span>{tr("إعادة التسمية", "Rename")}</button>
                    <button className="danger" onClick={() => void deleteConversation(conversation)}><span><Trash2 size={14} aria-hidden="true" /></span>{tr("حذف", "Delete")}</button>
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="empty-history"><span>✦</span><p>{user ? tr("ابدأ أول فكرة", "Start your first idea") : tr("سجّل الدخول لحفظ محادثاتك", "Sign in to save conversations")}</p></div>
          )}
        </div>

        <div className="sidebar-footer">
          {user?.role === "admin" && (
            <button className="utility-row admin-entry" onClick={() => { setSidebarOpen(false); openAdmin(); }}>
              <span><Shield size={15} aria-hidden="true" /></span><b>{tr("لوحة الإدارة", "Admin dashboard")}</b><small>{Number(adminStats?.users.pending || 0) || "ADMIN"}</small>
            </button>
          )}
          <button className="utility-row" onClick={() => fileRef.current?.click()}><span><FileText size={15} aria-hidden="true" /></span><b>{tr("إضافة ملف نصي", "Add text file")}</b><small>TXT</small></button>
          <input ref={fileRef} className="sr-only" type="file" accept=".txt,.md,.csv,.json" onChange={(event) => void attachTextFile(event.target.files?.[0])} />
          {user ? (
            <div className="account-row">
              <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
              <span><b>{user.name}</b><small>{user.email}</small></span>
              <button onClick={logout} aria-label={tr("تسجيل الخروج", "Sign out")}><LogOut size={15} aria-hidden="true" /></button>
            </div>
          ) : (
            <button className="account-row guest" onClick={() => setAuthView("login")}>
              <span className="avatar">◉</span><span><b>{tr("وضع الزائر", "Guest mode")}</b><small>{tr(`${remaining} رسائل متبقية`, `${remaining} messages left`)}</small></span><i>›</i>
            </button>
          )}
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="topbar-start">
            <button className="icon-button mobile-menu" onClick={() => setSidebarOpen(true)} aria-label={tr("فتح القائمة", "Open menu")}><Menu size={19} aria-hidden="true" /></button>
            <div className="model-picker">
              <button className="model-button" onClick={() => setModeMenuOpen((value) => !value)} aria-expanded={modeMenuOpen} aria-haspopup="menu" aria-label={`${ar ? selectedMode.ar : selectedMode.en} — ${PRODUCT.model}`}>
                <ModeIcon mode={chatMode} />
                <span>{ar ? selectedMode.ar : selectedMode.en}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {modeMenuOpen && (
                <div className="model-menu" role="menu" aria-label={tr("اختر وضع المساعد", "Choose assistant mode")}>
                  <header><b>{tr("طريقة الإجابة", "Response mode")}</b><small>{PRODUCT.model}</small></header>
                  {CHAT_MODES.map((mode) => (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={chatMode === mode.id}
                      className={chatMode === mode.id ? "active" : ""}
                      key={mode.id}
                      onClick={() => { setChatMode(mode.id); setModeMenuOpen(false); textareaRef.current?.focus(); }}
                    >
                      <span><ModeIcon mode={mode.id} size={17} /></span>
                      <span><b>{ar ? mode.ar : mode.en}</b><small>{ar ? mode.descriptionAr : mode.descriptionEn}</small></span>
                      <i />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="live-status"><i />{tr("متصل", "Online")}</span>
          </div>
          <div className="topbar-actions">
            {user?.role === "admin" && <button className="admin-top-button" onClick={openAdmin}><span>⌘</span><b>{tr("الإدارة", "Admin")}</b>{Number(adminStats?.users.pending || 0) > 0 && <i>{Number(adminStats?.users.pending || 0)}</i>}</button>}
            {!user && !sessionLoading && <button className="signin-button" onClick={() => setAuthView("login")}>{tr("تسجيل الدخول", "Sign in")}</button>}
            <button className="icon-button" onClick={() => setLang(ar ? "en" : "ar")} aria-label={tr("English", "العربية")}>{ar ? "EN" : "ع"}</button>
            <button className="icon-button theme-toggle" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={tr("تغيير المظهر", "Toggle theme")}><span>{theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}</span></button>
          </div>
        </header>

        <div ref={conversationRef} className="conversation" aria-live="polite" onScroll={handleConversationScroll}>
          {loadingConversation ? (
            <div className="conversation-loader"><i /><p>{tr("نسترجع المحادثة…", "Loading conversation…")}</p></div>
          ) : messages.length === 0 ? (
            <section className="welcome">
              <div className="ambient-orb"><span>{PRODUCT.mark}</span><i /><i /></div>
              <p className="eyebrow"><span><Sparkles size={13} aria-hidden="true" /></span>{tr("فكّر، اكتب، وأنجز", "THINK, CREATE, MOVE")}</p>
              <h1>{tr("وش نقدر ننجز اليوم؟", "What should we make today?")}</h1>
              <p className="welcome-copy">{tr("مساحة ذكية تساعدك تحوّل الفكرة إلى نتيجة — بسرعة، وضوح، وبأسلوبك.", "A focused AI space that turns ideas into clear, useful results — in your own style.")}</p>
              <div className="prompt-grid">
                <button onClick={() => { setChatMode("think"); setInput(tr("رتّب لي أفكاري عن ", "Help me organize my thoughts about ")); }}><span className="prompt-icon violet"><BrainCircuit size={17} aria-hidden="true" /></span><b>{tr("رتّب أفكاري", "Organize ideas")}</b><small>{tr("حوّل الفوضى لخطة واضحة", "Turn a rough idea into a plan")}</small><i><ArrowUpRight size={14} aria-hidden="true" /></i></button>
                <button onClick={() => { setChatMode("code"); setInput(tr("ابنِ لي واشرح الكود المطلوب لـ ", "Build and explain the code for ")); }}><span className="prompt-icon blue"><Code2 size={17} aria-hidden="true" /></span><b>{tr("برمج وحل", "Build with code")}</b><small>{tr("اكتب، راجع، وصحح الكود", "Write, review, and debug")}</small><i><ArrowUpRight size={14} aria-hidden="true" /></i></button>
                <button onClick={() => { setChatMode("fast"); setInput(tr("اشرح لي ببساطة: ", "Explain this simply: ")); }}><span className="prompt-icon amber"><Sparkles size={17} aria-hidden="true" /></span><b>{tr("اشرح ببساطة", "Explain simply")}</b><small>{tr("فهم أسرع بدون تعقيد", "Learn without the jargon")}</small><i><ArrowUpRight size={14} aria-hidden="true" /></i></button>
                <button onClick={() => void weather()}><span className="prompt-icon cyan"><Sun size={17} aria-hidden="true" /></span><b>{tr("طقس الرياض", "Riyadh weather")}</b><small>{tr("معلومة مباشرة الآن", "Live conditions right now")}</small><i><ArrowUpRight size={14} aria-hidden="true" /></i></button>
              </div>
            </section>
          ) : (
            <div className="message-list">
              {messages.map((message, index) => (
                <article key={message.id} className={`message ${message.role} ${message.state || "complete"}`}>
                  {message.role === "assistant" && <span className="message-avatar">{PRODUCT.mark}</span>}
                  <div className="message-content">
                    <div className="message-meta">
                      <b>{message.role === "assistant" ? (ar ? PRODUCT.nameAr : PRODUCT.name) : tr("أنت", "You")}</b>
                      {message.state === "streaming" && <small>{tr("يكتب…", "Writing…")}</small>}
                      {message.state === "incomplete" && <small>{tr("رد غير مكتمل", "Incomplete response")}</small>}
                      {message.state === "stopped" && <small>{tr("تم الإيقاف", "Stopped")}</small>}
                      {message.state === "error" && <small>{tr("تعذّر الاتصال", "Connection issue")}</small>}
                    </div>
                    {message.content ? (
                      message.role === "assistant"
                        ? <AssistantMarkdown content={message.content} copyLabel={tr("نسخ الكود", "Copy code")} copiedLabel={tr("تم النسخ", "Copied")} />
                        : <p dir="auto">{message.content}</p>
                    ) : <p><span className="typing"><i /><i /><i /></span></p>}
                    {message.state === "incomplete" && index === messages.length - 1 && (
                      <div className="incomplete-notice" role="status">
                        <span><AlertTriangle size={17} aria-hidden="true" /></span>
                        <p>{tr("وصل الرد للحد قبل ما يكتمل.", "The response reached its length limit before finishing.")}</p>
                        <button onClick={() => void continueResponse()} disabled={busy}>
                          {tr("كمّل الرد", "Continue response")}<ArrowDown size={15} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    {message.role === "assistant" && message.content && (
                      <div className="message-actions">
                        <button onClick={() => { void navigator.clipboard.writeText(message.content); setToast(tr("تم النسخ", "Copied")); }} aria-label={tr("نسخ", "Copy")} title={tr("نسخ", "Copy")}><Copy size={15} aria-hidden="true" /></button>
                        <button onClick={() => speakMessage(message.content)} aria-label={tr("قراءة بصوت", "Read aloud")} title={tr("قراءة بصوت", "Read aloud")}><Volume2 size={15} aria-hidden="true" /></button>
                        {index === messages.length - 1 && <button onClick={() => void regenerate()} aria-label={tr("إعادة المحاولة", "Regenerate")} title={tr("إعادة المحاولة", "Regenerate")}><RefreshCw size={15} aria-hidden="true" /></button>}
                      </div>
                    )}
                  </div>
                </article>
              ))}
              {busy && !messages.some((message) => message.role === "assistant" && message.state === "streaming") && (
                <article className="message assistant"><span className="message-avatar">{PRODUCT.mark}</span><div className="message-content"><div className="message-meta"><b>{ar ? PRODUCT.nameAr : PRODUCT.name}</b></div><p><span className="typing"><i /><i /><i /></span></p></div></article>
              )}
              <div ref={endRef} />
            </div>
          )}
        </div>

        {showJumpToLatest && (
          <button className="jump-latest" type="button" onClick={jumpToLatest}>
            <ArrowDown size={16} aria-hidden="true" />
            <span>{tr("آخر رد", "Latest")}</span>
          </button>
        )}

        <footer className="composer-wrap">
          <form className="composer" onSubmit={submit}>
            <button type="button" className="attach" onClick={() => fileRef.current?.click()} aria-label={tr("إرفاق ملف", "Attach file")} title={tr("إرفاق ملف نصي", "Attach text file")}><Paperclip size={19} aria-hidden="true" /></button>
            <textarea ref={textareaRef} value={input} onChange={(event) => { setInput(event.target.value); event.target.style.height = "auto"; event.target.style.height = `${Math.min(event.target.scrollHeight, 180)}px`; }} onKeyDown={handleComposerKey} placeholder={tr(`اسأل ${PRODUCT.nameAr} أي شيء…`, `Ask ${PRODUCT.name} anything…`)} rows={1} maxLength={6000} aria-label={tr("اكتب رسالتك", "Write a message")} />
            <div className="composer-controls">
              <span className="character-count">{input.length > 5200 ? `${input.length}/6000` : ""}</span>
              {busy ? <button type="button" className="send stop" onClick={cancelGeneration} aria-label={tr("إيقاف", "Stop")}><Square size={14} fill="currentColor" aria-hidden="true" /></button> : <button type="submit" className="send" disabled={!input.trim() || (!user && remaining <= 0)} aria-label={tr("إرسال", "Send")}><ArrowUp size={19} strokeWidth={2.4} aria-hidden="true" /></button>}
            </div>
          </form>
          <div className="composer-note"><span className="composer-mode-note"><ModeIcon mode={chatMode} size={11} />{ar ? selectedMode.ar : selectedMode.en}</span><i>•</i><span>{user ? tr("محادثاتك محفوظة بأمان", "Your chats are saved securely") : tr(`${remaining} من 5 رسائل تجريبية متبقية`, `${remaining} of 5 guest messages remaining`)}</span><i>•</i><span>{tr("تحقق من المعلومات المهمة", "Check important information")}</span></div>
        </footer>
      </section>

      {adminOpen && user?.role === "admin" && (
        <div className="modal-layer admin-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAdminOpen(false); }}>
          <section className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="admin-title">
            <header className="admin-header">
              <div>
                <p className="admin-eyebrow"><span />{tr("مساحة التحكم", "CONTROL CENTER")}</p>
                <h2 id="admin-title">{tr("لوحة إدارة سيرا", "SERA admin dashboard")}</h2>
                <p>{tr("راقب النشاط وأدر صلاحيات الوصول من مكان واحد.", "Monitor activity and manage access from one place.")}</p>
              </div>
              <div className="admin-header-actions">
                <button className={`admin-password-toggle ${passwordPanelOpen ? "active" : ""}`} onClick={() => { setPasswordPanelOpen((value) => !value); setPasswordError(""); setPasswordNotice(""); }} aria-label={tr("تغيير كلمة المرور", "Change password")}><span>◇</span><b>{tr("الأمان", "Security")}</b></button>
                <button className="admin-refresh" onClick={() => void loadAdmin()} disabled={adminLoading} aria-label={tr("تحديث", "Refresh")}>↻</button>
                <button className="modal-close admin-close" onClick={() => setAdminOpen(false)} aria-label={tr("إغلاق", "Close")}>×</button>
              </div>
            </header>

            {passwordPanelOpen && (
              <form className="admin-password-panel" onSubmit={changePassword}>
                <div><b>{tr("تغيير كلمة المرور", "Change password")}</b><small>{tr("استخدم كلمة قوية لا تستعملها في مكان آخر.", "Use a strong password you do not use elsewhere.")}</small></div>
                <label><span>{tr("الحالية", "Current")}</span><input name="currentPassword" type="password" autoComplete="current-password" minLength={8} required placeholder="••••••••" /></label>
                <label><span>{tr("الجديدة", "New")}</span><input name="newPassword" type="password" autoComplete="new-password" minLength={10} required placeholder="••••••••••" /></label>
                <label><span>{tr("تأكيد الجديدة", "Confirm")}</span><input name="confirmPassword" type="password" autoComplete="new-password" minLength={10} required placeholder="••••••••••" /></label>
                <button disabled={passwordBusy}>{passwordBusy ? <span className="admin-action-loader" /> : tr("حفظ", "Save")}</button>
                {(passwordError || passwordNotice) && <p className={passwordError ? "error" : "success"}>{passwordError || passwordNotice}</p>}
              </form>
            )}

            {adminLoading && !adminStats ? (
              <div className="admin-loading"><span className="button-loader" /><p>{tr("نجهّز أحدث البيانات…", "Loading the latest data…")}</p></div>
            ) : (
              <>
                <div className="admin-stats" aria-label={tr("إحصاءات الاستخدام", "Usage statistics")}>
                  <article><span className="stat-icon violet">◎</span><div><small>{tr("المستخدمون", "Total users")}</small><strong>{Number(adminStats?.users.total || 0).toLocaleString(ar ? "ar-SA" : "en-US")}</strong></div></article>
                  <article><span className="stat-icon amber">◷</span><div><small>{tr("بانتظار القبول", "Awaiting review")}</small><strong>{Number(adminStats?.users.pending || 0).toLocaleString(ar ? "ar-SA" : "en-US")}</strong></div></article>
                  <article><span className="stat-icon cyan">↗</span><div><small>{tr("طلبات اليوم", "Requests today")}</small><strong>{Number(adminStats?.requestsToday || 0).toLocaleString(ar ? "ar-SA" : "en-US")}</strong></div></article>
                  <article><span className="stat-icon green">●</span><div><small>{tr("نشطون اليوم", "Active today")}</small><strong>{Number(adminStats?.activeUsersToday || 0).toLocaleString(ar ? "ar-SA" : "en-US")}</strong></div></article>
                </div>

                <div className="admin-users-panel">
                  <div className="admin-users-toolbar">
                    <div>
                      <h3>{tr("إدارة المستخدمين", "User management")}</h3>
                      <p>{tr(`${Number(adminStats?.conversations || 0)} محادثة و${Number(adminStats?.messages || 0)} رسالة محفوظة`, `${Number(adminStats?.conversations || 0)} conversations and ${Number(adminStats?.messages || 0)} saved messages`)}</p>
                    </div>
                    <label className="admin-search"><span>⌕</span><input value={adminSearch} onChange={(event) => setAdminSearch(event.target.value)} placeholder={tr("ابحث بالاسم أو البريد", "Search name or email")} aria-label={tr("بحث المستخدمين", "Search users")} /></label>
                  </div>

                  <div className="admin-tabs" role="tablist" aria-label={tr("حالة الحساب", "Account status")}>
                    {(["pending", "approved", "blocked"] as AccountStatus[]).map((status) => (
                      <button key={status} role="tab" aria-selected={adminFilter === status} className={adminFilter === status ? "active" : ""} onClick={() => setAdminFilter(status)}>
                        <span className={`status-dot ${status}`} />
                        {status === "pending" ? tr("بانتظار القبول", "Pending") : status === "approved" ? tr("مقبولون", "Approved") : tr("محظورون", "Blocked")}
                        <i>{Number(adminStats?.users[status] || 0)}</i>
                      </button>
                    ))}
                  </div>

                  {adminError && <div className="admin-error" role="alert"><span>!</span><p>{adminError}</p><button onClick={() => void loadAdmin()}>{tr("إعادة المحاولة", "Retry")}</button></div>}

                  <div className="admin-user-list">
                    {visibleAdminUsers.length ? visibleAdminUsers.map((account) => {
                      const acting = adminAction === account.id;
                      return (
                        <article className="admin-user-card" key={account.id} aria-busy={acting}>
                          <span className="admin-avatar">{account.name.slice(0, 1).toUpperCase()}</span>
                          <div className="admin-user-identity">
                            <div><b>{account.name}</b>{account.role === "admin" && <em>{tr("مدير", "Admin")}</em>}</div>
                            <small>{account.email}</small>
                          </div>
                          <div className="admin-user-meta"><span>{Number(account.messages_today || 0)} {tr("رسالة اليوم", "today")}</span><small>{new Intl.DateTimeFormat(ar ? "ar-SA" : "en-US", { day: "numeric", month: "short", year: "numeric" }).format(new Date(account.created_at))}</small></div>
                          <div className="admin-user-actions">
                            {acting ? <span className="admin-action-loader" /> : (
                              <>
                                {account.status !== "approved" && <button className="approve" onClick={() => void changeAccountStatus(account, "approved")}>{tr("قبول", "Approve")}</button>}
                                {account.status === "approved" && account.id !== user.id && <button className="block" onClick={() => void changeAccountStatus(account, "blocked")}>{tr("حظر", "Block")}</button>}
                                {account.status === "blocked" && <button className="pending" onClick={() => void changeAccountStatus(account, "pending")}>{tr("للمراجعة", "Review")}</button>}
                                {account.id !== user.id && <button className="delete" onClick={() => void deleteAccount(account)} aria-label={tr(`حذف ${account.name}`, `Delete ${account.name}`)}>⌫</button>}
                              </>
                            )}
                          </div>
                        </article>
                      );
                    }) : (
                      <div className="admin-empty"><span>✓</span><h4>{tr("القائمة مرتبة", "All clear")}</h4><p>{adminSearch ? tr("لا توجد نتائج مطابقة لبحثك.", "No accounts match your search.") : tr("لا توجد حسابات بهذه الحالة حاليًا.", "There are no accounts with this status.")}</p></div>
                    )}
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {authView && (
        <div className="modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthView(null); }}>
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <button className="modal-close" onClick={() => setAuthView(null)} aria-label={tr("إغلاق", "Close")}>×</button>
            <div className="auth-brand"><span className="brand-mark"><i />{PRODUCT.mark}</span></div>
            <p className="auth-eyebrow">{authView === "login" ? tr("مرحبًا بعودتك", "WELCOME BACK") : tr("انضم للمساحة", "JOIN THE SPACE")}</p>
            <h2 id="auth-title">{authView === "login" ? tr(`ادخل إلى ${PRODUCT.nameAr}`, `Sign in to ${PRODUCT.name}`) : tr("أنشئ حسابك", "Create your account")}</h2>
            <p className="auth-copy">{authView === "login" ? tr("كمّل محادثاتك من أي جهاز.", "Continue your conversations on any device.") : tr("الحسابات الجديدة تحتاج موافقة للحفاظ على جودة التجربة.", "New accounts are reviewed to keep the experience fast and focused.")}</p>
            <form onSubmit={authenticate}>
              {authView === "register" && <label><span>{tr("الاسم", "Name")}</span><input name="name" type="text" autoComplete="name" minLength={2} required placeholder={tr("كيف نناديك؟", "Your name")} /></label>}
              <label><span>{tr("البريد الإلكتروني", "Email")}</span><input name="email" type="email" autoComplete="email" required placeholder="name@example.com" /></label>
              <label><span>{tr("كلمة المرور", "Password")}</span><input name="password" type="password" autoComplete={authView === "login" ? "current-password" : "new-password"} minLength={8} required placeholder="••••••••" /></label>
              {authError && <p className="form-message error">{authError}</p>}
              {authNotice && <p className="form-message success">{authNotice}</p>}
              <button className="auth-submit" disabled={authBusy}>{authBusy ? <span className="button-loader" /> : authView === "login" ? tr("دخول", "Sign in") : tr("إرسال طلب الانضمام", "Request access")}</button>
            </form>
            <p className="auth-switch">{authView === "login" ? tr("ما عندك حساب؟", "New here?") : tr("عندك حساب؟", "Already have an account?")} <button onClick={() => { setAuthView(authView === "login" ? "register" : "login"); setAuthError(""); setAuthNotice(""); }}>{authView === "login" ? tr("اطلب الانضمام", "Request access") : tr("سجّل الدخول", "Sign in")}</button></p>
          </section>
        </div>
      )}

      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </main>
  );
}
