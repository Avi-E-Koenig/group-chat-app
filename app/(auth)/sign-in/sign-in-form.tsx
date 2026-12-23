"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Field } from "@/app/ui/field";
import type { Provider } from "@/lib/auth/rules";
import { ask } from "../ask";
import { ContinueWith } from "../continue-with";
import { Failure, InviteLink, inviteNow, Submit, Title } from "../parts";

/** `problem` is why they were sent back here from a provider. */
export function SignInForm({ providers, problem }: { providers: Provider[]; problem?: string }) {
  const router = useRouter();
  const [sentBack] = useState({});

  const [failure, submit, busy] = useActionState(async (_previous: unknown, form: FormData) => {
    const email = String(form.get("email")).trim();
    const message = await ask("/sign-in/email", { email, password: form.get("password") });
    if (message) return { message, email };
    router.replace(inviteNow() ?? "/app");
    return null;
  }, null);

  return (
    <>
      <Title>Sign in</Title>
      {problem && <Failure of={sentBack}>{problem}</Failure>}
      {providers.length > 0 && <ContinueWith providers={providers} />}
      <form action={submit} className="flex flex-col gap-5">
        {failure && <Failure of={failure}>{failure.message}</Failure>}
        <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={failure?.email} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Submit busy={busy}>{busy ? "Signing in…" : "Sign in"}</Submit>
      </form>
      <div className="flex flex-col gap-3 text-sm text-ink-2">
        <p>
          <InviteLink path="/forgot-password">Forgot your password?</InviteLink>
        </p>
        <p>
          New to Usuals? <InviteLink path="/sign-up">Create an account</InviteLink>
        </p>
      </div>
    </>
  );
}
