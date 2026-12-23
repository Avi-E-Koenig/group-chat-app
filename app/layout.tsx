import type { Metadata } from "next";
import { Albert_Sans, Antonio } from "next/font/google";
import type { ReactNode } from "react";
import { readSiteUrl } from "@/lib/site";
import "./globals.css";

const antonio = Antonio({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-antonio" });
const albertSans = Albert_Sans({ subsets: ["latin"], variable: "--font-albert-sans" });

export const metadata: Metadata = {
  metadataBase: readSiteUrl(process.env),
  title: "Usuals: where your club talks between meet-ups",
  description: "A real-time group chat for clubs of friends, with the next meet-up pinned to every channel.",
  // Without a title or description here, each page's own are used.
  openGraph: { type: "website", siteName: "Usuals", locale: "en_US" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${antonio.variable} ${albertSans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
