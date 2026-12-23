"use client";

import { Copy, Ellipsis, type LucideIcon, Pencil, Reply, SmilePlus, Trash2, Users } from "lucide-react";
import { DropdownMenu, Popover, Toolbar } from "radix-ui";
import { useRef, useState } from "react";
import { Dialog } from "@/app/ui/dialog";
import { hasReacted, QUICK_REACTIONS, type Reaction } from "@/lib/domain/reactions";
import { EmojiPicker } from "./emoji-picker";

/** What can be done with one message. Whatever is left out isn't possible. */
export type MessageActions = {
  reactions: readonly Reaction[];
  viewerId: string;
  onReact?: (emoji: string, on: boolean) => void;
  /** Opens its thread, to read or to write in. */
  onReply?: () => void;
  onCopy?: () => void;
  onWhoReacted?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
};

type Item = { label: string; Icon: LucideIcon; run: () => void; isDanger?: boolean };

const itemsOf = ({ onCopy, onWhoReacted, onEdit, onDelete }: MessageActions): Item[] => [
  ...(onCopy ? [{ label: "Copy text", Icon: Copy, run: onCopy }] : []),
  ...(onWhoReacted ? [{ label: "Who reacted", Icon: Users, run: onWhoReacted }] : []),
  ...(onEdit ? [{ label: "Edit message", Icon: Pencil, run: onEdit }] : []),
  ...(onDelete ? [{ label: "Delete message", Icon: Trash2, run: onDelete, isDanger: true }] : []),
];

type BarProps = MessageActions & {
  /** The menu or the picker is open, so the bar has to stay. */
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** After choosing something: the place in the list, not the button. */
  onDone: () => void;
};

/**
 * With a mouse or a keyboard: shown on hover, and while the keyboard is in the message. A touch opens the sheet instead.
 * One Tab stop, with the arrow keys inside. Menu and picker stay in here and not in a portal, because the club's colors
 * come from an element further up.
 */
export function ActionBar({ isOpen, onOpenChange, onDone, ...actions }: BarProps) {
  const [open, setOpen] = useState<"picker" | "menu" | null>(null);
  /** What was chosen says where the focus goes. After Escape it goes back to the button. */
  const chose = useRef(false);
  const { reactions, viewerId, onReact, onReply } = actions;

  const change = (what: "picker" | "menu") => (next: boolean) => {
    if (next) chose.current = false;
    setOpen(next ? what : null);
    onOpenChange(next);
  };
  const onCloseAutoFocus = (event: Event) => {
    if (chose.current) event.preventDefault();
  };
  function choose(run: () => void) {
    chose.current = true;
    onDone();
    setOpen(null);
    onOpenChange(false);
    run();
  }

  return (
    <Popover.Root open={open === "picker"} onOpenChange={change("picker")}>
      <DropdownMenu.Root modal={false} open={open === "menu"} onOpenChange={change("menu")}>
        <div
          // Not `invisible`: while the focus moves into it, it would be lost. This way a phone's screen reader finds it too.
          className={`absolute -top-4 right-3 z-10 rounded-md bg-ground text-ink-2 shadow-sm ring-1 ring-rule-strong ${
            isOpen
              ? ""
              : "pointer-events-none opacity-0 group-active-mouse:pointer-events-auto group-active-mouse:opacity-100 group-focus-visible:pointer-events-auto group-focus-visible:opacity-100 group-has-focus-visible:pointer-events-auto group-has-focus-visible:opacity-100"
          }`}
        >
          <Toolbar.Root aria-label="Message actions" className="flex p-0.5">
            {onReact &&
              QUICK_REACTIONS.map(({ emoji, name }) => {
                const isMine = hasReacted(reactions, emoji, viewerId);
                return (
                  // Not in a narrow window, where the bar would cover the name. The next button has them all.
                  <Toolbar.Button
                    key={emoji}
                    aria-label={`React with ${name}`}
                    aria-pressed={isMine}
                    title={name}
                    onClick={() => onReact(emoji, !isMine)}
                    className={`${BAR_BUTTON} text-base leading-none max-tablet:hidden ${isMine ? "bg-card ring-1 ring-club-ink ring-inset" : ""}`}
                  >
                    <span aria-hidden className="font-emoji">
                      {emoji}
                    </span>
                  </Toolbar.Button>
                );
              })}
            {onReact && (
              <Popover.Trigger asChild>
                <Toolbar.Button aria-label="Choose an emoji" title="Choose an emoji" className={BAR_BUTTON}>
                  <SmilePlus aria-hidden size={18} strokeWidth={1.75} />
                </Toolbar.Button>
              </Popover.Trigger>
            )}
            {onReply && (
              <Toolbar.Button
                aria-label="Reply in thread"
                title="Reply in thread"
                onClick={onReply}
                className={BAR_BUTTON}
              >
                <Reply aria-hidden size={18} strokeWidth={1.75} />
              </Toolbar.Button>
            )}
            <DropdownMenu.Trigger asChild>
              <Toolbar.Button aria-label="More actions" title="More actions" className={BAR_BUTTON}>
                <Ellipsis aria-hidden size={18} strokeWidth={1.75} />
              </Toolbar.Button>
            </DropdownMenu.Trigger>
          </Toolbar.Root>
          <Popover.Content
            aria-label="Choose an emoji"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            onCloseAutoFocus={onCloseAutoFocus}
            className={`${FLOATING} flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] flex-col p-2.5`}
          >
            <EmojiPicker autoFocus onPick={(emoji) => choose(() => onReact?.(emoji, true))} />
          </Popover.Content>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            collisionPadding={8}
            onCloseAutoFocus={onCloseAutoFocus}
            className={`${FLOATING} min-w-48 p-1.5`}
          >
            {itemsOf(actions).map(({ label, Icon, run, isDanger }) => (
              <DropdownMenu.Item
                key={label}
                onSelect={() => choose(run)}
                className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-base outline-none data-highlighted:bg-card data-highlighted:ring-2 data-highlighted:ring-club-ink data-highlighted:ring-inset ${isDanger ? "text-danger" : ""}`}
              >
                <Icon aria-hidden size={18} strokeWidth={1.75} />
                {label}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </div>
      </DropdownMenu.Root>
    </Popover.Root>
  );
}

const FLOATING = "z-20 rounded-lg bg-ground text-ink shadow-lg ring-1 ring-rule";
const BAR_BUTTON =
  "focus-ring grid size-8 place-items-center rounded-sm -outline-offset-2 hover:bg-card data-[state=open]:bg-card";

type SheetProps = MessageActions & { title: string; quote: string; onClose: () => void };

/** The same for a touch screen, after holding a message. */
export function ActionSheet({ title, quote, onClose, ...actions }: SheetProps) {
  const [isPicking, setIsPicking] = useState(false);
  const [wasPicking, setWasPicking] = useState(false);
  const { reactions, viewerId, onReact, onReply } = actions;
  const items = [
    ...(onReply ? [{ label: "Reply in thread", Icon: Reply, run: onReply, isDanger: false }] : []),
    ...itemsOf(actions),
  ];
  return (
    <Dialog
      isSheet
      title={isPicking ? "Choose an emoji" : title}
      text={isPicking ? undefined : <span className="line-clamp-2 break-words">{quote}</span>}
      onClose={onClose}
    >
      {(close) =>
        isPicking ? (
          <div className="flex h-[min(26rem,60dvh)] flex-col gap-2 pt-3">
            <EmojiPicker
              onPick={(emoji) => {
                close();
                onReact?.(emoji, true);
              }}
            />
            <button type="button" autoFocus onClick={() => setIsPicking(false)} className={`${SHEET_ROW} shrink-0`}>
              Back
            </button>
          </div>
        ) : (
          <>
            {onReact && (
              <div role="group" aria-label="React" className="flex justify-between gap-1 pt-4 pb-2">
                {QUICK_REACTIONS.map(({ emoji, name }) => {
                  const isMine = hasReacted(reactions, emoji, viewerId);
                  return (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={`React with ${name}`}
                      aria-pressed={isMine}
                      onClick={() => {
                        close();
                        onReact(emoji, !isMine);
                      }}
                      className={`${SHEET_EMOJI} text-[1.375rem] leading-none ${isMine ? "ring-1 ring-club-ink ring-inset" : ""}`}
                    >
                      <span aria-hidden className="font-emoji">
                        {emoji}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-label="Choose an emoji"
                  // Back from the picker, whose button is gone.
                  autoFocus={wasPicking}
                  onClick={() => {
                    setIsPicking(true);
                    setWasPicking(true);
                  }}
                  className={`${SHEET_EMOJI} text-ink-2`}
                >
                  <SmilePlus aria-hidden size={20} strokeWidth={1.75} />
                </button>
              </div>
            )}
            <div className="flex flex-col pt-2">
              {items.map(({ label, Icon, run, isDanger }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    close();
                    run();
                  }}
                  className={`${SHEET_ROW} ${isDanger ? "text-danger" : ""}`}
                >
                  <Icon aria-hidden size={20} strokeWidth={1.75} />
                  {label}
                </button>
              ))}
              <button type="button" onClick={close} className={`${SHEET_ROW} justify-center text-ink-2`}>
                Close
              </button>
            </div>
          </>
        )
      }
    </Dialog>
  );
}

const SHEET_EMOJI = "focus-ring grid size-12 place-items-center rounded-full bg-card";
const SHEET_ROW = "focus-ring flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-base hover:bg-card";
