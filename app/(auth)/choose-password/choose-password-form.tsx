"use client";

import { useActionState } from "react";
import { Field } from "@/app/ui/field";
import { inviteFrom, MIN_PASSWORD, withInvite } from "@/lib/auth/rules";
import { ask } from "../ask";
import { Failure, NextStep, Submit, TextLink, useLinkToken, useSearch } from "../parts";

/** Where the emailed link leads. Opening it changes nothing, because mail scanners open links by themselves. */
export function ChoosePasswordForm() {
  const token = useLinkToken();
  // Opening another link in the same tab changes only what is behind the "#", and must start over.
  return <Form key={token} token={token} />;
}

function Form({ token }: { token: string | null }) {
  const search = useSearch();
  const invite = inviteFrom(search?.get("next"));

  const [result, submit, busy] = useActionState(async (_previous: unknown, form: FormData) => {
    return { message: await ask("/choose-password", { token, password: form.get("password") }) };
  }, null);

  if (result && !result.message) {
    return (
      <>
        <NextStep>Your password is set</NextStep>
        <p className="text-base text-ink-2">
          {invite ? "Sign in with it, and your invite is next." : "You can sign in with it now."}
        </p>
        <p className="text-base">
          <TextLink href={withInvite("/sign-in", invite)}>Sign in</TextLink>
        </p>
      </>
    );
  }
  const incomplete = search !== null && !token;
  return (
    <>
      <h1 className="font-display text-display-lg">Choose your password</h1>
      {incomplete ? (
        <p className="text-base text-ink-2">Part of this link is missing. Open it from the email again.</p>
      ) : (
        <form action={submit} className="flex flex-col gap-5">
          {result?.message && <Failure of={result}>{result.message}</Failure>}
          <Field
            label="New password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD}
            hint={`At least ${MIN_PASSWORD} characters. If you’re signed in anywhere, this signs you out there.`}
          />
          <Submit busy={busy || !token}>{busy ? "Saving…" : "Save password"}</Submit>
        </form>
      )}
      <p className="text-sm text-ink-2">
        Need another link? <TextLink href={withInvite("/sign-up", invite)}>Sign up again</TextLink> if you’re new, or{" "}
        <TextLink href={withInvite("/forgot-password", invite)}>choose a new password</TextLink> if you have an account.
      </p>
    </>
  );
}
