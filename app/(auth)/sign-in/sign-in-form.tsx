"use client";

import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { Field } from "@/app/ui/field";
import { inviteFrom, withInvite } from "@/lib/auth/rules";
import { ask } from "../ask";
import { Failure, Submit, TextLink, useSearch } from "../parts";

export function SignInForm() {
  const router = useRouter();
  const invite = inviteFrom(useSearch()?.get("next"));

  const [failure, submit, busy] = useActionState(async (_previous: unknown, form: FormData) => {
    const email = String(form.get("email")).trim();
    const message = await ask("/sign-in/email", { email, password: form.get("password") });
    if (message) return { message, email };
    router.replace(invite ?? "/app");
    return null;
  }, null);

  return (
    <>
      <h1 className="font-display text-display-lg">Sign in</h1>
      <form action={submit} className="flex flex-col gap-5">
        {failure && <Failure of={failure}>{failure.message}</Failure>}
        <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={failure?.email} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Submit busy={busy}>{busy ? "Signing in…" : "Sign in"}</Submit>
      </form>
      <div className="flex flex-col gap-3 text-sm text-ink-2">
        <p>
          <TextLink href={withInvite("/forgot-password", invite)}>Forgot your password?</TextLink>
        </p>
        <p>
          New to Usuals? <TextLink href={withInvite("/sign-up", invite)}>Create an account</TextLink>
        </p>
      </div>
    </>
  );
}
