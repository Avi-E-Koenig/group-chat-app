"use client";

import { useActionState, useState } from "react";
import { Field } from "@/app/ui/field";
import { inviteFrom, MIN_PASSWORD } from "@/lib/auth/rules";
import { ask } from "../ask";
import { Failure, InviteLink, NextStep, Submit, useLinkToken, useSearch } from "../parts";

/** Where the emailed link leads. Opening it changes nothing, because mail scanners open links by themselves. */
export function ChoosePasswordForm() {
  const token = useLinkToken();
  // Opening another link in the same tab changes only what is behind the "#", and must start over. The first one is only
  // known once the scripts run, and must not: that would wipe a password typed before then.
  const [link, setLink] = useState({ token, nth: 0 });
  if (token !== link.token) setLink({ token, nth: link.token === null ? link.nth : link.nth + 1 });
  return <Form key={link.nth} token={token} />;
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
          <InviteLink path="/sign-in">Sign in</InviteLink>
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
        Need another link? <InviteLink path="/sign-up">Sign up again</InviteLink> if you’re new, or{" "}
        <InviteLink path="/forgot-password">choose a new password</InviteLink> if you have an account.
      </p>
    </>
  );
}
