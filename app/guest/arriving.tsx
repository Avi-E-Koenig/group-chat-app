import { Button } from "@/app/ui/button";

type Props = { state: "opening" | "failed" | "retrying"; onRetry: () => void };

/** Until the club is there. */
export function Arriving({ state, onRetry }: Props) {
  const isFirst = state === "opening";
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      {isFirst && <Outline />}
      <div className={isFirst ? "sr-only" : "flex flex-col items-start gap-4 px-4 py-8 tablet:px-8"}>
        <h1 className="font-display text-display-md">
          {isFirst ? "Look around as a guest" : "The clubhouse didn’t open"}
        </h1>
        {/* One element that changes its text, so a second failure is read out too. */}
        <p role="status" className="text-base text-ink-2">
          {state === "failed"
            ? "The clubs didn’t load. Check your connection and try again."
            : "Opening the clubhouse…"}
        </p>
        {!isFirst && (
          // Stays while it is busy, so the keyboard doesn't lose its place.
          <Button look="secondary" aria-disabled={state === "retrying"} onClick={() => state === "failed" && onRetry()}>
            Try again
          </Button>
        )}
      </div>
    </main>
  );
}

const BAR = "h-3.5 rounded-xs bg-card";
/** How wide the lines of each message are. */
const MESSAGES = [
  ["w-11/12", "w-3/5"],
  ["w-2/5"],
  ["w-4/5", "w-1/2"],
  ["w-3/5"],
  ["w-11/12", "w-2/3"],
  ["w-1/2"],
  ["w-3/4", "w-2/5"],
];

/** The parts of the page about where they will be. It keeps still: by DESIGN.md, only what really happens moves. */
const Outline = () => (
  <div aria-hidden data-testid="outline" className="flex min-h-0 flex-1 overflow-hidden">
    <div className="hidden w-16 shrink-0 bg-card tablet:block" />
    <div className="hidden w-68 shrink-0 border-l border-rule bg-card desktop:block" />
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center border-b border-rule bg-card px-4 tablet:h-19 tablet:bg-ground tablet:px-6 desktop:h-24 desktop:px-8">
        <div className="h-6 w-36 rounded-xs bg-rule tablet:bg-card" />
      </div>
      <div className="h-34 shrink-0 bg-card tablet:mx-6 tablet:mt-3 tablet:h-24 tablet:rounded-md desktop:mx-8 desktop:h-14" />
      <div className="mt-3 flex min-h-0 flex-1 flex-col justify-end gap-5 overflow-hidden px-4 tablet:px-6 desktop:px-8">
        {MESSAGES.map((lines, index) => (
          <div key={index} className="flex max-w-log shrink-0 gap-3">
            <div className="size-8 shrink-0 rounded-md bg-card tablet:size-10" />
            <div className="flex flex-1 flex-col gap-2.5">
              <div className={`${BAR} w-28`} />
              {lines.map((width) => (
                <div key={width} className={`${BAR} ${width}`} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-7 px-4 pb-4 tablet:px-6 desktop:px-8">
        <div className="h-14 rounded-lg bg-card tablet:h-12" />
      </div>
    </div>
  </div>
);
