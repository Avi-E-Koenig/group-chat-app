import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { readGoogleKeys } from "@/lib/auth/google";
import { EmailForm } from "../email-form";
import { Title } from "../parts";

export const metadata: Metadata = { title: "Create your account · Usuals" };

export default function SignUpPage() {
  return (
    <Suspense fallback={<Title>Create your account</Title>}>
      <SignUp />
    </Suspense>
  );
}

async function SignUp() {
  // The keys are only there while a request is answered, not in the build.
  await connection();
  return <EmailForm mode="sign-up" google={readGoogleKeys(process.env) !== null} />;
}
