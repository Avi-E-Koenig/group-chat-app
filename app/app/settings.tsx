"use client";

import { NotificationSettings } from "@/app/chat/notification-settings";
import { SettingsPage } from "@/app/chat/settings-page";
import type { Person } from "@/lib/domain/chat";
import type { ChatSource } from "@/lib/source/chat-source";
import { ProfileForm } from "./profile-form";
import { SignOut } from "./sign-out";

type Props = { viewer: Person; email: string; source: ChatSource };

export const Settings = ({ viewer, email, source }: Props) => (
  <SettingsPage base="/app">
    <section className="flex flex-col gap-5">
      <h2 className="font-display text-display-md">Your profile</h2>
      <ProfileForm viewer={viewer} onSave={source.clubs.editProfile} />
    </section>
    <div className="border-t border-rule pt-8">
      <NotificationSettings source={source} />
    </div>
    <section className="flex flex-col items-start gap-5 border-t border-rule pt-8">
      <h2 className="font-display text-display-md">Your account</h2>
      <dl className="flex max-w-full flex-col gap-2">
        <dt className="text-sm-strong">Email</dt>
        <dd className="text-base wrap-anywhere text-ink-2">{email}</dd>
      </dl>
      <a href="/forgot-password" className="focus-ring rounded-xs py-2 text-base underline underline-offset-4">
        Choose a new password
      </a>
      <SignOut />
    </section>
  </SettingsPage>
);
