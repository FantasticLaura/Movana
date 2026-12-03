import { lineString, point } from "@turf/helpers";
import pointToLineDistance from "@turf/point-to-line-distance";
import type { SpatialIndices } from "@/context/DataProvider";
import { DEMO_JOURNEYS, CAMDEN_PLACES } from "@/data/journeys";
import { evaluateReportPenalty, getEffectiveWeights, DEFAULT_WEIGHTS } from "@/lib/communityIntelligence";
import { distM, splitPolyline } from "@/lib/geo";
import { isOpen } from "@/lib/openingHours";
import { scoreRoute, computeNearestSafeHavenGuidance } from "@/lib/routeScoring";
import type { CommunityReport, PreferenceWeights, TravelMode } from "@/types/community";
import type {
  CamdenDatasets,
  LngLat,
  ProfilePrefs,
  RouteAnalysis,
  RouteVariant,
  SafeHavenProps,
  PointFeature,
} from "@/types/safestride";

/* ------------------------------------------------------------------ */
/* Coverage                                                            */
/* ------------------------------------------------------------------ */

/** London Borough of Camden bounding box (lon/lat). Extend later for all of London. */
export const CAMDEN_BBOX: [number, number, number, number] = [-0.214, 51.512, -0.105, 51.574];
export const CAMDEN_CENTER: LngLat = [-0.1426, 51.5392];

export function inCamden([lon, lat]: LngLat): boolean {
  const [w, s, e, n] = CAMDEN_BBOX;
  return lon >= w && lon <= e && lat >= s && lat <= n;
}

/* ------------------------------------------------------------------ */
/* Needs → CamZen scoring prefs                                        */
/* ------------------------------------------------------------------ */

export interface Need {
  id: string;
  label: string;
  custom?: boolean;
}

export const BUILT_IN_NEEDS: Need[] = [
  { id: "stroller", label: "Stroller" },
  { id: "broken-leg", label: "Broken leg" },
  { id: "night-safe", label: "Night-safe" },
  { id: "step-free", label: "Step-free" },
  { id: "wide-paths", label: "Wide paths" },
  { id: "low-slope", label: "Low slope" },
];

export interface NeedFlags {
  stepFree: boolean;
  brightMainRoads: boolean;
  avoidCrime: boolean;
  avoidLoudRoads: boolean;
  widePaths: boolean;
  lowSlope: boolean;
}

const KEYWORDS: { flag: keyof NeedFlags; words: string[] }[] = [
  { flag: "stepFree", words: ["step", "stair", "wheelchair", "stroller", "pram", "buggy", "crutch", "leg", "knee", "hip", "walker", "cane", "mobility"] },
  { flag: "brightMainRoads", words: ["night", "dark", "light", "vision", "sight", "blind"] },
  { flag: "avoidCrime", words: ["night", "crime", "unsafe", "safe", "alone", "harass"] },
  { flag: "avoidLoudRoads", words: ["noise", "loud", "quiet", "crowd", "autism", "anxiety", "sensory"] },
  { flag: "widePaths", words: ["wide", "narrow", "wheelchair", "stroller", "pram", "buggy", "double"] },
  { flag: "lowSlope", words: ["slope", "hill", "steep", "incline", "tire", "tired", "fatigue", "breath", "bench", "rest"] },
];

export function needFlags(needs: Need[], active: string[]): NeedFlags {
  const f: NeedFlags = { stepFree: false, brightMainRoads: false, avoidCrime: false, avoidLoudRoads: false, widePaths: false, lowSlope: false };
  for (const id of active) {
    const n = needs.find((x) => x.id === id);
    if (!n) continue;
    switch (n.id) {
      case "stroller":
      case "broken-leg":
      case "step-free":
        f.stepFree = true;
        break;
      case "night-safe":
        f.brightMainRoads = true;
        f.avoidCrime = true;
        break;
      case "wide-paths":
        f.widePaths = true;
        break;
      case "low-slope":
        f.lowSlope = true;
        break;
      default: {
        const lower = n.label.toLowerCase();
        for (const k of KEYWORDS) if (k.words.some((w) => lower.includes(w))) f[k.flag] = true;
      }
    }
  }
  return f;
}

export interface ScoringSettings {
  weights: PreferenceWeights;
  travelMode?: TravelMode;
  blockedStreets: string[];
  /** Manual toggles from "Accessibility & needs" (CamZen ProfileModal) */
  brightMainRoads: boolean;
  avoidCrime: boolean;
  avoidLoudRoads: boolean;
  stepFree: boolean;
}

export const DEFAULT_SCORING: ScoringSettings = {
  weights: { ...DEFAULT_WEIGHTS },
  blockedStreets: [],
  brightMainRoads: false,
  avoidCrime: false,
  avoidLoudRoads: false,
  stepFree: false,
};

export function buildPrefs(flags: NeedFlags, s: ScoringSettings): ProfilePrefs {
  const stepFree = flags.stepFree || s.stepFree;
  return {
    brightMainRoads: flags.brightMainRoads || s.brightMainRoads,
    avoidCrime: flags.avoidCrime || s.avoidCrime,
    avoidLoudRoads: flags.avoidLoudRoads || s.avoidLoudRoads,
    stepFree,
    blockedStreets: s.blockedStreets,
    onboardingDone: true,
    travelMode: s.travelMode ?? (stepFree ? "wheelchair" : undefined),
    weights: s.weights,
  };
}

/** Short human summary of the active needs, e.g. "Stroller and broken leg: no stairs, gentle slopes" */
export function needsSummary(needs: Need[], active: string[], flags: NeedFlags): string {
  const labels = active.map((id) => needs.find((n) => n.id === id)?.label).filter(Boolean) as string[];
  if (labels.length === 0) return "No needs selected: safest general route";
  const who = labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)!.toLowerCase()}`;
  const what: string[] = [];
  if (flags.stepFree) what.push("no stairs");
  if (flags.lowSlope) what.push("gentle slopes");
  if (flags.widePaths) what.push("wide paths");
  if (flags.brightMainRoads) what.push("well-lit streets");
  if (flags.avoidCrime) what.push("away from crime hotspots");
  if (flags.avoidLoudRoads) what.push("quieter roads");
  return what.length ? `${who}: ${what.join(", ")}` : who;
}

/* ------------------------------------------------------------------ */
/* Places & search                                                     */
/* ------------------------------------------------------------------ */

export interface PlaceResult {
  id: string;
  name: string;
  detail: string;
  coords: LngLat;
  kind: "place" | "haven" | "street" | "osm" | "pin" | "gps";
}

export interface StreetIndexEntry {
  name: string;
  coords: LngLat;
}

/** Every named street in Camden from the CamZen street-light dataset, with its centre point. */
export function buildStreetIndex(datasets: CamdenDatasets): StreetIndexEntry[] {
  const acc = new Map<string, { x: number; y: number; n: number }>();
  for (const f of datasets.streetLights.features) {
    const name = f.properties.street?.trim();
    if (!name) continue;
    const a = acc.get(name) ?? { x: 0, y: 0, n: 0 };
    a.x += f.geometry.coordinates[0];
    a.y += f.geometry.coordinates[1];
    a.n++;
    acc.set(name, a);
  }
  // Use the light closest to the centroid so the point sits on the street
  const out: StreetIndexEntry[] = [];
  for (const [name, a] of acc) {
    const c: LngLat = [a.x / a.n, a.y / a.n];
    let best = c;
    let bestD = Infinity;
    for (const f of datasets.streetLights.features) {
      if (f.properties.street !== name) continue;
      const d = distM(c, f.geometry.coordinates);
      if (d < bestD) {
        bestD = d;
        best = f.geometry.coordinates;
      }
    }
    out.push({ name, coords: best });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name));
}

export function localSearch(q: string, datasets: CamdenDatasets, streets: StreetIndexEntry[]): PlaceResult[] {
  const query = q.trim().toLowerCase();
  if (query.length < 2) return [];
  const res: PlaceResult[] = [];
  for (const p of CAMDEN_PLACES) {
    if (p.name.toLowerCase().includes(query) || p.shortName.toLowerCase().includes(query))
      res.push({ id: `place-${p.id}`, name: p.shortName, detail: p.name, coords: p.coords, kind: "place" });
  }
  for (const h of datasets.safeHavens.features) {
    if (h.properties.name.toLowerCase().includes(query) || h.properties.address.toLowerCase().includes(query))
      res.push({ id: h.properties.id, name: h.properties.name, detail: `Safe Haven · ${h.properties.address}`, coords: h.geometry.coordinates, kind: "haven" });
  }
  for (const s of streets) {
    if (s.name.toLowerCase().includes(query))
      res.push({ id: `street-${s.name}`, name: s.name, detail: "Street in Camden", coords: s.coords, kind: "street" });
    if (res.length > 14) break;
  }
  return res.slice(0, 8);
}

/** OpenStreetMap Nominatim search, limited to Camden. Called debounced (max ~1 request/second). */
export async function osmSearch(q: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const [w, s, e, n] = CAMDEN_BBOX;
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&countrycodes=gb` +
    `&viewbox=${w},${n},${e},${s}&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { signal, headers: { "Accept-Language": "en" } });
  if (!r.ok) throw new Error(`Search failed (${r.status})`);
  const data = (await r.json()) as { place_id: number; display_name: string; name?: string; lat: string; lon: string }[];
  return data
    .map((d) => {
      const coords: LngLat = [Number(d.lon), Number(d.lat)];
      const parts = d.display_name.split(",").map((x) => x.trim());
      return {
        id: `osm-${d.place_id}`,
        name: d.name || parts[0] || "Place",
        detail: parts.slice(1, 4).join(", "),
        coords,
        kind: "osm" as const,
      };
    })
    .filter((p) => inCamden(p.coords))
    .filter((p, i, all) => all.findIndex((o) => o.name === p.name && o.detail === p.detail) === i);
}

/** Nearest street name to a point, from the street-light dataset. */
export function nearestStreet(c: LngLat, spatial: SpatialIndices): string {
  for (const r of [40, 90, 200]) {
    const near = spatial.lights.queryRadius(c, r);
    if (near.length) {
      const best = near.reduce((a, b) => (distM(c, b.geometry.coordinates) < distM(c, a.geometry.coordinates) ? b : a));
      if (best.properties.street) return best.properties.street;
    }
  }
  return "Camden";
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

const OSRM = "https://routing.openstreetmap.de/routed-foot/route/v1/foot";

async function fetchOsrm(waypoints: LngLat[], alternatives: boolean, signal?: AbortSignal): Promise<RouteVariant[]> {
  const coordStr = waypoints.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(";");
  const url = `${OSRM}/${coordStr}?overview=full&geometries=geojson&steps=true${alternatives ? "&alternatives=3" : ""}`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`Routing failed (${r.status})`);
  const data = (await r.json()) as {
    code: string;
    routes?: {
      distance: number;
      duration: number;
      geometry: { coordinates: LngLat[] };
      legs: { steps: { name: string; distance: number; maneuver: { type: string; modifier?: string; location: LngLat } }[] }[];
    }[];
  };
  if (data.code !== "Ok" || !data.routes?.length) throw new Error("No walking route found");
  return data.routes.map((rt) => ({
    coordinates: rt.geometry.coordinates,
    distanceM: Math.round(rt.distance),
    durationS: Math.round(rt.duration),
    steps: rt.legs.flatMap((l) =>
      l.steps.map((s) => ({
        name: s.name,
        distanceM: Math.round(s.distance),
        instruction: [s.maneuver.type, s.maneuver.modifier].filter(Boolean).join(" "),
        location: s.maneuver.location,
      })),
    ),
  }));
}

/** Fraction of route A's sample points that lie within 25 m of route B. */
function overlap(a: RouteVariant, b: RouteVariant): number {
  const chunks = splitPolyline(a.coordinates, 60);
  if (!chunks.length) return 1;
  const line = lineString(b.coordinates);
  let close = 0;
  for (const c of chunks) {
    const mid = c.coords[Math.floor(c.coords.length / 2)] ?? c.coords[0]!;
    if (pointToLineDistance(point(mid), line, { units: "meters" }) <= 25) close++;
  }
  return close / chunks.length;
}

function offsetPoint([lon, lat]: LngLat, dxM: number, dyM: number): LngLat {
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);
  return [lon + dxM / mPerDegLon, lat + dyM / mPerDegLat];
}

/**
 * Candidate via-points for a safer variant, generalising CamZen's hand-picked "safestWaypoints":
 * the brightest street-light clusters either side of the direct line, and open Safe Havens near it.
 */
function safeViaPoints(from: LngLat, to: LngLat, datasets: CamdenDatasets, spatial: SpatialIndices, date: Date): LngLat[] {
  const mid: LngLat = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  const d = distM(from, to);
  const mPerDegLon = 111_320 * Math.cos((mid[1] * Math.PI) / 180);
  const dx = (to[0] - from[0]) * mPerDegLon;
  const dy = (to[1] - from[1]) * 111_320;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const offset = Math.max(120, Math.min(450, d * 0.22));
  const vias: LngLat[] = [];
  for (const side of [1, -1]) {
    const target = offsetPoint(mid, px * offset * side, py * offset * side);
    const lights = spatial.lights.queryRadius(target, 140);
    if (lights.length >= 3) {
      const best = lights.reduce((a, b) => (b.properties.w > a.properties.w ? b : a));
      vias.push(best.geometry.coordinates);
    }
  }
  const havens = datasets.safeHavens.features
    .filter((h) => isOpen(h.properties.opening_hours, date))
    .map((h) => ({ h, extra: distM(from, h.geometry.coordinates) + distM(h.geometry.coordinates, to) - d }))
    .filter((x) => x.extra < Math.max(250, d * 0.35))
    .sort((a, b) => a.extra - b.extra);
  if (havens[0]) vias.push(havens[0].h.geometry.coordinates);
  return vias.slice(0, 3);
}

export interface PlanResult {
  variants: RouteVariant[];
  source: "osrm" | "cached";
}

/** Fastest + safer candidates between any two points in Camden. Falls back to CamZen's cached journeys offline. */
export async function planVariants(
  from: LngLat,
  to: LngLat,
  datasets: CamdenDatasets,
  spatial: SpatialIndices,
  date: Date,
  signal?: AbortSignal,
): Promise<PlanResult> {
  const cached = DEMO_JOURNEYS.find(
    (j) =>
      (distM(j.from.coords, from) < 180 && distM(j.to.coords, to) < 180) ||
      (distM(j.from.coords, to) < 180 && distM(j.to.coords, from) < 180),
  );
  try {
    const base = await fetchOsrm([from, to], true, signal);
    const variants = [...base];
    for (const via of safeViaPoints(from, to, datasets, spatial, date)) {
      try {
        await new Promise((r) => setTimeout(r, 250));
        const [v] = await fetchOsrm([from, via, to], false, signal);
        if (v) variants.push(v);
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
      }
    }
    const fastest = Math.min(...variants.map((v) => v.durationS));
    const unique: RouteVariant[] = [];
    for (const v of variants.sort((a, b) => a.durationS - b.durationS)) {
      if (v.durationS > fastest * 1.7 + 240) continue;
      if (unique.some((u) => overlap(v, u) > 0.9 && overlap(u, v) > 0.9)) continue;
      unique.push(v);
    }
    return { variants: unique.slice(0, 4), source: "osrm" };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    if (cached) {
      const reversed = distM(cached.from.coords, to) < 180;
      const flip = (v: RouteVariant): RouteVariant => (reversed ? { ...v, coordinates: [...v.coordinates].reverse() } : v);
      return { variants: [flip(cached.fastest), flip(cached.safest)], source: "cached" };
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* Scoring with community input                                        */
/* ------------------------------------------------------------------ */

/** Street-level flags learned from journey feedback ("Narrow path", "Too steep"). */
export type StreetFlags = Record<string, { narrow: number; steep: number }>;

export interface ScoredVariant {
  key: string;
  route: RouteVariant;
  analysis: RouteAnalysis;
  adjusted: number;
  reportPenalty: number;
  userInputPenalty: number;
  hasSteps: boolean;
  failsNeeds: boolean;
  failReason: string | null;
  nearbyReports: CommunityReport[];
  streets: string[];
}

const NARROW_WORDS = ["narrow", "tight", "squeeze", "width"];
const STEEP_WORDS = ["steep", "slope", "hill", "incline", "gradient"];

export function scoreVariants(
  variants: RouteVariant[],
  datasets: CamdenDatasets,
  spatial: SpatialIndices,
  prefs: ProfilePrefs,
  flags: NeedFlags,
  reports: CommunityReport[],
  streetFlags: StreetFlags,
  date: Date,
): ScoredVariant[] {
  const now = date.getTime();
  const weights = getEffectiveWeights(prefs);
  const fastestS = Math.min(...variants.map((v) => v.durationS));
  return variants.map((route, i) => {
    const analysis = scoreRoute(route, datasets, spatial, date, prefs);
    const line = lineString(route.coordinates);
    let reportPenalty = 0;
    let userInputPenalty = 0;
    const nearbyReports: CommunityReport[] = [];
    for (const r of reports) {
      const d = pointToLineDistance(point(r.coordinates), line, { units: "meters" });
      if (d > 45) continue;
      const { penalty } = evaluateReportPenalty(r, prefs, date, now);
      if (penalty > 0 || r.submittedByUser) nearbyReports.push(r);
      reportPenalty += penalty;
      const text = `${r.description} ${r.category}`.toLowerCase();
      // Wide paths / Low slope have no dataset yet: they rely on user reports
      if (flags.widePaths && (r.category === "blocked_pavement" || NARROW_WORDS.some((w) => text.includes(w)))) userInputPenalty += 14;
      if (flags.lowSlope && STEEP_WORDS.some((w) => text.includes(w))) userInputPenalty += 14;
    }
    const streets = Array.from(new Set(analysis.segments.map((s) => s.streetName)));
    for (const st of streets) {
      const f = streetFlags[st];
      if (!f) continue;
      if (flags.widePaths) userInputPenalty += Math.min(12, f.narrow * 6);
      if (flags.lowSlope) userInputPenalty += Math.min(12, f.steep * 6);
    }
    const detourMin = Math.max(0, Math.round((route.durationS - fastestS) / 60));
    const detourPenalty = detourMin > weights.maxDetourMin ? (detourMin - weights.maxDetourMin) * 3 : 0;
    const hasSteps = analysis.segments.some((s) => s.hasSteps);
    const blocked = analysis.segments.some((s) => s.isBlocked);
    const failReason = prefs.stepFree && hasSteps ? "steps" : blocked ? "blocked" : null;
    const adjusted = Math.max(0, Math.min(100, Math.round(analysis.avgSafety - reportPenalty - userInputPenalty - detourPenalty)));
    return {
      key: `v${i}`,
      route,
      analysis,
      adjusted,
      reportPenalty,
      userInputPenalty,
      hasSteps,
      failsNeeds: failReason !== null,
      failReason,
      nearbyReports,
      streets,
    };
  });
}

export interface RouteChoice {
  pick: ScoredVariant;
  alternative: ScoredVariant | null;
  notRecommended: ScoredVariant | null;
  fastest: ScoredVariant;
  all: ScoredVariant[];
}

export function chooseRoutes(scored: ScoredVariant[]): RouteChoice {
  const fastest = [...scored].sort((a, b) => a.route.durationS - b.route.durationS)[0]!;
  const ranked = [...scored].sort((a, b) => Number(a.failsNeeds) - Number(b.failsNeeds) || b.adjusted - a.adjusted);
  const pick = ranked[0]!;
  const rest = ranked.slice(1);
  let notRecommended: ScoredVariant | null = null;
  // Not recommended: the fastest when it isn't the pick and it fails a need or scores clearly lower
  if (fastest !== pick && (fastest.failsNeeds || fastest.adjusted < pick.adjusted - 4)) notRecommended = fastest;
  else notRecommended = rest.find((r) => r.failsNeeds) ?? null;
  const alternative = rest.find((r) => r !== notRecommended) ?? null;
  return { pick, alternative, notRecommended, fastest, all: scored };
}

/** Short, factual descriptions for a scored route. */
export function routeFacts(v: ScoredVariant, prefs: ProfilePrefs): string[] {
  const a = v.analysis;
  const facts: string[] = [];
  facts.push(formatDistance(v.route.distanceM));
  const nSteps = a.segments.filter((s) => s.hasSteps).length;
  facts.push(nSteps ? `${nSteps} section${nSteps === 1 ? "" : "s"} near mapped steps` : "no mapped steps");
  facts.push(`${a.wellLitPct}% well lit`);
  if (a.openHavensNearby > 0) facts.push(`${a.openHavensNearby} Safe Haven${a.openHavensNearby === 1 ? "" : "s"} open`);
  if (v.failReason === "steps" && prefs.stepFree) facts.push("not suitable for you");
  return facts;
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}

export function formatClock(d: Date): string {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/* ------------------------------------------------------------------ */
/* Safety helpers (CamZen "one tap to safety")                         */
/* ------------------------------------------------------------------ */

export function nearestOpenHaven(origin: LngLat, datasets: CamdenDatasets, spatial: SpatialIndices, date: Date) {
  return computeNearestSafeHavenGuidance(origin, datasets, spatial, date);
}

export function havenOpenNow(h: PointFeature<SafeHavenProps>, date: Date): boolean {
  return isOpen(h.properties.opening_hours, date);
}

export function routeKey(from: string, to: string): string {
  return `${from.trim().toLowerCase()}→${to.trim().toLowerCase()}`;
}
