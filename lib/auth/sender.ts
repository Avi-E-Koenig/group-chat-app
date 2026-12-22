import { createTransport } from "nodemailer";
import type { Email } from "./emails.ts";

export type SenderSettings = {
  host: string;
  port: number;
  /** None for a mail catcher on this machine. */
  login: { user: string; pass: string } | null;
  from: string;
};
export type Send = (email: Email) => Promise<void>;

const LOCAL = ["localhost", "127.0.0.1"];

/**
 * Null when nothing is set, as on previews: then no email leaves, and sign-up stays closed. A half-finished setup
 * counts as none too, but says so, because signing in must keep working without it.
 */
export function readSenderSettings(env: Record<string, string | undefined>): SenderSettings | null {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: pass, EMAIL_FROM: from } = env;
  if (!host && !user && !pass && !from) return null;
  const needsLogin = !LOCAL.includes(host ?? "");
  const missing = [
    !host && "SMTP_HOST",
    needsLogin && !user && "SMTP_USER",
    needsLogin && !pass && "SMTP_PASSWORD",
    !from && "EMAIL_FROM",
  ].filter(Boolean);
  const port = Number(env.SMTP_PORT || 465);
  if (!Number.isInteger(port)) missing.push("a number in SMTP_PORT");
  if (!host || !from || missing.length > 0) {
    console.error(`Email isn't set up. Missing: ${missing.join(", ")}`);
    return null;
  }
  return { host, port, from, login: user && pass ? { user, pass } : null };
}

/** One connection per email: a serverless instance may sleep before it could use the connection again. */
export function createSender({ host, port, login, from }: SenderSettings): Send {
  const transport = createTransport({
    host,
    port,
    secure: port === 465,
    // On any other port the connection starts in the clear, and the password must never travel like that.
    requireTLS: port !== 465 && !LOCAL.includes(host),
    auth: login ?? undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return async ({ to, ...content }) => {
    await transport.sendMail({
      ...content,
      from: { name: "Usuals", address: from },
      // As an object, so it is one address whatever it contains.
      to: { name: "", address: to },
      // Keeps out-of-office replies away.
      headers: { "Auto-Submitted": "auto-generated" },
    });
  };
}
