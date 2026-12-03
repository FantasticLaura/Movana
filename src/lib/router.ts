/**
 * In-browser walking router over Camden's OpenStreetMap footpath network (public/data/walk-graph.json,
 * built by scripts/build-data.mjs). Works offline and inside the claude.ai sandbox.
 *
 * Two routes, as in CamZen: Fastest (walking time) and Safest for you (cost weighted by your needs and
 * learned weights, using CamZen's street-light, crime and noise data plus OSM steps/width/incline tags).
 */
import type { SpatialIndices } from "@/context/DataProvider";
import { evaluateReportPenalty, getEffectiveWeights } from "@/lib/communityIntelligence";
import { angleDiffDeg, bearingDeg, distM } from "@/lib/geo";
import type { CommunityReport } from "@/types/community";
import type { LngLat, ProfilePrefs, RouteMeta, RouteStep, RouteVariant } from "@/types/safestride";

export const WALK_SPEED = 1.33; // m/s (4.8 km/h)
const STEPS_SLOWDOWN = 2; // a flight of steps takes about twice as long as flat ground

interface RawGraph {
  flags: Record<string, number>;
  nodes: number[];
  edges: number[];
  geom: number[];
  names: string[];
}

export interface WalkGraph {
  n: number;
  x: Float64Array;
  y: Float64Array;
  eA: Int32Array;
  eB: Int32Array;
  eLen: Float32Array;
  eFlags: Int32Array;
  eName: Int32Array;
  eGeomOff: Int32Array;
  eGeomCnt: Int32Array;
  geom: Float64Array; // absolute lon/lat pairs of intermediate points
  names: string[];
  F: Record<string, number>;
  adjStart: Int32Array;
  adjEdge: Int32Array;
  grid: Map<string, number[]>;
  /** per-edge environment, computed once from CamZen data */
  env?: { lit: Float32Array; risk: Float32Array; loud: Uint8Array; snatch: Float32Array };
}

const CELL = 0.002; // ~140 m grid for nearest-node lookups
const cellKey = (lon: number, lat: number) => `${Math.floor(lon / CELL)}:${Math.floor(lat / CELL)}`;

export function buildGraph(raw: RawGraph): WalkGraph {
  const n = raw.nodes.length / 2;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = raw.nodes[2 * i]! / 1e6;
    y[i] = raw.nodes[2 * i + 1]! / 1e6;
  }
  const m = raw.edges.length / 7;
  const eA = new Int32Array(m), eB = new Int32Array(m), eFlags = new Int32Array(m), eName = new Int32Array(m);
  const eGeomOff = new Int32Array(m), eGeomCnt = new Int32Array(m);
  const eLen = new Float32Array(m);
  const geom = new Float64Array(raw.geom.length);
  const deg = new Int32Array(n);
  for (let e = 0; e < m; e++) {
    const o = e * 7;
    eA[e] = raw.edges[o]!;
    eB[e] = raw.edges[o + 1]!;
    eLen[e] = raw.edges[o + 2]! / 10;
    eFlags[e] = raw.edges[o + 3]!;
    eName[e] = raw.edges[o + 4]!;
    eGeomOff[e] = raw.edges[o + 5]!;
    eGeomCnt[e] = raw.edges[o + 6]!;
    // decode delta geometry (deltas start from node A)
    let px = raw.nodes[2 * eA[e]!]!;
    let py = raw.nodes[2 * eA[e]! + 1]!;
    for (let k = 0; k < eGeomCnt[e]!; k++) {
      const gi = 2 * (eGeomOff[e]! + k);
      px += raw.geom[gi]!;
      py += raw.geom[gi + 1]!;
      geom[gi] = px / 1e6;
      geom[gi + 1] = py / 1e6;
    }
    deg[eA[e]!]!++;
    deg[eB[e]!]!++;
  }
  const adjStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) adjStart[i + 1] = adjStart[i]! + deg[i]!;
  const fill = adjStart.slice(0, n);
  const adjEdge = new Int32Array(adjStart[n]!);
  for (let e = 0; e < m; e++) {
    adjEdge[fill[eA[e]!]!++] = e;
    adjEdge[fill[eB[e]!]!++] = e;
  }
  const grid = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = cellKey(x[i]!, y[i]!);
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  }
  return { n, x, y, eA, eB, eLen, eFlags, eName, eGeomOff, eGeomCnt, geom, names: raw.names, F: raw.flags, adjStart, adjEdge, grid };
}

let graphPromise: Promise<WalkGraph> | null = null;
export function loadWalkGraph(): Promise<WalkGraph> {
  graphPromise ??= fetch(`${import.meta.env.BASE_URL}data/walk-graph.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`walk graph ${r.status}`);
      return r.json() as Promise<RawGraph>;
    })
    .then(buildGraph)
    .catch((e) => {
      graphPromise = null;
      throw e;
    });
  return graphPromise;
}

/** Full polyline of an edge, oriented from `from` node. */
export function edgeCoords(g: WalkGraph, e: number, fromNode: number): LngLat[] {
  const pts: LngLat[] = [[g.x[g.eA[e]!]!, g.y[g.eA[e]!]!]];
  for (let k = 0; k < g.eGeomCnt[e]!; k++) {
    const gi = 2 * (g.eGeomOff[e]! + k);
    pts.push([g.geom[gi]!, g.geom[gi + 1]!]);
  }
  pts.push([g.x[g.eB[e]!]!, g.y[g.eB[e]!]!]);
  return fromNode === g.eA[e] ? pts : pts.reverse();
}

export function nearestNode(g: WalkGraph, p: LngLat, maxM = 400): number {
  const cx = Math.floor(p[0] / CELL);
  const cy = Math.floor(p[1] / CELL);
  let best = -1;
  let bestD = maxM;
  for (let r = 0; r <= 3; r++) {
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        for (const i of g.grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          const d = distM(p, [g.x[i]!, g.y[i]!]);
          if (d < bestD) (bestD = d), (best = i);
        }
      }
    if (best !== -1 && r >= 1) break;
  }
  return best;
}

/** Street-light, crime, snatch and noise level along each edge (sampled every ~40 m), from CamZen's indexes. */
function ensureEnv(g: WalkGraph, spatial: SpatialIndices) {
  if (g.env) return g.env;
  const m = g.eA.length;
  const lit = new Float32Array(m), risk = new Float32Array(m), snatch = new Float32Array(m);
  const loud = new Uint8Array(m);
  for (let e = 0; e < m; e++) {
    const pts = edgeCoords(g, e, g.eA[e]!);
    const samples = Math.max(1, Math.round(g.eLen[e]! / 40));
    let litSum = 0, riskSum = 0, snatchSum = 0, loudN = 0;
    for (let s = 0; s < samples; s++) {
      const p = pts[Math.min(pts.length - 1, Math.floor(((s + 0.5) / samples) * pts.length))]!;
      const watts = spatial.lights.queryRadius(p, 25).reduce((a, l) => a + Math.max(20, l.properties.w || 45), 0);
      litSum += Math.min(100, (watts / 220) * 100);
      let wr = 0, sn = 0;
      for (const c of spatial.crimes.queryRadius(p, 75)) {
        wr += c.properties.count + c.properties.theft_person + c.properties.robbery;
        sn += c.properties.theft_person;
      }
      riskSum += Math.min(100, (wr / 260) * 100);
      snatchSum += sn;
      if (spatial.noise.queryRadius(p, 40).some((n) => n.properties.db >= 70)) loudN++;
    }
    let l = litSum / samples;
    if (g.eFlags[e]! & g.F.litYes!) l = Math.max(l, 60);
    if (g.eFlags[e]! & g.F.litNo!) l = Math.min(l, 10);
    lit[e] = l;
    risk[e] = riskSum / samples;
    snatch[e] = snatchSum / samples;
    loud[e] = loudN * 2 >= samples ? 1 : 0;
  }
  g.env = { lit, risk, loud, snatch };
  return g.env;
}

export interface RouteNeeds {
  widePaths: boolean;
  lowSlope: boolean;
}

export interface CostContext {
  prefs: ProfilePrefs;
  needs: RouteNeeds;
  reports: CommunityReport[];
  streetFlags: Record<string, { narrow: number; steep: number }>;
  date: Date;
}

type EdgeCost = (e: number, from: number) => number;

function fastestCost(g: WalkGraph): EdgeCost {
  return (e) => g.eLen[e]! * (g.eFlags[e]! & g.F.steps! ? STEPS_SLOWDOWN : 1);
}

function safestCost(g: WalkGraph, spatial: SpatialIndices, ctx: CostContext, scale: number): EdgeCost {
  const env = ensureEnv(g, spatial);
  const { prefs, needs } = ctx;
  const w = getEffectiveWeights(prefs);
  const kLight = 0.9 * (w.lightingWeight / 7) * (prefs.brightMainRoads ? 1.5 : 1) * scale;
  const kRisk = 0.9 * (w.crimeAvoidanceWeight / 7) * (prefs.avoidCrime ? 1.5 : 1) * scale;
  const kLoud = prefs.avoidLoudRoads || w.quietRouteWeight >= 7 ? 0.6 * (w.quietRouteWeight / 7) * scale : 0;
  const blocked = new Set(prefs.blockedStreets.map((s) => s.toLowerCase()));
  // Community reports that matter for this person (blocked lifts, closures, safety concerns...)
  const reportPts: { c: LngLat; p: number }[] = [];
  const now = ctx.date.getTime();
  for (const r of ctx.reports) {
    const { penalty } = evaluateReportPenalty(r, prefs, ctx.date, now);
    if (penalty > 0) reportPts.push({ c: r.coordinates, p: penalty });
  }
  const reportEdge = new Map<number, number>();
  for (const r of reportPts) {
    const near = nearestNode(g, r.c, 60);
    if (near < 0) continue;
    for (let k = g.adjStart[near]!; k < g.adjStart[near + 1]!; k++) {
      const e = g.adjEdge[k]!;
      reportEdge.set(e, (reportEdge.get(e) ?? 0) + r.p);
    }
  }
  const F = g.F;
  return (e) => {
    const f = g.eFlags[e]!;
    const len = g.eLen[e]!;
    let mult = 1 + kLight * (1 - env.lit[e]! / 100) + kRisk * (env.risk[e]! / 100) + kLoud * env.loud[e]!;
    let extra = 0;
    if (f & F.steps!) {
      if (prefs.stepFree) (mult += 40), (extra += 400);
      else mult += 0.6;
    }
    if (prefs.stepFree && f & F.wheelNo!) mult += 6;
    if (prefs.stepFree && f & F.rough!) mult += 1;
    const name = g.names[g.eName[e]!] ?? "";
    const sf = name ? ctx.streetFlags[name] : undefined;
    if (needs.widePaths && (f & F.narrow! || (sf && sf.narrow > 0))) mult += 3;
    if (needs.lowSlope && (f & F.steep! || (sf && sf.steep > 0))) mult += 3;
    if (name && blocked.has(name.toLowerCase())) mult += 25;
    const rp = reportEdge.get(e);
    if (rp) extra += rp * 15;
    return len * mult + extra;
  };
}

/* --------------------------- A* ---------------------------------- */
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.k, v = this.v;
    const top = v[0]!;
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= k.length) break;
        if (c + 1 < k.length && k[c + 1]! < k[c]!) c++;
        if (k[c]! >= lk) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}

function astar(g: WalkGraph, s: number, t: number, cost: EdgeCost): number[] | null {
  const dist = new Float64Array(g.n).fill(Infinity);
  const prevEdge = new Int32Array(g.n).fill(-1);
  const done = new Uint8Array(g.n);
  const tx = g.x[t]!, ty = g.y[t]!;
  const h = (i: number) => distM([g.x[i]!, g.y[i]!], [tx, ty]);
  dist[s] = 0;
  const heap = new Heap();
  heap.push(h(s), s);
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === t) break;
    for (let k = g.adjStart[u]!; k < g.adjStart[u + 1]!; k++) {
      const e = g.adjEdge[k]!;
      const v = g.eA[e] === u ? g.eB[e]! : g.eA[e]!;
      if (done[v]) continue;
      const nd = dist[u]! + cost(e, u);
      if (nd < dist[v]!) {
        dist[v] = nd;
        prevEdge[v] = e;
        heap.push(nd + h(v), v);
      }
    }
  }
  if (!Number.isFinite(dist[t]!)) return null;
  const path: number[] = [];
  let cur = t;
  while (cur !== s) {
    const e = prevEdge[cur]!;
    path.push(e);
    cur = g.eA[e] === cur ? g.eB[e]! : g.eA[e]!;
  }
  return path.reverse();
}

/* ---------------------- path → RouteVariant ----------------------- */
function labelFor(g: WalkGraph, e: number): string {
  const name = g.names[g.eName[e]!];
  if (name) return name;
  const f = g.eFlags[e]!;
  if (f & g.F.steps!) return "steps";
  if (f & g.F.footway!) return "footpath";
  return "unnamed street";
}

function turnWord(delta: number): string {
  const a = Math.abs(delta);
  if (a < 25) return "Continue";
  const side = delta > 0 ? "right" : "left";
  if (a < 60) return `Bear ${side}`;
  if (a < 140) return `Turn ${side}`;
  return `Sharp ${side}`;
}

function toVariant(g: WalkGraph, s: number, path: number[], from: LngLat, to: LngLat, kind: RouteMeta["kind"]): RouteVariant {
  const coords: LngLat[] = [from];
  const meta: RouteMeta = { kind, stepsPoints: [], stepsM: 0, narrowM: 0, steepM: 0, wideM: 0, flatM: 0, roughM: 0, litTaggedM: 0, unlitTaggedM: 0, wheelNoM: 0, footwayM: 0 };
  const steps: RouteStep[] = [];
  let node = s;
  let durationS = distM(from, [g.x[s]!, g.y[s]!]) / WALK_SPEED;
  let distance = distM(from, [g.x[s]!, g.y[s]!]);
  let prevBearing: number | null = null;
  for (const e of path) {
    const pts = edgeCoords(g, e, node);
    for (let i = 1; i < pts.length; i++) coords.push(pts[i]!);
    if (coords.length === 2) coords.splice(1, 0, pts[0]!);
    const len = g.eLen[e]!;
    const f = g.eFlags[e]!;
    distance += len;
    durationS += (len * (f & g.F.steps! ? STEPS_SLOWDOWN : 1)) / WALK_SPEED;
    if (f & g.F.steps!) {
      meta.stepsM += len;
      for (let i = 0; i < pts.length; i++) meta.stepsPoints.push(pts[i]!);
    }
    if (f & g.F.narrow!) meta.narrowM += len;
    if (f & g.F.steep!) meta.steepM += len;
    if (f & g.F.wide!) meta.wideM += len;
    if (f & g.F.flat!) meta.flatM += len;
    if (f & g.F.rough!) meta.roughM += len;
    if (f & g.F.litYes!) meta.litTaggedM += len;
    if (f & g.F.litNo!) meta.unlitTaggedM += len;
    if (f & g.F.wheelNo!) meta.wheelNoM += len;
    if (f & g.F.footway!) meta.footwayM += len;
    // directions: merge consecutive edges with the same label
    const label = labelFor(g, e);
    const startBearing = bearingDeg(pts[0]!, pts[Math.min(pts.length - 1, 1)]!);
    const last = steps[steps.length - 1];
    if (last && last.name === label) last.distanceM += len;
    else {
      const delta = prevBearing === null ? 0 : ((startBearing - prevBearing + 540) % 360) - 180;
      const instruction = prevBearing === null ? `Head along ${label}` : `${turnWord(delta)} ${label === "steps" ? "onto the steps" : `onto ${label}`}`;
      steps.push({ name: label, distanceM: len, instruction, location: pts[0]! });
    }
    prevBearing = bearingDeg(pts[Math.max(0, pts.length - 2)]!, pts[pts.length - 1]!);
    node = g.eA[e] === node ? g.eB[e]! : g.eA[e]!;
  }
  const tail = distM([g.x[node]!, g.y[node]!], to);
  coords.push(to);
  distance += tail;
  durationS += tail / WALK_SPEED;
  // fold tiny connector segments (crossings, kerb links) into the previous step
  const merged: typeof steps = [];
  for (const st of steps) {
    const prev = merged[merged.length - 1];
    if (prev && (st.distanceM < 8 && st.name !== "steps" || prev.name === st.name)) prev.distanceM += st.distanceM;
    else merged.push(st);
  }
  steps.length = 0;
  steps.push(...merged);
  steps.push({ name: "destination", distanceM: 0, instruction: "Arrive at your destination", location: to });
  for (const st of steps) st.distanceM = Math.round(st.distanceM);
  return { coordinates: coords, distanceM: Math.round(distance), durationS: Math.round(durationS), steps, meta };
}

function sameRoute(a: number[], b: number[]): boolean {
  if (!a.length || !b.length) return a.length === b.length;
  const sa = new Set(a);
  let shared = 0;
  for (const e of b) if (sa.has(e)) shared++;
  return shared / Math.max(a.length, b.length) > 0.97;
}

export interface TwoRoutes {
  fastest: RouteVariant;
  safest: RouteVariant | null; // null when the safest is the same as the fastest
}

/** Fastest + Safest-for-you between two points (CamZen's two-route choice). */
export function routeTwo(g: WalkGraph, spatial: SpatialIndices, from: LngLat, to: LngLat, ctx: CostContext): TwoRoutes {
  const s = nearestNode(g, from);
  const t = nearestNode(g, to);
  if (s < 0 || t < 0) throw new Error("That place is too far from a mapped path in Camden");
  if (s === t) throw new Error("Start and destination are the same place");
  const fastPath = astar(g, s, t, fastestCost(g));
  if (!fastPath) throw new Error("No walking route found");
  const fastest = toVariant(g, s, fastPath, from, to, "fastest");
  const maxDetourS = getEffectiveWeights(ctx.prefs).maxDetourMin * 60;
  // Safest for you; if it costs far more time than the person accepts, relax the safety weights (keeps hard needs like step-free)
  let safePath: number[] | null = null;
  let safest: RouteVariant | null = null;
  for (const scale of [1, 0.5, 0.25]) {
    safePath = astar(g, s, t, safestCost(g, spatial, ctx, scale));
    if (!safePath) break;
    safest = toVariant(g, s, safePath, from, to, "safest");
    if (safest.durationS - fastest.durationS <= Math.max(maxDetourS * 1.5, 240)) break;
  }
  if (!safePath || !safest || sameRoute(fastPath, safePath)) {
    fastest.meta!.kind = "both";
    return { fastest, safest: null };
  }
  return { fastest, safest };
}

/** "I feel followed": route along the street network that keeps moving forward (no U-turn near the start). */
export function routeForward(g: WalkGraph, from: LngLat, to: LngLat, travelBearing: number): RouteVariant | null {
  const s = nearestNode(g, from);
  const t = nearestNode(g, to);
  if (s < 0 || t < 0 || s === t) return null;
  const base = fastestCost(g);
  const cost: EdgeCost = (e, u) => {
    const c = base(e, u);
    const ux = g.x[u]!, uy = g.y[u]!;
    if (distM(from, [ux, uy]) > 150) return c;
    const v = g.eA[e] === u ? g.eB[e]! : g.eA[e]!;
    const b = bearingDeg([ux, uy], [g.x[v]!, g.y[v]!]);
    return angleDiffDeg(b, travelBearing) > 110 ? c * 25 : c;
  };
  const path = astar(g, s, t, cost);
  return path ? toVariant(g, s, path, from, to, "fastest") : null;
}
