/*
 * Map symbols for public transport, drawn as SVG so the map and the Layers "Map key" use the same artwork.
 * Colours follow the real TfL / National Rail marks (as chosen by the user). These marks are trademarks of
 * Transport for London and the Rail Delivery Group: permission is needed before a public release (see README).
 */
export const TFL_RED = "#DC241F";
export const TFL_BLUE = "#0019A8";
export const OVERGROUND_ORANGE = "#EE7C0E";

const roundel = (ring: string, bar: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">` +
  `<circle cx="24" cy="24" r="14" fill="#fff" stroke="${ring}" stroke-width="8"/>` +
  `<rect x="2" y="19" width="44" height="10" fill="${bar}" stroke="#fff" stroke-width="1.5"/></svg>`;

export const MAP_ICONS = {
  /** London Underground roundel: red ring, blue bar */
  "icon-tube": roundel(TFL_RED, TFL_BLUE),
  /** London Overground roundel: orange ring, blue bar */
  "icon-overground": roundel(OVERGROUND_ORANGE, TFL_BLUE),
  /** National Rail double arrow, red on white */
  "icon-rail":
    `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">` +
    `<rect x="2" y="2" width="44" height="44" rx="9" fill="#fff" stroke="${TFL_RED}" stroke-width="3"/>` +
    `<path d="M8 18.5h32M8 29.5h32" stroke="${TFL_RED}" stroke-width="4.5" fill="none"/>` +
    `<path d="M27 9l12 9.5-12 0M21 39L9 29.5h12" fill="none" stroke="${TFL_RED}" stroke-width="4.5" stroke-linejoin="miter"/>` +
    `<path d="M15 18.5L27 29.5" stroke="${TFL_RED}" stroke-width="4.5"/></svg>`,
  /** Bus stop: red roundel-style badge */
  "icon-bus":
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
    `<circle cx="20" cy="20" r="18" fill="${TFL_RED}" stroke="#fff" stroke-width="2.5"/>` +
    `<circle cx="20" cy="20" r="9.5" fill="none" stroke="#fff" stroke-width="4"/>` +
    `<rect x="6" y="17.2" width="28" height="5.6" fill="#fff"/></svg>`,
} as const;

export type MapIconId = keyof typeof MAP_ICONS;

export const svgUri = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
