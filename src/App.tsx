import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { SpatialIndices } from "@/context/DataProvider";
import { loadCamdenData } from "@/context/DataProvider";
import { DEMO_JOURNEYS } from "@/data/journeys";
import {
  buildPrefs,
  buildStreetIndex,
  chooseRoutes,
  inCamden,
  needFlags,
  planVariants,
  scoreVariants,
  type NeedFlags,
  type RouteChoice,
  type ScoredVariant,
  type StreetIndexEntry,
} from "@/lib/movana";
import { useAppState, type AppState, type PlacePoint, type Update } from "@/store";
import type { CamdenDatasets, LngLat, ProfilePrefs, RouteVariant } from "@/types/safestride";
import { C, FONT, Toast } from "@/ui";
import NavigateScreen from "@/screens/Navigate";
import RoutesScreen from "@/screens/Routes";
import CommunityScreen from "@/screens/Community";
import ProfileScreen from "@/screens/Profile";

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
  source?: "osrm" | "cached";
  selectedKey: string | null;
}

interface Ctx {
  data: Data | null;
  dataError: string | null;
  state: AppState;
  update: Update;
  toast: (t: string) => void;
  now: Date;
  location: LngLat | null;
  requestLocation: () => Promise<LngLat | null>;
  trip: Trip;
  setTrip: (from: PlacePoint | null, to: PlacePoint | null, variants?: RouteVariant[]) => void;
  selectVariant: (key: string) => void;
  scored: ScoredVariant[];
  choice: RouteChoice | null;
  selected: ScoredVariant | null;
  prefs: ProfilePrefs;
  flags: NeedFlags;
  originPoint: LngLat | null;
  screen: Screen;
  go: (s: Screen, sheet?: NavSheet) => void;
  navSheet: NavSheet;
  setNavSheet: (s: NavSheet) => void;
  resetDemo: () => void;
}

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
  const [trip, setTripState] = useState<Trip>({
    from: { name: firstJourney.from.shortName, coords: firstJourney.from.coords },
    to: { name: firstJourney.to.shortName, coords: firstJourney.to.coords },
    status: "ready",
    variants: [firstJourney.fastest, firstJourney.safest],
    source: "cached",
    selectedKey: null,
  });
  const planAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    loadCamdenData()
      .then(({ datasets, spatial }) => setData({ datasets, spatial, streets: buildStreetIndex(datasets) }))
      .catch((e: Error) => setDataError(e.message));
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

  const originPoint = trip.from ? trip.from.coords : location && inCamden(location) ? location : null;

  const setTrip = useCallback(
    (from: PlacePoint | null, to: PlacePoint | null, variants?: RouteVariant[]) => {
      planAbort.current?.abort();
      if (variants && variants.length) {
        setTripState({ from, to, status: "ready", variants, source: "cached", selectedKey: null });
        return;
      }
      setTripState((t) => ({ ...t, from, to, status: to ? "loading" : "idle", variants: to ? t.variants : [], selectedKey: null, error: undefined }));
      if (!to || !data) return;
      const start = from?.coords ?? (location && inCamden(location) ? location : null);
      if (!start) {
        setTripState((t) => ({ ...t, status: "error", error: "Choose a start point in Camden (or allow location)" }));
        return;
      }
      const ac = new AbortController();
      planAbort.current = ac;
      planVariants(start, to.coords, data.datasets, data.spatial, new Date(), ac.signal)
        .then((r) => setTripState((t) => ({ ...t, status: "ready", variants: r.variants, source: r.source })))
        .catch((e: Error) => {
          if (e.name === "AbortError") return;
          setTripState((t) => ({ ...t, status: "error", error: `Couldn't get a walking route (${e.message}). Check your connection.` }));
        });
    },
    [data, location],
  );

  // A created route is saved before OSRM answers; store its variants once the trip has loaded
  useEffect(() => {
    if (trip.status !== "ready" || !trip.to || !trip.variants.length) return;
    const fromName = trip.from?.name ?? "My location";
    if (!state.savedRoutes.some((r) => !r.variants && r.to.name === trip.to!.name && r.from.name === fromName)) return;
    update((s) => ({
      ...s,
      savedRoutes: s.savedRoutes.map((r) => (!r.variants && r.to.name === trip.to!.name && r.from.name === fromName ? { ...r, variants: trip.variants } : r)),
    }));
  }, [trip, state.savedRoutes, update]);

  const flags = useMemo(() => needFlags(state.needs, state.activeNeeds), [state.needs, state.activeNeeds]);
  const prefs = useMemo(() => buildPrefs(flags, state.scoring), [flags, state.scoring]);

  const scored = useMemo(() => {
    if (!data || trip.status !== "ready" || !trip.variants.length) return [];
    return scoreVariants(trip.variants, data.datasets, data.spatial, prefs, flags, state.reports, state.streetFlags, now);
  }, [data, trip.status, trip.variants, prefs, flags, state.reports, state.streetFlags, now]);

  const choice = useMemo(() => (scored.length ? chooseRoutes(scored) : null), [scored]);
  const selected = useMemo(() => {
    if (!choice) return null;
    return scored.find((s) => s.key === trip.selectedKey) ?? choice.pick;
  }, [choice, scored, trip.selectedKey]);

  const selectVariant = useCallback((key: string) => setTripState((t) => ({ ...t, selectedKey: key })), []);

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
    location,
    requestLocation,
    trip,
    setTrip,
    selectVariant,
    scored,
    choice,
    selected,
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
