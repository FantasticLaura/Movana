import type { LngLat } from "@/types/safestride";

export type TravelMode = "pedestrian" | "wheelchair" | "cyclist" | "sensory_sensitive";

export type ReportGroup =
  | "personal_safety"
  | "physical_accessibility"
  | "environmental"
  | "cycling"
  | "other";

export type ReportCategory =
  | "broken_lighting"
  | "personal_safety_concern"
  | "safe_haven_unavailable"
  | "incorrect_safe_haven_info"
  | "blocked_pavement"
  | "inaccessible_crossing"
  | "broken_lift"
  | "damaged_dropped_kerb"
  | "unexpected_stairs"
  | "difficult_pavement_surface"
  | "excessive_noise"
  | "large_crowds"
  | "construction_streetworks"
  | "temporary_street_closure"
  | "damaged_bike_parking"
  | "bike_parking_unavailable"
  | "bike_theft_incident"
  | "obstructed_cycle_lane"
  | "incorrect_map_info"
  | "other_infrastructure"
  | "issue_resolved";

export type ReportStatus =
  | "unverified"
  | "community_corroborated"
  | "officially_corroborated"
  | "conflicting"
  | "resolved"
  | "expired";

export type ReportSeverity = "low" | "medium" | "high" | "urgent";
export type ReportDuration = "temporary" | "permanent" | "unknown";
export type ModerationStatus = "approved" | "redacted" | "flagged";

export interface InterpretedReport {
  category: ReportCategory;
  group: ReportGroup;
  conciseDescription: string;
  affectedModes: TravelMode[];
  accessibilityImplications: string;
  severity: ReportSeverity;
  duration: ReportDuration;
  moderationStatus: ModerationStatus;
  moderationNote?: string;
  aiPowered: boolean;
}

export interface ReportObservation {
  id: string;
  text: string;
  createdAt: number;
  simulated?: boolean;
}

export interface CommunityReport {
  id: string;
  coordinates: LngLat;
  streetName: string;
  category: ReportCategory;
  group: ReportGroup;
  description: string;
  affectedModes: TravelMode[];
  accessibilityImplications: string;
  severity: ReportSeverity;
  duration: ReportDuration;
  moderationStatus: ModerationStatus;
  status: ReportStatus;
  source: "community" | "official";
  simulated?: boolean;
  submittedByUser?: boolean;
  createdAt: number;
  lastConfirmedAt: number;
  expiresAt: number | null;
  confirmations: number;
  resolvedVotes: number;
  conflictVotes: number;
  observations: ReportObservation[];
  photoDataUrl?: string;
}

export interface CommunityFilters {
  group: ReportGroup | "all";
  status: ReportStatus | "all";
  maxAgeHours: number | "all";
  relevantOnly: boolean;
}

export interface PreferenceWeights {
  lightingWeight: number; // 1-10
  crimeAvoidanceWeight: number; // 1-10
  quietRouteWeight: number; // 1-10
  maxDetourMin: number; // 2-15
  safeHavenWeight: number; // 1-10
}

export interface PreferenceSuggestion {
  field: keyof PreferenceWeights;
  label: string;
  from: number;
  to: number;
  unit: string;
  reason: string;
}

export interface InterpretedFeedback {
  summary: string;
  suggestions: PreferenceSuggestion[];
  detectedStreetIssue: string | null;
  aiPowered: boolean;
}

export interface JourneyFeedbackEntry {
  id: string;
  journeyId: string;
  journeyLabel: string;
  createdAt: number;
  rating: number;
  tags: string[];
  freeText: string;
  appliedAdjustments: PreferenceSuggestion[];
  simulated?: boolean;
}

export interface RouteImpactDetail {
  reportId: string;
  routeKey: "safest" | "fastest";
  distanceM: number;
  penalty: number;
  summary: string;
  category: ReportCategory;
}

export interface RouteReassessment {
  recommendedKey: "safest" | "fastest";
  switched: boolean;
  safestAdjustedScore: number;
  fastestAdjustedScore: number;
  reason: string | null;
  impacts: RouteImpactDetail[];
}