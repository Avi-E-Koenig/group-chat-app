import type { Metadata } from "next";
import { Suspense } from "react";
import { readGoogleKeys } from "@/lib/auth/google";
import { Title } from "../parts";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · Usuals" };

const PROBLEMS: Record<string, string> = {
  access_denied: "You didn’t finish signing in with Google. Try again, or use your password.",
  account_not_linked:
    "This email address already has an account. Sign in the way you did before, or choose a new password with “Forgot your password?”",
  signup_disabled: "New accounts are closed at the moment.",
  email_not_found:
    "This only works with Gmail and Google Workspace addresses. For any other address, create an account with your email instead.",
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
