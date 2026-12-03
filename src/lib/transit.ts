/*
 * Turns TfL journeys into Movana options you can compare with walking:
 * - every walking leg is re-planned with Movana's own router and scored exactly like a walking route
 *   (lighting, crime, steps, noise, your reports and needs);
 * - stations and bus stops on the journey carry recorded-crime figures (public/data/transit-safety.json,
 *   built by scripts/build-transit-safety.mjs from data.police.uk);
 * - one option is recommended across Walk / Tube & rail / Bus, with a reason made from those facts.
 */
import type { SpatialIndices } from "@/context/DataProvider";
import { distM, lineLengthM } from "@/lib/geo";
import { chooseRoutes, formatDistance, planRoutes, scoreVariants, type NeedFlags, type ScoredVariant, type StreetFlags } from "@/lib/movana";
import type { CostContext, WalkGraph } from "@/lib/router";
import { isRail, isRide, normStation, rideInstruction, type TransitJourney, type TransitLeg } from "@/lib/tfl";
import type { CommunityReport } from "@/types/community";
import type { CamdenDatasets, LngLat, ProfilePrefs, RouteAnalysis, RouteStep, RouteVariant, ScoredSegment } from "@/types/safestride";

export type Band = "low" | "medium" | "high";
export interface TransitSafety {
  generated: string;
  stations: { source: string; months: [string, string]; items: { n: string; k: string; c: LngLat; w?: "yes" | "limited" | "no"; count: number; band: Band; top: [string, number][] }[] };
  stops: { source: string; months: [string, string]; radiusM: number; items: { n: string; r: string; c: LngLat; count: number; theft: number; robbery: number; violence: number; band: Band }[] };
  busRoutes: { source: string; period: string; routes: Record<string, { n: number; band: Band }> } | null;
}

let safetyPromise: Promise<TransitSafety | null> | null = null;
export const loadTransitSafety = () =>
  (safetyPromise ??= fetch(`${import.meta.env.BASE_URL}data/transit-safety.json`)
    .then((r) => (r.ok ? (r.json() as Promise<TransitSafety>) : null))
    .catch(() => null));

export type Tab = "walk" | "rail" | "bus";

export interface PlaceRisk {
  name: string;
  kind: "station" | "stop";
  count: number;
  band: Band;
  /** e.g. "Feb 2024 – Jan 2025" */
  period: string;
  source: string;
  top?: string;
}

export interface TransitInfo {
  tab: Exclude<Tab, "walk">;
  journey: TransitJourney;
  /** Legs with walking parts replaced by Movana's route (path drawn on the map) */
  legs: { leg: TransitLeg; coords: LngLat[]; walk: ScoredVariant | null }[];
  walkM: number;
  walkMin: number;
  changes: number;
  places: PlaceRisk[];
  busRoutes: { line: string; n: number; band: Band }[];
  lifts: string[];
  disruptions: string[];
  /** Step-free access of the stations used (OpenStreetMap wheelchair tag); buses are low-floor with a ramp */
  access: { name: string; w: "yes" | "limited" | "no" | "unknown" }[];
  /** Safety score (0-100) of the walking parts only, scored like walking routes */
  walkAdjusted: number;
  /** Extra "minutes" for stations/stops/bus routes with more recorded crime and for disruptions */
  placeMin: number;
  /** Minutes waiting before you set off (leave now / depart at) or spare before an arrive-by time */
  waitMin: number;
  /** Who checked step-free access: TfL's step-free journey planner, or Movana from station data */
  stepFreeBy: "tfl" | "movana" | null;
}

export type Option = ScoredVariant & { transit?: TransitInfo };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${y}`;
};
export const periodLabel = ([a, b]: [string, string]) => `${monthLabel(a)} – ${monthLabel(b)}`;
const CAT: Record<string, string> = {
  "theft-from-the-person": "theft from the person",
  "violent-crime": "violence",
  "public-order": "public order",
  robbery: "robbery",
  "other-theft": "other theft",
  drugs: "drugs",
  "criminal-damage-arson": "criminal damage",
  "possession-of-weapons": "weapons",
  "anti-social-behaviour": "anti-social behaviour",
  shoplifting: "shoplifting",
  burglary: "burglary",
  "vehicle-crime": "vehicle crime",
  "bicycle-theft": "bike theft",
  "other-crime": "other crime",
};

export interface TransitDeps {
  graph: WalkGraph | null;
  datasets: CamdenDatasets;
  spatial: SpatialIndices;
  planCtx: CostContext;
  prefs: ProfilePrefs;
  flags: NeedFlags;
  reports: CommunityReport[];
  streetFlags: StreetFlags;
  date: Date;
  safety: TransitSafety | null;
  lifts: Record<string, string>;
  /** true when TfL planned these journeys as step-free */
  tflStepFree: boolean;
  timeIs: "depart" | "arrive";
}

/** Movana's own best walking route for a walking leg (safest for you), or null if it can't be planned */
function walkLeg(d: TransitDeps, from: LngLat, to: LngLat): ScoredVariant | null {
  if (!d.graph || distM(from, to) < 25) return null;
  try {
    const variants = planRoutes(d.graph, d.spatial, from, to, d.planCtx).variants;
    if (!variants.length) return null;
    return chooseRoutes(scoreVariants(variants, d.datasets, d.spatial, d.prefs, d.flags, d.reports, d.streetFlags, d.date)).pick;
  } catch {
    return null;
  }
}

function placeRisk(d: TransitDeps, leg: TransitLeg, end: "from" | "to"): PlaceRisk | null {
  if (!d.safety) return null;
  const p = leg[end];
  if (isRail(leg)) {
    const s = d.safety.stations;
    let best: (typeof s.items)[number] | null = null;
    let bestD = 350;
    for (const it of s.items) {
      const dd = distM(it.c, p.c);
      if (dd < bestD) [best, bestD] = [it, dd];
    }
    if (!best) return null;
    return {
      name: best.n,
      kind: "station",
      count: best.count,
      band: best.band,
      period: periodLabel(s.months),
      source: s.source,
      top: best.top.length ? best.top.map(([k]) => CAT[k] ?? k.replace(/-/g, " ")).join(", ") : undefined,
    };
  }
  if (leg.kind === "bus") {
    const s = d.safety.stops;
    let best: (typeof s.items)[number] | null = null;
    let bestD = 80;
    for (const it of s.items) {
      const dd = distM(it.c, p.c);
      if (dd < bestD) [best, bestD] = [it, dd];
    }
    if (!best) return null;
    return {
      name: best.r ? `${best.n} (stop ${best.r})` : best.n,
      kind: "stop",
      count: best.count,
      band: best.band,
      period: periodLabel(s.months),
      source: s.source,
      top: best.theft + best.robbery > 0 ? `${best.theft} theft from the person, ${best.robbery} robbery` : undefined,
    };
  }
  return null;
}


/** Build a comparable option (ScoredVariant + transit details) from a TfL journey */
export function buildTransitOption(j: TransitJourney, tab: "rail" | "bus", idx: number, d: TransitDeps): Option {
  const legs: TransitInfo["legs"] = [];
  const coords: LngLat[] = [];
  const steps: RouteStep[] = [];
  const segments: ScoredSegment[] = [];
  const callouts: RouteAnalysis["callouts"] = [];
  let walkM = 0;
  let lit = 0, adj = 0, safety = 0;
  let dark = 0, crimes = 0, snatches = 0, havens = 0;
  let failReason: string | null = null;
  const nearbyReports: CommunityReport[] = [];
  const streets: string[] = [];
  let hasSteps = false;

  for (const leg of j.legs) {
    if (leg.kind === "walk") {
      const w = walkLeg(d, leg.from.c, leg.to.c);
      const c = w ? w.route.coordinates : leg.path;
      const m = w ? w.route.distanceM : lineLengthM(leg.path);
      legs.push({ leg, coords: c, walk: w });
      coords.push(...c);
      walkM += m;
      if (w) {
        steps.push(...w.route.steps.map((s, i) => (i === w.route.steps.length - 1 && s.instruction.toLowerCase().includes("arrive") ? { ...s, instruction: `Arrive at ${leg.to.name}` } : s)));
        for (const s of w.analysis.segments) segments.push({ ...s, index: segments.length });
        callouts.push(...w.analysis.callouts.map((c2) => ({ ...c2, id: `${idx}-${c2.id}` })));
        lit += w.analysis.wellLitPct * m;
        adj += w.adjusted * m;
        safety += w.analysis.avgSafety * m;
        dark += w.analysis.darkStretches;
        crimes += w.analysis.crimeIncidents;
        snatches += w.analysis.phoneSnatches;
        havens += w.analysis.openHavensNearby;
        hasSteps ||= w.hasSteps;
        if (w.failsNeeds) failReason ??= w.failReason;
        nearbyReports.push(...w.nearbyReports.filter((r) => !nearbyReports.includes(r)));
        for (const s of w.streets) if (!streets.includes(s)) streets.push(s);
      } else if (m > 0) {
        steps.push({ name: "walk", distanceM: m, instruction: leg.summary || `Walk to ${leg.to.name}`, location: leg.from.c });
      }
    } else {
      const m = lineLengthM(leg.path);
      legs.push({ leg, coords: leg.path, walk: null });
      coords.push(...leg.path);
      steps.push({ name: leg.line, distanceM: m, instruction: rideInstruction(leg), location: leg.from.c });
    }
  }

  const places: PlaceRisk[] = [];
  const busRoutes: TransitInfo["busRoutes"] = [];
  const lifts: string[] = [];
  const disruptions: string[] = [];
  for (const leg of j.legs.filter(isRide)) {
    for (const end of ["from", "to"] as const) {
      const r = placeRisk(d, leg, end);
      if (r && !places.some((p) => p.name === r.name)) places.push(r);
      const lift = d.lifts[normStation(leg[end].name)];
      if (lift && !lifts.includes(lift)) lifts.push(lift);
    }
    if (leg.kind === "bus" && d.safety?.busRoutes) {
      const br = d.safety.busRoutes.routes[leg.line.toUpperCase()];
      if (br && !busRoutes.some((b) => b.line === leg.line)) busRoutes.push({ line: leg.line, ...br });
    }
    for (const x of leg.disruptions) if (!disruptions.includes(x)) disruptions.push(x);
  }
  if (d.prefs.stepFree && lifts.length) failReason ??= "lift";
  // Step-free access of the stations used (TfL's step-free planner didn't answer for every trip)
  const access: TransitInfo["access"] = [];
  for (const leg of j.legs.filter(isRail)) {
    for (const end of ["from", "to"] as const) {
      let best: { n: string; w?: "yes" | "limited" | "no" } | null = null;
      let bestD = 350;
      for (const it of d.safety?.stations.items ?? []) {
        const dd = distM(it.c, leg[end].c);
        if (dd < bestD) [best, bestD] = [it, dd];
      }
      const name = best?.n ?? leg[end].name;
      if (!access.some((a) => a.name === name)) access.push({ name, w: best?.w ?? "unknown" });
    }
  }
  if (d.prefs.stepFree && !d.tflStepFree && access.some((a) => a.w === "no")) failReason ??= "station";

  const wm = Math.max(1, walkM);
  const walkAdjusted = walkM > 0 && adj > 0 ? Math.round(adj / wm) : 80;
  // Station / stop crime counts fully when you ask to avoid crime (Night-safe), lightly otherwise
  const crimeWeight = d.prefs.avoidCrime ? 1.5 : 0.5;
  const BAND_MIN: Record<Band, number> = { low: 0, medium: 1, high: 3 };
  const placeMin =
    places.reduce((s2, p) => s2 + BAND_MIN[p.band], 0) * crimeWeight + busRoutes.reduce((s2, b2) => s2 + BAND_MIN[b2.band] * 0.6, 0) * crimeWeight + (disruptions.length ? 5 : 0);
  const adjusted = Math.max(0, Math.min(100, Math.round(walkAdjusted - placeMin * 2)));
  const totalM = steps.reduce((s, x) => s + x.distanceM, 0);
  const walkMin = j.legs.filter((l) => l.kind === "walk").reduce((s, l) => s + l.durationMin, 0);

  const route: RouteVariant = { coordinates: coords, distanceM: totalM, durationS: j.durationMin * 60, steps };
  const analysis: RouteAnalysis = {
    segments,
    durationMin: j.durationMin,
    distanceM: walkM,
    wellLitPct: walkM > 0 ? Math.round(lit / wm) : 100,
    darkStretches: dark,
    crimeIncidents: crimes,
    phoneSnatches: snatches,
    openHavensNearby: havens,
    avgSafety: walkM > 0 ? Math.round(safety / wm) : 80,
    callouts,
  };
  return {
    key: `${tab}-${idx}`,
    route,
    analysis,
    adjusted,
    reportPenalty: 0,
    userInputPenalty: 0,
    hasSteps,
    failsNeeds: failReason !== null,
    failReason,
    nearbyReports,
    streets,
    transit: {
      tab,
      journey: j,
      legs,
      walkM,
      walkMin,
      changes: Math.max(0, j.legs.filter(isRide).length - 1),
      places,
      busRoutes,
      lifts,
      disruptions,
      access,
      walkAdjusted,
      placeMin,
      waitMin: Math.max(0, Math.round((d.timeIs === "arrive" ? d.date.getTime() - j.arr.getTime() : j.dep.getTime() - d.date.getTime()) / 60_000)),
      stepFreeBy: d.prefs.stepFree ? (d.tflStepFree ? "tfl" : "movana") : null,
    },
  };
}

/**
 * How Movana compares options (lower is better), in minutes:
 *  door-to-door time (including the wait for the departure)
 *  + walking minutes weighted by how unsafe that walking is (scored like walking routes; counts 3× more with
 *    Night-safe / avoid-crime needs) — so a short walk through a hotspot isn't judged like a long one
 *  + a few minutes for stations / stops with more recorded crime against people, and for disruptions
 *  + extra weight on walking when walking is hard for you (step-free needs)
 *  + 2 minutes per boarding (getting to the platform or stop and getting on).
 * Options that fail a need go last.
 */
export function optionCost(v: Option, prefs: ProfilePrefs): number {
  const safetyK = prefs.avoidCrime || prefs.brightMainRoads ? 1.5 : 0.5;
  const walkMin = v.transit ? v.transit.walkMin : v.analysis.durationMin;
  const walkAdj = v.transit ? v.transit.walkAdjusted : v.adjusted;
  const walkK = prefs.stepFree ? 0.5 : 0;
  return (v.failsNeeds ? 1000 : 0) + totalMin(v) + walkMin * safetyK * ((100 - walkAdj) / 100) + walkMin * walkK + (v.transit?.placeMin ?? 0) + (v.transit ? (v.transit.changes + 1) * 2 : 0);
}

/** Door-to-door minutes including the wait for the departure you'd catch */
export const totalMin = (v: Option) => v.analysis.durationMin + (v.transit?.waitMin ?? 0);

export const bestOf = (opts: Option[], prefs: ProfilePrefs) => [...opts].sort((a, b) => optionCost(a, prefs) - optionCost(b, prefs))[0] ?? null;

export interface Recommendation {
  tab: Tab;
  option: Option;
  reason: string;
}

/** Pick one option across the tabs and explain why, using only facts we have */
export function recommend(best: Partial<Record<Tab, Option | null>>, prefs: ProfilePrefs): Recommendation | null {
  const entries = (Object.entries(best) as [Tab, Option | null][]).filter((e): e is [Tab, Option] => !!e[1]);
  if (!entries.length) return null;
  entries.sort((a, b) => optionCost(a[1], prefs) - optionCost(b[1], prefs));
  const [tab, option] = entries[0]!;
  const others = entries.slice(1).map((e) => e[1]);
  const reasons: string[] = [];
  const walk = best.walk ?? null;
  const night = prefs.avoidCrime || prefs.brightMainRoads;
  if (option.failsNeeds) reasons.push("no option fully meets your needs");
  if (tab === "walk") {
    const t = others.filter((o) => !o.failsNeeds);
    const quickest = t.sort((a, b) => totalMin(a) - totalMin(b))[0];
    if (quickest && totalMin(quickest) >= totalMin(option) - 3) reasons.push("walking is about as quick");
    if (night) reasons.push(`${option.analysis.wellLitPct}% of the walk is well lit`);
    const riskiest = others.flatMap((o) => o.transit?.places ?? []).find((p) => p.band === "high");
    if (riskiest && night) reasons.push(`${riskiest.name} has more recorded crime against people than most`);
    if (others.some((o) => o.failsNeeds) && prefs.stepFree) reasons.push("public transport options aren't step-free");
  } else if (option.transit) {
    const tr = option.transit;
    if (walk) {
      const saved = totalMin(walk) - totalMin(option);
      if (saved >= 3) reasons.push(`${saved} min quicker than walking`);
      if (walk.route.distanceM - tr.walkM > 300) reasons.push(`only ${formatDistance(tr.walkM)} on foot instead of ${formatDistance(walk.route.distanceM)}`);
      if (night && option.analysis.wellLitPct > walk.analysis.wellLitPct + 5) reasons.push(`the walking parts are ${option.analysis.wellLitPct}% well lit (walking all the way: ${walk.analysis.wellLitPct}%)`);
      if (walk.failsNeeds && !option.failsNeeds) reasons.push(walk.failReason === "steps" ? "the walking route has steps" : "the walking route uses a street you blocked");
    }
    const low = tr.places.filter((p) => p.band === "low").map((p) => p.name);
    if (low.length && night) reasons.push(`fewer recorded crimes against people at ${low.slice(0, 2).join(" and ")}`);
    if (prefs.stepFree && !option.failsNeeds) {
      if (tr.stepFreeBy === "tfl") reasons.push("step-free according to TfL");
      else if (tr.access.length === 0) reasons.push("buses are low-floor with a ramp");
      else if (tr.access.every((a) => a.w === "yes")) reasons.push("step-free stations");
    }
    if (!tr.changes) reasons.push("no changes");
  }
  if (!reasons.length) {
    const soonest = entries.every(([, o]) => totalMin(option) <= totalMin(o));
    reasons.push(soonest ? "gets you there soonest" : "best balance of time and safety for your needs");
  }
  const shown = reasons.slice(0, 3);
  // Be upfront about higher-crime stations or stops on the recommended journey when safety matters to you
  const high = option.transit?.places.find((p) => p.band === "high");
  if (high && night) shown.push(`note: ${high.name} has more recorded crime against people than most`);
  const s = shown.join("; ");
  return { tab, option, reason: s.charAt(0).toUpperCase() + s.slice(1) };
}
