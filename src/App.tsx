import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { SpatialIndices } from "@/context/DataProvider";
import { loadCamdenData } from "@/context/DataProvider";
import { DEMO_JOURNEYS } from "@/data/journeys";
import {
  buildPrefs,
  buildStreetIndex,
  chooseRoutes,
  inCamden,
  cachedVariants,
  needFlags,
  planRoutes,
  scoreVariants,
  type NeedFlags,
  type RouteChoice,
  type ScoredVariant,
  type StreetIndexEntry,
} from "@/lib/movana";
import { useAppState, type AppState, type PlacePoint, type Update } from "@/store";
import { loadWalkGraph, type CostContext, type WalkGraph } from "@/lib/router";
import type { CamdenDatasets, LngLat, ProfilePrefs, RouteVariant } from "@/types/safestride";
import { C, FONT, Toast } from "@/ui";
import { fetchJourneys, fetchLiftOutages, NoJourneyError, type TransitJourney, type TransportModes } from "@/lib/tfl";
import { bestOf, buildTransitOption, loadTransitSafety, recommend, type Option, type Recommendation, type Tab, type TransitSafety } from "@/lib/transit";
import NavigateScreen from "@/screens/Navigate";
import RoutesScreen from "@/screens/Routes";
import CommunityScreen from "@/screens/Community";
import ProfileScreen from "@/screens/Profile";

/** "Leave now", "Depart at" or "Arrive by", as in Google Maps / Citymapper */
export interface TripTime {
  mode: "now" | "depart" | "arrive";
  at: Date;
}

export type Screen = "navigate" | "routes" | "community" | "profile";
export type NavSheet = null | "needs" | "report" | "help" | "layers" | "search" | "feedback";

export interface Data {
  datasets: CamdenDatasets;
  spatial: SpatialIndices;
  streets: StreetIndexEntry[];
}

export interface Trip {
  from: PlacePoint | null; // null = my location
  to: PlacePoint | null;
  status: "idle" | "loading" | "ready" | "error";
  error?: string;
  variants: RouteVariant[];
  source?: "graph" | "cached";
  selectedKey: string | null;
}

interface TripInput {
  from: PlacePoint | null;
  to: PlacePoint | null;
  fallback?: RouteVariant[];
  selectedKey: string | null;
}

interface Ctx {
  data: Data | null;
  dataError: string | null;
  state: AppState;
  update: Update;
  toast: (t: string) => void;
  now: Date;
  /** Time the trip is planned for (now, a departure time or an arrive-by time) */
  tripTime: TripTime;
  setTripTime: (t: TripTime) => void;
  when: Date;
  location: LngLat | null;
  requestLocation: () => Promise<LngLat | null>;
  trip: Trip;
  setTrip: (from: PlacePoint | null, to: PlacePoint | null, variants?: RouteVariant[]) => void;
  graph: WalkGraph | null;
  planCtx: CostContext;
  selectVariant: (key: string) => void;
  scored: ScoredVariant[];
  choice: RouteChoice | null;
  /** Walking route or public-transport option currently shown */
  selected: Option | null;
  /** Transport modes for this trip (chips in the search panel; defaults in Profile) */
  tripModes: TransportModes;
  setTripModes: (m: TransportModes) => void;
  /** Public transport (TfL) for this trip */
  transit: TransitState;
  transitOptions: Record<"rail" | "bus", Option[]>;
  /** Best option per tab and the one Movana recommends */
  bestByTab: Partial<Record<Tab, Option | null>>;
  recommendation: Recommendation | null;
  tab: Tab;
  /** Choose a tab; keepSelection keeps the chosen option (used when navigation starts) */
  setTab: (t: Tab, keepSelection?: boolean) => void;
  transitSafety: TransitSafety | null;
  prefs: ProfilePrefs;
  flags: NeedFlags;
  originPoint: LngLat | null;
  screen: Screen;
  go: (s: Screen, sheet?: NavSheet) => void;
  navSheet: NavSheet;
  setNavSheet: (s: NavSheet) => void;
  resetDemo: () => void;
}

export interface TabStatus {
  status: "off" | "loading" | "ready" | "none" | "error";
  journeys: TransitJourney[];
  /** TfL planned them as step-free (else Movana checks the stations) */
  stepFree?: boolean;
  message?: string;
}
export type TransitState = Record<"rail" | "bus", TabStatus>;
const OFF: TabStatus = { status: "off", journeys: [] };

const AppCtx = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppCtx);

const firstJourney = DEMO_JOURNEYS[0]!;

export default function App() {
  const { state, update, reset } = useAppState();
  const [data, setData] = useState<Data | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimer = useRef<number>();
  const [location, setLocation] = useState<LngLat | null>(null);
  const [screen, setScreen] = useState<Screen>("navigate");
  const [navSheet, setNavSheet] = useState<NavSheet>(null);
  const [now, setNow] = useState(() => new Date());
  const [tripTime, setTripTime] = useState<TripTime>(() => ({ mode: "now", at: new Date() }));
  // Lighting, Safe Haven opening hours etc. are judged at the time you plan to walk
  const when = tripTime.mode === "now" ? now : tripTime.at;
  const [tripIn, setTripIn] = useState<TripInput>({
    from: { name: firstJourney.from.shortName, coords: firstJourney.from.coords },
    to: { name: firstJourney.to.shortName, coords: firstJourney.to.coords },
    fallback: [firstJourney.fastest, firstJourney.safest],
    selectedKey: null,
  });
  const [tripModes, setTripModes] = useState<TransportModes>(() => state.transportModes);
  useEffect(() => setTripModes(state.transportModes), [state.transportModes]);
  const [tabChoice, setTabChoice] = useState<Tab | null>(null);
  const [transit, setTransit] = useState<TransitState>({ rail: OFF, bus: OFF });
  const [transitSafety, setTransitSafety] = useState<TransitSafety | null>(null);
  const [lifts, setLifts] = useState<Record<string, string>>({});
  const [graph, setGraph] = useState<WalkGraph | null>(null);
  const [graphError, setGraphError] = useState(false);

  useEffect(() => {
    loadCamdenData()
      .then(({ datasets, spatial }) => setData({ datasets, spatial, streets: buildStreetIndex(datasets) }))
      .catch((e: Error) => setDataError(e.message));
    loadTransitSafety().then(setTransitSafety);
    loadWalkGraph()
      .then(setGraph)
      .catch(() => setGraphError(true));
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const toast = useCallback((t: string) => {
    setToastText(t);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastText(null), 3200);
  }, []);

  const requestLocation = useCallback(
    () =>
      new Promise<LngLat | null>((resolve) => {
        if (!("geolocation" in navigator)) return resolve(null);
        navigator.geolocation.getCurrentPosition(
          (p) => {
            const c: LngLat = [p.coords.longitude, p.coords.latitude];
            setLocation(c);
            resolve(c);
          },
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
        );
      }),
    [],
  );

  const originPoint = tripIn.from ? tripIn.from.coords : location && inCamden(location) ? location : null;

  const setTrip = useCallback((from: PlacePoint | null, to: PlacePoint | null, variants?: RouteVariant[]) => {
    setTripIn({ from, to, fallback: variants?.length ? variants : undefined, selectedKey: null });
    setTabChoice(null);
  }, []);

  const flags = useMemo(() => needFlags(state.needs, state.activeNeeds), [state.needs, state.activeNeeds]);
  const prefs = useMemo(() => buildPrefs(flags, state.scoring), [flags, state.scoring]);

  const planCtx: CostContext = useMemo(
    () => ({ prefs, needs: { widePaths: flags.widePaths, lowSlope: flags.lowSlope }, reports: state.reports, streetFlags: state.streetFlags, date: when }),
    [prefs, flags, state.reports, state.streetFlags, when],
  );

  // Routes are computed in the browser from the bundled Camden path network, so they follow your preferences live
  const trip: Trip = useMemo(() => {
    const base = { from: tripIn.from, to: tripIn.to, selectedKey: tripIn.selectedKey };
    if (!tripIn.to) return { ...base, status: "idle", variants: [] };
    const start = tripIn.from?.coords ?? originPoint;
    if (!start) return { ...base, status: "error", variants: [], error: "Choose a start point in Camden (or allow location)" };
    if (graph && data) {
      try {
        const r = planRoutes(graph, data.spatial, start, tripIn.to.coords, planCtx);
        return { ...base, status: "ready", variants: r.variants, source: r.source };
      } catch (e) {
        return { ...base, status: "error", variants: [], error: (e as Error).message };
      }
    }
    const fb = tripIn.fallback ?? cachedVariants(start, tripIn.to.coords);
    if (fb) return { ...base, status: "ready", variants: fb, source: "cached" };
    if (graphError) return { ...base, status: "error", variants: [], error: "Couldn't load the Camden path network" };
    return { ...base, status: "loading", variants: [] };
  }, [tripIn, originPoint, graph, data, planCtx, graphError]);

  const scored = useMemo(() => {
    if (!data || trip.status !== "ready" || !trip.variants.length) return [];
    return scoreVariants(trip.variants, data.datasets, data.spatial, prefs, flags, state.reports, state.streetFlags, when);
  }, [data, trip.status, trip.variants, prefs, flags, state.reports, state.streetFlags, when]);

  const choice = useMemo(() => (scored.length ? chooseRoutes(scored) : null), [scored]);

  /* Public transport from TfL (live). "Leave now" is re-asked every 5 minutes. */
  const tripStart = tripIn.from?.coords ?? originPoint;
  const timeKey = tripTime.mode === "now" ? Math.floor(now.getTime() / 300_000) : tripTime.at.getTime();
  const startKey = tripStart ? tripStart.join(",") : "";
  const toKey = tripIn.to ? tripIn.to.coords.join(",") : "";
  useEffect(() => {
    if (!tripStart || !tripIn.to) {
      setTransit({ rail: OFF, bus: OFF });
      return;
    }
    let alive = true;
    const at = tripTime.mode === "now" ? new Date() : tripTime.at;
    const base = { from: tripStart, to: tripIn.to.coords, timeIs: tripTime.mode === "arrive" ? ("arrive" as const) : ("depart" as const), at, modes: tripModes, stepFree: prefs.stepFree };
    const want = { rail: tripModes.tube || tripModes.overground || tripModes.rail, bus: tripModes.bus };
    for (const only of ["rail", "bus"] as const) {
      if (!want[only]) {
        setTransit((t) => ({ ...t, [only]: OFF }));
        continue;
      }
      setTransit((t) => ({ ...t, [only]: { status: "loading", journeys: t[only].journeys } }));
      // Step-free needs: ask TfL for step-free journeys first; when TfL finds none, plan normally and
      // Movana checks each station's step-free access instead
      const plan = base.stepFree
        ? fetchJourneys({ ...base, only }).then(
            (journeys) => ({ journeys, stepFree: true }),
            (e) => (e instanceof NoJourneyError ? fetchJourneys({ ...base, only, stepFree: false }).then((journeys) => ({ journeys, stepFree: false })) : Promise.reject(e)),
          )
        : fetchJourneys({ ...base, only }).then((journeys) => ({ journeys, stepFree: false }));
      plan
        .then(({ journeys, stepFree }) => alive && setTransit((t) => ({ ...t, [only]: journeys.length ? { status: "ready", journeys, stepFree } : { status: "none", journeys: [] } })))
        .catch((e) => {
          if (!alive) return;
          const none = e instanceof NoJourneyError;
          setTransit((t) => ({
            ...t,
            [only]: {
              status: none ? "none" : "error",
              journeys: [],
              message: none ? "TfL found no journey for this trip" : "Live transit needs an internet connection to TfL",
            },
          }));
        });
    }
    fetchLiftOutages().then((l) => alive && setLifts(l));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey, toKey, timeKey, tripTime.mode, tripModes, prefs.stepFree]);

  const transitOptions = useMemo(() => {
    const out: Record<"rail" | "bus", Option[]> = { rail: [], bus: [] };
    if (!data) return out;
    const deps = { graph, datasets: data.datasets, spatial: data.spatial, planCtx, prefs, flags, reports: state.reports, streetFlags: state.streetFlags, date: when, safety: transitSafety, lifts };
    for (const tab of ["rail", "bus"] as const) {
      if (transit[tab].status !== "ready") continue;
      out[tab] = transit[tab].journeys.slice(0, 3).map((j, i) => buildTransitOption(j, tab, i, { ...deps, tflStepFree: !!transit[tab].stepFree, timeIs: tripTime.mode === "arrive" ? "arrive" : "depart" }));
    }
    return out;
  }, [data, graph, planCtx, prefs, flags, state.reports, state.streetFlags, when, transitSafety, lifts, transit, tripTime.mode]);

  const bestByTab = useMemo(() => {
    const b: Partial<Record<Tab, Option | null>> = {};
    if (tripModes.walk && choice) b.walk = choice.pick;
    if (transitOptions.rail.length) b.rail = bestOf(transitOptions.rail, prefs);
    if (transitOptions.bus.length) b.bus = bestOf(transitOptions.bus, prefs);
    return b;
  }, [tripModes.walk, choice, transitOptions, prefs]);
  const recommendation = useMemo(() => recommend(bestByTab, prefs), [bestByTab, prefs]);
  const tab: Tab = tabChoice && (tabChoice !== "walk" || tripModes.walk) ? tabChoice : (recommendation?.tab ?? "walk");

  const selected = useMemo((): Option | null => {
    if (tab === "walk") {
      if (!choice) return null;
      return scored.find((s) => s.key === trip.selectedKey) ?? choice.pick;
    }
    const opts = transitOptions[tab];
    return opts.find((o) => o.key === trip.selectedKey) ?? bestByTab[tab] ?? null;
  }, [tab, choice, scored, trip.selectedKey, transitOptions, bestByTab]);

  const selectVariant = useCallback((key: string) => setTripIn((t) => ({ ...t, selectedKey: key })), []);
  const setTab = useCallback((t: Tab, keepSelection = false) => {
    setTabChoice(t);
    if (!keepSelection) setTripIn((x) => ({ ...x, selectedKey: null }));
  }, []);

  const go = useCallback((s: Screen, sheet: NavSheet = null) => {
    setScreen(s);
    setNavSheet(sheet);
  }, []);

  const ctx: Ctx = {
    data,
    dataError,
    state,
    update,
    toast,
    now,
    tripTime,
    setTripTime,
    when,
    location,
    requestLocation,
    trip,
    setTrip,
    graph,
    planCtx,
    selectVariant,
    scored,
    choice,
    selected,
    tripModes,
    setTripModes,
    transit,
    transitOptions,
    bestByTab,
    recommendation,
    tab,
    setTab,
    transitSafety,
    prefs,
    flags,
    originPoint,
    screen,
    go,
    navSheet,
    setNavSheet,
    resetDemo: reset,
  };

  return (
    <AppCtx.Provider value={ctx}>
      <div className="phone" style={{ fontFamily: FONT, color: C.ink }}>
        {screen === "navigate" && <NavigateScreen />}
        {screen === "routes" && <RoutesScreen />}
        {screen === "community" && <CommunityScreen />}
        {screen === "profile" && <ProfileScreen />}
        <BottomNav />
        <Toast text={toastText} />
        {!data && !dataError && <Loading />}
        {dataError && <div style={{ position: "absolute", top: 120, left: 16, right: 16, zIndex: 90, background: "#fff", borderRadius: 18, padding: 16, fontWeight: 700 }}>Couldn't load Camden data: {dataError}</div>}
      </div>
    </AppCtx.Provider>
  );
}

function Loading() {
  return (
    <div style={{ position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 90, background: "#fff", borderRadius: 16, padding: "6px 14px", font: `800 12px ${FONT}`, color: C.green, boxShadow: "0 2px 10px rgba(24,48,42,.15)" }}>
      Loading Camden data…
    </div>
  );
}

function BottomNav() {
  const { screen, go, navSheet } = useApp();
  const active = navSheet === "report" ? "report" : screen === "profile" ? "community" : screen;
  const item = (id: string, label: string, onClick: () => void) => (
    <a
      href="#"
      onClick={(e) => {
        e.preventDefault();
        onClick();
      }}
      aria-current={active === id ? "page" : undefined}
      style={{ minWidth: 72, minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 800, textDecoration: "none", color: active === id ? C.green : C.muted }}
    >
      {label}
    </a>
  );
  return (
    <nav style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 76, background: "#fff", borderTop: `1px solid ${C.line}`, display: "flex", justifyContent: "space-around", alignItems: "center", zIndex: 60, paddingBottom: "env(safe-area-inset-bottom)" }}>
      {item("navigate", "Navigate", () => go("navigate"))}
      {item("routes", "Routes", () => go("routes"))}
      {item("report", "Report", () => go("navigate", "report"))}
      {item("community", "Community", () => go("community"))}
    </nav>
  );
}
