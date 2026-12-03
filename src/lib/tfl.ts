/*
 * Public transport via the TfL Unified API (api.tfl.gov.uk, open data, no key needed at low volume).
 * - Journey Planner: real lines, times and stops; step-free journeys when your needs ask for it.
 * - Lift disruptions: live "no step-free access" notices per station.
 * Responses are parsed into small Movana types; the parsing is pure so it can be tested on a recorded sample.
 */
import type { LngLat } from "@/types/safestride";

export type TransportMode = "walk" | "tube" | "overground" | "rail" | "bus";
export type TransportModes = Record<TransportMode, boolean>;
export const ALL_MODES: TransportModes = { walk: true, tube: true, overground: true, rail: true, bus: true };
export const MODE_LABEL: Record<TransportMode, string> = {
  walk: "Walk",
  tube: "Tube",
  overground: "Overground & Elizabeth line",
  rail: "National Rail",
  bus: "Bus",
};
/** TfL Journey Planner mode ids for each Movana mode */
const TFL_MODES: Record<Exclude<TransportMode, "walk">, string[]> = {
  tube: ["tube"],
  overground: ["overground", "elizabeth-line", "dlr"],
  rail: ["national-rail"],
  bus: ["bus"],
};

export type LegKind = "walk" | "tube" | "overground" | "elizabeth-line" | "dlr" | "rail" | "bus" | "other";

export interface TransitLeg {
  kind: LegKind;
  /** Line name or bus number ("Northern", "214"); empty for walking */
  line: string;
  summary: string;
  detailed: string;
  from: { name: string; c: LngLat };
  to: { name: string; c: LngLat };
  dep: Date;
  arr: Date;
  durationMin: number;
  /** Path from TfL ([lon, lat]) */
  path: LngLat[];
  /** Stops passed on a ride (TfL stopPoints, excluding the boarding stop) */
  stops: number;
  disruptions: string[];
}

export interface TransitJourney {
  dep: Date;
  arr: Date;
  durationMin: number;
  legs: TransitLeg[];
}

const RAIL_KINDS: LegKind[] = ["tube", "overground", "elizabeth-line", "dlr", "rail"];
export const isRide = (l: TransitLeg) => l.kind !== "walk";
export const isRail = (l: TransitLeg) => RAIL_KINDS.includes(l.kind);

/** TfL line colours (from TfL's published line colour standard) for drawing ride legs */
const LINE_COLOURS: Record<string, string> = {
  bakerloo: "#B36305",
  central: "#E32017",
  circle: "#FFD300",
  district: "#00782A",
  "hammersmith & city": "#F3A9BB",
  jubilee: "#A0A5A9",
  metropolitan: "#9B0056",
  northern: "#000000",
  piccadilly: "#003688",
  victoria: "#0098D4",
  "waterloo & city": "#95CDBA",
};
export function legColour(l: TransitLeg): string {
  if (l.kind === "bus") return "#DC241F";
  if (l.kind === "overground") return "#EE7C0E";
  if (l.kind === "elizabeth-line") return "#6950A1";
  if (l.kind === "dlr") return "#00A4A7";
  if (l.kind === "rail") return "#5B6770";
  return LINE_COLOURS[l.line.toLowerCase()] ?? "#0019A8";
}

function legKind(id: string): LegKind {
  if (id === "walking") return "walk";
  if (id === "national-rail") return "rail";
  if (["tube", "overground", "elizabeth-line", "dlr", "bus"].includes(id)) return id as LegKind;
  return "other";
}

const toDate = (s: string) => new Date(s); // TfL returns UK local time without offset; parsed as local time

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseJourneys(json: any): TransitJourney[] {
  const out: TransitJourney[] = [];
  for (const j of json?.journeys ?? []) {
    const legs: TransitLeg[] = (j.legs ?? []).map((l: any): TransitLeg => {
      let path: LngLat[] = [];
      try {
        path = (JSON.parse(l.path?.lineString ?? "[]") as [number, number][]).map(([lat, lon]) => [lon, lat]);
      } catch {
        path = [];
      }
      const from = { name: cleanName(l.departurePoint?.commonName ?? ""), c: [l.departurePoint?.lon, l.departurePoint?.lat] as LngLat };
      const to = { name: cleanName(l.arrivalPoint?.commonName ?? ""), c: [l.arrivalPoint?.lon, l.arrivalPoint?.lat] as LngLat };
      if (path.length < 2) path = [from.c, to.c];
      const kind = legKind(l.mode?.id ?? "");
      const opt = l.routeOptions?.[0];
      return {
        kind,
        line: kind === "walk" ? "" : (opt?.lineIdentifier?.name ?? opt?.name ?? "").replace(/ line$/i, ""),
        summary: l.instruction?.summary ?? "",
        detailed: l.instruction?.detailed ?? "",
        from,
        to,
        dep: toDate(l.departureTime),
        arr: toDate(l.arrivalTime),
        durationMin: l.duration ?? 0,
        path,
        stops: kind === "walk" ? 0 : (l.path?.stopPoints?.length ?? 0),
        disruptions: (l.disruptions ?? []).map((d: any) => String(d.description ?? "")).filter(Boolean),
      };
    });
    if (!legs.some(isRide)) continue; // walking-only answers are covered by Movana's own router
    out.push({ dep: toDate(j.startDateTime), arr: toDate(j.arrivalDateTime), durationMin: j.duration, legs });
  }
  return out;
}

/** "Kentish Town Rail Station" → "Kentish Town", "Camden Town Underground Station" → "Camden Town" */
export function cleanName(s: string): string {
  return s
    .replace(/\s+(Underground|Rail|DLR|Overground)?\s*Station$/i, "")
    .replace(/\s+Station$/i, "")
    .replace(/^London\s+(St Pancras|Euston|King's Cross)/, "$1")
    .trim();
}

/** Short instruction for a ride leg: "Northern line to Euston · 3 stops" / "Bus 214 to Camden Gardens · 5 stops" */
export function rideInstruction(l: TransitLeg): string {
  const stops = l.stops > 0 ? ` · ${l.stops} stop${l.stops === 1 ? "" : "s"}` : "";
  if (l.kind === "bus") return `Bus ${l.line} to ${l.to.name}${stops}`;
  if (l.kind === "tube") return `${l.line} line to ${l.to.name}${stops}`;
  return `${l.line || "Train"} to ${l.to.name}${stops}`;
}

/* ------------------------------------------------------------------ */

const API = "https://api.tfl.gov.uk";
const cache = new Map<string, Promise<TransitJourney[]>>();
const pad = (n: number) => String(n).padStart(2, "0");

export interface TransitQuery {
  from: LngLat;
  to: LngLat;
  /** "depart" for now / leave at, "arrive" for arrive by */
  timeIs: "depart" | "arrive";
  at: Date;
  modes: TransportModes;
  only: "rail" | "bus";
  stepFree: boolean;
}

export function journeyUrl(q: TransitQuery): string | null {
  const keys = (q.only === "bus" ? ["bus"] : ["tube", "overground", "rail"]) as Exclude<TransportMode, "walk">[];
  const tfl = keys.filter((k) => q.modes[k]).flatMap((k) => TFL_MODES[k]);
  if (!tfl.length) return null;
  const ll = (c: LngLat) => `${c[1].toFixed(6)},${c[0].toFixed(6)}`;
  const d = q.at;
  const p = new URLSearchParams({
    mode: [...tfl, "walking"].join(","),
    date: `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`,
    time: `${pad(d.getHours())}${pad(d.getMinutes())}`,
    timeIs: q.timeIs === "arrive" ? "Arriving" : "Departing",
    journeyPreference: "leastinterchange",
  });
  if (q.stepFree) p.set("accessibilityPreference", "StepFreeToVehicle");
  return `${API}/Journey/JourneyResults/${ll(q.from)}/to/${ll(q.to)}?${p}`;
}

export class NoJourneyError extends Error {}

export function fetchJourneys(q: TransitQuery): Promise<TransitJourney[]> {
  const url = journeyUrl(q);
  if (!url) return Promise.resolve([]);
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then(async (r) => {
      // TfL answers 404 when no journey matches (e.g. no step-free journey)
      if (r.status === 404) throw new NoJourneyError("no journey");
      if (!r.ok) throw new Error(`TfL ${r.status}`);
      return parseJourneys(await r.json());
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

let liftPromise: Promise<Record<string, string>> | null = null;
let liftAt = 0;
/** Live lift outages: station name (normalised) → TfL message */
export function fetchLiftOutages(): Promise<Record<string, string>> {
  if (!liftPromise || Date.now() - liftAt > 5 * 60_000) {
    liftAt = Date.now();
    liftPromise = fetch(`${API}/Disruptions/Lifts/v2`)
      .then((r) => (r.ok ? r.json() : []))
      .then((list: any[]) => {
        const out: Record<string, string> = {};
        for (const x of list ?? []) {
          const msg = String(x.message ?? "");
          const name = msg.split(":")[0] ?? "";
          if (name) out[normStation(name)] = msg;
        }
        return out;
      })
      .catch(() => ({}));
  }
  return liftPromise;
}

export const normStation = (s: string) =>
  cleanName(s)
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/&/g, "and")
    .replace(/\b(international|underground|overground|rail)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
