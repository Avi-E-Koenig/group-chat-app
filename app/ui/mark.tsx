type Props = {
  /** In pixels. At 24 and below it is the small cut, which doesn't read as a security shield. */
  size: number;
  /** Only where the mark stands alone. Beside the wordmark the name would be read twice. */
  label?: string;
  className?: string;
};

/** The badge from `starter/logo`, in the text color of where it stands. An `<img>` would always be black. */
export function Mark({ size, label, className = "" }: Props) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {size > 24 ? (
        <path
          fill="currentColor"
          fillRule="evenodd"
          transform="matrix(-1 0 0 1 32 0)"
          d="M7.5 3.5h17A2.5 2.5 0 0 1 27 6v9.5c0 6-4.4 10.2-11.6 11.6l-5.5 3.8c-.6.4-1.3-.1-1.1-.8l.9-3.8C6.7 24.6 5 20.7 5 15.5V6a2.5 2.5 0 0 1 2.5-2.5zM9.5 8v7a6.5 6.5 0 0 0 13 0V8H19v7a3 3 0 0 1-6 0V8z"
        />
      ) : (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M7.5 3.5h17A2.5 2.5 0 0 1 27 6v13a5 5 0 0 1-5 5l1.8 4.6c.4 1-.5 1.8-1.4 1.2L15 24h-5a5 5 0 0 1-5-5V6a2.5 2.5 0 0 1 2.5-2.5zM9.5 7.5v6a6.5 6.5 0 0 0 13 0V7.5H19v6a3 3 0 0 1-6 0V7.5z"
        />
      )}
    </svg>
  );
}
