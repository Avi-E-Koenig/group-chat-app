"use client";

/**
 * For when the root layout fails, or the error page itself. It can't count on the stylesheet or the fonts, so it brings
 * its own few styles, with the browser's colors where the tokens are missing. Like the error page, it never shows why.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body
        data-club="neutral"
        style={{
          margin: 0,
          background: "var(--ground, Canvas)",
          color: "var(--ink, CanvasText)",
          fontFamily: "system-ui, sans-serif",
          lineHeight: 1.55,
        }}
      >
        <title>Something went wrong · Usuals</title>
        <main style={{ boxSizing: "border-box", maxWidth: "24.5rem", margin: "0 auto", padding: "3rem 1rem" }}>
          <h1 style={{ margin: "0 0 0.75rem", fontSize: "1.75rem", fontWeight: 700, lineHeight: 1.1 }}>
            Something went wrong
          </h1>
          <p style={{ margin: "0 0 2rem" }}>Usuals couldn’t be shown just now.</p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              minHeight: "2.75rem",
              padding: "0 1.25rem",
              border: "1px solid",
              borderRadius: "0.625rem",
              background: "var(--club, ButtonFace)",
              color: "var(--on-club, ButtonText)",
              font: "inherit",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
