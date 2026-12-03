// Copied from CamZen src/lib/communityAi.functions.ts (rule-based fallbacks, no AI calls).
import { getCategoryMeta } from "@/lib/communityIntelligence";
import type { InterpretedFeedback, InterpretedReport, PreferenceSuggestion, PreferenceWeights, ReportCategory, ReportDuration, ReportSeverity } from "@/types/community";
export function fallbackInterpretReport(
  description: string,
  selectedCategory?: ReportCategory,
): InterpretedReport {
  const lower = description.toLowerCase();
  let category: ReportCategory = selectedCategory ?? "other_infrastructure";
  if (!selectedCategory) {
    if (lower.includes("scaffold") || lower.includes("pavement") || lower.includes("wheelchair") || lower.includes("blocked")) {
      category = "blocked_pavement";
    } else if (lower.includes("light") || lower.includes("dark") || lower.includes("lamp")) {
      category = "broken_lighting";
    } else if (lower.includes("noise") || lower.includes("loud")) {
      category = "excessive_noise";
    } else if (lower.includes("crowd") || lower.includes("busy")) {
      category = "large_crowds";
    } else if (lower.includes("lift") || lower.includes("elevator")) {
      category = "broken_lift";
    } else if (lower.includes("kerb") || lower.includes("curb")) {
      category = "damaged_dropped_kerb";
    } else if (lower.includes("stair") || lower.includes("step")) {
      category = "unexpected_stairs";
    } else if (lower.includes("bike") || lower.includes("cycle")) {
      category = lower.includes("lane") ? "obstructed_cycle_lane" : "damaged_bike_parking";
    } else if (lower.includes("haven") || lower.includes("closed")) {
      category = "safe_haven_unavailable";
    } else if (lower.includes("roadwork") || lower.includes("construction")) {
      category = "construction_streetworks";
    }
  }
  const meta = getCategoryMeta(category);
  const redacted = description
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[redacted]")
    .replace(/\b(?:\+44|0)\d[\d\s-]{8,}\b/g, "[redacted]")
    .trim()
    .slice(0, 180);

  const severity: ReportSeverity =
    category === "personal_safety_concern" || category === "temporary_street_closure"
      ? "high"
      : category === "blocked_pavement" || category === "broken_lighting"
        ? "high"
        : "medium";

  const duration: ReportDuration =
    lower.includes("permanent") ? "permanent" : lower.includes("scaffold") || lower.includes("temporary") || lower.includes("crowd") ? "temporary" : "unknown";

  return {
    category,
    group: meta.group,
    conciseDescription: `Reported: ${redacted}`,
    affectedModes: meta.defaultModes,
    accessibilityImplications:
      meta.group === "physical_accessibility"
        ? "May restrict wheelchair, mobility-aid, or buggy passage."
        : "No direct physical barrier identified.",
    severity,
    duration,
    moderationStatus: redacted !== description.trim().slice(0, 180) ? "redacted" : "approved",
    aiPowered: false,
  };
}

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

export function fallbackInterpretFeedback(
  tags: string[],
  freeText: string,
  w: PreferenceWeights,
): InterpretedFeedback {
  const lower = `${tags.join(" ")} ${freeText}`.toLowerCase();
  const suggestions: PreferenceSuggestion[] = [];

  if (lower.includes("nois") || lower.includes("quiet") || lower.includes("crowd")) {
    const nextQuiet = clampNum(w.quietRouteWeight + 2, 1, 10);
    if (nextQuiet !== w.quietRouteWeight) {
      suggestions.push({
        field: "quietRouteWeight",
        label: "Quiet-route preference",
        from: w.quietRouteWeight,
        to: nextQuiet,
        unit: "/10",
        reason: "Prioritise calmer, lower-noise streets.",
      });
    }
  }
  if (lower.includes("longer") || lower.includes("detour") || lower.includes("even if")) {
    const nextDetour = clampNum(w.maxDetourMin + 3, 2, 15);
    if (nextDetour !== w.maxDetourMin) {
      suggestions.push({
        field: "maxDetourMin",
        label: "Maximum detour",
        from: w.maxDetourMin,
        to: nextDetour,
        unit: " min",
        reason: "Allow slightly longer walks for better comfort.",
      });
    }
  } else if (lower.includes("too long")) {
    const nextDetour = clampNum(w.maxDetourMin - 2, 2, 15);
    if (nextDetour !== w.maxDetourMin) {
      suggestions.push({
        field: "maxDetourMin",
        label: "Maximum detour",
        from: w.maxDetourMin,
        to: nextDetour,
        unit: " min",
        reason: "Keep recommended routes closer to the fastest time.",
      });
    }
  }
  if (lower.includes("light") || lower.includes("dark")) {
    const nextLight = clampNum(w.lightingWeight + 2, 1, 10);
    if (nextLight !== w.lightingWeight) {
      suggestions.push({
        field: "lightingWeight",
        label: "Street lighting priority",
        from: w.lightingWeight,
        to: nextLight,
        unit: "/10",
        reason: "Prefer brighter, well-lit stretches.",
      });
    }
  }
  if (lower.includes("haven") || lower.includes("uncomfortable")) {
    const nextHaven = clampNum(w.safeHavenWeight + 2, 1, 10);
    if (nextHaven !== w.safeHavenWeight) {
      suggestions.push({
        field: "safeHavenWeight",
        label: "Safe Haven proximity",
        from: w.safeHavenWeight,
        to: nextHaven,
        unit: "/10",
        reason: "Stay closer to open Safe Havens along your route.",
      });
    }
  }

  const detectedStreetIssue =
    lower.includes("pavement") ||
    lower.includes("broken") ||
    lower.includes("scaffolding") ||
    lower.includes("accessibility information was incorrect")
      ? freeText.trim() || "Street accessibility or infrastructure issue mentioned in feedback"
      : null;

  return {
    summary:
      suggestions.length > 0
        ? "CamZen found optional preference updates based on your journey feedback."
        : "Thanks for your feedback — your current preferences look well matched.",
    suggestions,
    detectedStreetIssue,
    aiPowered: false,
  };
}

