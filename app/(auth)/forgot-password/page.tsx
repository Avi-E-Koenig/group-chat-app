import type { Metadata } from "next";
import { EmailForm } from "../email-form";

export const metadata: Metadata = { title: "Choose a new password · Usuals" };

export default function ForgotPasswordPage() {
  return <EmailForm mode="forgot-password" />;
}
