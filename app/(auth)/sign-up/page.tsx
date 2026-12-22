import type { Metadata } from "next";
import { EmailForm } from "../email-form";

export const metadata: Metadata = { title: "Create your account · Usuals" };

export default function SignUpPage() {
  return <EmailForm mode="sign-up" />;
}
