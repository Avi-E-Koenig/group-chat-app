import type { ComponentProps } from "react";

const STYLES = {
  primary: "bg-club text-on-club hover:bg-club-active",
  secondary: "border border-rule-strong bg-ground text-ink hover:bg-card",
};

export function Button({
  look = "primary",
  className = "",
  ...props
}: ComponentProps<"button"> & { look?: keyof typeof STYLES }) {
  return (
    <button
      className={`focus-ring min-h-11 rounded-md whitespace-nowrap px-3.5 text-sm-strong transition-colors duration-180 aria-disabled:opacity-60 ${STYLES[look]} ${className}`}
      {...props}
    />
  );
}
