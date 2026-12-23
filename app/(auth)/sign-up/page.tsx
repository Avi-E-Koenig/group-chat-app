import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { isSignUpOpen } from "@/lib/auth";
import { providersOn } from "@/lib/auth/providers";
import { EmailForm } from "../email-form";
import { InviteLink, Title } from "../parts";

export const metadata: Metadata = { title: "Create your account · Usuals" };

export default function SignUpPage() {
  return (
    <Suspense fallback={<Title>Create your account</Title>}>
      <SignUp />
    </Suspense>
  );
}

async function SignUp() {
  // The keys are only there while a request is answered, not in the build. This also keeps the database out of the guest
  // view: its link here only loads ahead what comes before this line.
  await connection();
  return (await isSignUpOpen()) ? <EmailForm mode="sign-up" providers={providersOn()} /> : <Closed />;
}

const Closed = () => (
  <>
    <div className="flex flex-col gap-2">
      <Title>New accounts are closed at the moment</Title>
      <p className="text-base text-ink-2">
        You can still drop in on four clubs as a guest. It takes no account, and nothing you do there is saved.
      </p>
    </div>
    <Link
      href="/guest"
      className="focus-ring flex min-h-11 items-center justify-center rounded-md bg-club px-3.5 text-sm-strong text-on-club hover:bg-club-active"
    >
      Try as guest
    </Link>
    <p className="text-sm text-ink-2">
      Already have an account? <InviteLink path="/sign-in">Sign in</InviteLink>
    </p>
  </>
);
