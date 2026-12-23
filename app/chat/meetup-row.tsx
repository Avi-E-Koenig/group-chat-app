"use client";

import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/app/ui/button";
import type { Club, OpenChannel, Person } from "@/lib/domain/chat";
import { lookAt, type Meetup, type MeetupLook } from "@/lib/domain/meetup";
import type { ChatSource } from "@/lib/source/chat-source";
import { Avatar } from "./avatar";
import { GoingButton, GoingStatus, useGoing } from "./going";
import { MeetupDetails } from "./meetup-details";
import { PlanDialog } from "./meetup-form";
import { useInView } from "./use-in-view";
import { useNow, viewerZone } from "./use-now";

type Props = { source: ChatSource; club: Club; channel: OpenChannel; people: ReadonlyMap<string, Person> };

const ROW =
  "grid items-center gap-x-3 gap-y-2 px-4 py-2.5 min-h-13 tablet:mx-6 tablet:my-3 tablet:rounded-md desktop:mx-8";
const FACES = 3;

/** The channel's next meet-up, like a line on a fixture board. The states and wrap points are in DESIGN.md. */
export function MeetupRow({ source, club, channel, people }: Props) {
  const { meetup } = channel;
  const now = useNow((now) => (meetup ? lookAt(meetup, now, viewerZone()).lookAgainAt : null));
  const [open, setOpen] = useState<"plan" | "details" | null>(null);
  const row = useRef<HTMLElement>(null);
  const look = meetup && now !== null ? lookAt(meetup, now, viewerZone()) : null;

  const answer = useGoing(source, meetup);
  useInView(row, look ? meetup?.newsAt : undefined, (newsAt) => source.clubs.seeMeetups(channel.id, newsAt));

  /** What they pressed is often gone by then, so the focus goes to what has taken its place. */
  function done() {
    setOpen(null);
    row.current?.querySelector("button")?.focus();
  }
  const plan = (text: string) => (
    <Button look="secondary" className="tablet:min-h-9" onClick={() => setOpen("plan")}>
      {text}
    </Button>
  );

  return (
    <section ref={row} aria-label="Next meet-up" className="@container shrink-0">
      {!meetup ? (
        <div
          className={`${ROW} grid-cols-[1fr_auto] border-[1.5px] border-rule-strong text-ink-2 max-tablet:border-x-0`}
        >
          <p className="text-sm-strong leading-snug">When do you meet next?</p>
          {plan("Plan a meet-up")}
        </div>
      ) : !look ? (
        // The server doesn't know what time it is for them.
        <div className={`${ROW} bg-card`} />
      ) : (
        <div className={`${ROW} grid-cols-[1fr_auto] bg-card @min-[821px]:grid-cols-[auto_1fr_auto]`}>
          <When look={look} measure={meetup.measure} />
          <div className="min-w-0 @max-[820px]:col-start-1 @max-[820px]:row-start-2">
            {look.state === "canceled" ? (
              <p className="text-sm">
                <strong className="font-semibold">Canceled.</strong> {meetup.canceledReason}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setOpen("details")}
                className="focus-ring block max-w-full truncate rounded-xs py-1.5 text-left text-sm hover:underline"
              >
                <span className="hidden text-ink-2 @max-[420px]:inline">{meetup.measure} · </span>
                <span className="font-semibold">{meetup.title}</span>
                <span className="hidden text-ink-2 @min-[821px]:inline"> · {meetup.place}</span>
              </button>
            )}
            {look.ownTime && (look.state === "ahead" || look.state === "today") && (
              <p className="hidden pb-1 text-xs text-ink-2 @max-[420px]:block">{look.ownTime} for you</p>
            )}
          </div>
          <div className="flex items-center justify-end gap-3 [reading-flow:flex-visual] @max-[820px]:col-start-2 @max-[820px]:row-span-2 @max-[820px]:row-start-1 @max-[820px]:flex-col @max-[820px]:items-end @max-[820px]:gap-1.5 @max-[360px]:col-span-2 @max-[360px]:col-start-1 @max-[360px]:row-span-1 @max-[360px]:row-start-3 @max-[360px]:flex-row @max-[360px]:justify-between">
            {look.state !== "canceled" && (
              <Going meetup={meetup} people={people} went={look.state === "went"} onOpen={() => setOpen("details")} />
            )}
            {look.state === "canceled" || look.state === "went" ? (
              plan("Plan the next one")
            ) : (
              <GoingButton
                answer={answer}
                className="tablet:min-h-9 @max-[820px]:order-first @max-[360px]:order-none"
              />
            )}
          </div>
        </div>
      )}
      {look && <GoingStatus said={answer.said} className="px-4 py-2 tablet:px-6 desktop:px-8" />}
      {open === "plan" && <PlanDialog {...{ source, club, channel }} onDone={done} onClose={() => setOpen(null)} />}
      {open === "details" && meetup && look && (
        // Another one than they were changing starts over, so nobody overwrites one they haven’t seen.
        <MeetupDetails
          key={meetup.id}
          {...{ source, club, channel, people, meetup, look, answer }}
          onDone={done}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

/** Day, date or countdown, time and measure, set apart by dotted lines. */
function When({ look, measure }: { look: MeetupLook; measure: string }) {
  const { state, day, date, time, ownTime, countdown } = look;
  const isOff = state === "went" || state === "canceled";
  const strike = state === "canceled" ? "line-through" : "";
  return (
    <p
      className={`flex flex-wrap items-center gap-y-1.5 font-display text-[0.9375rem] leading-none font-semibold tracking-[0.02em] uppercase tablet:text-[1rem] @min-[821px]:flex-nowrap @min-[821px]:text-display-sm ${
        isOff ? "text-ink-3" : "text-ink"
      }`}
    >
      <Cell first>
        {state === "today" ? (
          <span className="grid h-6.5 place-items-center rounded-xs bg-club px-2 text-on-club">{day}</span>
        ) : (
          <span className={isOff ? strike : "text-club-ink"}>{day}</span>
        )}
      </Cell>
      <Cell>
        <span className={`${strike} ${countdown ? "inline-block min-w-15" : ""}`}>{countdown ?? date}</span>
      </Cell>
      <Cell>
        <span className={strike}>{time}</span>
        {ownTime && !isOff && (
          <span className="font-text text-xs font-normal tracking-normal text-ink-2 normal-case @max-[420px]:hidden">
            {" "}
            · {ownTime} for you
          </span>
        )}
      </Cell>
      {state !== "canceled" && <Cell className="@max-[420px]:hidden">{measure}</Cell>}
    </p>
  );
}

const Cell = ({ first, className = "", children }: { first?: boolean; className?: string; children: ReactNode }) => (
  <>
    {/* A screen reader would otherwise run the cells together. */}
    {!first && <span className={`sr-only ${className}`}>, </span>}
    <span
      className={`whitespace-nowrap ${first ? "pr-2.5" : "border-l-2 border-dotted border-rule-strong px-2.5 py-1"} ${className}`}
    >
      {children}
    </span>
  </>
);

type GoingProps = { meetup: Meetup; people: ReadonlyMap<string, Person>; went: boolean; onOpen: () => void };

function Going({ meetup: { goingIds }, people, went, onOpen }: GoingProps) {
  const faces = goingIds.flatMap((id) => people.get(id) ?? []).slice(0, FACES);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="focus-ring flex min-h-11 items-center tablet:min-h-9 gap-2 rounded-xs whitespace-nowrap hover:underline"
    >
      <span aria-hidden className="flex -space-x-1.5">
        {faces.map((person) => (
          <span key={person.id} className="rounded-sm ring-2 ring-card">
            <Avatar person={person} className="size-6" />
          </span>
        ))}
      </span>
      <span className="min-w-14 text-right font-display text-display-sm uppercase">
        {goingIds.length} {went ? "went" : "going"}
      </span>
    </button>
  );
}
