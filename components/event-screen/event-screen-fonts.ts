import { Cormorant_Garamond, Oswald, Pacifico, Rubik } from "next/font/google";

// Saturday's one-off screens. Oswald for numbers and names — narrow, so a five-digit
// blind still fits — Cormorant for the grand final's titles, Rubik's heaviest italic for
// the side event's comic panels, and Pacifico for the neon "Mystery Bounty" (Latin only,
// and only Latin is set in it). Served from our own origin by next/font.
const oswald = Oswald({
  display: "swap",
  subsets: ["cyrillic", "latin"],
  variable: "--font-event-condensed",
  weight: ["400", "500", "600", "700"],
});

const cormorant = Cormorant_Garamond({
  display: "swap",
  style: ["normal", "italic"],
  subsets: ["cyrillic", "latin"],
  variable: "--font-event-serif",
  weight: ["500", "600", "700"],
});

const rubik = Rubik({
  display: "swap",
  style: ["italic"],
  subsets: ["cyrillic", "latin"],
  variable: "--font-event-comic",
  weight: ["800", "900"],
});

const pacifico = Pacifico({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-event-script",
  weight: "400",
});

export const EVENT_SCREEN_FONT_CLASSES = [oswald, cormorant, rubik, pacifico]
  .map((font) => font.variable)
  .join(" ");
