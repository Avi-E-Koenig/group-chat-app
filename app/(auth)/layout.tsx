import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PlainPage } from "@/app/ui/plain-page";

/** An invite sends signed-out people to /sign-in, with its code in the address. No search engine should keep that. */
export const metadata: Metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <PlainPage>{children}</PlainPage>;
}
