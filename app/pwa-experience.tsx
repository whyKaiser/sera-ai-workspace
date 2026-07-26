"use client";

import { Bell, Check, Download, RefreshCw, Share, Smartphone, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type NavigatorWithStandalone = Navigator & { standalone?: boolean };

const DISMISSED_KEY = "sera_pwa_banner_dismissed";

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches
    || Boolean((navigator as NavigatorWithStandalone).standalone);
}

function isAppleMobile() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function PwaExperience({ ar }: { ar: boolean }) {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [appleMobile, setAppleMobile] = useState(false);
  const [bannerOpen, setBannerOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>("default");
  const [notice, setNotice] = useState("");

  const tr = useCallback((arabic: string, english: string) => ar ? arabic : english, [ar]);

  useEffect(() => {
    const standalone = isStandalone();
    const apple = isAppleMobile();
    const dismissedAt = Number(localStorage.getItem(DISMISSED_KEY) || 0);
    const recentlyDismissed = Date.now() - dismissedAt < 7 * 86_400_000;
    const initialFrame = window.requestAnimationFrame(() => {
      setInstalled(standalone);
      setAppleMobile(apple);
      if ("Notification" in window) setNotificationPermission(Notification.permission);
      if (!standalone && !recentlyDismissed) setBannerOpen(true);
    });

    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
      if (!recentlyDismissed) setBannerOpen(true);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setBannerOpen(false);
      setModalOpen(true);
      setNotice(tr("تم تثبيت سيرا بنجاح", "SERA was installed successfully"));
      localStorage.removeItem(DISMISSED_KEY);
    };
    const handleOpen = () => setModalOpen(true);
    const handleUpdate = () => setUpdateReady(true);
    const handleAssistantComplete = async () => {
      if (document.visibilityState === "visible" || Notification.permission !== "granted") return;
      const registration = await navigator.serviceWorker?.getRegistration();
      await registration?.showNotification(tr("رد سيرا جاهز", "Your SERA reply is ready"), {
        body: tr("افتح التطبيق لقراءة الرد الجديد.", "Open the app to read the new reply."),
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: "sera-reply-ready",
      });
    };

    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    window.addEventListener("sera:pwa-open", handleOpen);
    window.addEventListener("sera:pwa-update", handleUpdate);
    window.addEventListener("sera:assistant-complete", handleAssistantComplete);
    return () => {
      window.cancelAnimationFrame(initialFrame);
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      window.removeEventListener("appinstalled", handleInstalled);
      window.removeEventListener("sera:pwa-open", handleOpen);
      window.removeEventListener("sera:pwa-update", handleUpdate);
      window.removeEventListener("sera:assistant-complete", handleAssistantComplete);
    };
  }, [tr]);

  async function installApp() {
    if (!installPrompt) {
      setModalOpen(true);
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setBannerOpen(false);
      setNotice(tr("جاري تثبيت سيرا…", "Installing SERA…"));
    }
    setInstallPrompt(null);
  }

  function dismissBanner() {
    setBannerOpen(false);
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  }

  async function enableNotifications() {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setNotice(tr("الإشعارات غير مدعومة على هذا الجهاز", "Notifications are not supported on this device"));
      return;
    }
    if (appleMobile && !installed) {
      setNotice(tr("ثبّت سيرا أولًا، ثم افتحه من الشاشة الرئيسية لتفعيل الإشعارات", "Install SERA first, then open it from the Home Screen to enable notifications"));
      return;
    }

    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);
    if (permission !== "granted") {
      setNotice(tr("لم يتم السماح بالإشعارات. تقدر تغيّرها من إعدادات الجهاز.", "Notifications were not allowed. You can change this in device settings."));
      return;
    }

    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(tr("إشعارات سيرا مفعلة", "SERA notifications enabled"), {
      body: tr("بننبهك إذا اكتمل الرد والتطبيق بالخلفية.", "We will notify you when a reply finishes in the background."),
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: "sera-notifications-enabled",
    });
    setNotice(tr("تم تفعيل الإشعارات", "Notifications enabled"));
  }

  async function applyUpdate() {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (!registration?.waiting) {
      await registration?.update();
      setNotice(tr("سيرا محدث لآخر نسخة", "SERA is already up to date"));
      setUpdateReady(false);
      return;
    }
    registration.waiting.postMessage({ type: "SKIP_WAITING" });
    setNotice(tr("جاري تطبيق التحديث…", "Applying update…"));
  }

  return (
    <>
      {bannerOpen && !installed && !updateReady && (
        <aside className="pwa-install-banner" aria-label={tr("تثبيت تطبيق سيرا", "Install SERA app")}>
          <span className="pwa-app-mark">S</span>
          <span>
            <b>{tr("ثبّت سيرا على جوالك", "Install SERA on your phone")}</b>
            <small>{tr("تطبيق كامل، سريع، ومجاني", "Fast, app-like, and free")}</small>
          </span>
          <button className="pwa-primary" onClick={() => void installApp()}>
            <Download size={15} aria-hidden="true" />
            {installPrompt ? tr("تثبيت", "Install") : tr("الطريقة", "How")}
          </button>
          <button className="pwa-dismiss" onClick={dismissBanner} aria-label={tr("إخفاء", "Dismiss")}>
            <X size={15} aria-hidden="true" />
          </button>
        </aside>
      )}

      {updateReady && (
        <aside className="pwa-update-banner" role="status">
          <RefreshCw size={16} aria-hidden="true" />
          <span><b>{tr("تحديث جديد جاهز", "New update ready")}</b><small>{tr("حدّث بدون فقدان المحادثة", "Update without losing your chat")}</small></span>
          <button onClick={() => void applyUpdate()}>{tr("تحديث", "Update")}</button>
        </aside>
      )}

      {modalOpen && (
        <div className="pwa-modal-layer" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setModalOpen(false);
        }}>
          <section className="pwa-modal" role="dialog" aria-modal="true" aria-labelledby="pwa-title">
            <button className="pwa-modal-close" onClick={() => setModalOpen(false)} aria-label={tr("إغلاق", "Close")}>
              <X size={18} aria-hidden="true" />
            </button>
            <span className="pwa-modal-icon"><Smartphone size={26} aria-hidden="true" /></span>
            <p className="pwa-kicker">{tr("تطبيق سيرا", "SERA APP")}</p>
            <h2 id="pwa-title">{installed ? tr("سيرا مثبت على جهازك", "SERA is installed") : tr("خلّ سيرا تطبيق على جوالك", "Make SERA an app")}</h2>
            <p className="pwa-description">{tr("يفتح بملء الشاشة من أيقونة مستقلة، بدون متجر وبدون رسوم.", "Open full screen from its own icon, with no store and no fees.")}</p>

            {!installed && installPrompt && (
              <button className="pwa-install-main" onClick={() => void installApp()}>
                <Download size={17} aria-hidden="true" />
                {tr("تثبيت سيرا الآن", "Install SERA now")}
              </button>
            )}

            {!installed && !installPrompt && (
              <ol className="pwa-steps">
                {appleMobile ? (
                  <>
                    <li><span>1</span><p>{tr("افتح سيرا في Safari", "Open SERA in Safari")}</p></li>
                    <li><span>2</span><p>{tr("اضغط زر المشاركة", "Tap the Share button")} <Share size={15} aria-hidden="true" /></p></li>
                    <li><span>3</span><p>{tr("اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة»", "Choose “Add to Home Screen”, then “Add”")}</p></li>
                  </>
                ) : (
                  <>
                    <li><span>1</span><p>{tr("افتح قائمة المتصفح", "Open the browser menu")}</p></li>
                    <li><span>2</span><p>{tr("اختر «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق»", "Choose “Add to Home screen” or “Install app”")}</p></li>
                    <li><span>3</span><p>{tr("وافق على التثبيت", "Confirm installation")}</p></li>
                  </>
                )}
              </ol>
            )}

            <div className="pwa-feature-list">
              <span><Check size={14} aria-hidden="true" />{tr("بدون رسوم", "No fees")}</span>
              <span><Check size={14} aria-hidden="true" />{tr("تحديث تلقائي", "Automatic updates")}</span>
              <span><Check size={14} aria-hidden="true" />{tr("صفحة Offline", "Offline screen")}</span>
            </div>

            <div className="pwa-notifications">
              <span><Bell size={17} aria-hidden="true" /></span>
              <div>
                <b>{tr("إشعار عند اكتمال الرد", "Reply-ready notifications")}</b>
                <small>{notificationPermission === "granted"
                  ? tr("مفعلة على هذا الجهاز", "Enabled on this device")
                  : tr("اختيارية، وما نطلب الإذن إلا الآن", "Optional; permission is requested only now")}</small>
              </div>
              <button disabled={notificationPermission === "granted"} onClick={() => void enableNotifications()}>
                {notificationPermission === "granted" ? tr("مفعلة", "Enabled") : tr("تفعيل", "Enable")}
              </button>
            </div>

            {notice && <p className="pwa-notice" role="status">{notice}</p>}
          </section>
        </div>
      )}
    </>
  );
}
