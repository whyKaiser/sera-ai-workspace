import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("ships install, update and notification PWA flows", async () => {
  const [experience, register, page, serviceWorker, manifest] = await Promise.all([
    readFile(new URL("app/pwa-experience.tsx", root), "utf8"),
    readFile(new URL("app/pwa-register.tsx", root), "utf8"),
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("public/sw.js", root), "utf8"),
    readFile(new URL("public/manifest.webmanifest", root), "utf8"),
  ]);

  assert.match(experience, /beforeinstallprompt/);
  assert.match(experience, /Add to Home Screen/);
  assert.match(experience, /Notification\.requestPermission/);
  assert.match(experience, /showNotification/);
  assert.match(experience, /display-mode: standalone/);
  assert.match(register, /sera:pwa-update/);
  assert.match(register, /controllerchange/);
  assert.match(page, /sera:assistant-complete/);
  assert.match(page, /<PwaExperience ar=\{ar\}/);
  assert.match(serviceWorker, /SKIP_WAITING/);
  assert.match(serviceWorker, /notificationclick/);

  const parsedManifest = JSON.parse(manifest);
  assert.equal(parsedManifest.display, "standalone");
  assert.ok(parsedManifest.icons.some((icon) => icon.purpose === "maskable"));
});
