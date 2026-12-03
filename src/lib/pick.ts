import type { useApp } from "@/App";
import { cachedVariants, chooseRoutes, planRoutes, scoreVariants, type RouteChoice } from "@/lib/movana";
import type { LngLat, RouteVariant } from "@/types/safestride";

type App = ReturnType<typeof useApp>;

/** Fastest + safest-for-you between two points, scored with the user's current preferences. */
export function routeChoiceFor(app: App, from: LngLat, to: LngLat, fallback?: RouteVariant[]): RouteChoice | null {
  const { data, graph, planCtx, prefs, flags, state, now } = app;
  if (!data) return null;
  let variants: RouteVariant[] | null = null;
  if (graph) {
    try {
      variants = planRoutes(graph, data.spatial, from, to, planCtx).variants;
    } catch {
      variants = null;
    }
  }
  variants ??= fallback?.length ? fallback : cachedVariants(from, to);
  if (!variants?.length) return null;
  return chooseRoutes(scoreVariants(variants, data.datasets, data.spatial, prefs, flags, state.reports, state.streetFlags, now));
}
