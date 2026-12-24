import type { LiveLimits } from "../domain/live-limit.ts";
import { type Provider, PROVIDERS } from "./rules.ts";

export type Email = { to: string; subject: string; text: string; html: string };

type Part = string | { label: string; url: string };

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** The same words twice: as plain text, and as the simplest HTML that makes the links easy to press. */
function write(to: string, subject: string, parts: Part[]): Email {
  const text = parts.map((part) => (typeof part === "string" ? part : `${part.label}:\n${part.url}`)).join("\n\n");
  const html = parts
    .map((part) =>
      typeof part === "string" ? escape(part) : `<a href="${escape(part.url)}">${escape(part.label)}</a>`,
    )
    .map((content) => `<p>${content}</p>`)
    .join("\n");
  return {
    to,
    subject,
    text: `${text}\n`,
    html: `<!doctype html>\n<html lang="en">\n<body>\n${html}\n</body>\n</html>\n`,
  };
}

// None of these may contain anything typed at sign-up. Otherwise strangers could send their own text to anyone.

export const finishSignUp = (to: string, url: string) =>
  write(to, "Finish signing up to Usuals", [
    "Someone, hopefully you, is making a Usuals account with this email address.",
    { label: "Choose your password", url },
    "The link works once, for one hour. If this wasn’t you, ignore this email and there will be no account.",
  ]);

export const newPassword = (to: string, url: string, ending: Provider | null = null) =>
  write(to, "Choose a new Usuals password", [
    "Someone, hopefully you, asked for a new password for your Usuals account.",
    { label: "Choose a new password", url },
    "The link works once, for one hour. Choosing a new password signs you out everywhere.",
    ...(ending
      ? [`It also ends signing in with ${PROVIDERS[ending]}. From then on, use your email address and password.`]
      : []),
    "If this wasn’t you, ignore this email and your password stays as it is.",
  ]);

export const alreadySignedUp = (to: string, urls: { signIn: string; forgot: string }) =>
  write(to, "You already have a Usuals account", [
    "Someone, hopefully you, tried to sign up with this email address, but it already has an account.",
    { label: "Sign in", url: urls.signIn },
    { label: "Forgot your password? Choose a new one", url: urls.forgot },
    "If this wasn’t you, there is nothing you need to do.",
  ]);

export const limitIsNear = (to: string, people: number, { signUps, live }: LiveLimits) =>
  write(to, `Usuals: ${people} people this month`, [
    `${people} people have connected to Usuals this month, and Ably counts every one of them.`,
    `From ${signUps}, nobody can sign up until next month. From ${live}, newcomers get no live updates.`,
    "This email comes once a month at most.",
  ]);
