import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt = "Usuals: where your club talks between meet-ups";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Each path is written out, so the build knows which files this needs.
const [antonio, albertSans, tokens, mark] = await Promise.all([
  // `next/font` only has formats that the image can't use.
  readFile(join(process.cwd(), "app/share-fonts/antonio-bold.ttf")),
  readFile(join(process.cwd(), "app/share-fonts/albert-sans-medium.ttf")),
  readFile(join(process.cwd(), "starter/tokens.css"), "utf8"),
  readFile(join(process.cwd(), "starter/logo/usuals-mark.svg"), "utf8"),
]);

/** The image can't use the stylesheet, so it reads the colors from it. */
function token(name: string, block = ":root"): string {
  const start = tokens.indexOf(`${block} {`);
  const value = tokens.slice(start, tokens.indexOf("}", start)).match(new RegExp(`--${name}: (#[0-9a-f]{6});`))?.[1];
  if (start < 0 || !value) throw new Error(`No --${name} in ${block} of tokens.css`);
  return value;
}

const CLUBS = ["towpath", "slate", "oxblood", "petrol", "plum", "midnight", "lagoon", "cocoa"].map((name) => ({
  name,
  club: token("club", `[data-club="${name}"]`),
  accent: token("accent", `[data-club="${name}"]`),
}));

function Mark({ color, width }: { color: string; width: number }) {
  const svg = mark.replace("currentColor", color);
  return <img alt="" width={width} height={width} src={`data:image/svg+xml;base64,${btoa(svg)}`} />;
}

/** Made once, during the build. */
export default function ShareImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 64,
        background: token("shell"),
        color: token("shell-text"),
        fontFamily: "Albert Sans",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginLeft: -10 }}>
        <Mark color={token("shell-text")} width={64} />
        <div style={{ fontFamily: "Antonio", fontSize: 48, lineHeight: 1 }}>usuals</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontFamily: "Antonio", fontSize: 104, lineHeight: 1.05, maxWidth: 1000 }}>
          Where your club talks between meet-ups
        </div>
        <div style={{ fontSize: 32, color: token("shell-muted") }}>A real-time chat for clubs of friends</div>
      </div>
      <div style={{ display: "flex", gap: 16 }}>
        {CLUBS.map(({ name, club, accent }) => (
          <div
            key={name}
            style={{
              width: 72,
              height: 72,
              borderRadius: 20,
              background: `linear-gradient(135deg, ${club} 62%, ${accent} 62%)`,
            }}
          />
        ))}
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: "Antonio", data: antonio, weight: 700 },
        { name: "Albert Sans", data: albertSans, weight: 500 },
      ],
    },
  );
}
