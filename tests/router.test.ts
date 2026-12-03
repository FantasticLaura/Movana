import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadCamdenData } from "@/context/DataProvider";
import { buildGraph, routeForward, routeTwo, type WalkGraph } from "@/lib/router";
import { buildPrefs, DEFAULT_SCORING, needFlags, BUILT_IN_NEEDS, scoreVariants } from "@/lib/movana";
import type { LngLat } from "@/types/safestride";

vi.stubGlobal("fetch", async (url: string) => {
  const m = /data\/([\w-]+)\.geojson/.exec(String(url));
  if (!m) throw new TypeError("Failed to fetch");
  return new Response(readFileSync(`public/data/${m[1]}.geojson`, "utf8"));
});

let g: WalkGraph;
let data: Awaited<ReturnType<typeof loadCamdenData>>;
const night = new Date("2026-12-03T22:00:00");
const ctx = (active: string[]) => {
  const flags = needFlags(BUILT_IN_NEEDS, active);
  return { flags, c: { prefs: buildPrefs(flags, DEFAULT_SCORING), needs: { widePaths: flags.widePaths, lowSlope: flags.lowSlope }, reports: [], streetFlags: {}, date: night } };
};
const PRIMROSE: LngLat = [-0.1606, 51.5395];
const BRITISH_MUSEUM: LngLat = [-0.1270, 51.5194];
const KENTISH_TOWN: LngLat = [-0.1405, 51.5503];
const HAMPSTEAD: LngLat = [-0.1784, 51.5567];

beforeAll(async () => {
  g = buildGraph(JSON.parse(readFileSync("public/data/walk-graph.json", "utf8")));
  data = await loadCamdenData();
});

describe("walking router", () => {
  it("routes between arbitrary Camden places, fastest + safest", () => {
    const t0 = performance.now();
    const { c } = ctx(["night-safe"]);
    const r = routeTwo(g, data.spatial, PRIMROSE, BRITISH_MUSEUM, c);
    const ms = performance.now() - t0;
    console.log(`first route incl. env precompute: ${ms.toFixed(0)} ms; fastest ${r.fastest.distanceM} m ${Math.round(r.fastest.durationS / 60)} min; safest ${r.safest?.distanceM} m ${r.safest ? Math.round(r.safest.durationS / 60) : "-"} min`);
    expect(r.fastest.distanceM).toBeGreaterThan(2500);
    expect(r.fastest.distanceM).toBeLessThan(5000);
    expect(r.fastest.steps.length).toBeGreaterThan(2);
    if (r.safest) expect(r.safest.durationS).toBeGreaterThanOrEqual(r.fastest.durationS);
  });
  it("step-free safest route avoids steps where possible", () => {
    const { c, flags } = ctx(["stroller"]);
    const r = routeTwo(g, data.spatial, HAMPSTEAD, KENTISH_TOWN, c);
    const safe = r.safest ?? r.fastest;
    console.log(`Hampstead→Kentish Town: fastest steps ${Math.round(r.fastest.meta!.stepsM)} m, safest steps ${Math.round(safe.meta!.stepsM)} m`);
    expect(safe.meta!.stepsM).toBeLessThanOrEqual(r.fastest.meta!.stepsM);
    const scored = scoreVariants(r.safest ? [r.fastest, r.safest] : [r.fastest], data.datasets, data.spatial, c.prefs, flags, [], {}, night);
    expect(scored.find((s) => s.key === (r.safest ? "safest" : "fastest"))!.hasSteps).toBe(safe.meta!.stepsM > 0);
  });
  it("step-free avoids steps the fastest route takes", () => {
    const { c } = ctx(["stroller"]);
    let found = 0;
    // deterministic sample of pairs across Camden
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 60 && found < 3; i++) {
      const a: LngLat = [-0.2 + rnd() * 0.08, 51.52 + rnd() * 0.045];
      const b: LngLat = [-0.2 + rnd() * 0.08, 51.52 + rnd() * 0.045];
      let r;
      try { r = routeTwo(g, data.spatial, a, b, c); } catch { continue; }
      if (r.fastest.meta!.stepsM > 0) {
        found++;
        const safe = r.safest ?? r.fastest;
        console.log(`pair ${i}: fastest ${Math.round(r.fastest.meta!.stepsM)} m of steps → step-free option ${Math.round(safe.meta!.stepsM)} m (+${Math.round((safe.durationS - r.fastest.durationS) / 60)} min)`);
        expect(safe.meta!.stepsM).toBeLessThan(r.fastest.meta!.stepsM);
      }
    }
    expect(found).toBeGreaterThan(0);
  });
  it("is fast after warm-up", () => {
    const { c } = ctx(["night-safe", "step-free"]);
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) routeTwo(g, data.spatial, KENTISH_TOWN, BRITISH_MUSEUM, c);
    const per = (performance.now() - t0) / 5;
    console.log(`warm route pair: ${per.toFixed(0)} ms`);
    expect(per).toBeLessThan(800);
  });
  it("forward-only reroute exists", () => {
    const r = routeForward(g, KENTISH_TOWN, [-0.1426, 51.5392], 200);
    expect(r).not.toBeNull();
  });
});
