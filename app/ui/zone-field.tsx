import { useId, useState } from "react";

type Props = { name: string; hint: string; value: string; onChange: (zone: string) => void };

export function ZoneField({ name, hint, value, onChange }: Props) {
  const id = useId();
  const [known] = useState(() => Intl.supportedValuesOf("timeZone"));
  const zones = [...new Set([...known, value])].toSorted();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm-strong text-ink">
        Time zone
      </label>
      <select
        id={id}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-hint`}
        className="focus-ring min-h-11 w-full rounded-md border border-rule-control bg-ground px-3 text-base text-ink focus:border-club-ink"
      >
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="text-xs text-ink-2">
        {hint}
      </p>
    </div>
  );
}
