import type { Metadata } from "next";
import { Albert_Sans, Antonio } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const antonio = Antonio({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-antonio" });
const albertSans = Albert_Sans({ subsets: ["latin"], variable: "--font-albert-sans" });

export const metadata: Metadata = {
  title: "Usuals: where your club talks between meet-ups",
  description: "A real-time group chat for clubs of friends, with the next meet-up pinned to every channel.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${antonio.variable} ${albertSans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
