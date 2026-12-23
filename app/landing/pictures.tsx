import { AtSign, Bell, BellOff, Check, Moon } from "lucide-react";
import { getImageProps } from "next/image";
import type { ReactNode } from "react";
import { Avatar } from "@/app/chat/avatar";
import { Crest } from "@/app/chat/crest";
import { COLOR_PAIRS, CRESTS } from "@/lib/domain/club";
import cinema from "@/public/photos/photo-1517604931442-7e0c8ed2963c.jpg";

// Pictures of the product, built from its tokens so that they can't go stale. Whoever shows one hides it from screen
// readers. The people and what they say are from the guest clubs. No dates: they would soon be in the past.

/** A channel of Lockside Runners, cut off at the bottom like the conversation goes on. */
export const ChannelPicture = () => (
  <>
    <ChannelName>thursday-run</ChannelName>
    <Sheet>
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2.5 rounded-t-lg bg-card px-4 py-3.5 tablet:px-5">
        <Fixture cells={["Thu", "19:00", "8.2 km"]} className="text-display-sm max-[21rem]:*:last:hidden" />
        <Going />
        <p className="min-w-0 truncate text-sm-strong leading-snug">Canal loop to Lock 17</p>
        <Faces seeds={["fran", "dele", "ines"]} count={11} />
      </div>
      <div className="flex flex-col gap-4 px-4 pt-5 tablet:px-5">
        <Message by="Tomasz Nowak" seed="tomasz">
          Is the towpath lit past Lock 12? It was pitch black last week.
        </Message>
        <Message
          by="Becky O’Hara"
          seed="becky"
          reactions={[
            ["🙏", 4, true],
            ["🔦", 7],
          ]}
        >
          Lit as far as 14, then it’s head torches. Bring yours.
        </Message>
        <Message by="Callum Reid" seed="callum" reactions={[["🙌", 3]]}>
          First time coming. Is it fine to just turn up?
        </Message>
        <p className="flex items-center gap-2 pb-6 text-xs text-ink-2">
          {/* Three times and then still: nobody can stop it. */}
          <span className="typing-dots flex gap-0.75 rounded-md bg-card px-2 py-1.5 *:[animation-iteration-count:3]!">
            <i />
            <i />
            <i />
          </span>
          Becky is typing…
        </p>
      </div>
    </Sheet>
  </>
);

/** The meet-up row, as large as a poster. */
export const MeetupPicture = () => (
  <>
    <ChannelName>squad-night</ChannelName>
    <Sheet>
      <div className="@container rounded-t-lg bg-card">
        <div className="flex flex-col gap-5 px-4 py-6 tablet:px-6">
          {/* As wide as the row, whatever its width. */}
          <Fixture cells={["Fri", "21:00", "5-stack"]} className="text-[9.6cqw] leading-none font-semibold" />
          <p className="text-lg text-balance">Squad night: ranked, one win off promotion</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Faces seeds={["kofi", "lena", "ama", "rui"]} count={4} />
            <Going />
          </div>
        </div>
      </div>
      <div className="px-4 py-5 tablet:px-6">
        <Message by="Lena Brandt" seed="lena">
          In from 9. Need to eat first.
        </Message>
      </div>
    </Sheet>
  </>
);

/** Every pair a club can choose, each with a crest. */
export const ColorsPicture = () => (
  <div className="grid grid-cols-4 gap-2.5 pb-12 desktop:gap-4 desktop:pb-20">
    {Object.keys(COLOR_PAIRS).map((pair, index) => (
      <span
        key={pair}
        data-club={pair}
        className="grid aspect-square place-items-center rounded-xl bg-club text-accent *:size-2/5"
      >
        <Crest name={Object.keys(CRESTS)[index]!} size={48} />
      </span>
    ))}
  </div>
);

export function ThreadPicture() {
  // Only the props: the component would bring its script.
  const { props: photo } = getImageProps({ src: cinema, alt: "", sizes: "(min-width: 47.5rem) 21rem, 80vw" });
  return (
    <>
      <ChannelName>friday-film</ChannelName>
      <Sheet>
        <div className="flex flex-col gap-4 px-4 py-6 tablet:px-6">
          <Message
            by="Clara Jensen"
            seed="clara"
            reactions={[
              ["🍿", 6, true],
              ["❤️", 4],
            ]}
          >
            Last time at the Prince Charles. Row K, as usual.
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- both are in the props */}
            <img {...photo} className="mt-2 h-auto w-full max-w-85 rounded-md bg-card" />
          </Message>
          <p className="-mt-1.5 flex items-center gap-2 pl-11 tablet:pl-13">
            <span className="flex gap-0.5">
              {["ollie", "femi", "nadia"].map((seed) => (
                <Face key={seed} seed={seed} className="size-5" />
              ))}
            </span>
            <span className="text-sm-strong text-club-ink">5 replies</span>
          </p>
        </div>
      </Sheet>
    </>
  );
}

export const LevelsPicture = () => (
  <>
    <ChannelName>spoilers-ch-1-12</ChannelName>
    <Sheet>
      <ul className="flex flex-col gap-1 px-2 py-4 tablet:px-3">
        <Level icon={<Bell />} name="Everything" hint="Every new message counts." />
        <Level icon={<AtSign />} name="Mentions only" hint="Only mentions and replies in your threads count." chosen />
        <Level icon={<BellOff />} name="Muted" hint="Only mentions of you and changes to meet-ups get through." />
      </ul>
      <p className="mx-4 flex items-center gap-3 border-t border-rule px-1 py-5 text-sm tablet:mx-5">
        <Moon size={20} strokeWidth={1.75} className="shrink-0 text-ink-3" />
        <span>
          <span className="font-semibold">Quiet hours</span> from 22:00 until 08:00
        </span>
      </p>
    </Sheet>
  </>
);

const ChannelName = ({ children }: { children: string }) => (
  <p className="truncate pb-4 font-display text-[1.5rem] leading-none font-bold text-on-club">
    <span className="text-accent">#</span> {children}
  </p>
);

const Sheet = ({ children }: { children: ReactNode }) => (
  <div className="rounded-t-lg bg-ground text-ink">{children}</div>
);

const Fixture = ({ cells, className }: { cells: [string, ...string[]]; className: string }) => (
  <p className={`flex items-center font-display uppercase ${className}`}>
    {cells.map((cell, index) => (
      <span
        key={cell}
        className={`whitespace-nowrap ${
          index === 0 ? "pr-[0.6em] text-club-ink" : "border-l-2 border-dotted border-rule-strong px-[0.6em] py-[0.2em]"
        }`}
      >
        {cell}
      </span>
    ))}
  </p>
);

const Going = () => (
  <span className="flex min-h-9 items-center gap-1.5 justify-self-end rounded-md bg-club px-3.5 text-sm-strong whitespace-nowrap text-on-club">
    <Check size={16} />
    I’m going
  </span>
);

const Faces = ({ seeds, count }: { seeds: string[]; count: number }) => (
  <span className="flex items-center gap-2">
    <span className="flex -space-x-1.5">
      {seeds.map((seed) => (
        <span key={seed} className="rounded-sm ring-2 ring-card">
          <Face seed={seed} className="size-6" />
        </span>
      ))}
    </span>
    <span className="font-display text-display-sm whitespace-nowrap uppercase">{count} going</span>
  </span>
);

const Face = ({ seed, className }: { seed: string; className?: string }) => (
  <Avatar person={{ id: seed, name: seed, avatarSeed: seed }} className={className} />
);

type MessageProps = { by: string; seed: string; reactions?: [string, number, boolean?][]; children: ReactNode };

const Message = ({ by, seed, reactions = [], children }: MessageProps) => (
  <div className="flex gap-3">
    <Face seed={seed} />
    <div className="min-w-0 flex-1">
      <p className="text-base-strong">{by}</p>
      <div className="text-base">{children}</div>
      {reactions.length > 0 && (
        <p className="flex gap-1.5 pt-1.5">
          {reactions.map(([emoji, count, isMine]) => (
            <span
              key={emoji}
              className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs-strong ${
                isMine ? "border-club-ink bg-card" : "border-rule-strong bg-ground"
              }`}
            >
              <span className="font-emoji text-sm leading-none">{emoji}</span>
              {count}
            </span>
          ))}
        </p>
      )}
    </div>
  </div>
);

const Level = ({ icon, name, hint, chosen }: { icon: ReactNode; name: string; hint: string; chosen?: boolean }) => (
  <li className={`flex items-start gap-3 rounded-md px-3 py-3 ${chosen ? "bg-card" : ""}`}>
    <span className={`[&>svg]:size-5 [&>svg]:stroke-[1.75] ${chosen ? "text-club-ink" : "text-ink-3"}`}>{icon}</span>
    <span className="flex flex-1 flex-col">
      <span className="text-base-strong">{name}</span>
      <span className="text-sm text-ink-2">{hint}</span>
    </span>
    {chosen && <Check size={20} className="text-club-ink" />}
  </li>
);
