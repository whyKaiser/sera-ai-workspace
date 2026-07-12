import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "نَبض — مساعدك الذكي",
  description: "مساعد ذكي عربي وإنجليزي للمحادثة والملفات والمعلومات المباشرة.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar">
      <body>{children}</body>
    </html>
  );
}
