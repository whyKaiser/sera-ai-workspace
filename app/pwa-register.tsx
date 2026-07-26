"use client";

import { useEffect } from "react";

export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) {
      return;
    }

    const register = async () => {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });

        const announceUpdate = () => {
          if (registration.waiting && navigator.serviceWorker.controller) {
            window.dispatchEvent(new Event("sera:pwa-update"));
          }
        };
        announceUpdate();

        const handleUpdateFound = () => {
          const installing = registration.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed") announceUpdate();
          });
        };
        registration.addEventListener("updatefound", handleUpdateFound);

        let reloading = false;
        const handleControllerChange = () => {
          if (reloading) return;
          reloading = true;
          window.location.reload();
        };
        navigator.serviceWorker.addEventListener("controllerchange", handleControllerChange);

        const checkForUpdate = () => {
          if (document.visibilityState === "visible") {
            void registration.update();
          }
        };

        document.addEventListener("visibilitychange", checkForUpdate);
        return () => {
          document.removeEventListener("visibilitychange", checkForUpdate);
          registration.removeEventListener("updatefound", handleUpdateFound);
          navigator.serviceWorker.removeEventListener("controllerchange", handleControllerChange);
        };
      } catch {
        // PWA support is progressive; the site remains usable if registration fails.
        return undefined;
      }
    };

    let cleanup: (() => void) | undefined;
    void register().then((dispose) => {
      cleanup = dispose;
    });

    return () => cleanup?.();
  }, []);

  return null;
}
