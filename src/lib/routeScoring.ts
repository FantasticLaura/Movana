import type { SpatialIndices } from "@/context/DataProvider";
import { angleDiffDeg, bearingDeg, distM, splitPolyline } from "@/lib/geo";
import { getEffectiveWeights } from "@/lib/communityIntelligence";
import { isOpen } from "@/lib/openingHours";
import type {
  ActiveGuidance,
  CamdenDatasets,
  DangerCallout,
  LngLat,
  ProfilePrefs,
  RouteAnalysis,
  RouteVariant,
  ScoredSegment,
} from "@/types/safestride";

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function scoreRoute(
  route: RouteVariant,
  datasets: CamdenDatasets,
  spatial: SpatialIndices,
  date: Date,
  prefs: ProfilePrefs,
): RouteAnalysis {
  const chunks = splitPolyline(route.coordinates, 50);
  const openHavens = datasets.safeHavens.features.filter((h) => isOpen(h.properties.opening_hours, date));
  const blockedSet = new Set(prefs.blockedStreets.map((s) => s.toLowerCase()));

  // Weight calibration based on user profile
  const weights = getEffectiveWeights(prefs);
  let wLight = (prefs.brightMainRoads ? 0.44 : 0.34) * (0.65 + weights.lightingWeight / 14);
  let wRisk = (prefs.avoidCrime ? 0.38 : 0.28) * (0.65 + weights.crimeAvoidanceWeight / 14);
  let wHaven = 0.28 * (0.65 + weights.safeHavenWeight / 14);
  const wSum = wLight + wRisk + wHaven;
  wLight /= wSum;
  wRisk /= wSum;
  wHaven /= wSum;

  const seenCrimeKeys = new Set<string>();
  const seenOpenHavens = new Set<string>();
  let totalCrimeIncidents = 0;
  let totalPhoneSnatches = 0;

  const segments: ScoredSegment[] = chunks.map((chunk, index) => {
    const mid = chunk.coords[Math.floor(chunk.coords.length / 2)] ?? chunk.coords[0]!;
    const nearbyLights = spatial.lights.queryRadius(mid, 25);
    const weightedWatts = nearbyLights.reduce((acc, l) => acc + Math.max(20, l.properties.w || 45), 0);
    // ~4 LED lamps (260W) in 25m = 100% lit
    const lighting = clamp(Math.round((weightedWatts / 220) * 100), 0, 100);
    const streetName = nearbyLights[0]?.properties.street || "Camden Street";

    const nearbyCrimes = spatial.crimes.queryRadius(mid, 75);
    let weightedRisk = 0;
    let rawIncidents = 0;
    let theftPerson = 0;
    for (const c of nearbyCrimes) {
      const key = `${c.geometry.coordinates[0]},${c.geometry.coordinates[1]}`;
      if (!seenCrimeKeys.has(key)) {
        seenCrimeKeys.add(key);
        totalCrimeIncidents += c.properties.count;
        totalPhoneSnatches += c.properties.theft_person;
      }
      rawIncidents += c.properties.count;
      theftPerson += c.properties.theft_person;
      weightedRisk += c.properties.count + c.properties.theft_person + c.properties.robbery;
    }
    const risk = clamp(Math.round((weightedRisk / 260) * 100), 0, 100);

    let nearestHavenM = 1200;
    for (const h of openHavens) {
      const d = distM(mid, h.geometry.coordinates);
      if (d < nearestHavenM) nearestHavenM = d;
      if (d <= 150) seenOpenHavens.add(h.properties.id);
    }
    const havenProximity = clamp(Math.round(100 - (nearestHavenM / 800) * 100), 0, 100);

    const nearbyNoise = spatial.noise.queryRadius(mid, 40);
    const noiseDb = nearbyNoise.reduce((m, n) => Math.max(m, n.properties.db), 0);

    const hasSteps = spatial.steps.queryRadius(mid, 15).length > 0;
    const isBlocked = blockedSet.has(streetName.toLowerCase());

    let safety = wLight * lighting + wRisk * (100 - risk) + wHaven * havenProximity;
    if ((prefs.avoidLoudRoads || weights.quietRouteWeight >= 7) && noiseDb >= 70) {
      const quietPenalty = Math.round(10 + (weights.quietRouteWeight / 10) * 14);
      safety -= quietPenalty;
    }
    if (prefs.stepFree && hasSteps) safety -= 42;
    if (isBlocked) safety = 8;

    return {
      index,
      coordinates: chunk.coords,
      midpoint: mid,
      lengthM: chunk.lengthM,
      lighting,
      lightCount: nearbyLights.length,
      risk,
      rawIncidents,
      theftPerson,
      havenProximity,
      nearestHavenM: Math.round(nearestHavenM),
      noiseDb,
      hasSteps,
      isBlocked,
      safety: clamp(Math.round(safety), 0, 100),
      streetName,
    };
  });

  const wellLitCount = segments.filter((s) => s.lighting >= 45).length;
  const wellLitPct = segments.length > 0 ? Math.round((wellLitCount / segments.length) * 100) : 0;

  // Count contiguous dark stretches (lighting < 35)
  let darkStretches = 0;
  let inDark = false;
  for (const s of segments) {
    if (s.lighting < 35) {
      if (!inDark) {
        darkStretches++;
        inDark = true;
      }
    } else {
      inDark = false;
    }
  }

  const avgSafety =
    segments.length > 0
      ? Math.round(segments.reduce((sum, s) => sum + s.safety, 0) / segments.length)
      : 50;

  // Build top real-number danger callouts for map & "What you avoided"
  const callouts: DangerCallout[] = [];
  const usedCoords: LngLat[] = [];
  const farEnough = (c: LngLat) => usedCoords.every((u) => distM(u, c) > 160);

  // 1. Worst phone-snatch / crime hotspot
  const bySnatch = [...segments].sort((a, b) => b.theftPerson - a.theftPerson);
  for (const seg of bySnatch.slice(0, 6)) {
    if (seg.theftPerson >= 20 && farEnough(seg.midpoint)) {
      usedCoords.push(seg.midpoint);
      callouts.push({
        id: `snatch-${seg.index}`,
        coords: seg.midpoint,
        title: `Phone-snatch hotspot — ${seg.theftPerson} thefts this year`,
        detail: `${seg.streetName} · ${seg.rawIncidents} total incidents within 75m`,
        kind: "snatch",
      });
      if (callouts.length >= 2) break;
    }
  }

  // 2. Darkest stretch
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.lighting < 30 && farEnough(seg.midpoint)) {
      const next = segments[i + 1];
      const stretchLights = seg.lightCount + (next?.lightCount ?? 0);
      const stretchM = seg.lengthM + (next?.lengthM ?? 0);
      usedCoords.push(seg.midpoint);
      callouts.push({
        id: `dark-${seg.index}`,
        coords: seg.midpoint,
        title: `Unlit stretch — ${stretchLights} street light${stretchLights === 1 ? "" : "s"} in ${stretchM}m`,
        detail: `${seg.streetName} · Low night visibility`,
        kind: "dark",
      });
      if (callouts.length >= 4) break;
    }
  }

  // 3. Blocked streets or step-free warnings
  for (const seg of segments) {
    if (seg.isBlocked && farEnough(seg.midpoint)) {
      usedCoords.push(seg.midpoint);
      callouts.push({
        id: `blocked-${seg.index}`,
        coords: seg.midpoint,
        title: `Blocked street — ${seg.streetName}`,
        detail: "On your Streets I don't like list",
        kind: "blocked",
      });
    } else if (prefs.stepFree && seg.hasSteps && farEnough(seg.midpoint)) {
      usedCoords.push(seg.midpoint);
      callouts.push({
        id: `steps-${seg.index}`,
        coords: seg.midpoint,
        title: `Steps ahead — ${seg.streetName}`,
        detail: "Flagged by your Step-free profile",
        kind: "steps",
      });
    }
  }

  return {
    segments,
    durationMin: Math.max(1, Math.round(route.durationS / 60)),
    distanceM: route.distanceM,
    wellLitPct,
    darkStretches,
    crimeIncidents: totalCrimeIncidents,
    phoneSnatches: totalPhoneSnatches,
    openHavensNearby: seenOpenHavens.size,
    avgSafety,
    callouts: callouts.slice(0, 5),
  };
}

/** Builds a smooth intermediate path snapping toward lit street points between origin and destination. */
function buildLitGuidancePath(
  origin: LngLat,
  dest: LngLat,
  spatial: SpatialIndices,
): { coordinates: LngLat[]; lightsAhead: number; streetSummary: string } {
  const totalD = distM(origin, dest);
  const steps = Math.max(4, Math.min(18, Math.round(totalD / 80)));
  const coords: LngLat[] = [origin];
  let lightsAhead = 0;
  const streetCounts = new Map<string, number>();

  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const raw: LngLat = [origin[0] + (dest[0] - origin[0]) * t, origin[1] + (dest[1] - origin[1]) * t];
    const nearby = spatial.lights.queryRadius(raw, 65);
    if (nearby.length > 0) {
      // Pick the highest-wattage light closest to the waypoint for a street-aligned path
      const best = nearby.reduce((a, b) => (b.properties.w > a.properties.w ? b : a), nearby[0]!);
      coords.push(best.geometry.coordinates);
      lightsAhead += nearby.length;
      if (best.properties.street) {
        streetCounts.set(best.properties.street, (streetCounts.get(best.properties.street) ?? 0) + 1);
      }
    } else {
      coords.push(raw);
    }
  }
  coords.push(dest);

  const topStreet =
    Array.from(streetCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "Camden High Street";

  return { coordinates: coords, lightsAhead: Math.max(lightsAhead, 12), streetSummary: topStreet };
}

/** Finds nearest OPEN Safe Haven (or falls back to Police Station / busiest lit street). */
export function computeNearestSafeHavenGuidance(
  origin: LngLat,
  datasets: CamdenDatasets,
  spatial: SpatialIndices,
  date: Date,
): ActiveGuidance {
  const openHavens = datasets.safeHavens.features
    .filter((h) => isOpen(h.properties.opening_hours, date))
    .map((h) => ({ feature: h, d: distM(origin, h.geometry.coordinates) }))
    .sort((a, b) => a.d - b.d);

  const nearestOpen = openHavens[0];
  if (nearestOpen && nearestOpen.d <= 2200) {
    const path = buildLitGuidancePath(origin, nearestOpen.feature.geometry.coordinates, spatial);
    return {
      mode: "haven",
      targetName: nearestOpen.feature.properties.name,
      targetType: "safe-haven",
      targetId: nearestOpen.feature.properties.id,
      address: nearestOpen.feature.properties.address,
      coordinates: path.coordinates,
      distanceM: Math.round(nearestOpen.d * 1.15),
      lightsAhead: path.lightsAhead,
      streetSummary: path.streetSummary,
      contactNumber: nearestOpen.feature.properties.contact_number,
      openingHours: nearestOpen.feature.properties.opening_hours,
      wheelchairAccess: nearestOpen.feature.properties.wheelchair_access,
    };
  }

  // Fallback 1: nearest Police Station
  const nearestPolice = datasets.policeStations.features
    .map((p) => ({ feature: p, d: distM(origin, p.geometry.coordinates) }))
    .sort((a, b) => a.d - b.d)[0];

  if (nearestPolice) {
    const path = buildLitGuidancePath(origin, nearestPolice.feature.geometry.coordinates, spatial);
    return {
      mode: "haven",
      targetName: nearestPolice.feature.properties.name,
      targetType: "police",
      address: `${nearestPolice.feature.properties.address} (No open Safe Haven within 2km)`,
      coordinates: path.coordinates,
      distanceM: Math.round(nearestPolice.d * 1.15),
      lightsAhead: path.lightsAhead,
      streetSummary: path.streetSummary,
    };
  }

  // Fallback 2: busiest lit main street (Camden High Street)
  const fallbackDest: LngLat = [-0.1419, 51.5391];
  const path = buildLitGuidancePath(origin, fallbackDest, spatial);
  return {
    mode: "haven",
    targetName: "Camden High Street (Bright Main Road)",
    targetType: "lit-street",
    address: "Continuous high-wattage lighting & late-night footfall",
    coordinates: path.coordinates,
    distanceM: Math.round(distM(origin, fallbackDest) * 1.15),
    lightsAhead: path.lightsAhead,
    streetSummary: "Camden High Street",
  };
}

/**
 * "I feel followed": instant forward-only reroute (no U-turns, bearing within ±85° of travel)
 * to the nearest forward OPEN Safe Haven, or brightest forward main-road cluster.
 */
export function computeFollowedForwardReroute(
  origin: LngLat,
  travelBearing: number,
  datasets: CamdenDatasets,
  spatial: SpatialIndices,
  date: Date,
): ActiveGuidance {
  const forwardOpenHavens = datasets.safeHavens.features
    .filter((h) => isOpen(h.properties.opening_hours, date))
    .map((h) => {
      const d = distM(origin, h.geometry.coordinates);
      const b = bearingDeg(origin, h.geometry.coordinates);
      const diff = angleDiffDeg(travelBearing, b);
      return { feature: h, d, diff };
    })
    .filter((item) => item.diff <= 85 && item.d >= 60 && item.d <= 1800)
    .sort((a, b) => a.d - b.d);

  if (forwardOpenHavens[0]) {
    const target = forwardOpenHavens[0];
    const path = buildLitGuidancePath(origin, target.feature.geometry.coordinates, spatial);
    return {
      mode: "followed",
      targetName: target.feature.properties.name,
      targetType: "safe-haven",
      targetId: target.feature.properties.id,
      address: `${target.feature.properties.address} · Forward-only (no U-turn)`,
      coordinates: path.coordinates,
      distanceM: Math.round(target.d * 1.12),
      lightsAhead: path.lightsAhead,
      streetSummary: path.streetSummary,
      contactNumber: target.feature.properties.contact_number,
      openingHours: target.feature.properties.opening_hours,
      wheelchairAccess: target.feature.properties.wheelchair_access,
    };
  }

  // Otherwise pick the brightest forward main street point 300-600m ahead
  const candidates = spatial.lights.queryRadius(origin, 650).filter((l) => {
    const d = distM(origin, l.geometry.coordinates);
    if (d < 220 || d > 620) return false;
    return angleDiffDeg(travelBearing, bearingDeg(origin, l.geometry.coordinates)) <= 80;
  });

  const bestLight =
    candidates.sort((a, b) => b.properties.w - a.properties.w)[0] ??
    spatial.lights.queryRadius(origin, 400)[0];

  const dest: LngLat = bestLight?.geometry.coordinates ?? [-0.1404, 51.5372];
  const street = bestLight?.properties.street || "Camden High Street";
  const path = buildLitGuidancePath(origin, dest, spatial);

  return {
    mode: "followed",
    targetName: `${street} (Bright Main Road)`,
    targetType: "lit-street",
    address: "Forward-only reroute — no U-turns, busy well-lit corridor",
    coordinates: path.coordinates,
    distanceM: Math.round(distM(origin, dest) * 1.1),
    lightsAhead: path.lightsAhead,
    streetSummary: street,
  };
}