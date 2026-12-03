import type { LngLat, PointFeature } from "@/types/safestride";

const METERS_PER_DEG_LAT = 111_320;
const COS_CAMDEN_LAT = Math.cos((51.535 * Math.PI) / 180);
const METERS_PER_DEG_LON = 111_320 * COS_CAMDEN_LAT;

/** Fast local planar distance in metres (accurate to <0.1% across Camden). */
export function distM(a: LngLat, b: LngLat): number {
  const dx = (b[0] - a[0]) * METERS_PER_DEG_LON;
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Bearing in degrees [0, 360) from a to b. */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const dx = (b[0] - a[0]) * METERS_PER_DEG_LON;
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

/** Smallest angular difference [0, 180] between two bearings. */
export function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Lightweight uniform grid spatial index for instant radius queries. */
export class SpatialGrid<P> {
  private cellSizeDeg: number;
  private buckets = new Map<string, PointFeature<P>[]>();

  constructor(features: PointFeature<P>[], cellMeters = 100) {
    this.cellSizeDeg = cellMeters / METERS_PER_DEG_LAT;
    for (const f of features) {
      const [lon, lat] = f.geometry.coordinates;
      const key = this.key(lon, lat);
      const list = this.buckets.get(key);
      if (list) list.push(f);
      else this.buckets.set(key, [f]);
    }
  }

  private key(lon: number, lat: number): string {
    return `${Math.floor(lon / this.cellSizeDeg)}:${Math.floor(lat / this.cellSizeDeg)}`;
  }

  queryRadius(center: LngLat, radiusM: number): PointFeature<P>[] {
    const [lon, lat] = center;
    const rDegLon = radiusM / METERS_PER_DEG_LON;
    const rDegLat = radiusM / METERS_PER_DEG_LAT;
    const minX = Math.floor((lon - rDegLon) / this.cellSizeDeg);
    const maxX = Math.floor((lon + rDegLon) / this.cellSizeDeg);
    const minY = Math.floor((lat - rDegLat) / this.cellSizeDeg);
    const maxY = Math.floor((lat + rDegLat) / this.cellSizeDeg);

    const out: PointFeature<P>[] = [];
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        const list = this.buckets.get(`${x}:${y}`);
        if (!list) continue;
        for (const f of list) {
          if (distM(center, f.geometry.coordinates) <= radiusM) {
            out.push(f);
          }
        }
      }
    }
    return out;
  }
}

/** Interpolate a point at fraction t in [0, 1] along a polyline. */
export function pointAlongLine(coords: LngLat[], t: number): LngLat {
  if (coords.length === 0) return [-0.138, 51.535];
  if (coords.length === 1 || t <= 0) return coords[0]!;
  if (t >= 1) return coords[coords.length - 1]!;

  let total = 0;
  const segLens: number[] = [];
  for (let i = 1; i < coords.length; i++) {
    const d = distM(coords[i - 1]!, coords[i]!);
    segLens.push(d);
    total += d;
  }
  if (total === 0) return coords[0]!;

  let target = t * total;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i]!;
    if (target <= len || i === segLens.length - 1) {
      const f = len > 0 ? target / len : 0;
      const a = coords[i]!;
      const b = coords[i + 1]!;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    target -= len;
  }
  return coords[coords.length - 1]!;
}

/** Splits a polyline into roughly `chunkM`-metre segments. */
export function splitPolyline(coords: LngLat[], chunkM = 50): { coords: LngLat[]; lengthM: number }[] {
  if (coords.length < 2) return [];
  const segments: { coords: LngLat[]; lengthM: number }[] = [];
  let current: LngLat[] = [coords[0]!];
  let acc = 0;

  for (let i = 1; i < coords.length; i++) {
    let prev = coords[i - 1]!;
    const next = coords[i]!;
    let rem = distM(prev, next);

    while (acc + rem >= chunkM && rem > 0.5) {
      const need = chunkM - acc;
      const ratio = need / rem;
      const mid: LngLat = [prev[0] + (next[0] - prev[0]) * ratio, prev[1] + (next[1] - prev[1]) * ratio];
      current.push(mid);
      segments.push({ coords: current, lengthM: chunkM });
      current = [mid];
      prev = mid;
      rem -= need;
      acc = 0;
    }

    current.push(next);
    acc += rem;
  }

  if (current.length >= 2 && acc > 5) {
    segments.push({ coords: current, lengthM: Math.round(acc) });
  }
  return segments;
}

/**
 * Computes looping [0, 1] progress for both route walkers so the faster route
 * finishes first, waits until the slower route also reaches the destination,
 * and both pause briefly before restarting the next cycle together.
 */
export function computeWalkerProgress(
  elapsedMs: number,
  fastestDurationS: number,
  safestDurationS: number,
  slowestWalkMs = 9000,
  endPauseMs = 1200,
): { fastestT: number; safestT: number; cycleMs: number } {
  const fastDur = Math.max(1, fastestDurationS);
  const safeDur = Math.max(1, safestDurationS);
  const maxDur = Math.max(fastDur, safeDur);
  const fastMs = Math.max(500, slowestWalkMs * (fastDur / maxDur));
  const safeMs = Math.max(500, slowestWalkMs * (safeDur / maxDur));
  const cycleMs = Math.max(fastMs, safeMs) + Math.max(0, endPauseMs);
  const inCycle = ((elapsedMs % cycleMs) + cycleMs) % cycleMs;

  return {
    fastestT: Math.min(1, inCycle / fastMs),
    safestT: Math.min(1, inCycle / safeMs),
    cycleMs,
  };
}
/** Where a point sits along a polyline: fraction t in [0, 1], metres along, and distance off the line. */
export function progressAlongLine(coords: LngLat[], p: LngLat): { t: number; alongM: number; offM: number; totalM: number } {
  let total = 0;
  let best = { alongM: 0, offM: Infinity };
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    const seg = distM(a, b);
    // project in a local metric frame
    const kx = Math.cos((a[1] * Math.PI) / 180);
    const ax = 0, ay = 0;
    const bx = (b[0] - a[0]) * kx, by = b[1] - a[1];
    const px = (p[0] - a[0]) * kx, py = p[1] - a[1];
    const len2 = bx * bx + by * by;
    const u = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / len2)) : 0;
    const q: LngLat = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    const off = distM(p, q);
    if (off < best.offM) best = { alongM: total + seg * u, offM: off };
    total += seg;
  }
  return { t: total > 0 ? best.alongM / total : 0, alongM: best.alongM, offM: best.offM, totalM: total };
}
