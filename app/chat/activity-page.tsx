"use client";

import { CalendarClock, CalendarX2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/app/ui/button";
import { type Activity, activityText } from "@/lib/domain/activity";
import type { Club, Person } from "@/lib/domain/chat";
import { lookAt } from "@/lib/domain/meetup";
import { shortTime } from "@/lib/domain/timeline";
import type { ActivityView } from "@/lib/source/activity";
import type { ChatSource } from "@/lib/source/chat-source";
import { Avatar } from "./avatar";
import { MessagePlace, namesIn } from "./message-place";
import { FORMER_MEMBER } from "./people-list";
import { linkTo, pathOf } from "./place";
import { PlainPage } from "./settings-page";
import { useActivity } from "./use-activity";
import { useHome } from "./use-home";
import { useNow, viewerZone } from "./use-now";

type Props = {
  source: ChatSource;
  base: string;
  /** To an address below `base`. */
  onGo: (path: string) => void;
};

/** Kept in the history entry of the list, so Back finds the place again. */
type Left = { id: string; pages: number };
const leftFrom = (): Left | undefined => (typeof window === "undefined" ? undefined : window.history.state?.activity);

/** What was about them, from all of their clubs. */
export function ActivityPage({ source, base, onGo }: Props) {
  const { clubs, people } = useHome(source);
  // Before the list starts to load.
  useEffect(() => source.activity.restore(leftFrom()?.pages ?? 1), [source]);
  const view = useActivity(source);
  const { status, items, hasMore, more } = view;
  const now = useNow((now) => {
    const looks = items.flatMap((item) => ("meetup" in item && item.meetup ? [item.meetup] : []));
    return Math.min(...looks.map((meetup) => lookAt(meetup, now, viewerZone()).lookAgainAt ?? Infinity));
  });
  const list = useRef<HTMLUListElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const rowOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);

  /** The last row when they asked for more. The button may be gone afterwards, so the next row takes the focus. */
  const goOnAfter = useRef<string | null>(null);
  useEffect(() => {
    if (goOnAfter.current === null || more === "loading") return;
    const next = rowOf(goOnAfter.current)?.nextElementSibling;
    goOnAfter.current = null;
    next?.querySelector("a")?.focus();
  }, [items, more]);
  function loadMore() {
    // Not when it wasn't theirs: Safari doesn't focus a button that is clicked.
    if (document.activeElement === button.current) goOnAfter.current = items.at(-1)?.id ?? null;
    source.activity.loadMore();
  }

  /** The row they left from, when they come back to it. Everything until there loads first. */
  const [cameFrom] = useState(leftFrom);
  const backTo = useRef(cameFrom?.id);
  useEffect(() => {
    if (backTo.current === undefined || status === "loading") return;
    const row = rowOf(backTo.current)?.querySelector("a");
    // It may have gone, or they went elsewhere meanwhile.
    if (row || more !== "failed") backTo.current = undefined;
    if (document.activeElement === document.body || document.activeElement?.tagName === "H1") row?.focus();
  }, [items, status, more]);
  function go(id: string, path: string) {
    const left: Left = { id, pages: view.pages };
    window.history.replaceState({ ...window.history.state, activity: left }, "");
    onGo(path);
  }
  const clubOf = new Map(
    clubs.flatMap((club) => [...club.channels, ...club.directMessages].map(({ id }) => [id, club])),
  );

  return (
    <PlainPage title="Activity" base={base}>
      {items.length > 0 && now !== null && (
        <ul ref={list} aria-label="Activity" className="-mx-2.5 -mt-4 flex flex-col">
          {items.map((item) => {
            const club = clubOf.get(item.channelId);
            return (
              club && (
                <li key={item.id} data-row={item.id} className="border-t border-rule first:border-t-0">
                  <ActivityRow
                    {...{ item, club, people, now, base }}
                    onGo={(path) => go(item.id, path)}
                    viewerId={source.viewerId}
                  />
                </li>
              )
            );
          })}
        </ul>
      )}
      {hasMore && (
        <div className="flex flex-col items-start gap-3">
          {more === "failed" && (
            <p role="alert" className="text-sm text-danger">
              The rest didn’t load. Check your connection and try again.
            </p>
          )}
          <Button
            ref={button}
            look="secondary"
            aria-disabled={more === "loading"}
            onClick={loadMore}
            // Not called when the button goes, only when they leave it. It keeps the focus while the window is away.
            onBlur={() => document.activeElement !== button.current && (goOnAfter.current = null)}
          >
            {more === "loading" ? "Loading more…" : "Show more"}
          </Button>
        </div>
      )}
      {items.length === 0 && !hasMore && <NothingToShow status={status} onRetry={source.activity.retry} />}
    </PlainPage>
  );
}

function NothingToShow({ status, onRetry }: { status: ActivityView["status"]; onRetry: () => void }) {
  if (status === "loading") return <p className="text-base text-ink-2">Loading your activity…</p>;
  if (status === "failed") {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          Your activity didn’t load. Check your connection and try again.
        </p>
        <Button look="secondary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <p className="text-base text-ink-2">
      Nothing yet. When someone mentions you, replies in one of your threads, or changes a meet-up you’re going to, it
      shows up here.
    </p>
  );
}

type RowProps = {
  item: Activity & { isNew: boolean };
  club: Club;
  people: Person[];
  viewerId: string;
  now: number;
  base: string;
  onGo: Props["onGo"];
};

function ActivityRow({ item, club, people, viewerId, now, base, onGo }: RowProps) {
  const named = namesIn(club, people, viewerId, item.channelId);
  const path =
    "row" in item ? pathOf(club.id, item) : [club.id, item.channelId].map((part) => encodeURIComponent(part)).join("/");
  const { title, detail } = "row" in item ? aboutMessage(item, club, named) : aboutMeetup(item, now);
  return (
    <a
      {...linkTo(`${base}/${path}`, () => onGo(path))}
      className="focus-ring flex gap-3 rounded-md px-2.5 py-3 hover:bg-card"
    >
      {"row" in item ? (
        <Avatar person={named.get(item.row.authorId) ?? FORMER_MEMBER} className="size-9" />
      ) : (
        <span
          data-club={club.colorPair}
          className="grid size-9 shrink-0 place-items-center rounded-md bg-club text-accent"
        >
          {item.kind === "meetup_canceled" ? (
            <CalendarX2 aria-hidden size={20} strokeWidth={1.75} />
          ) : (
            <CalendarClock aria-hidden size={20} strokeWidth={1.75} />
          )}
        </span>
      )}
      <span className="min-w-0 flex-1">
        {item.isNew && <span className="sr-only">New: </span>}
        <span className="flex items-baseline gap-2">
          <span className={`min-w-0 break-words ${item.isNew ? "text-base-strong" : "text-base"}`}>{title}</span>
          <span className="sr-only">, </span>
          <time dateTime={item.createdAt} className="ml-auto shrink-0 text-xs text-ink-2">
            {shortTime(item.createdAt, new Date(now))}
          </time>
        </span>
        <span className="block truncate text-xs text-ink-2">
          <span className="sr-only">, </span>
          {club.name} ·{" "}
          <MessagePlace
            {...{ club, named }}
            channelId={item.channelId}
            inThread={"row" in item && item.row.parentId !== undefined}
          />
          <span className="sr-only">: </span>
        </span>
        {detail && <span className="line-clamp-2 pt-0.5 text-sm break-words">{detail}</span>}
      </span>
    </a>
  );
}

function aboutMessage(
  { kind, row }: Extract<Activity, { row: unknown }>,
  club: Club,
  named: ReadonlyMap<string, Person>,
) {
  const { name } = named.get(row.authorId) ?? FORMER_MEMBER;
  return {
    title: `${name} ${kind === "mention" ? "mentioned you" : "replied in one of your threads"}`,
    detail: activityText(row, named, [...club.channels, ...club.unjoined]),
  };
}

function aboutMeetup({ kind, meetup }: Extract<Activity, { meetup: unknown }>, now: number) {
  const isCanceled = kind === "meetup_canceled";
  if (!meetup) {
    const what = "An earlier meet-up you were going to";
    return { title: `${what} ${isCanceled ? "was canceled" : "changed"}`, detail: "" };
  }
  if (isCanceled) return { title: `${meetup.title} is canceled`, detail: meetup.canceledReason };
  const { day, date, time, ownTime } = lookAt(meetup, now, viewerZone());
  return {
    title: `${meetup.title} has a new time or place`,
    detail: `${day} ${date}, ${time}${ownTime ? ` (${ownTime} for you)` : ""} · ${meetup.place}`,
  };
}
