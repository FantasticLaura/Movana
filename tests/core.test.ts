import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadCamdenData } from "@/context/DataProvider";
import { DEMO_JOURNEYS } from "@/data/journeys";
import { isOpen } from "@/lib/openingHours";
import { buildPrefs, chooseRoutes, DEFAULT_SCORING, inCamden, needFlags, BUILT_IN_NEEDS, planVariants, scoreVariants } from "@/lib/movana";
import { mergeOrCreateReport } from "@/lib/communityIntelligence";
import { fallbackInterpretReport } from "@/lib/interpret";

// Serve public/data/*.geojson to loadCamdenData()
vi.stubGlobal("fetch", async (url: string) => {
  const m = /data\/([\w-]+)\.geojson/.exec(String(url));
  if (!m) throw new TypeError("Failed to fetch");
  return new Response(readFileSync(`public/data/${m[1]}.geojson`, "utf8"));
});

let data: Awaited<ReturnType<typeof loadCamdenData>>;
beforeAll(async () => {
  data = await loadCamdenData();
});

describe("Camden data", () => {
  it("loads all CamZen datasets", () => {
    expect(data.datasets.streetLights.features.length).toBeGreaterThan(10000);
    expect(data.datasets.safeHavens.features.length).toBe(17);
    expect(data.datasets.steps.features.length).toBeGreaterThan(1000);
  });
  it("bbox check", () => {
    expect(inCamden([-0.1426, 51.5392])).toBe(true);
    expect(inCamden([-0.08, 51.5])).toBe(false);
  });
});

describe("isOpen", () => {
  it("handles 24/7 and day ranges", () => {
    expect(isOpen("24/7", new Date("2026-12-03T03:00:00"))).toBe(true);
    expect(isOpen("Mo-Fr 09:00-17:00", new Date("2026-12-03T10:00:00"))).toBe(true); // Thursday
    expect(isOpen("Mo-Fr 09:00-17:00", new Date("2026-12-05T10:00:00"))).toBe(false); // Saturday
  });
});

describe("scoring", () => {
  const j = DEMO_JOURNEYS[0]!;
  const night = new Date("2026-12-03T22:00:00");
  it("step-free need flags routes with steps and picks a passing one", () => {
    const flags = needFlags(BUILT_IN_NEEDS, ["step-free", "night-safe"]);
    const prefs = buildPrefs(flags, DEFAULT_SCORING);
    const s = scoreVariants([j.fastest, j.safest], data.datasets, data.spatial, prefs, flags, [], {}, night);
    const ch = chooseRoutes(s);
    expect(s).toHaveLength(2);
    if (s.some((v) => !v.failsNeeds)) expect(ch.pick.failsNeeds).toBe(false);
    for (const v of s) expect(v.analysis.wellLitPct).toBeGreaterThanOrEqual(0);
  });
  it("a blocking report on the route lowers its score", () => {
    const flags = needFlags(BUILT_IN_NEEDS, ["stroller"]);
    const prefs = buildPrefs(flags, DEFAULT_SCORING);
    const before = scoreVariants([j.fastest], data.datasets, data.spatial, prefs, flags, [], {}, night)[0]!;
    const mid = j.fastest.coordinates[Math.floor(j.fastest.coordinates.length / 2)]!;
    const interpreted = { ...fallbackInterpretReport("Lift out of order, no step-free way through"), category: "broken_lift" as const, severity: "high" as const };
    const { reports } = mergeOrCreateReport([], { coordinates: mid, streetName: "test", interpreted }, night.getTime());
    const after = scoreVariants([j.fastest], data.datasets, data.spatial, prefs, flags, reports, {}, night)[0]!;
    expect(after.adjusted).toBeLessThan(before.adjusted);
  });
});

describe("planVariants", () => {
  it("falls back to cached CamZen journeys when the router is unreachable", async () => {
    const j = DEMO_JOURNEYS[0]!;
    const r = await planVariants(j.from.coords, j.to.coords, data.datasets, data.spatial, new Date());
    expect(r.source).toBe("cached");
    expect(r.variants).toHaveLength(2);
  });
});
