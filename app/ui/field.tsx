import { type ComponentProps, useId } from "react";

/** A labelled input, with an optional hint that screen readers read along with it. */
export function Field({ label, hint, ...props }: ComponentProps<"input"> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm-strong text-ink">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="focus-ring min-h-11 rounded-md border border-rule-control bg-ground px-3 text-base text-ink focus:border-club-ink"
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-ink-2">
          {hint}
        </p>
      )}
    </div>
  );
}
