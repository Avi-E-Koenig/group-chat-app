import { authClient } from "@/lib/auth/client";

function explain(error: { status: number; code?: string; message?: string }): string {
  if (error.status === 429) return "Too many attempts. Wait a while, then try again.";
  if (error.code === "EMAIL_NOT_VERIFIED") {
    return "We haven’t confirmed this email address yet. Choose a new password to confirm it.";
  }
  if (error.code === "VALIDATION_ERROR") return "That email address doesn’t look right. Check it and try again.";
  if (error.status >= 500 || error.status === 0) return "Something went wrong on our side. Try again.";
  return error.message ?? "That didn’t work. Check the details and try again.";
}

/** Sends a form to the auth API. Answers null when it worked, or what to tell the person. */
export async function ask(path: string, body: object): Promise<string | null> {
  try {
    const { error } = await authClient.$fetch(path, { method: "POST", body });
    return error && explain(error);
  } catch {
    return "We couldn’t reach Usuals. Check your connection and try again.";
  }
}
