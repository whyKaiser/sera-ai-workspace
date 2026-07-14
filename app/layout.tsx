import type { Metadata, Viewport } from "next";
import "@fontsource-variable/alexandria/wght.css";
import "@fontsource-variable/inter/wght.css";
import { PwaRegister } from "./pwa-register";
import "./globals.css";

const SITE_NAME = "SERA";
const SITE_NAME_AR = "سيرا";

export const metadata: Metadata = {
  title: `${SITE_NAME_AR} — مساحتك الأذكى للفكر والعمل`,
  description: "مساعد ذكي عربي وإنجليزي يساعدك على التفكير والكتابة والإنجاز بوضوح.",
  applicationName: SITE_NAME,
  manifest: "/manifest.webmanifest",
  formatDetection: { telephone: false },
  appleWebApp: {
    capable: true,
    title: SITE_NAME,
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0c0f" },
    { media: "(prefers-color-scheme: light)", color: "#f8f8fa" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
