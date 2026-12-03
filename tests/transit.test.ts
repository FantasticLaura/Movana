import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ALL_MODES, cleanName, journeyUrl, parseJourneys, rideInstruction } from "@/lib/tfl";
import { optionCost, periodLabel, recommend, type Option } from "@/lib/transit";
import type { ProfilePrefs } from "@/types/safestride";

// Recorded TfL Journey Planner answer: Kentish Town → Russell Square, 4 Dec 2026 19:00
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/tfl-journey.json"), "utf8"));

describe("TfL journey parsing", () => {
  const js = parseJourneys(sample);
  it("keeps journeys with a ride, with times, lines and stops", () => {
    expect(js.length).toBe(3);
    const tube = js.find((j) => j.legs.some((l) => l.kind === "tube"))!;
    const ride = tube.legs.find((l) => l.kind === "tube")!;
    expect(ride.line).toBe("Northern");
    expect(ride.to.name).toBe("Euston");
    expect(ride.stops).toBe(2);
    expect(ride.path.length).toBeGreaterThan(2);
    // [lon, lat] order
    expect(ride.path[0]![0]).toBeLessThan(0);
    expect(ride.path[0]![1]).toBeGreaterThan(51);
    expect(tube.durationMin).toBe(36);
    const bus = js.find((j) => j.legs.some((l) => l.kind === "bus"))!.legs.find((l) => l.kind === "bus")!;
    expect(bus.line).toBe("1");
    expect(rideInstruction(bus)).toMatch(/^Bus 1 to Russell Square · \d+ stops$/);
  });
  it("cleans TfL stop names", () => {
    expect(cleanName("Kentish Town Rail Station")).toBe("Kentish Town");
    expect(cleanName("Camden Town Underground Station")).toBe("Camden Town");
  });
});

describe("TfL request", () => {
  const base = { from: [-0.1389, 51.5502] as [number, number], to: [-0.1243, 51.5231] as [number, number], timeIs: "arrive" as const, at: new Date(2026, 11, 4, 9, 5), stepFree: true };
  it("asks only for the modes you allow", () => {
    const u = new URL(journeyUrl({ ...base, modes: { ...ALL_MODES, rail: false }, only: "rail" })!);
    expect(u.searchParams.get("mode")).toBe("tube,overground,elizabeth-line,dlr,walking");
    expect(u.searchParams.get("timeIs")).toBe("Arriving");
    expect(u.searchParams.get("time")).toBe("0905");
    expect(u.searchParams.get("accessibilityPreference")).toBe("StepFreeToVehicle");
  });
  it("skips the request when every mode of that tab is off", () => {
    expect(journeyUrl({ ...base, modes: { ...ALL_MODES, bus: false }, only: "bus" })).toBeNull();
  });
});

const prefs = (p: Partial<ProfilePrefs> = {}): ProfilePrefs => ({ brightMainRoads: false, avoidCrime: false, avoidLoudRoads: false, stepFree: false, blockedStreets: [], onboardingDone: true, ...p });
function opt(key: string, min: number, adjusted: number, extra: Partial<Option> = {}, transit?: Partial<NonNullable<Option["transit"]>>): Option {
  return {
    key,
    route: { coordinates: [], distanceM: min * 80, durationS: min * 60, steps: [] },
    analysis: { segments: [], durationMin: min, distanceM: min * 80, wellLitPct: 70, darkStretches: 0, crimeIncidents: 0, phoneSnatches: 0, openHavensNearby: 0, avgSafety: adjusted, callouts: [] },
    adjusted,
    reportPenalty: 0,
    userInputPenalty: 0,
    hasSteps: false,
    failsNeeds: false,
    failReason: null,
    nearbyReports: [],
    streets: [],
    ...extra,
    transit: transit
      ? ({ tab: "bus", journey: { dep: new Date(), arr: new Date(), durationMin: min, legs: [] }, legs: [], walkM: 300, walkMin: 4, changes: 0, places: [], busRoutes: [], lifts: [], disruptions: [], access: [], waitMin: 0, stepFreeBy: null, walkAdjusted: adjusted, placeMin: 0, ...transit } as NonNullable<Option["transit"]>)
      : undefined,
  };
}

describe("recommendation", () => {
  it("recommends a much quicker bus and says why", () => {
    const r = recommend({ walk: opt("safest", 35, 70), bus: opt("bus-0", 18, 70, {}, { walkM: 300 }) }, prefs());
    expect(r?.tab).toBe("bus");
    expect(r?.reason).toMatch(/17 min quicker than walking/);
  });
  it("keeps walking when it's about as quick", () => {
    const r = recommend({ walk: opt("safest", 14, 75), rail: opt("rail-0", 13, 70, {}, { tab: "rail", walkM: 600, walkMin: 9 }) }, prefs());
    expect(r?.tab).toBe("walk");
    expect(r?.reason).toMatch(/about as quick/);
  });
  it("never recommends an option that fails your needs when another doesn't", () => {
    const r = recommend({ walk: opt("safest", 40, 60, { failsNeeds: true, failReason: "steps" }), rail: opt("rail-0", 30, 60, {}, { tab: "rail" }) }, prefs({ stepFree: true }));
    expect(r?.tab).toBe("rail");
    expect(r?.reason).toMatch(/walking route has steps/);
  });
  it("weighs safety more for night-safe needs", () => {
    const safe = opt("safest", 25, 90);
    const quick = opt("fastest", 20, 50);
    expect(optionCost(quick, prefs())).toBeLessThan(optionCost(safe, prefs()));
    expect(optionCost(quick, prefs({ avoidCrime: true }))).toBeGreaterThan(optionCost(safe, prefs({ avoidCrime: true })));
  });
  it("judges a short walk through a hotspot by exposure, not by its average", () => {
    // 29 min walk scoring 54 vs a 16 min bus (+6 min wait) whose 12 min of walking scores 36
    const walk = opt("safest", 29, 54);
    const bus = opt("bus-0", 16, 30, {}, { walkMin: 12, walkAdjusted: 36, waitMin: 6, placeMin: 3 });
    expect(recommend({ walk, bus }, prefs())?.tab).toBe("bus");
  });
  it("labels data periods", () => {
    expect(periodLabel(["2024-02", "2025-01"])).toBe("Feb 2024 – Jan 2025");
  });
});
