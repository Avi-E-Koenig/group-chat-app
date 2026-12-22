import Image from "next/image";
import Link from "next/link";
import mark from "@/starter/logo/usuals-mark.svg";

/** Placeholder until the landing page (stage 6). `neutral` is the product's own look, outside any club. */
export default function Home() {
  return (
    <main
      data-club="neutral"
      className="mx-auto flex min-h-dvh max-w-page flex-col justify-center gap-6 bg-ground px-4 py-12 text-ink tablet:px-6 desktop:px-8"
    >
      <Image src={mark} alt="Usuals" width={48} height={48} priority />
      <h1 className="font-display text-display-xl text-balance tablet:text-display-2xl">
        Where your club talks between meet-ups
      </h1>
      <p className="max-w-log text-lg text-ink-2">A real-time chat for clubs of friends. We’re building it now.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/guest"
          className="focus-ring flex min-h-11 items-center rounded-md bg-club px-5 text-sm-strong text-on-club hover:bg-club-active"
        >
          Look around as a guest
        </Link>
        <Link
          href="/sign-in"
          className="focus-ring flex min-h-11 items-center rounded-md border border-rule-strong px-5 text-sm-strong hover:bg-card"
        >
          Sign in
        </Link>
      </div>
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <a
          className="focus-ring rounded-xs text-base text-club-ink underline underline-offset-4"
          href="https://github.com/Avi-E-Koenig/group-chat-app"
        >
          Follow the build on GitHub
        </a>
        <Link href="/privacy" className="focus-ring rounded-xs text-base text-club-ink underline underline-offset-4">
          Privacy
        </Link>
      </p>
    </main>
  );
}
