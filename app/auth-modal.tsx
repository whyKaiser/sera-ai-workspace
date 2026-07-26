"use client";

import type { FormEvent } from "react";
import { PRODUCT, type AuthView } from "./sera-config";

type AuthModalProps = {
  view: Exclude<AuthView, null>;
  busy: boolean;
  error: string;
  notice: string;
  onClose(): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
  onSwitch(): void;
  translate(arabic: string, english: string): string;
};

export function AuthModal({
  view,
  busy,
  error,
  notice,
  onClose,
  onSubmit,
  onSwitch,
  translate,
}: AuthModalProps) {
  const login = view === "login";

  return (
    <div className="modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="modal-close" onClick={onClose} aria-label={translate("إغلاق", "Close")}>×</button>
        <div className="auth-brand"><span className="brand-mark"><i />{PRODUCT.mark}</span></div>
        <p className="auth-eyebrow">{login ? translate("مرحبًا بعودتك", "WELCOME BACK") : translate("انضم للمساحة", "JOIN THE SPACE")}</p>
        <h2 id="auth-title">{login ? translate(`ادخل إلى ${PRODUCT.nameAr}`, `Sign in to ${PRODUCT.name}`) : translate("أنشئ حسابك", "Create your account")}</h2>
        <p className="auth-copy">{login ? translate("كمّل محادثاتك من أي جهاز.", "Continue your conversations on any device.") : translate("الحسابات الجديدة تحتاج موافقة للحفاظ على جودة التجربة.", "New accounts are reviewed to keep the experience fast and focused.")}</p>
        <form onSubmit={onSubmit}>
          {!login && <label><span>{translate("الاسم", "Name")}</span><input name="name" type="text" autoComplete="name" minLength={2} required autoFocus placeholder={translate("كيف نناديك؟", "Your name")} /></label>}
          <label><span>{translate("البريد الإلكتروني", "Email")}</span><input name="email" type="email" autoComplete="email" required autoFocus={login} placeholder="name@example.com" /></label>
          <label><span>{translate("كلمة المرور", "Password")}</span><input name="password" type="password" autoComplete={login ? "current-password" : "new-password"} minLength={login ? 8 : 10} required placeholder="••••••••" /></label>
          {error && <p className="form-message error" role="alert">{error}</p>}
          {notice && <p className="form-message success" role="status">{notice}</p>}
          <button className="auth-submit" disabled={busy}>{busy ? <span className="button-loader" /> : login ? translate("دخول", "Sign in") : translate("إرسال طلب الانضمام", "Request access")}</button>
        </form>
        <p className="auth-switch">
          {login ? translate("ما عندك حساب؟", "New here?") : translate("عندك حساب؟", "Already have an account?")}{" "}
          <button type="button" onClick={onSwitch}>{login ? translate("اطلب الانضمام", "Request access") : translate("سجّل الدخول", "Sign in")}</button>
        </p>
      </section>
    </div>
  );
}
