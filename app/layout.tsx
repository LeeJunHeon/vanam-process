import type { Metadata } from "next";
import { SessionProvider } from "next-auth/react";
import BasePathFetch from "@/components/BasePathFetch";
import "./globals.css";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { ThemeSync } from "@/components/ThemeToggle";

export const metadata: Metadata = {
  title: "공정 관리",
  description: "VanaM 공정 관리 시스템",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png" },
    ],
    apple: "/icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const bp = process.env.NEXT_PUBLIC_BASE_PATH || "";
  return (
    <html lang="ko" suppressHydrationWarning className="h-full antialiased">
      <head>
        {/* 화면 테마: 그리기 전에 쿠키(erp-theme)를 읽어 <html data-theme> 을 정한다 */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"
        />
      </head>
      <body className="min-h-full">
        <ThemeSync />
        <SessionProvider basePath={`${bp}/api/auth`}>
          <BasePathFetch />
          {children}
        </SessionProvider>
      </body>
    </html>
  );
}
