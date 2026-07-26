"use client";

import { ArrowRight, Clock3 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AssistantMarkdown } from "../assistant-markdown";

type SharedMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
};

type SharedPayload = {
  conversation: { title: string };
  messages: SharedMessage[];
  expiresAt: string;
};

export function SharedConversation({ token }: { token: string }) {
  const [payload, setPayload] = useState<SharedPayload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/shared/${encodeURIComponent(token)}`, {
      credentials: "omit",
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({})) as Record<string, unknown>;
        if (!response.ok) throw new Error(String(data.error || "Share unavailable"));
        setPayload(data as unknown as SharedPayload);
      })
      .catch((reason) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError("هذا الرابط غير متاح أو انتهت صلاحيته");
      });
    return () => controller.abort();
  }, [token]);

  return (
    <main className="shared-shell" dir="rtl">
      <header className="shared-header">
        <Link href="/" className="shared-brand" aria-label="العودة إلى سيرا"><span>S</span><b>SERA</b></Link>
        <Link href="/" className="shared-home"><ArrowRight size={16} aria-hidden="true" />افتح سيرا</Link>
      </header>

      {!payload && !error && <section className="shared-state" role="status"><i className="button-loader" /><p>نحمّل المحادثة…</p></section>}
      {error && <section className="shared-state shared-error" role="alert"><h1>الرابط غير متاح</h1><p>{error}</p><Link href="/">ابدأ محادثة جديدة</Link></section>}
      {payload && (
        <section className="shared-conversation">
          <div className="shared-title">
            <p>محادثة مشتركة للقراءة فقط</p>
            <h1>{payload.conversation.title}</h1>
            <small><Clock3 size={14} aria-hidden="true" />ينتهي الرابط في {new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium" }).format(new Date(payload.expiresAt))}</small>
          </div>
          <div className="shared-messages">
            {payload.messages.map((message) => (
              <article className={`shared-message ${message.role}`} key={message.id}>
                <b>{message.role === "assistant" ? "سيرا" : "المستخدم"}</b>
                {message.role === "assistant"
                  ? <AssistantMarkdown content={message.content} copyLabel="نسخ" copiedLabel="تم النسخ" />
                  : <p dir="auto">{message.content}</p>}
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
