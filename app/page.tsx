import Image from "next/image";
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
      <p>
        <a
          className="text-base text-club-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-club-ink"
          href="https://github.com/Avi-E-Koenig/group-chat-app"
        >
          Follow the build on GitHub
        </a>
      </p>
    </main>
  );
}
