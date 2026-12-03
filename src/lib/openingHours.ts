const DAY_INDEX: Record<string, number> = {
  Su: 0,
  Mo: 1,
  Tu: 2,
  We: 3,
  Th: 4,
  Fr: 5,
  Sa: 6,
};

interface DayRule {
  days: number[];
  ranges: { startMin: number; endMin: number }[];
  isOff: boolean;
}

function expandDays(spec: string): number[] {
  const days = new Set<number>();
  for (const part of spec.split(",")) {
    const trimmed = part.trim();
    if (trimmed.includes("-")) {
      const [a, b] = trimmed.split("-").map((s) => s.trim());
      const start = a ? DAY_INDEX[a] : undefined;
      const end = b ? DAY_INDEX[b] : undefined;
      if (start === undefined || end === undefined) continue;
      let d = start;
      for (let i = 0; i < 7; i++) {
        days.add(d);
        if (d === end) break;
        d = (d + 1) % 7;
      }
    } else {
      const idx = DAY_INDEX[trimmed];
      if (idx !== undefined) days.add(idx);
    }
  }
  return Array.from(days);
}

function parseTimeMin(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  return h * 60 + m;
}

function parseRules(openingHours: string): DayRule[] {
  const rules: DayRule[] = [];
  for (const raw of openingHours.split(";")) {
    const part = raw.trim();
    if (!part) continue;
    const match = part.match(/^([A-Za-z,\-\s]+?)\s+(off|[\d:,\-\s]+)$/);
    if (!match) continue;
    const dayPart = match[1]?.trim() ?? "";
    const timePart = match[2]?.trim() ?? "";
    const days = expandDays(dayPart);
    if (timePart.toLowerCase() === "off") {
      rules.push({ days, ranges: [], isOff: true });
      continue;
    }
    const ranges: { startMin: number; endMin: number }[] = [];
    for (const rng of timePart.split(",")) {
      const [s, e] = rng.trim().split("-");
      if (!s || !e) continue;
      const startMin = parseTimeMin(s);
      let endMin = parseTimeMin(e);
      if (endMin === 0 && startMin > 0) endMin = 24 * 60; // e.g. 07:30-00:00
      ranges.push({ startMin, endMin });
    }
    rules.push({ days, ranges, isOff: false });
  }
  return rules;
}

/**
 * Checks whether an OSM opening_hours string is open at `date`.
 * Handles "24/7", day ranges (including Su-Mo wrap), "off", and overnight hours past midnight.
 */
export function isOpen(openingHours: string | null | undefined, date: Date): boolean {
  if (!openingHours) return false;
  const trimmed = openingHours.trim();
  if (!trimmed) return false;
  if (trimmed === "24/7") return true;

  const rules = parseRules(trimmed);
  if (rules.length === 0) return false;

  const day = date.getDay();
  const prevDay = (day + 6) % 7;
  const nowMin = date.getHours() * 60 + date.getMinutes();

  // Check if open from today's schedule
  for (const rule of rules) {
    if (!rule.days.includes(day) || rule.isOff) continue;
    for (const { startMin, endMin } of rule.ranges) {
      if (endMin > startMin) {
        if (nowMin >= startMin && nowMin < endMin) return true;
      } else {
        // Overnight span (e.g., 12:00-01:00): open from startMin until midnight
        if (nowMin >= startMin) return true;
      }
    }
  }

  // Check if still open from yesterday's overnight spill past midnight
  for (const rule of rules) {
    if (!rule.days.includes(prevDay) || rule.isOff) continue;
    for (const { startMin, endMin } of rule.ranges) {
      if (endMin < startMin && nowMin < endMin) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Returns a short human label like "Opens 09:00" when closed, or "Open 24/7" / "Open now" when open.
 */
export function getOpenStatusLabel(openingHours: string | null | undefined, date: Date): string {
  if (!openingHours) return "Hours unconfirmed";
  const trimmed = openingHours.trim();
  if (trimmed === "24/7") return "Open 24/7";
  if (isOpen(trimmed, date)) return "Open now";

  const rules = parseRules(trimmed);
  const startDay = date.getDay();
  const nowMin = date.getHours() * 60 + date.getMinutes();

  for (let offset = 0; offset < 7; offset++) {
    const checkDay = (startDay + offset) % 7;
    const candidates: number[] = [];
    for (const rule of rules) {
      if (!rule.days.includes(checkDay) || rule.isOff) continue;
      for (const r of rule.ranges) {
        if (offset === 0 && r.startMin <= nowMin) continue;
        candidates.push(r.startMin);
      }
    }
    if (candidates.length > 0) {
      const next = Math.min(...candidates);
      const hh = String(Math.floor(next / 60)).padStart(2, "0");
      const mm = String(next % 60).padStart(2, "0");
      return `Closed — opens ${hh}:${mm}`;
    }
  }

  return "Closed";
}

/**
 * Returns "Open 24/7" or "Open until HH:MM" when currently open, otherwise falls back to getOpenStatusLabel.
 */
export function getOpenUntilLabel(openingHours: string | null | undefined, date: Date): string {
  if (!openingHours) return "Hours unconfirmed";
  const trimmed = openingHours.trim();
  if (trimmed === "24/7") return "Open 24/7";
  if (!isOpen(trimmed, date)) return getOpenStatusLabel(trimmed, date);

  const rules = parseRules(trimmed);
  const day = date.getDay();
  const prevDay = (day + 6) % 7;
  const nowMin = date.getHours() * 60 + date.getMinutes();

  const formatMin = (m: number) => {
    const norm = ((m % 1440) + 1440) % 1440;
    const hh = String(Math.floor(norm / 60)).padStart(2, "0");
    const mm = String(norm % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  };

  for (const rule of rules) {
    if (!rule.days.includes(day) || rule.isOff) continue;
    for (const { startMin, endMin } of rule.ranges) {
      if (endMin > startMin && nowMin >= startMin && nowMin < endMin) {
        return `Open until ${formatMin(endMin)}`;
      }
      if (endMin < startMin && nowMin >= startMin) {
        return `Open until ${formatMin(endMin)}`;
      }
    }
  }
  for (const rule of rules) {
    if (!rule.days.includes(prevDay) || rule.isOff) continue;
    for (const { startMin, endMin } of rule.ranges) {
      if (endMin < startMin && nowMin < endMin) {
        return `Open until ${formatMin(endMin)}`;
      }
    }
  }
  return "Open now";
}

/**
 * Builds a Date on a typical Friday evening (or Saturday early morning for 00:00–04:00)
 * from a slider offset in minutes since 18:00 (0 = 18:00, 300 = 23:00, 600 = 04:00).
 */
export function sliderMinutesToDate(offsetMin: number): Date {
  // Friday Nov 27 2026 18:00 local-like UTC reference so Fri/Sat night hours apply realistically
  const base = new Date(2026, 10, 27, 18, 0, 0, 0);
  return new Date(base.getTime() + offsetMin * 60 * 1000);
}

export function formatTime24(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}