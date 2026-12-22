"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useSyncExternalStore } from "react";
import { Button } from "@/app/ui/button";
import { Field } from "@/app/ui/field";
import { authClient } from "@/lib/auth/client";
import { MAX_NAME, MIN_PASSWORD } from "@/lib/auth/rules";

const COPY = {
  "sign-in": {
    title: "Sign in",
    submit: "Sign in",
    busy: "Signing in…",
    other: { text: "New to Usuals?", link: "Create an account", href: "/sign-up" },
  },
  "sign-up": {
    title: "Create your account",
    submit: "Create account",
    busy: "Creating your account…",
    other: { text: "Already have an account?", link: "Sign in", href: "/sign-in" },
  },
};

/** An invite, if that is what brought them here. Anything else in the address is ignored: it could lead anywhere. */
function whereTo(): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  return /^\/join\/[\da-f]{32}$/.test(next) ? next : "/app";
}

type Failure = { message: string; email: string; name: string } | null;

function explain(error: { status: number; code?: string; message?: string }): string {
  if (error.status === 429) return "Too many attempts. Wait a while, then try again.";
  if (error.code === "EMAIL_PASSWORD_SIGN_UP_DISABLED") return "New accounts are closed at the moment.";
  if (error.status >= 500 || error.status === 0) return "Something went wrong on our side. Try again.";
  return error.message ?? "That didn’t work. Check the details and try again.";
}

export function AuthForm({ mode }: { mode: keyof typeof COPY }) {
  const copy = COPY[mode];
  const router = useRouter();
  // Going from one form to the other keeps the invite.
  const search = useSyncExternalStore(
    () => () => {},
    () => window.location.search,
    () => "",
  );
  const message = useRef<HTMLParagraphElement>(null);

  const [failure, submit, busy] = useActionState<Failure, FormData>(async (_previous, form) => {
    const value = (name: string) => String(form.get(name) ?? "");
    const [name, email, password] = [value("name").trim(), value("email").trim(), value("password")];
    const failed = (message: string) => ({ message, email, name });
    try {
      const { error } =
        mode === "sign-up"
          ? await authClient.signUp.email({ name, email, password })
          : await authClient.signIn.email({ email, password });
      if (error) return failed(explain(error));
    } catch {
      return failed("We couldn’t reach Usuals. Check your connection and try again.");
    }
    router.replace(whereTo());
    return null;
  }, null);

  useEffect(() => {
    // Moving focus here makes screen readers read it out, so it needs no alert role on top.
    if (failure) message.current?.focus();
  }, [failure]);

  return (
    <>
      <h1 className="font-display text-display-lg">{copy.title}</h1>
      <form action={submit} className="flex flex-col gap-5">
        {failure && (
          <p ref={message} tabIndex={-1} className="rounded-md bg-danger-tint p-3 text-sm text-danger">
            {failure.message}
          </p>
        )}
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
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
          required
          minLength={mode === "sign-up" ? MIN_PASSWORD : undefined}
          hint={mode === "sign-up" ? `At least ${MIN_PASSWORD} characters.` : undefined}
        />
        {/* Stays focusable while busy, so the keyboard doesn't lose its place. */}
        <Button type="submit" aria-disabled={busy} onClick={(event) => busy && event.preventDefault()}>
          {busy ? copy.busy : copy.submit}
        </Button>
      </form>
      <p className="text-sm text-ink-2">
        {copy.other.text}{" "}
        <Link
          href={`${copy.other.href}${search}`}
          className="focus-ring rounded-xs text-club-ink underline underline-offset-4"
        >
          {copy.other.link}
        </Link>
      </p>
    </>
  );
}
