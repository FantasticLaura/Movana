import type { CSSProperties, ReactNode } from "react";

/* Palette from the Movana canvas */
export const C = {
  ink: "#18302A",
  forest: "#1E4D3A",
  green: "#1E6B4A",
  blue: "#1F6A8A",
  blueDeep: "#164C63",
  terracotta: "#C4573A",
  amber: "#F2B84B",
  purple: "#6B4FA0",
  muted: "#4B5F57",
  line: "#DCE6DF",
  chipLine: "#CFE0D6",
  land: "#E6EFE8",
  water: "#CFE4EE",
  park: "#CFE3D3",
  paleGreen: "#E9F3EC",
  paleBlue: "#E4F1F6",
  sand: "#F3EFE9",
  cream: "#F6F2EA",
};

export const FONT = "'Nunito', sans-serif";

/* Icon paths copied from the design artboards (24×24, stroke icons) */
export const ICON: Record<string, string> = {
  tube: '<circle cx="12" cy="12" r="6.5" fill="none"/><path d="M2.5 12h19" fill="none"/>',
  walk: '<circle cx="13" cy="4.5" r="1.9" fill="none"/><path d="M10.5 21l2.2-6.2-2.6-2.8 1.2-4.6 3 2.8 3 1.2M10.1 12l-2.4 3.6" fill="none"/>',
  bus: '<rect x="5" y="3.5" width="14" height="14" rx="2.5" fill="none"/><path d="M5 11h14M8 20.5v-3M16 20.5v-3" fill="none"/>',
  stairs: '<path d="M5 19h4v-4h4v-4h4V7h3" fill="none"/>',
  lift: '<rect x="6" y="4" width="12" height="16" rx="2" fill="none"/><path d="M9.5 10l2.5-2.5 2.5 2.5M9.5 14l2.5 2.5 2.5-2.5" fill="none"/>',
  accident: '<path d="M12 4.5l8.5 15h-17z" fill="none"/><path d="M12 10v4M12 16.8v.2"/>',
  closed: '<circle cx="12" cy="12" r="8" fill="none"/><path d="M7 12h10"/>',
  lighting: '<circle cx="12" cy="12" r="4" fill="none"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
  other: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3"/>',
  crime: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" fill="none"/><path d="M12 8v5M12 16v.2"/>',
  haven: '<path d="M4 11l8-7 8 7" fill="none"/><path d="M6 10v9h12v-9" fill="none"/>',
  police: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" fill="none"/><path d="M9 12l2 2 4-4" fill="none"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z" fill="none"/><path d="M3 13l9 5 9-5" fill="none"/>',
  help: '<circle cx="12" cy="12" r="9" fill="none"/><circle cx="12" cy="12" r="3.5" fill="none"/><path d="M5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/>',
  noise: '<path d="M4 10v4h4l5 4V6L8 10z" fill="none"/><path d="M16 9a4 4 0 010 6M18.5 6.5a7.5 7.5 0 010 11" fill="none"/>',
  bike: '<circle cx="6" cy="16" r="3.5" fill="none"/><circle cx="18" cy="16" r="3.5" fill="none"/><path d="M6 16l4-7h5l3 7M10 9l-1-3H7M12 16l3-7" fill="none"/>',
  route: '<circle cx="6" cy="18" r="2" fill="none"/><circle cx="18" cy="6" r="2" fill="none"/><path d="M8 18h6a3 3 0 000-6h-4a3 3 0 010-6h6" fill="none"/>',
};

export function Icon({ name, size = 20, color = "#fff", width = 2.2, style }: { name: string; size?: number; color?: string; width?: number; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      stroke={color}
      strokeWidth={width}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
      dangerouslySetInnerHTML={{ __html: ICON[name] ?? "" }}
    />
  );
}

/* Report tiles: the 6 from the design + Crime (user-requested) */
export type TileId = "accident" | "lift" | "stairs" | "closed" | "lighting" | "other" | "crime";

export const TILES: { id: TileId; label: string; category: import("@/types/community").ReportCategory }[] = [
  { id: "accident", label: "Accident", category: "personal_safety_concern" },
  { id: "lift", label: "Lift out of order", category: "broken_lift" },
  { id: "stairs", label: "Stairs", category: "unexpected_stairs" },
  { id: "closed", label: "Path closed", category: "temporary_street_closure" },
  { id: "lighting", label: "Poor lighting", category: "broken_lighting" },
  { id: "crime", label: "Crime", category: "personal_safety_concern" },
  { id: "other", label: "Other", category: "other_infrastructure" },
];

/* Map pin look (circle r17 + white ring + icon), per kind */
export const PIN: Record<string, { bg: string; fg: string; icon: string }> = {
  stairs: { bg: C.amber, fg: C.ink, icon: "stairs" },
  steps: { bg: C.amber, fg: C.ink, icon: "stairs" },
  lift: { bg: C.terracotta, fg: "#fff", icon: "lift" },
  accident: { bg: C.terracotta, fg: "#fff", icon: "accident" },
  closed: { bg: C.ink, fg: "#fff", icon: "closed" },
  blocked: { bg: C.ink, fg: "#fff", icon: "closed" },
  lighting: { bg: C.blueDeep, fg: "#fff", icon: "lighting" },
  dark: { bg: C.blueDeep, fg: "#fff", icon: "lighting" },
  crime: { bg: C.purple, fg: "#fff", icon: "crime" },
  snatch: { bg: C.purple, fg: "#fff", icon: "crime" },
  other: { bg: C.muted, fg: "#fff", icon: "other" },
  haven: { bg: C.green, fg: "#fff", icon: "haven" },
  havenClosed: { bg: "#7E9488", fg: "#fff", icon: "haven" },
  police: { bg: C.blue, fg: "#fff", icon: "police" },
  station: { bg: "#0019A8", fg: "#fff", icon: "tube" },
  busstop: { bg: "#DC241F", fg: "#fff", icon: "bus" },
};

export function pinHtml(kind: string, label?: string, small = false): string {
  const p = PIN[kind] ?? PIN.other!;
  const size = small ? 26 : 34;
  const icon = small ? 16 : 24;
  const lbl = label
    ? `<span style="margin-left:6px;height:26px;padding:0 11px;border-radius:13px;background:#fff;border:1px solid ${C.line};display:inline-flex;align-items:center;font:800 12px Nunito,sans-serif;color:${C.ink};white-space:nowrap;box-shadow:0 1px 4px rgba(24,48,42,.12)">${escapeHtml(label)}</span>`
    : "";
  return `<span style="display:inline-flex;align-items:center;cursor:pointer"><span style="width:${size}px;height:${size}px;border-radius:50%;background:${p.bg};border:3px solid #fff;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(24,48,42,.25)"><svg viewBox="0 0 24 24" width="${icon * 0.6}" height="${icon * 0.6}" stroke="${p.fg}" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round">${ICON[p.icon]}</svg></span>${lbl}</span>`;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/* Shared design pieces */

export const chip = (on: boolean, variant: "blue" | "green" = "blue"): CSSProperties => ({
  flex: "none",
  height: 44,
  padding: "0 16px",
  borderRadius: 22,
  font: `700 14px ${FONT}`,
  boxShadow: "0 2px 8px rgba(24,48,42,.12)",
  cursor: "pointer",
  ...(on
    ? { background: variant === "blue" ? C.blue : C.green, color: "#fff", border: 0 }
    : { background: "#fff", color: C.ink, border: `2px solid ${C.chipLine}` }),
});

export function Sheet({ top, children, onClose, style, label }: { top: number | string; children: ReactNode; onClose?: () => void; style?: CSSProperties; label: string }) {
  return (
    <>
      {onClose && <div onClick={onClose} style={{ position: "absolute", inset: 0, bottom: 76, background: "rgba(24,48,42,.5)", zIndex: 30 }} />}
      <section
        role="dialog"
        aria-label={label}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top,
          bottom: 76,
          background: "#fff",
          borderRadius: "28px 28px 0 0",
          padding: "10px 20px 16px",
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          gap: 12,
          overflowY: "auto",
          zIndex: 31,
          ...style,
        }}
      >
        <div style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, background: C.chipLine, flex: "none" }} />
        {children}
      </section>
    </>
  );
}

export function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div
      role="status"
      style={{
        position: "absolute",
        left: 16,
        right: 16,
        bottom: 92,
        zIndex: 80,
        background: C.ink,
        color: "#fff",
        borderRadius: 18,
        padding: "12px 16px",
        font: `700 14px ${FONT}`,
        boxShadow: "0 4px 16px rgba(24,48,42,.3)",
      }}
    >
      {text}
    </div>
  );
}

export const primaryBtn = (bg: string = C.green, h = 52): CSSProperties => ({
  height: h,
  border: 0,
  borderRadius: h / 2,
  background: bg,
  color: "#fff",
  font: `800 ${h >= 56 ? 17 : 16}px ${FONT}`,
  cursor: "pointer",
  flex: "none",
});

export const outlineBtn = (h = 48): CSSProperties => ({
  height: h,
  border: `2px solid ${C.blue}`,
  borderRadius: h / 2,
  background: "#fff",
  color: C.blueDeep,
  font: `800 15px ${FONT}`,
  cursor: "pointer",
});

export const inputStyle: CSSProperties = {
  height: 48,
  border: `2px solid ${C.chipLine}`,
  borderRadius: 24,
  padding: "0 16px",
  font: `600 15px ${FONT}`,
  color: C.ink,
  background: "#fff",
  boxSizing: "border-box",
  width: "100%",
};
