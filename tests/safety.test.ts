import { describe, expect, it } from "vitest";
import { isDark, nextManeuver, sunTimes } from "@/lib/geo";

const hm = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : null);

describe("sunTimes (London)", () => {
  // Reference (UTC): 21 Jun 2026 sunrise ~03:43, sunset ~20:21; 21 Dec 2026 sunrise ~08:04, sunset ~15:54
  it("summer solstice", () => {
    const { sunrise, sunset } = sunTimes(new Date(Date.UTC(2026, 5, 21, 12)), 51.5392, -0.1426);
    const [rh, rm] = hm(sunrise)!.split(":").map(Number);
    const [sh, sm] = hm(sunset)!.split(":").map(Number);
    expect(Math.abs(rh! * 60 + rm! - (3 * 60 + 43))).toBeLessThan(6);
    expect(Math.abs(sh! * 60 + sm! - (20 * 60 + 21))).toBeLessThan(6);
  });
  it("winter solstice", () => {
    const { sunrise, sunset } = sunTimes(new Date(Date.UTC(2026, 11, 21, 12)), 51.5392, -0.1426);
    const [rh, rm] = hm(sunrise)!.split(":").map(Number);
    const [sh, sm] = hm(sunset)!.split(":").map(Number);
    expect(Math.abs(rh! * 60 + rm! - (8 * 60 + 4))).toBeLessThan(6);
    expect(Math.abs(sh! * 60 + sm! - (15 * 60 + 54))).toBeLessThan(6);
  });
  it("isDark", () => {
    expect(isDark(new Date(Date.UTC(2026, 11, 3, 22)), 51.54, -0.14)).toBe(true);
    expect(isDark(new Date(Date.UTC(2026, 11, 3, 12)), 51.54, -0.14)).toBe(false);
  });
});

describe("nextManeuver", () => {
  const steps = [
    { distanceM: 100, instruction: "Head along A" },
    { distanceM: 200, instruction: "Turn left onto B" },
    { distanceM: 0, instruction: "Arrive at your destination" },
  ];
  it("at the start, the first turn is ahead", () => {
    expect(nextManeuver(steps, 300, 0)).toMatchObject({ instruction: "Turn left onto B", inM: 100 });
  });
  it("after the first turn, arrival is next", () => {
    const n = nextManeuver(steps, 300, 0.5)!;
    expect(n.instruction).toBe("Arrive at your destination");
    expect(Math.round(n.inM)).toBe(150);
  });
});
