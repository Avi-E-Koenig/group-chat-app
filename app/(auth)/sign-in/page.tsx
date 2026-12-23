import type { Metadata } from "next";
import { Suspense } from "react";
import { providersOn } from "@/lib/auth/providers";
import { type Provider, providerFrom, PROVIDERS } from "@/lib/auth/rules";
import { Title } from "../parts";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · Usuals" };

const NO_ADDRESS: Record<Provider, string> = {
  google:
    "This only works with Gmail and Google Workspace addresses. For any other address, create an account with your email instead.",
  github:
    "GitHub hasn’t confirmed your main email address. Confirm it there first, or create an account with your email instead.",
  discord:
    "Discord hasn’t confirmed your email address. Confirm it there first, or create an account with your email instead.",
};

/** Anything can be in the address, so only our own words are ever shown. */
function explain(error: unknown, from: Provider | null): string {
  const withThem = from ? ` with ${PROVIDERS[from]}` : "";
  switch (error) {
    case "access_denied":
      return `You didn’t finish signing in${withThem}. Try again, or use your password.`;
    case "account_not_linked":
      return "This email address already has an account. Sign in the way you did before, or choose a new password with “Forgot your password?”";
    case "signup_disabled":
      return "New accounts are closed at the moment.";
    case "too_many_attempts":
      return "Too many attempts. Wait a while, then try again.";
    case "email_not_found":
      if (from) return NO_ADDRESS[from];
  }
  return `Signing in${withThem} didn’t work. Try again.`;
}

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <Suspense fallback={<Title>Sign in</Title>}>
      <SignIn searchParams={searchParams} />
    </Suspense>
  );
}

async function SignIn({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  // Knowing the address also means that this runs for a request, when the keys are there to be read.
  const { error, from } = await searchParams;
  return <SignInForm providers={providersOn()} problem={error ? explain(error, providerFrom(from)) : undefined} />;
}
