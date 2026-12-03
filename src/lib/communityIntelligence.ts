import turfDistance from "@turf/distance";
import { lineString, point } from "@turf/helpers";
import pointToLineDistance from "@turf/point-to-line-distance";
import type {
  CommunityFilters,
  CommunityReport,
  InterpretedReport,
  PreferenceWeights,
  ReportCategory,
  ReportDuration,
  ReportGroup,
  ReportStatus,
  RouteImpactDetail,
  RouteReassessment,
  TravelMode,
} from "@/types/community";
import type { LngLat, ProfilePrefs, RouteAnalysis, RouteVariant } from "@/types/safestride";

export const DEFAULT_WEIGHTS: PreferenceWeights = {
  lightingWeight: 7,
  crimeAvoidanceWeight: 7,
  quietRouteWeight: 5,
  maxDetourMin: 5,
  safeHavenWeight: 6,
};

export function getEffectiveWeights(prefs: ProfilePrefs): PreferenceWeights {
  return {
    lightingWeight: prefs.weights?.lightingWeight ?? (prefs.brightMainRoads ? 8 : 5),
    crimeAvoidanceWeight: prefs.weights?.crimeAvoidanceWeight ?? (prefs.avoidCrime ? 8 : 5),
    quietRouteWeight: prefs.weights?.quietRouteWeight ?? (prefs.avoidLoudRoads ? 8 : 5),
    maxDetourMin: prefs.weights?.maxDetourMin ?? 5,
    safeHavenWeight: prefs.weights?.safeHavenWeight ?? 6,
  };
}

export function getEffectiveTravelMode(prefs: ProfilePrefs): TravelMode {
  if (prefs.travelMode) return prefs.travelMode;
  if (prefs.stepFree) return "wheelchair";
  if (prefs.avoidLoudRoads) return "sensory_sensitive";
  return "pedestrian";
}

export interface CategoryMeta {
  id: ReportCategory;
  label: string;
  group: ReportGroup;
  groupLabel: string;
  defaultModes: TravelMode[];
}

export const REPORT_GROUPS: { id: ReportGroup; label: string }[] = [
  { id: "personal_safety", label: "Personal safety" },
  { id: "physical_accessibility", label: "Physical accessibility" },
  { id: "environmental", label: "Environmental conditions" },
  { id: "cycling", label: "Cycling" },
  { id: "other", label: "Other" },
];

export const REPORT_CATEGORIES: CategoryMeta[] = [
  { id: "broken_lighting", label: "Broken or inadequate street lighting", group: "personal_safety", groupLabel: "Personal safety", defaultModes: ["pedestrian", "wheelchair", "cyclist"] },
  { id: "personal_safety_concern", label: "Personal safety concern", group: "personal_safety", groupLabel: "Personal safety", defaultModes: ["pedestrian", "wheelchair", "sensory_sensitive"] },
  { id: "safe_haven_unavailable", label: "Safe Haven unavailable or closed", group: "personal_safety", groupLabel: "Personal safety", defaultModes: ["pedestrian", "wheelchair", "sensory_sensitive"] },
  { id: "incorrect_safe_haven_info", label: "Incorrect Safe Haven information", group: "personal_safety", groupLabel: "Personal safety", defaultModes: ["pedestrian", "wheelchair"] },
  { id: "blocked_pavement", label: "Blocked pavement", group: "physical_accessibility", groupLabel: "Physical accessibility", defaultModes: ["wheelchair", "pedestrian"] },
  { id: "inaccessible_crossing", label: "Inaccessible crossing", group: "physical_accessibility", groupLabel: "Physical accessibility", defaultModes: ["wheelchair", "pedestrian"] },
  { id: "broken_lift", label: "Broken lift", group: "physical_accessibility", groupLabel: "Physical accessibility", defaultModes: ["wheelchair"] },
  { id: "damaged_dropped_kerb", label: "Missing or damaged dropped kerb", group: "physical_accessibility", groupLabel: "Physical accessibility", defaultModes: ["wheelchair"] },
  { id: "unexpected_stairs", label: "Unexpected stairs", group: "physical_accessibility", groupLabel: "Physical accessibility", defaultModes: ["wheelchair"] },
  { id: "difficult_pavement_surface", label: "Difficult pavement surface", group: "physical_accessibility", groupLabel: "Physical accessibility", defaultModes: ["wheelchair", "pedestrian"] },
  { id: "excessive_noise", label: "Excessive noise", group: "environmental", groupLabel: "Environmental conditions", defaultModes: ["sensory_sensitive", "pedestrian"] },
  { id: "large_crowds", label: "Large crowds", group: "environmental", groupLabel: "Environmental conditions", defaultModes: ["sensory_sensitive", "wheelchair", "pedestrian"] },
  { id: "construction_streetworks", label: "Construction or streetworks", group: "environmental", groupLabel: "Environmental conditions", defaultModes: ["wheelchair", "pedestrian", "cyclist"] },
  { id: "temporary_street_closure", label: "Temporary street closure", group: "environmental", groupLabel: "Environmental conditions", defaultModes: ["pedestrian", "wheelchair", "cyclist"] },
  { id: "damaged_bike_parking", label: "Damaged bicycle parking", group: "cycling", groupLabel: "Cycling", defaultModes: ["cyclist"] },
  { id: "bike_parking_unavailable", label: "Bicycle parking unavailable", group: "cycling", groupLabel: "Cycling", defaultModes: ["cyclist"] },
  { id: "bike_theft_incident", label: "Bicycle theft incident", group: "cycling", groupLabel: "Cycling", defaultModes: ["cyclist"] },
  { id: "obstructed_cycle_lane", label: "Obstructed cycle lane", group: "cycling", groupLabel: "Cycling", defaultModes: ["cyclist"] },
  { id: "incorrect_map_info", label: "Incorrect map information", group: "other", groupLabel: "Other", defaultModes: ["pedestrian", "wheelchair", "cyclist"] },
  { id: "other_infrastructure", label: "Other infrastructure issue", group: "other", groupLabel: "Other", defaultModes: ["pedestrian", "wheelchair"] },
  { id: "issue_resolved", label: "Issue resolved", group: "other", groupLabel: "Other", defaultModes: ["pedestrian"] },
];

export function getCategoryMeta(cat: ReportCategory): CategoryMeta {
  return REPORT_CATEGORIES.find((c) => c.id === cat) ?? REPORT_CATEGORIES[19]!;
}

export const STATUS_LABELS: Record<ReportStatus, string> = {
  unverified: "Unverified",
  community_corroborated: "Community corroborated",
  officially_corroborated: "Officially corroborated",
  conflicting: "Conflicting information",
  resolved: "Resolved",
  expired: "Expired",
};

export const TRAVEL_MODE_LABELS: Record<TravelMode, string> = {
  pedestrian: "Pedestrian",
  wheelchair: "Wheelchair / step-free",
  cyclist: "Cyclist",
  sensory_sensitive: "Sensory-sensitive",
};

/** Configurable expiry hours for temporary/unknown reports. */
export const EXPIRY_HOURS_BY_DURATION: Record<ReportDuration, number | null> = {
  temporary: 48,
  unknown: 72,
  permanent: null,
};

export function computeReportStatus(report: CommunityReport, nowMs: number): ReportStatus {
  if (report.resolvedVotes >= 2 || (report.resolvedVotes >= 1 && report.confirmations <= 1)) {
    if (report.confirmations >= 2 && report.resolvedVotes < report.confirmations) {
      return "conflicting";
    }
    return "resolved";
  }
  if (report.expiresAt !== null && nowMs > report.expiresAt) {
    return "expired";
  }
  if (report.conflictVotes >= 1 && report.confirmations >= 1) {
    return "conflicting";
  }
  if (report.source === "official") {
    return "officially_corroborated";
  }
  if (report.confirmations >= 2) {
    return "community_corroborated";
  }
  return "unverified";
}

/** Duplicate grouping radius (65m) and time window (24h). */
const DUPLICATE_RADIUS_KM = 0.065;
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface NewReportDraft {
  coordinates: LngLat;
  streetName: string;
  interpreted: InterpretedReport;
  photoDataUrl?: string;
  simulated?: boolean;
  source?: "community" | "official";
}

export function mergeOrCreateReport(
  existing: CommunityReport[],
  draft: NewReportDraft,
  nowMs: number,
): { reports: CommunityReport[]; affectedReport: CommunityReport; merged: boolean } {
  const draftPt = point(draft.coordinates);
  const matchIdx = existing.findIndex((r) => {
    const status = computeReportStatus(r, nowMs);
    if (status === "resolved" || status === "expired") return false;
    if (Boolean(r.simulated) !== Boolean(draft.simulated)) return false;
    if (r.category !== draft.interpreted.category) return false;
    if (nowMs - r.lastConfirmedAt > DUPLICATE_WINDOW_MS) return false;
    const dKm = turfDistance(draftPt, point(r.coordinates), { units: "kilometers" });
    return dKm <= DUPLICATE_RADIUS_KM;
  });

  const obs = {
    id: `obs-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
    text: draft.interpreted.conciseDescription,
    createdAt: nowMs,
    ...(draft.simulated ? { simulated: true } : {}),
  };

  if (matchIdx >= 0) {
    const target = existing[matchIdx]!;
    const expiryHours = EXPIRY_HOURS_BY_DURATION[target.duration];
    const updated: CommunityReport = {
      ...target,
      lastConfirmedAt: nowMs,
      confirmations: target.confirmations + 1,
      expiresAt: expiryHours ? nowMs + expiryHours * 3600_000 : null,
      observations: [...target.observations, obs],
      submittedByUser: true,
    };
    updated.status = computeReportStatus(updated, nowMs);
    const next = existing.map((r, i) => (i === matchIdx ? updated : r));
    return { reports: next, affectedReport: updated, merged: true };
  }

  const expiryHours = EXPIRY_HOURS_BY_DURATION[draft.interpreted.duration];
  const created: CommunityReport = {
    id: `rep-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
    coordinates: draft.coordinates,
    streetName: draft.streetName,
    category: draft.interpreted.category,
    group: draft.interpreted.group,
    description: draft.interpreted.conciseDescription,
    affectedModes: draft.interpreted.affectedModes,
    accessibilityImplications: draft.interpreted.accessibilityImplications,
    severity: draft.interpreted.severity,
    duration: draft.interpreted.duration,
    moderationStatus: draft.interpreted.moderationStatus,
    status: draft.source === "official" ? "officially_corroborated" : "unverified",
    source: draft.source ?? "community",
    submittedByUser: true,
    createdAt: nowMs,
    lastConfirmedAt: nowMs,
    expiresAt: expiryHours ? nowMs + expiryHours * 3600_000 : null,
    confirmations: 1,
    resolvedVotes: 0,
    conflictVotes: 0,
    observations: [obs],
    ...(draft.simulated ? { simulated: true } : {}),
    ...(draft.photoDataUrl ? { photoDataUrl: draft.photoDataUrl } : {}),
  };
  created.status = computeReportStatus(created, nowMs);
  return { reports: [created, ...existing], affectedReport: created, merged: false };
}

export function applyReportAction(
  reports: CommunityReport[],
  reportId: string,
  action: "confirm" | "resolve" | "flag_incorrect",
  nowMs: number,
): CommunityReport[] {
  return reports.map((r) => {
    if (r.id !== reportId) return r;
    const next: CommunityReport = { ...r };
    if (action === "confirm") {
      next.confirmations += 1;
      next.lastConfirmedAt = nowMs;
      const expiryHours = EXPIRY_HOURS_BY_DURATION[r.duration];
      if (expiryHours) next.expiresAt = nowMs + expiryHours * 3600_000;
    } else if (action === "resolve") {
      next.resolvedVotes += 1;
      next.lastConfirmedAt = nowMs;
    } else if (action === "flag_incorrect") {
      next.conflictVotes += 1;
    }
    next.status = computeReportStatus(next, nowMs);
    return next;
  });
}

/** Personalised relevance & impact penalty (0..45) for a report given user mode, prefs, time & age. */
export function evaluateReportPenalty(
  report: CommunityReport,
  prefs: ProfilePrefs,
  date: Date,
  nowMs: number,
): { penalty: number; relevant: boolean; reason: string } {
  const status = computeReportStatus(report, nowMs);
  if (status === "resolved" || status === "expired") {
    return { penalty: 0, relevant: false, reason: "Resolved or expired" };
  }

  const mode = getEffectiveTravelMode(prefs);
  const weights = getEffectiveWeights(prefs);
  const isWheelchair = mode === "wheelchair" || prefs.stepFree;
  const isCyclist = mode === "cyclist";
  const isSensory = mode === "sensory_sensitive" || prefs.avoidLoudRoads || weights.quietRouteWeight >= 7;
  const hour = date.getHours();
  const isNight = hour >= 19 || hour < 6;

  // Mode relevance multiplier
  let modeMult = 0.25;
  let reason = `${getCategoryMeta(report.category).label} reported near route`;

  if (report.group === "physical_accessibility") {
    if (isWheelchair) {
      modeMult = 1.65;
      reason = `${getCategoryMeta(report.category).label} strongly impacts step-free / wheelchair access`;
    } else {
      modeMult = 0.35;
    }
  } else if (report.category === "broken_lighting") {
    modeMult = isNight ? 0.65 + (weights.lightingWeight / 10) * 0.65 : 0.15;
    if (isNight) reason = "Broken street lighting reported on a night-time stretch";
  } else if (report.category === "personal_safety_concern" || report.category === "safe_haven_unavailable") {
    modeMult = 0.55 + (weights.crimeAvoidanceWeight / 10) * 0.65;
    reason = `${getCategoryMeta(report.category).label} reported nearby`;
  } else if (report.category === "excessive_noise" || report.category === "large_crowds") {
    modeMult = isSensory ? 0.85 + (weights.quietRouteWeight / 10) * 0.5 : 0.2;
    if (isSensory) reason = `${getCategoryMeta(report.category).label} affects your quiet-route preference`;
  } else if (report.group === "cycling") {
    modeMult = isCyclist ? 1.35 : 0.05;
    if (isCyclist) reason = `${getCategoryMeta(report.category).label} impacts cycling along this route`;
  } else if (report.category === "temporary_street_closure" || report.category === "construction_streetworks") {
    modeMult = isWheelchair ? 1.4 : 0.85;
  }

  // Severity base
  const sevBase: Record<CommunityReport["severity"], number> = {
    low: 8,
    medium: 16,
    high: 26,
    urgent: 36,
  };

  // Verification status weighting (unverified has reduced weight, never treated as confirmed fact)
  const statusMult: Record<ReportStatus, number> = {
    officially_corroborated: 1.0,
    community_corroborated: 0.85,
    unverified: report.severity === "urgent" && isWheelchair && report.group === "physical_accessibility" ? 0.8 : 0.55,
    conflicting: 0.35,
    resolved: 0,
    expired: 0,
  };

  // Age decay (loses weight gradually after 12h)
  const ageHours = Math.max(0, (nowMs - report.lastConfirmedAt) / 3600_000);
  const ageMult = ageHours <= 12 ? 1 : Math.max(0.35, 1 - ((ageHours - 12) / 72) * 0.65);

  const rawPenalty = sevBase[report.severity] * modeMult * statusMult[status] * ageMult;
  const penalty = Math.min(55, Math.round(rawPenalty));
  const relevant = modeMult >= 0.5 && penalty >= 6;

  return { penalty, relevant, reason };
}

export function filterCommunityReports(
  reports: CommunityReport[],
  filters: CommunityFilters,
  prefs: ProfilePrefs,
  date: Date,
  nowMs: number,
): CommunityReport[] {
  return reports.filter((r) => {
    const status = computeReportStatus(r, nowMs);
    if (filters.group !== "all" && r.group !== filters.group) return false;
    if (filters.status !== "all" && status !== filters.status) return false;
    if (filters.maxAgeHours !== "all") {
      const ageHours = (nowMs - r.lastConfirmedAt) / 3600_000;
      if (ageHours > filters.maxAgeHours) return false;
    }
    if (filters.relevantOnly) {
      const { relevant } = evaluateReportPenalty(r, prefs, date, nowMs);
      if (!relevant) return false;
    }
    return true;
  });
}

/**
 * Uses Turf.js pointToLineDistance to evaluate active community reports near each candidate route,
 * recalculates personalised suitability scores, and determines whether to switch recommendations.
 */
export function reassessRoutesWithReports(
  fastest: RouteVariant,
  safest: RouteVariant,
  fastestAnalysis: RouteAnalysis,
  safestAnalysis: RouteAnalysis,
  reports: CommunityReport[],
  prefs: ProfilePrefs,
  date: Date,
  nowMs: number,
): RouteReassessment {
  const weights = getEffectiveWeights(prefs);
  const isWheelchair = getEffectiveTravelMode(prefs) === "wheelchair" || prefs.stepFree;
  const fastestLine = lineString(fastest.coordinates);
  const safestLine = lineString(safest.coordinates);

  const impacts: RouteImpactDetail[] = [];
  let safestPenalty = 0;
  let fastestPenalty = 0;

  for (const r of reports) {
    const { penalty, reason } = evaluateReportPenalty(r, prefs, date, nowMs);
    if (penalty <= 0) continue;

    const pt = point(r.coordinates);
    const dSafestM = Math.round(pointToLineDistance(pt, safestLine, { units: "meters" }));
    const dFastestM = Math.round(pointToLineDistance(pt, fastestLine, { units: "meters" }));

    if (dSafestM <= 45) {
      safestPenalty += penalty;
      impacts.push({
        reportId: r.id,
        routeKey: "safest",
        distanceM: dSafestM,
        penalty,
        summary: reason,
        category: r.category,
      });
    }
    if (dFastestM <= 45) {
      fastestPenalty += penalty;
      impacts.push({
        reportId: r.id,
        routeKey: "fastest",
        distanceM: dFastestM,
        penalty,
        summary: reason,
        category: r.category,
      });
    }
  }

  // Detour tolerance penalty if safest route exceeds user's maxDetourMin
  const detourMin = Math.max(0, safestAnalysis.durationMin - fastestAnalysis.durationMin);
  const detourPenalty = detourMin > weights.maxDetourMin ? (detourMin - weights.maxDetourMin) * 3 : 0;

  // Never silently override mandatory accessibility constraints (stairs on alternative for wheelchair)
  const fastestHasSteps = fastestAnalysis.segments.some((s) => s.hasSteps);
  const safestHasSteps = safestAnalysis.segments.some((s) => s.hasSteps);

  const safestAdjustedScore = Math.max(0, Math.min(100, safestAnalysis.avgSafety - safestPenalty - detourPenalty));
  const fastestAdjustedScore = Math.max(0, Math.min(100, fastestAnalysis.avgSafety - fastestPenalty));

  let recommendedKey: "safest" | "fastest" = "safest";
  let switched = false;
  let reason: string | null = null;

  const safestImpacts = impacts.filter((i) => i.routeKey === "safest");
  const switchMargin = safestImpacts.length > 0 ? 0 : 3;
  if (fastestAdjustedScore > safestAdjustedScore + switchMargin) {
    if (isWheelchair && fastestHasSteps && !safestHasSteps) {
      // Preserve mandatory accessibility constraint
      recommendedKey = "safest";
      switched = false;
      reason =
        "Community report detected near your route, but the alternative contains steps — keeping step-free route with caution.";
    } else {
      recommendedKey = "fastest";
      switched = true;
      const topImpact = safestImpacts.sort((a, b) => b.penalty - a.penalty)[0];
      reason = topImpact
        ? `Switched recommended route: ${topImpact.summary} (${topImpact.distanceM}m from original route, potential impact −${topImpact.penalty} pts).`
        : "Alternative route currently scores higher for your travel preferences and acceptable detour.";
    }
  } else if (safestImpacts.length > 0) {
    const topImpact = safestImpacts.sort((a, b) => b.penalty - a.penalty)[0]!;
    reason = `Potential disruption near recommended route: ${topImpact.summary} (${topImpact.distanceM}m away). Recommended route still scores best overall.`;
  }

  return {
    recommendedKey,
    switched,
    safestAdjustedScore,
    fastestAdjustedScore,
    reason,
    impacts,
  };
}