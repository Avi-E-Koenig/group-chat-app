import type { Metadata } from "next";
import { Suspense } from "react";
import { readGoogleKeys } from "@/lib/auth/google";
import { Title } from "../parts";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · Usuals" };

const PROBLEMS: Record<string, string> = {
  access_denied: "You didn’t finish signing in with Google. Try again, or use your password.",
  account_not_linked:
    "This email address already has an account that signs in with a password. Use that, or choose a new one with “Forgot your password?”",
  signup_disabled: "New accounts are closed at the moment.",
  email_not_found: "Google hasn’t confirmed your email address, so we can’t use it to sign you in.",
  too_many_attempts: "Too many attempts. Wait a while, then try again.",
};
/** Anything can be in the address, so only our own words are ever shown. */
const explain = (error: string) =>
  Object.hasOwn(PROBLEMS, error) ? PROBLEMS[error]! : "Signing in with Google didn’t work. Try again.";

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <Suspense fallback={<Title>Sign in</Title>}>
      <SignIn error={searchParams.then(({ error }) => error)} />
    </Suspense>
  );
}

async function SignIn({ error: waiting }: { error: Promise<string | string[] | undefined> }) {
  // Knowing the address also means that this runs for a request, when the keys are there to be read.
  const error = await waiting;
  return (
    <SignInForm google={readGoogleKeys(process.env) !== null} problem={error ? explain(String(error)) : undefined} />
  );
}
