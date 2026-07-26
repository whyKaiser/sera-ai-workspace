"use client";

import type { FormEvent } from "react";
import type { AccountStatus, AdminStats, AdminUser, User } from "./sera-config";

type AdminDashboardProps = {
  ar: boolean;
  user: User;
  stats: AdminStats | null;
  users: AdminUser[];
  filter: AccountStatus;
  search: string;
  loading: boolean;
  error: string;
  action: string | null;
  passwordOpen: boolean;
  passwordBusy: boolean;
  passwordError: string;
  passwordNotice: string;
  onClose(): void;
  onRefresh(): void;
  onTogglePassword(): void;
  onPasswordSubmit(event: FormEvent<HTMLFormElement>): void;
  onSearch(value: string): void;
  onFilter(status: AccountStatus): void;
  onChangeStatus(account: AdminUser, status: AccountStatus): void;
  onDelete(account: AdminUser): void;
  translate(arabic: string, english: string): string;
};

export function AdminDashboard(props: AdminDashboardProps) {
  const {
    ar,
    user,
    stats,
    users,
    filter,
    search,
    loading,
    error,
    action,
    passwordOpen,
    passwordBusy,
    passwordError,
    passwordNotice,
    onClose,
    onRefresh,
    onTogglePassword,
    onPasswordSubmit,
    onSearch,
    onFilter,
    onChangeStatus,
    onDelete,
    translate,
  } = props;
  const locale = ar ? "ar-SA" : "en-US";

  return (
    <div className="modal-layer admin-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="admin-title">
        <header className="admin-header">
          <div>
            <p className="admin-eyebrow"><span />{translate("مساحة التحكم", "CONTROL CENTER")}</p>
            <h2 id="admin-title">{translate("لوحة إدارة سيرا", "SERA admin dashboard")}</h2>
            <p>{translate("راقب النشاط وأدر صلاحيات الوصول من مكان واحد.", "Monitor activity and manage access from one place.")}</p>
          </div>
          <div className="admin-header-actions">
            <button className={`admin-password-toggle ${passwordOpen ? "active" : ""}`} onClick={onTogglePassword} aria-label={translate("تغيير كلمة المرور", "Change password")}><span>◇</span><b>{translate("الأمان", "Security")}</b></button>
            <button className="admin-refresh" onClick={onRefresh} disabled={loading} aria-label={translate("تحديث", "Refresh")}>↻</button>
            <button className="modal-close admin-close" onClick={onClose} aria-label={translate("إغلاق", "Close")}>×</button>
          </div>
        </header>

        {passwordOpen && (
          <form className="admin-password-panel" onSubmit={onPasswordSubmit}>
            <div><b>{translate("تغيير كلمة المرور", "Change password")}</b><small>{translate("استخدم كلمة قوية لا تستعملها في مكان آخر.", "Use a strong password you do not use elsewhere.")}</small></div>
            <label><span>{translate("الحالية", "Current")}</span><input name="currentPassword" type="password" autoComplete="current-password" minLength={8} required placeholder="••••••••" /></label>
            <label><span>{translate("الجديدة", "New")}</span><input name="newPassword" type="password" autoComplete="new-password" minLength={10} required placeholder="••••••••••" /></label>
            <label><span>{translate("تأكيد الجديدة", "Confirm")}</span><input name="confirmPassword" type="password" autoComplete="new-password" minLength={10} required placeholder="••••••••••" /></label>
            <button disabled={passwordBusy}>{passwordBusy ? <span className="admin-action-loader" /> : translate("حفظ", "Save")}</button>
            {(passwordError || passwordNotice) && <p role={passwordError ? "alert" : "status"} className={passwordError ? "error" : "success"}>{passwordError || passwordNotice}</p>}
          </form>
        )}

        {loading && !stats ? (
          <div className="admin-loading"><span className="button-loader" /><p>{translate("نجهّز أحدث البيانات…", "Loading the latest data…")}</p></div>
        ) : (
          <>
            <div className="admin-stats" aria-label={translate("إحصاءات الاستخدام", "Usage statistics")}>
              <article><span className="stat-icon violet">◎</span><div><small>{translate("المستخدمون", "Total users")}</small><strong>{Number(stats?.users.total || 0).toLocaleString(locale)}</strong></div></article>
              <article><span className="stat-icon amber">◷</span><div><small>{translate("بانتظار القبول", "Awaiting review")}</small><strong>{Number(stats?.users.pending || 0).toLocaleString(locale)}</strong></div></article>
              <article><span className="stat-icon cyan">↗</span><div><small>{translate("طلبات اليوم", "Requests today")}</small><strong>{Number(stats?.requestsToday || 0).toLocaleString(locale)}</strong></div></article>
              <article><span className="stat-icon green">●</span><div><small>{translate("نشطون اليوم", "Active today")}</small><strong>{Number(stats?.activeUsersToday || 0).toLocaleString(locale)}</strong></div></article>
              <article><span className="stat-icon cyan">◴</span><div><small>{translate("متوسط استجابة النموذج", "Average model latency")}</small><strong>{Number(stats?.averageModelLatencyMs || 0).toLocaleString(locale)} ms</strong></div></article>
              <article><span className="stat-icon amber">!</span><div><small>{translate("أخطاء النموذج اليوم", "Model errors today")}</small><strong>{Number(stats?.modelErrorsToday || 0).toLocaleString(locale)}</strong></div></article>
              <article><span className="stat-icon cyan">↻</span><div><small>{translate("إعادات المحاولة", "Model retries")}</small><strong>{Number(stats?.modelRetriesToday || 0).toLocaleString(locale)}</strong></div></article>
              <article><span className="stat-icon violet">⇄</span><div><small>{translate("تحويلات النموذج الاحتياطي", "Model fallbacks")}</small><strong>{Number(stats?.modelFallbacksToday || 0).toLocaleString(locale)}</strong></div></article>
            </div>

            <div className="admin-users-panel">
              <div className="admin-users-toolbar">
                <div>
                  <h3>{translate("إدارة المستخدمين", "User management")}</h3>
                  <p>{translate(`${Number(stats?.conversations || 0)} محادثة و${Number(stats?.messages || 0)} رسالة محفوظة`, `${Number(stats?.conversations || 0)} conversations and ${Number(stats?.messages || 0)} saved messages`)}</p>
                </div>
                <label className="admin-search"><span>⌕</span><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder={translate("ابحث بالاسم أو البريد", "Search name or email")} aria-label={translate("بحث المستخدمين", "Search users")} /></label>
              </div>

              <div className="admin-tabs" role="tablist" aria-label={translate("حالة الحساب", "Account status")}>
                {(["pending", "approved", "blocked"] as AccountStatus[]).map((status) => (
                  <button key={status} role="tab" aria-selected={filter === status} className={filter === status ? "active" : ""} onClick={() => onFilter(status)}>
                    <span className={`status-dot ${status}`} />
                    {status === "pending" ? translate("بانتظار القبول", "Pending") : status === "approved" ? translate("مقبولون", "Approved") : translate("محظورون", "Blocked")}
                    <i>{Number(stats?.users[status] || 0)}</i>
                  </button>
                ))}
              </div>

              {error && <div className="admin-error" role="alert"><span>!</span><p>{error}</p><button onClick={onRefresh}>{translate("إعادة المحاولة", "Retry")}</button></div>}

              <div className="admin-user-list">
                {users.length ? users.map((account) => {
                  const acting = action === account.id;
                  return (
                    <article className="admin-user-card" key={account.id} aria-busy={acting}>
                      <span className="admin-avatar">{account.name.slice(0, 1).toUpperCase()}</span>
                      <div className="admin-user-identity">
                        <div><b>{account.name}</b>{account.role === "admin" && <em>{translate("مدير", "Admin")}</em>}</div>
                        <small>{account.email}</small>
                      </div>
                      <div className="admin-user-meta"><span>{Number(account.messages_today || 0)} {translate("رسالة اليوم", "today")}</span><small>{new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(new Date(account.created_at))}</small></div>
                      <div className="admin-user-actions">
                        {acting ? <span className="admin-action-loader" /> : (
                          <>
                            {account.status !== "approved" && <button className="approve" onClick={() => onChangeStatus(account, "approved")}>{translate("قبول", "Approve")}</button>}
                            {account.status === "approved" && account.id !== user.id && <button className="block" onClick={() => onChangeStatus(account, "blocked")}>{translate("حظر", "Block")}</button>}
                            {account.status === "blocked" && <button className="pending" onClick={() => onChangeStatus(account, "pending")}>{translate("للمراجعة", "Review")}</button>}
                            {account.id !== user.id && <button className="delete" onClick={() => onDelete(account)} aria-label={translate(`حذف ${account.name}`, `Delete ${account.name}`)}>⌫</button>}
                          </>
                        )}
                      </div>
                    </article>
                  );
                }) : (
                  <div className="admin-empty"><span>✓</span><h4>{translate("القائمة مرتبة", "All clear")}</h4><p>{search ? translate("لا توجد نتائج مطابقة لبحثك.", "No accounts match your search.") : translate("لا توجد حسابات بهذه الحالة حاليًا.", "There are no accounts with this status.")}</p></div>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
