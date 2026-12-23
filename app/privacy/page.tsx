import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Privacy · Usuals",
  description: "What Usuals keeps about you, who else handles it, and how to have it deleted.",
};

const CONTACT = "privacy@avi-koenig.dev";

export default function PrivacyPage() {
  return (
    <main data-club="neutral" className="flex min-h-dvh flex-col items-center bg-ground px-4 py-12 text-ink">
      <div className="flex w-full max-w-log flex-col gap-8">
        <Link href="/" className="focus-ring self-start rounded-xs font-display text-display-md">
          usuals
        </Link>
        <div className="flex flex-col gap-3">
          <h1 className="font-display text-display-lg">Privacy</h1>
          <p className="text-base">
            Usuals is a personal project by Avi Koenig, not a company. It has no ads and no tracking, and nothing about
            you is sold.
          </p>
        </div>

        <Section title="What we keep">
          <ul className="flex list-disc flex-col gap-2 pl-5">
            <li>
              <strong>Your account:</strong> your name, your email address, and your password in a form that can’t be
              turned back into it.
            </li>
            <li>
              <strong>If you continue with Google, GitHub or Discord:</strong> your name and email address there, and
              the number they know you by. We don’t keep your picture, and we can’t get into your account with them.
            </li>
            <li>
              <strong>What you do here:</strong> your clubs and channels, your messages and photos (direct ones too),
              how far you’ve read, what you’ve muted and your quiet hours.
            </li>
            <li>
              <strong>Links you send:</strong> our server opens the first one in a message to show what it leads to.
              That site sees our server, not you or who reads the message. We keep the title, text and image it gave us.
            </li>
            <li>
              <strong>Where you’re signed in:</strong> the IP address and browser of each session. A session ends, and
              that goes with it, after 30 days or when you sign out.
            </li>
            <li>
              <strong>For limits against abuse:</strong> IP addresses that sign up or sign in, and the addresses we
              emailed. Both are deleted after a day.
            </li>
          </ul>
          <p>
            Your browser redraws photos before it sends them, without the place and the camera they came with. GIFs are
            sent as they are, but not if they say where they were made. When you delete a message, its photos are
            deleted too.
          </p>
          <p>
            If you never finish signing up, there is no account. The name and email address you typed are deleted within
            two hours.
          </p>
          <p>Looking around as a guest needs no account, and what you do there never leaves your browser.</p>
        </Section>

        <Section title="Who can see it">
          <p>
            Your clubs see your name, your picture and what you write in channels they’re in. A private channel is only
            for its members, and a direct message only for the two of you. Nobody in your clubs sees your email address,
            how far you’ve read or what you’ve muted. During your quiet hours they see when those end.
          </p>
          <p>
            Messages aren’t end-to-end encrypted: whoever runs Usuals could read them in the database, and see the
            photos.
          </p>
        </Section>

        <Section title="Who handles it for us">
          <ul className="flex list-disc flex-col gap-2 pl-5">
            <li>
              <strong>Vercel</strong> runs the site, and <strong>Neon</strong> the database and the photos. Both do so
              in Frankfurt.
            </li>
            <li>
              <strong>Ably</strong> tells open tabs that something changed, who is online and who is typing. It never
              gets your messages, your name or your email address. It charges by the number of people, so we note who
              has connected this month.
            </li>
            <li>
              <strong>Forward Email</strong> delivers our emails. We only write when someone signs up with your address
              or asks for a new password.
            </li>
            <li>
              <strong>Google</strong>, <strong>GitHub</strong> and <strong>Discord</strong> only if you continue with
              them. They then know that you use Usuals, but not what you do here.
            </li>
          </ul>
        </Section>

        <Section title="Cookies">
          <p>
            One, which keeps you signed in. Continuing with Google, GitHub or Discord needs a second one for a few
            minutes, to know that it’s still you who comes back. That’s why there is no cookie banner.
          </p>
        </Section>

        <Section title="Seeing or deleting your data">
          <p className="wrap-anywhere">
            Write to{" "}
            <a href={`mailto:${CONTACT}`} className="focus-ring rounded-xs text-club-ink underline underline-offset-4">
              {CONTACT}
            </a>{" "}
            from the address of your account. We’ll send you what we have, or delete your account. Say so if your
            messages should go too: otherwise they stay in their channels, without your name.
          </p>
        </Section>

        <p className="text-sm text-ink-2">Last changed on 23 December 2026.</p>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 text-base">
      <h2 className="font-display text-display-md">{title}</h2>
      {children}
    </section>
  );
}
