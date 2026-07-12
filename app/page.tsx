"use client";

import { FormEvent, useMemo, useState } from "react";

type Message = { role: "user" | "assistant"; text: string };

const copy = {
  ar: { hello: "هلا! أنا نَبض، مساعدك الذكي.", sub: "اسألني، خلّني أبحث في ملفاتك، أو أجيب لك معلومة مباشرة.", placeholder: "اكتب رسالتك...", newChat: "محادثة جديدة", files: "ملفاتي", weather: "طقس الرياض", guest: "وضع الزائر", trial: "متبقي 5 رسائل تجريبية", send: "إرسال", thinking: "لحظة أفكر...", response: "هذه نسخة أولية للواجهة. ربط نموذج الذكاء السحابي سيكون الخطوة التالية بعد إنشاء حساب الاستضافة المجاني.", temp: "درجة الحرارة الآن في الرياض" },
  en: { hello: "Hi! I’m Nabd, your AI assistant.", sub: "Ask me anything, search your files, or get live information.", placeholder: "Type your message...", newChat: "New chat", files: "My files", weather: "Riyadh weather", guest: "Guest mode", trial: "5 trial messages left", send: "Send", thinking: "Thinking...", response: "This is the first working interface. Cloud AI will be connected after the free hosting account is created.", temp: "Current temperature in Riyadh" },
};

export default function Home() {
  const [lang, setLang] = useState<"ar" | "en">("ar");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const t = copy[lang];
  const direction = lang === "ar" ? "rtl" : "ltr";
  const remaining = useMemo(() => Math.max(0, 5 - messages.filter(m => m.role === "user").length), [messages]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy || remaining === 0) return;
    setMessages(v => [...v, { role: "user", text }]);
    setInput(""); setBusy(true);
    try {
      const response = await fetch("https://our-ai-core.songokualshareef.workers.dev/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const data = await response.json();
      if (response.status === 429) {
        setMessages(v => [...v, { role: "assistant", text: lang === "ar" ? "انتهى حد الزائر اليومي. ارجع غدًا أو سجّل الدخول عند تفعيل الحسابات." : "Today's guest limit is used up. Come back tomorrow or sign in once accounts are enabled." }]);
        setBusy(false);
        return;
      }
      if (!response.ok || !data.reply) throw new Error(data.error || "AI unavailable");
      setMessages(v => [...v, { role: "assistant", text: data.reply }]);
    } catch {
      setMessages(v => [...v, { role: "assistant", text: lang === "ar" ? "تعذر الوصول إلى الذكاء الآن، حاول بعد قليل." : "AI is unavailable right now. Please try again shortly." }]);
    }
    setBusy(false);
  }

  async function getWeather() {
    if (busy || remaining === 0) return;
    const q = lang === "ar" ? "كيف طقس الرياض الآن؟" : "What is Riyadh weather now?";
    setMessages(v => [...v, { role: "user", text: q }]); setBusy(true);
    try {
      const res = await fetch("https://api.open-meteo.com/v1/forecast?latitude=24.7136&longitude=46.6753&current=temperature_2m,wind_speed_10m&timezone=Asia%2FRiyadh");
      const data = await res.json();
      const answer = lang === "ar" ? `${t.temp} ${data.current.temperature_2m}°م، وسرعة الرياح ${data.current.wind_speed_10m} كم/س.` : `${t.temp}: ${data.current.temperature_2m}°C, wind ${data.current.wind_speed_10m} km/h.`;
      setMessages(v => [...v, { role: "assistant", text: answer }]);
    } catch { setMessages(v => [...v, { role: "assistant", text: lang === "ar" ? "تعذر جلب الطقس الآن." : "Weather is unavailable right now." }]); }
    setBusy(false);
  }

  return <main dir={direction}>
    <aside>
      <div className="brand"><span className="brandMark">ن</span><strong>نَبض <small>BETA</small></strong></div>
      <button className="new" onClick={() => setMessages([])}>＋ {t.newChat}</button>
      <nav><button className="active">✦ {t.newChat}</button><button>▤ {t.files}</button><button onClick={getWeather}>☀ {t.weather}</button></nav>
      <div className="account"><span className="avatar">ز</span><div><b>{t.guest}</b><small>{remaining} / 5</small></div><span>•••</span></div>
    </aside>
    <section className="chat">
      <header><button className="mobileMenu">☰</button><div className="status"><i /> Nabd Mini</div><button className="language" onClick={() => setLang(lang === "ar" ? "en" : "ar")}>{lang === "ar" ? "English" : "العربية"}</button></header>
      <div className="conversation">
        {messages.length === 0 ? <div className="welcome"><div className="orb">ن</div><h1>{t.hello}</h1><p>{t.sub}</p><div className="suggestions"><button onClick={getWeather}>☀<b>{t.weather}</b><small>معلومات مباشرة</small></button><button><span>▤</span><b>{t.files}</b><small>PDF, Word, TXT</small></button></div></div> : <div className="messages">{messages.map((m,i)=><div key={i} className={`message ${m.role}`}><span>{m.role === "assistant" ? "ن" : "ز"}</span><p>{m.text}</p></div>)}{busy && <div className="message assistant"><span>ن</span><p>{t.thinking}</p></div>}</div>}
      </div>
      <div className="composer"><form onSubmit={submit}><textarea aria-label={t.placeholder} value={input} onChange={e=>setInput(e.target.value)} placeholder={t.placeholder} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault(); e.currentTarget.form?.requestSubmit();}}}/><button aria-label={t.send}>↑</button></form><small>{remaining} {t.trial.replace("5", "")} · قد يخطئ نَبض، تحقق من المعلومات المهمة</small></div>
    </section>
  </main>;
}
