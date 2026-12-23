import Link from "next/link";
import type { ComponentProps } from "react";
import { ChannelPicture, ColorsPicture, LevelsPicture, MeetupPicture, ThreadPicture } from "./landing/pictures";
import { INNER, Poster, POSTER } from "./landing/poster";
import { Mark } from "./ui/mark";

const LINK = "focus-ring rounded-xs text-sm text-ink underline underline-offset-4";

/** The landing page. `neutral` is the product's own look, and each poster is in the colors of one of the guest clubs. */
export default function Home() {
  return (
    <div data-club="neutral" className="flex min-h-dvh flex-col bg-ground text-ink">
      <header className="mx-auto flex w-full max-w-page items-center justify-between px-4 py-3 tablet:px-6 desktop:px-8 desktop:py-5">
        <p className="flex items-baseline gap-1.25 font-display text-display-lg">
          <Mark size={31} className="-ml-1.25" />
          usuals
        </p>
        <Link
          href="/sign-in"
          className="focus-ring -mr-3.5 flex min-h-11 items-center rounded-md px-3.5 text-sm-strong hover:bg-card"
        >
          Sign in
        </Link>
      </header>

      <main className="flex-1">
        <div className="grid tablet:grid-cols-2">
          <div className={`${POSTER} justify-center pt-4 pb-7 tablet:py-16`}>
            <div className={`${INNER} flex flex-col gap-4 tablet:gap-6`}>
              <h1 className="font-display text-display-xl text-balance desktop:text-display-2xl">
                Where your club talks between meet-ups
              </h1>
              <p className="max-w-110 text-base text-balance text-ink-2 tablet:text-lg tablet:font-normal">
                The group chat for runners, gamers, readers and film fans, with the next meet-up always on top.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <TryAsGuest />
                <Button href="/sign-up" className="border border-rule-strong hover:bg-card">
                  Sign up
                </Button>
              </div>
            </div>
          </div>
          <div data-club="towpath" className={`${POSTER} justify-end bg-club pt-5 tablet:pt-12`}>
            <div className={INNER}>
              <p className="sr-only">
                A run club’s channel in Usuals: Thursday’s run at the top with 11 people going, and three of them
                talking about it below.
              </p>
              <div aria-hidden>
                <ChannelPicture />
              </div>
            </div>
          </div>

          <Poster
            club="slate"
            title="The next meet-up is always at the top"
            text="See when your channel meets next and who’s coming. Say you’re in with one tap."
          >
            <MeetupPicture />
          </Poster>
          <Poster
            club="neutral"
            title="Every club has its own colors"
            text="Pick a crest and a pair of colors, and the whole club wears them. You know where you are before you’ve read a word."
          >
            <ColorsPicture />
          </Poster>
          <Poster
            club="petrol"
            title="Threads, reactions and photos"
            text="Answer in a thread, react with a tap, and put up to four photos in a message."
          >
            <ThreadPicture />
          </Poster>
          <Poster
            club="oxblood"
            title="You decide what interrupts you"
            text="Choose it for each channel, mute a whole club, or set quiet hours for the night."
          >
            <LevelsPicture />
          </Poster>
        </div>

        <section className="mx-auto flex w-full max-w-page items-center overflow-x-clip justify-between gap-12 px-4 py-16 tablet:px-6 desktop:px-8 desktop:py-28">
          <div className="flex flex-col items-start gap-5">
            <h2 className="font-display text-display-xl text-balance desktop:text-display-2xl">
              The clubhouse is open
            </h2>
            <p className="max-w-110 text-base text-balance text-ink-2 tablet:text-lg tablet:font-normal">
              Four clubs are in there, talking. You need no account, and nothing you do is saved.
            </p>
            <TryAsGuest />
          </div>
          <Mark size={280} className="-mr-11 hidden desktop:block" />
        </section>
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex w-full max-w-page flex-wrap gap-x-6 gap-y-3 px-4 py-6 tablet:px-6 desktop:px-8">
          <a className={LINK} href="https://github.com/Avi-E-Koenig/group-chat-app">
            GitHub
          </a>
          <Link className={LINK} href="/privacy">
            Privacy
          </Link>
        </div>
      </footer>
    </div>
  );
}

const Button = ({ className = "", ...props }: ComponentProps<typeof Link>) => (
  <Link
    className={`focus-ring flex min-h-12 items-center rounded-md px-5 text-sm-strong transition-colors duration-180 ${className}`}
    {...props}
  />
);

const TryAsGuest = () => (
  <Button href="/guest" className="bg-club text-on-club hover:bg-club-active">
    Try as guest
  </Button>
);
