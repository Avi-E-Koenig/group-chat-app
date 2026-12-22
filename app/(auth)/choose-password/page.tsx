import type { Metadata } from "next";
import { ChoosePasswordForm } from "./choose-password-form";

export const metadata: Metadata = {
  title: "Choose your password · Usuals",
  robots: { index: false },
  // The address holds the link's secret, behind a "#". Browsers leave that out anyway.
  referrer: "no-referrer",
};

export default function ChoosePasswordPage() {
  return <ChoosePasswordForm />;
}
