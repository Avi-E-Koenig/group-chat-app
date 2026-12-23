"use client";

import { useActionState, useState } from "react";
import { Button } from "@/app/ui/button";
import { Field } from "@/app/ui/field";
import { EMAILS_PER_HOUR, MAX_NAME, type Provider } from "@/lib/auth/rules";
import { ask } from "./ask";
import { ContinueWith } from "./continue-with";
import { Failure, InviteLink, inviteNow, NextStep, Submit, Title } from "./parts";

const COPY = {
  "sign-up": {
    path: "/start-sign-up",
    title: "Create your account",
    intro: "We’ll email you a link to choose your password.",
    submit: "Email me the link",
    // The same whether or not the address has an account. The email tells its owner which it is.
    sent: (email: string) => `We’ve sent an email to ${email}. Open the link in it to finish signing up.`,
    other: { text: "Already have an account?", link: "Sign in" },
  },
  "forgot-password": {
    path: "/forgot-password",
    title: "Choose a new password",
    intro: "Tell us your email address and we’ll send you a link.",
    submit: "Email me the link",
    sent: (email: string) => `If ${email} has an account, we’ve sent it a link to choose a new password.`,
    other: { text: "Remembered it?", link: "Sign in" },
  },
};

type Entered = { name: string; email: string };

/** Signing up and forgetting a password: both only ask for an email with a link in it. */
export function EmailForm({ mode, providers = [] }: { mode: keyof typeof COPY; providers?: Provider[] }) {
  const copy = COPY[mode];
  const [sentTo, setSentTo] = useState<Entered | null>(null);
  const send = (entered: Entered) => ask(copy.path, { ...entered, next: inviteNow() ?? undefined });

  const [failure, submit, busy] = useActionState(async (_previous: unknown, form: FormData) => {
    const value = (name: string) => String(form.get(name) ?? "").trim();
    const entered = { name: value("name"), email: value("email") };
    const message = await send(entered);
    if (message) return { message, ...entered };
    setSentTo(entered);
    return null;
  }, null);

  if (sentTo) {
    return <Sent text={copy.sent(sentTo.email)} again={() => send(sentTo)} back={() => setSentTo(null)} />;
  }
  return (
    <>
      <div className="flex flex-col gap-2">
        <Title>{copy.title}</Title>
        {!providers.length && <p className="text-base text-ink-2">{copy.intro}</p>}
      </div>
      {providers.length > 0 && (
        <ContinueWith
          providers={providers}
          hint="Your clubs will see the name you use there. You can change it in your settings."
        />
      )}
      <form action={submit} className="flex flex-col gap-5">
        {providers.length > 0 && <p className="text-base text-ink-2">{copy.intro}</p>}
        {failure && <Failure of={failure}>{failure.message}</Failure>}
        {mode === "sign-up" && (
          <Field
            label="Your name"
            name="name"
            autoComplete="name"
            required
            maxLength={MAX_NAME}
            hint="What your clubs will see."
            defaultValue={failure?.name}
          />
        )}
        <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={failure?.email} />
        <Submit busy={busy}>{busy ? "Sending…" : copy.submit}</Submit>
      </form>
      <p className="text-sm text-ink-2">
        {copy.other.text} <InviteLink path="/sign-in">{copy.other.link}</InviteLink>
      </p>
    </>
  );
}

function Sent({ text, again, back }: { text: string; again: () => Promise<string | null>; back: () => void }) {
  const [result, sendAgain, busy] = useActionState(async () => {
    const message = await again();
    return { message };
  }, null);

  return (
    <>
      <NextStep>Check your email</NextStep>
      <div className="flex flex-col gap-3 text-base text-ink-2">
        <p className="wrap-anywhere">{text} It works for one hour.</p>
        <p>
          Nothing there after a few minutes? Look in your spam folder, or have it sent again. We send at most{" "}
          {EMAILS_PER_HOUR} an hour to one address.
        </p>
      </div>
      <form action={sendAgain} className="flex flex-col gap-3">
        {result?.message && <Failure of={result}>{result.message}</Failure>}
        <Submit busy={busy} look="secondary">
          {busy ? "Sending…" : "Send it again"}
        </Submit>
        <Button type="button" look="secondary" onClick={back}>
          Use another address
        </Button>
        <p role="status" className="text-sm text-ink-2">
          {result && !result.message && !busy && "Asked for again. It can take a few minutes to arrive."}
        </p>
      </form>
    </>
  );
}
