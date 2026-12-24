import type { ReactNode } from "react";

type ChoicesProps = {
  legend: string;
  name: string;
  options: Record<string, string>;
  value: string;
  onChange: (value: string) => void;
  children: (value: string) => ReactNode;
};

/** Radio buttons that look like what they choose. The arrow keys work as in any other group. */
export function Choices({ legend, name, options, value, onChange, children }: ChoicesProps) {
  return (
    <fieldset>
      <legend className="text-sm-strong">
        {legend} <span className="font-normal text-ink-2">{options[value]}</span>
      </legend>
      <div className="flex flex-wrap gap-2.5 pt-2.5">
        {Object.entries(options).map(([option, label]) => (
          <label key={option} title={label} className="cursor-pointer">
            <input
              type="radio"
              name={name}
              value={option}
              checked={option === value}
              onChange={() => onChange(option)}
              aria-label={label}
              className="peer sr-only"
            />
            <span className="block rounded-lg border-2 border-transparent p-0.5 outline-offset-2 outline-club-ink peer-checked:border-ink forced-colors:border-[Canvas] forced-colors:peer-checked:border-[CanvasText] *:forced-color-adjust-none peer-focus-visible:outline-2">
              {children(option)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
