import type { Metadata } from "next";
import "./globals.css";
import { WebI18nProvider } from "./lib/i18n";

export const metadata: Metadata = {
  title: "GamePanel",
  description: "Open-Source Multiplayer Game Server Manager",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" className="dark" data-theme="dark">
      <body>
        <WebI18nProvider>{children}</WebI18nProvider>
      </body>
    </html>
  );
}
