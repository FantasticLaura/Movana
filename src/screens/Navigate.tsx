import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp, type Data, type TripTime } from "@/App";
import MapView, { type MapPin, type MapRoute } from "@/MapView";
import { pointAlongLine, distM, bearingDeg, progressAlongLine, nextManeuver, isDark } from "@/lib/geo";
import { computeFollowedForwardReroute } from "@/lib/routeScoring";
import { routeForward } from "@/lib/router";
import {
  CAMDEN_CENTER,
  formatClock,
  formatDistance,
  inCamden,
  localSearch,
  nearestOpenHaven,
  nearestStreet,
  needsSummary,
  osmSearch,
  routeFacts,
  routeKey,
  type PlaceResult,
  type ScoredVariant,
} from "@/lib/movana";
import { fallbackInterpretFeedback, fallbackInterpretReport } from "@/lib/interpret";
import { getEffectiveWeights, mergeOrCreateReport, getCategoryMeta } from "@/lib/communityIntelligence";
import type { CommunityReport, PreferenceSuggestion } from "@/types/community";
import type { ActiveGuidance, LngLat, ProfilePrefs, RouteVariant } from "@/types/safestride";
import type { NeedFlags, RouteChoice } from "@/lib/movana";
import type { HavenLayer, Layers, PlacePoint } from "@/store";
import { TagPicker } from "@/screens/Group";
import { C, FONT, Icon, PIN, Sheet, TILES, chip, inputStyle, outlineBtn, pinHtml, primaryBtn, type TileId } from "@/ui";
import { MAP_ICONS, svgUri, type MapIconId } from "@/mapIcons";
import { legColour, MODE_LABEL, type TransitLeg, type TransportMode } from "@/lib/tfl";
import { monthLabel, type Option, type Tab } from "@/lib/transit";

export type MovanaReport = CommunityReport & { movanaType?: TileId };

const ROUTE_COLORS = { pick: C.blue, alt: "#7FB1C7", notRec: "#9DB0A6" };

const CALLOUT_LABEL: Record<string, string> = {
  dark: "Poorly lit",
  snatch: "Phone-snatch hotspot",
  steps: "Stairs",
  blocked: "Path closed",
  crime: "Crime hotspot",
};

export function reportKind(r: MovanaReport): TileId {
  if (r.movanaType) return r.movanaType;
  const t = TILES.find((x) => x.category === r.category);
  return t?.id ?? "other";
}

export function reportLabel(r: MovanaReport): string {
  const k = reportKind(r);
  return TILES.find((t) => t.id === k)?.label ?? getCategoryMeta(r.category).label;
}

const LAYER_FOR: Record<TileId, keyof Layers> = {
  lift: "rLift",
  closed: "rClosed",
  accident: "rAccident",
  crime: "rCrime",
  lighting: "rLighting",
  stairs: "steps",
  other: "rOther",
};

export default function NavigateScreen() {
  const app = useApp();
  const { data, state, update, trip, choice, selected, navSheet, setNavSheet, now, toast, originPoint } = app;
  const [walkT, setWalkT] = useState<number | null>(null);
  const [gpsWalker, setGpsWalker] = useState<LngLat | null>(null);
  const [finishedInfo, setFinishedInfo] = useState<ScoredVariant | null>(null);
  const [longPress, setLongPress] = useState<LngLat | null>(null);
  const [reportAt, setReportAt] = useState<LngLat | null>(null);
  const [sheetH, setSheetH] = useState<number | null>(null);

  /* ---------- Emergency safety tracking (opt-in: Profile › Emergency safety tracking) ---------- */
  const sf = state.safety;
  const [helpPrefill, setHelpPrefill] = useState<string | null>(null);
  const [askOk, setAskOk] = useState(false);
  const [sos, setSos] = useState(false);
  const [muted, setMuted] = useState(false);
  const say = useRef<(text: string, buzz?: number[]) => void>(() => undefined);
  say.current = (text, buzz) => {
    if (!sf.enabled) return;
    if (sf.vibrate && buzz && "vibrate" in navigator) navigator.vibrate(buzz);
    if (sf.voice && !muted && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-GB";
      window.speechSynthesis.speak(u);
    }
  };
  const checkIn = sf.enabled && sf.checkIn ? state.safetyCheckIn : null;
  const clearCheckIn = (msg?: string) => {
    update((s) => ({ ...s, safetyCheckIn: null }));
    setAskOk(false);
    if (msg) toast(msg);
  };
  // Past the check-in time: ask "Are you OK?"
  useEffect(() => {
    if (!checkIn) return;
    const tick = () => {
      if (Date.now() > checkIn.deadline) setAskOk(true);
    };
    tick();
    const t = window.setInterval(tick, 5000);
    return () => window.clearInterval(t);
  }, [checkIn]);
  const lastLocLink = () => {
    const c = gpsWalker ?? app.location ?? walker ?? originPoint;
    return c ? `https://www.openstreetmap.org/?mlat=${c[1].toFixed(5)}&mlon=${c[0].toFixed(5)}#map=18/${c[1].toFixed(5)}/${c[0].toFixed(5)}` : "unknown";
  };
  const openHelp = (prefill: string | null) => {
    setHelpPrefill(prefill);
    setNavSheet("help");
  };
  const night = sf.enabled && (sf.nightMap === "on" || (sf.nightMap === "auto" && isDark(now, CAMDEN_CENTER[1], CAMDEN_CENTER[0])));
  const [reportDraft, setReportDraft] = useState("");
  const [guidance, setGuidance] = useState<{ g: ActiveGuidance; path: RouteVariant | null } | null>(null);
  const anim = useRef<number>();
  const watchId = useRef<number>();
  const rerouteFrom = useRef<LngLat | null>(null);

  const walker: LngLat | null = gpsWalker ?? (walkT !== null && selected ? pointAlongLine(selected.route.coordinates, walkT) : null);
  const live = gpsWalker !== null;
  const navigating = walkT !== null || gpsWalker !== null;

  /* map content */
  const routes: MapRoute[] = useMemo(() => {
    if (!choice || !selected) return [];
    if (navSheet === "needs") {
      const out: MapRoute[] = [];
      if (choice.notRecommended) out.push({ id: "nr", coords: choice.notRecommended.route.coordinates, color: ROUTE_COLORS.notRec, primary: false });
      if (choice.alternative) out.push({ id: "alt", coords: choice.alternative.route.coordinates, color: ROUTE_COLORS.alt, primary: false });
      out.push({ id: "pick", coords: choice.pick.route.coordinates, color: ROUTE_COLORS.pick, primary: true });
      return out;
    }
    if (guidance) return [];
    // Public transport: walking parts in Movana blue, rides in the TfL line colour
    if (selected.transit)
      return selected.transit.legs.map((l, i) => ({ id: `${selected.key}-${i}`, coords: l.coords, color: l.leg.kind === "walk" ? C.blue : legColour(l.leg), primary: true }));
    // Fastest vs safest: both drawn, the chosen one in Movana blue (tap a line to choose it)
    return choice.all.map((v) => ({ id: v.key, coords: v.route.coordinates, color: v === selected ? C.blue : ROUTE_COLORS.notRec, primary: v === selected }));
  }, [choice, selected, navSheet, guidance]);
  const stopPins: MapPin[] = useMemo(() => {
    if (!selected?.transit || guidance) return [];
    return selected.transit.legs
      .filter((l) => l.leg.kind !== "walk")
      .flatMap((l, i) => [
        { id: `board-${i}`, coords: l.leg.from.c, kind: l.leg.kind === "bus" ? "busstop" : "station", small: true, label: `${l.leg.kind === "bus" ? `Bus ${l.leg.line}` : l.leg.line} · ${formatClock(l.leg.dep)}`, title: l.leg.from.name, detail: `Board: ${l.leg.summary}` },
        { id: `alight-${i}`, coords: l.leg.to.c, kind: l.leg.kind === "bus" ? "busstop" : "station", small: true, title: l.leg.to.name, detail: "Get off here" },
      ]);
  }, [selected, guidance]);

  const pins: MapPin[] = useMemo(() => {
    if (!data) return [];
    const out: MapPin[] = [];
    const near = new Set<string>();
    if (selected && state.layers.routeAlerts && !guidance) {
      selected.analysis.callouts
        .filter((c) => c.kind !== "steps" || app.prefs.stepFree)
        .slice(0, 3)
        .forEach((c) => out.push({ id: c.id, coords: c.coords, kind: c.kind, label: CALLOUT_LABEL[c.kind], title: c.title, detail: c.detail }));
      for (const r of selected.nearbyReports as MovanaReport[]) {
        near.add(r.id);
        out.push({ id: r.id, coords: r.coordinates, kind: reportKind(r), label: reportLabel(r), title: `${reportLabel(r)} · ${r.streetName}`, detail: r.description });
      }
    }
    for (const r of state.reports as MovanaReport[]) {
      if (near.has(r.id)) continue;
      const k = reportKind(r);
      if (!state.layers[LAYER_FOR[k]]) continue;
      out.push({ id: r.id, coords: r.coordinates, kind: k, small: true, title: `${reportLabel(r)} · ${r.streetName}`, detail: r.description });
    }
    return out;
  }, [data, selected, state.reports, state.layers, app.prefs.stepFree, guidance]);

  const allPins = useMemo(() => (stopPins.length ? [...stopPins, ...pins] : pins), [stopPins, pins]);
  const fitKey = `${trip.from?.name}|${trip.to?.name}|${trip.variants.length}|${trip.status}|${navSheet === "needs"}|${app.tab}|${selected?.transit ? selected.key : ""}`;

  /* navigation (Start): follows your live location along the route, re-planning if you leave it */
  const [locIssue, setLocIssue] = useState<null | "blocked" | "outside">(null);
  const selRef = useRef(selected);
  selRef.current = selected;
  const lastReroute = useRef(0);
  const stop = () => {
    if (anim.current) cancelAnimationFrame(anim.current);
    if (watchId.current !== undefined) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = undefined;
    setWalkT(null);
    setGpsWalker(null);
  };
  useEffect(() => stop, []);

  const arrive = (v: ScoredVariant) => {
    if (gpsWalker !== null || watchId.current !== undefined) say.current("You have arrived.", [300]);
    if (state.safetyCheckIn) clearCheckIn("You arrived. Check-in closed.");
    stop();
    setFinishedInfo(v);
    setNavSheet("feedback");
  };

  const start = async () => {
    if (!selected || !trip.to) return;
    if (navigating) {
      stop();
      return;
    }
    setLocIssue(null);
    const here = await app.requestLocation();
    if (!here) return setLocIssue("blocked");
    if (!inCamden(here)) return setLocIssue("outside");
    if (app.tripTime.mode !== "now") app.setTripTime({ mode: "now", at: new Date() });
    // Like Google Maps: if you're not at the route's start, plan from where you are
    if (distM(here, selected.route.coordinates[0]!) > 60) {
      app.setTrip({ name: "My location", coords: here }, trip.to);
      lastReroute.current = Date.now();
    }
    // Keep the mode you started with (Walk / Tube & rail / Bus) for the whole trip
    app.setTab(app.tab, true);
    if (selected.transit) app.selectVariant(selected.key);
    const to = trip.to;
    setGpsWalker(here);
    setWalkT(0);
    toast("Navigating with your live location");
    if (sf.enabled && sf.checkIn) {
      const deadline = Date.now() + (selected.analysis.durationMin + sf.bufferMin) * 60_000;
      update((s) => ({ ...s, safetyCheckIn: { deadline, destination: to.name } }));
    }
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        const c: LngLat = [p.coords.longitude, p.coords.latitude];
        setGpsWalker(c);
        const v = selRef.current;
        if (!v) return;
        if (distM(c, to.coords) < 30) return arrive(v);
        const pr = progressAlongLine(v.route.coordinates, c);
        // Off the route by more than 50 m: re-plan from here (at most every 20 s)
        // (Public transport: no automatic re-plan; GPS is unreliable underground and on buses)
        if (pr.offM > 50 && !v.transit && Date.now() - lastReroute.current > 20_000) {
          lastReroute.current = Date.now();
          rerouteFrom.current = c;
          app.setTrip({ name: "My location", coords: c }, to);
          toast("Rerouting from your location");
          say.current("You've left the route. Rerouting.", [400, 100, 400]);
          setWalkT(0);
          return;
        }
        setWalkT(pr.t);
      },
      (err) => {
        // Only give up if permission is refused; brief GPS dropouts are ignored
        if (err.code === err.PERMISSION_DENIED) {
          stop();
          setLocIssue("blocked");
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
  };

  // Spoken / vibrating directions while navigating with live location
  const spoken = useRef<{ idx: number; near: boolean }>({ idx: -1, near: false });
  useEffect(() => {
    if (gpsWalker === null || !selected || walkT === null) {
      spoken.current = { idx: -1, near: false };
      return;
    }
    const n = nextManeuver(selected.route.steps, selected.route.distanceM, walkT);
    if (!n) return;
    if (n.index !== spoken.current.idx) {
      spoken.current = { idx: n.index, near: false };
      say.current(n.inM > 40 ? `In ${Math.round(n.inM / 10) * 10} metres, ${n.instruction}` : n.instruction);
    } else if (!spoken.current.near && n.inM < 30) {
      spoken.current.near = true;
      say.current(n.instruction, [120, 60, 120]);
    }
  }, [gpsWalker, walkT, selected]);
  // After a reroute (new route from where you are), move the check-in to the new arrival time + buffer.
  // Only for a real reroute: standing still or re-planning the same trip never pushes the check-in back.
  useEffect(() => {
    const at = rerouteFrom.current;
    if (!at || !checkIn || !selected || distM(selected.route.coordinates[0]!, at) > 60) return;
    rerouteFrom.current = null;
    const eta = Date.now() + (selected.analysis.durationMin + sf.bufferMin) * 60_000;
    if (eta > checkIn.deadline) update((s) => ({ ...s, safetyCheckIn: s.safetyCheckIn ? { ...s.safetyCheckIn, deadline: eta } : null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  /* Preview: an animated walk along the route, only when you ask for it */
  const preview = () => {
    if (!selected) return;
    setLocIssue(null);
    const v = selected;
    const DURATION = Math.min(30_000, Math.max(12_000, v.route.durationS * 15));
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / DURATION);
      setWalkT(k);
      if (k < 1) anim.current = requestAnimationFrame(step);
      else arrive(v);
    };
    anim.current = requestAnimationFrame(step);
  };

  const [saving, setSaving] = useState(false);
  const save = () => {
    if (!trip.to || !originPoint) return;
    setSaving(true);
  };
  const doSave = (tags: string[], groups: string[]) => {
    if (!trip.to || !originPoint) return;
    const from: PlacePoint = trip.from ?? { name: "My location", coords: originPoint };
    const id = `r${Date.now()}`;
    update((s) => ({
      ...s,
      savedRoutes: [
        { id, from, to: trip.to!, createdAt: Date.now(), kind: "saved", variants: trip.variants, tags, groups },
        ...s.savedRoutes.filter((r) => !(r.from.name === from.name && r.to.name === trip.to!.name)),
      ],
      messages: [...s.messages, ...groups.map((g, i) => ({ id: `msg${Date.now()}${i}`, groupId: g, channel: "chat" as const, text: `Shared a route: ${from.name} → ${trip.to!.name}`, at: Date.now(), routeId: id }))],
    }));
    setSaving(false);
    toast(groups.length ? `Route saved and shared with ${groups.length} group${groups.length === 1 ? "" : "s"}` : "Route saved to Routes");
  };

  const shareLive = async () => {
    if (state.sharingLive) {
      update((s) => ({ ...s, sharingLive: false }));
      toast("Stopped sharing your location");
      return;
    }
    const c = (await app.requestLocation()) ?? walker ?? originPoint;
    if (!c) {
      toast("Location unavailable");
      return;
    }
    const url = `https://www.openstreetmap.org/?mlat=${c[1].toFixed(5)}&mlon=${c[0].toFixed(5)}#map=18/${c[1].toFixed(5)}/${c[0].toFixed(5)}`;
    const text = `I'm on my way${trip.to ? ` to ${trip.to.name}` : ""}. My location: ${url}`;
    try {
      if (navigator.share) await navigator.share({ title: "Movana live location", text });
      else {
        await navigator.clipboard.writeText(text);
        toast("Location link copied");
      }
      update((s) => ({ ...s, sharingLive: true }));
    } catch {
      /* cancelled */
    }
  };

  /* "I feel followed" (CamZen): forward-only reroute to the nearest open Safe Haven or bright main road */
  const feelFollowed = async () => {
    if (!data) return;
    const live = app.location && inCamden(app.location) ? app.location : null;
    const coords = selected?.route.coordinates;
    const origin: LngLat | null = gpsWalker ?? walker ?? live ?? coords?.[0] ?? originPoint;
    if (!origin) {
      toast("Choose a start point or allow location first");
      return;
    }
    // Heading: along the route from where you are, else towards the destination
    let bearing = 0;
    if (coords && coords.length > 1) {
      let i = 0;
      let best = Infinity;
      coords.forEach((c, k) => {
        const d = distM(c, origin);
        if (d < best) (best = d), (i = k);
      });
      bearing = bearingDeg(coords[Math.min(i, coords.length - 2)]!, coords[Math.min(coords.length - 1, i + 3)]!);
    } else if (trip.to) bearing = bearingDeg(origin, trip.to.coords);
    const g = computeFollowedForwardReroute(origin, bearing, data.datasets, data.spatial, now);
    const target = g.coordinates[g.coordinates.length - 1] ?? origin;
    const path = app.graph ? routeForward(app.graph, origin, target, bearing) : null;
    setGuidance({ g, path });
    setNavSheet(null);
  };

  const toggleNeed = (id: string) => {
    update((s) => ({ ...s, activeNeeds: s.activeNeeds.includes(id) ? s.activeNeeds.filter((x) => x !== id) : [...s.activeNeeds, id] }));
    setNavSheet("needs");
  };

  const sharingContacts = state.contacts.filter((c) => c.selected).length;
  const mainChips = state.needs.filter((n) => !["wide-paths", "low-slope"].includes(n.id));
  const showMain = navSheet === null || navSheet === "search" || navSheet === "layers";

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: C.land }}>
      <MapView
        datasets={data?.datasets ?? null}
        layers={state.layers}
        routes={routes}
        origin={originPoint}
        dest={trip.to?.coords ?? null}
        walker={walker}
        guidance={guidance ? (guidance.path?.coordinates ?? guidance.g.coordinates) : null}
        onRouteClick={(id) => app.selectVariant(id)}
        pins={allPins}
        fitKey={fitKey}
        padding={navSheet === "needs" ? { top: 120, bottom: 600 } : { top: 230, bottom: 420 }}
        date={now}
        night={night}
        onLongPress={(c) => (inCamden(c) ? setLongPress(c) : toast("Movana covers Camden for now"))}
      />

      {/* Top: destination + needs chips (Navigate design) */}
      <div style={{ position: "absolute", top: 48, left: 16, right: 16, display: "flex", flexDirection: "column", gap: 10, zIndex: 20 }}>
        <label style={{ display: "block" }}>
          <span style={{ position: "absolute", left: -9999 }}>Destination</span>
          <input
            readOnly
            value={trip.to?.name ?? ""}
            placeholder="Where to?"
            onClick={() => setNavSheet("search")}
            style={{ width: "100%", boxSizing: "border-box", height: 52, border: 0, borderRadius: 26, padding: "0 20px", font: `700 16px ${FONT}`, color: C.ink, background: "#fff", boxShadow: "0 2px 12px rgba(24,48,42,.2)", cursor: "pointer" }}
          />
        </label>
        {navSheet !== "needs" && (
          <div className="noscrollbar" style={{ display: "flex", gap: 8, overflowX: "auto", margin: "0 -16px", padding: "2px 16px 6px" }}>
            {mainChips.map((n) => (
              <button key={n.id} aria-pressed={state.activeNeeds.includes(n.id)} onClick={() => toggleNeed(n.id)} style={chip(state.activeNeeds.includes(n.id))}>
                {n.label}
              </button>
            ))}
            <button onClick={() => setNavSheet("needs")} style={{ ...chip(false), color: C.blueDeep, border: `2px dashed ${C.blue}` }}>
              + Add yours
            </button>
          </div>
        )}
      </div>

      {/* Quick actions: one row that always sits just above the route sheet (choose them in Profile) */}
      {showMain && !guidance && sheetH !== null && state.navButtons.length > 0 && (
        <div style={{ position: "absolute", right: 12, left: 12, bottom: 76 + sheetH + 10, display: "flex", justifyContent: "flex-end", gap: 8, zIndex: 26, pointerEvents: "none", transition: "bottom .25s ease" }}>
          {sf.enabled && sf.voice && live && (
            <button aria-label={muted ? "Unmute spoken directions" : "Mute spoken directions"} aria-pressed={muted} onClick={() => setMuted((m) => !m)} style={dockBtn("#fff", C.blueDeep)}>
              <span style={{ fontSize: 20, lineHeight: 1 }}>{muted ? "🔇" : "🔊"}</span>
              {muted ? "Muted" : "Voice"}
            </button>
          )}
          {state.navButtons.includes("followed") && (
            <button aria-label="I feel followed" onClick={feelFollowed} style={{ ...dockBtn("#fff", C.terracotta), border: `2px solid ${C.terracotta}` }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8.2 2.5h7.6l5.7 5.7v7.6l-5.7 5.7H8.2l-5.7-5.7V8.2z" />
                <path d="M12 7.5v5.5M12 16.5v.2" />
              </svg>
              Followed
            </button>
          )}
          {state.navButtons.includes("share") && (
            <button
              aria-label={state.sharingLive ? `Sharing live location${sharingContacts ? ` with ${sharingContacts} contacts` : ""}. Tap to stop` : "Share live location"}
              aria-pressed={state.sharingLive}
              onClick={shareLive}
              style={dockBtn(state.sharingLive ? C.green : "#fff", state.sharingLive ? "#fff" : C.blueDeep)}
            >
              <span style={{ width: 12, height: 12, borderRadius: 6, background: state.sharingLive ? "#fff" : "#9DB0A6" }} />
              {state.sharingLive ? "Sharing" : "Share"}
            </button>
          )}
          {state.navButtons.includes("report") && (
            <button aria-label="Report an issue" onClick={() => setNavSheet("report")} style={dockBtn(C.terracotta, "#fff")}>
              <span style={{ fontSize: 22, lineHeight: 1 }}>+</span>
              Report
            </button>
          )}
          {state.navButtons.includes("help") && (
            <HelpHoldButton sosEnabled={sf.enabled && sf.holdSos} onTap={() => openHelp(null)} onSos={() => { say.current("", [500]); setSos(true); }} />
          )}
          {state.navButtons.includes("layers") && (
            <button aria-label="Choose what shows on the map" onClick={() => setNavSheet(navSheet === "layers" ? null : "layers")} style={dockBtn(C.blueDeep, "#fff")}>
              <Icon name="layers" size={20} />
              Layers
            </button>
          )}
        </div>
      )}

      {/* Route summary sheet (Navigate design) */}
      {saving && trip.to && <SaveRouteSheet title={`${trip.from?.name ?? "My location"} → ${trip.to.name}`} onClose={() => setSaving(false)} onSave={doSave} />}
      {(navSheet === null || navSheet === "search") && !guidance && <RouteSheet safetyOn={sf.enabled} checkInAt={checkIn?.deadline ?? null} onSafe={() => clearCheckIn("Glad you're safe. Check-in closed.")} onHeight={setSheetH} navigating={navigating} live={live} walkT={walkT} locIssue={locIssue} onDismissIssue={() => setLocIssue(null)} onPreview={preview} onStart={start} onSave={save} onOpenNeeds={() => setNavSheet("needs")} />}
      {(navSheet === null || navSheet === "search") && guidance && (
        <GuidanceCard
          g={guidance.g}
          path={guidance.path}
          onExit={() => setGuidance(null)}
          onShare={shareLive}
          sharing={state.sharingLive}
          onAlert={() => setNavSheet("help")}
        />
      )}

      {navSheet === "search" && <SearchPanel onClose={() => setNavSheet(null)} />}
      {navSheet === "needs" && <NeedsSheet />}
      {navSheet === "layers" && <LayersSheet onClose={() => setNavSheet(null)} />}
      {navSheet === "report" && data && (
        <ReportSheet
          data={data}
          at={reportAt ?? walker ?? (app.location && inCamden(app.location) ? app.location : null) ?? originPoint ?? trip.to?.coords ?? null}
          initialText={reportDraft}
          onClose={() => {
            setReportDraft("");
            setReportAt(null);
            setNavSheet(null);
          }}
        />
      )}
      {navSheet === "help" && data && (
        <HelpSheet
          data={data}
          at={walker ?? (app.location && inCamden(app.location) ? app.location : null) ?? guidance?.path?.coordinates[0] ?? originPoint}
          followed={Boolean(guidance)}
          prefill={helpPrefill}
          onClose={() => {
            setHelpPrefill(null);
            setNavSheet(null);
          }}
        />
      )}
      {navSheet === "feedback" && finishedInfo && (
        <FeedbackSheet
          v={finishedInfo}
          onDone={(issue) => {
            setFinishedInfo(null);
            if (issue) {
              setReportDraft(issue);
              setNavSheet("report");
            } else setNavSheet(null);
          }}
        />
      )}

      {askOk && checkIn && (
        <AreYouOk
          destination={checkIn.destination}
          onSafe={() => clearCheckIn("Glad you're safe. Check-in closed.")}
          onHelp={() => {
            setAskOk(false);
            update((s) => ({ ...s, safetyCheckIn: null }));
            openHelp(`I haven't checked in after my walk to ${checkIn.destination}. Please check on me. Last location: ${lastLocLink()}`);
          }}
        />
      )}
      {sos && (
        <SosSheet
          onClose={() => setSos(false)}
          onAlert={() => {
            setSos(false);
            openHelp(`SOS: I need help now. My location: ${lastLocLink()}`);
          }}
        />
      )}
      {longPress && (
        <div style={{ position: "absolute", left: 16, right: 16, bottom: 92, zIndex: 70, background: "#fff", borderRadius: 20, padding: 14, boxShadow: "0 4px 18px rgba(24,48,42,.25)", display: "flex", flexDirection: "column", gap: 10 }}>
          <span style={{ fontSize: 15, fontWeight: 800 }}>{data ? nearestStreet(longPress, data.spatial) : "Selected point"}</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              style={{ ...primaryBtn(C.green, 44), flex: 1, fontSize: 14 }}
              onClick={() => {
                app.setTrip(trip.from, { name: data ? nearestStreet(longPress, data.spatial) : "Dropped pin", coords: longPress });
                setLongPress(null);
              }}
            >
              Go here
            </button>
            <button
              style={{ ...outlineBtn(44), flex: 1, fontSize: 14 }}
              onClick={() => {
                app.setTrip({ name: data ? nearestStreet(longPress, data.spatial) : "Dropped pin", coords: longPress }, trip.to);
                setLongPress(null);
              }}
            >
              Start here
            </button>
            <button style={{ ...outlineBtn(44), border: 0, flex: "none", padding: "0 10px", fontSize: 14 }} onClick={() => setLongPress(null)}>
              Cancel
            </button>
          </div>
          <button
            style={{ ...outlineBtn(40), borderColor: C.terracotta, color: C.terracotta, fontSize: 14 }}
            onClick={() => {
              setReportAt(longPress);
              setLongPress(null);
              setNavSheet("report");
            }}
          >
            Report an issue here
          </button>
        </div>
      )}
    </div>
  );
}

function dockBtn(bg: string, fg: string): React.CSSProperties {
  return { pointerEvents: "auto", width: 58, height: 58, borderRadius: 29, border: 0, background: bg, color: fg, font: `800 10.5px ${FONT}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, boxShadow: "0 2px 10px rgba(24,48,42,.3)", cursor: "pointer", flex: "none", padding: 0 };
}

function roundBtn(top: number, bg: string = C.forest): React.CSSProperties {
  return { position: "absolute", right: 16, top, width: 60, height: 60, borderRadius: 30, border: 0, background: bg, color: "#fff", font: `800 12px ${FONT}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, boxShadow: "0 2px 10px rgba(24,48,42,.3)", zIndex: 20, cursor: "pointer" };
}

/* ------------------------------------------------------------------ */

type SheetSize = "min" | "mid" | "full";

function RouteSheet({
  safetyOn,
  checkInAt,
  onSafe,
  onHeight,
  navigating,
  live,
  walkT,
  locIssue,
  onDismissIssue,
  onPreview,
  onStart,
  onSave,
  onOpenNeeds,
}: {
  safetyOn: boolean;
  checkInAt: number | null;
  onSafe: () => void;
  onHeight: (h: number | null) => void;
  navigating: boolean;
  live: boolean;
  walkT: number | null;
  locIssue: null | "blocked" | "outside";
  onDismissIssue: () => void;
  onPreview: () => void;
  onStart: () => void;
  onSave: () => void;
  onOpenNeeds: () => void;
}) {
  const { trip, selected, choice, state, flags, prefs, now, selectVariant, tripTime, tab, transitOptions } = useApp();
  const [size, setSize] = useState<SheetSize>("mid");
  const expanded = size === "full";
  // Report the sheet's height so the quick-action row sits just above it (hidden when fully expanded)
  const ro = useRef<ResizeObserver | null>(null);
  const measure = useCallback(
    (el: HTMLDivElement | null) => {
      ro.current?.disconnect();
      if (!el) return;
      const report = () => onHeight(size === "full" ? null : el.offsetHeight);
      ro.current = new ResizeObserver(report);
      ro.current.observe(el);
      report();
    },
    [size, onHeight],
  );
  useEffect(
    () => () => {
      ro.current?.disconnect();
      onHeight(null);
    },
    [onHeight],
  );
  const setExpanded = (v: boolean | ((x: boolean) => boolean)) => setSize((cur) => ((typeof v === "function" ? v(cur === "full") : v) ? "full" : "mid"));
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const notes = useMemo(() => (choice && selected && !selected.transit ? routeNotes(choice.all, selected) : []), [choice, selected]);
  const sheet: React.CSSProperties = {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 76,
    ...(size === "full" ? { top: 110 } : size === "min" ? { height: 112 } : { minHeight: "min(312px, calc(100% - 200px))", maxHeight: "calc(100% - 130px)", overflowY: "auto" }),
    background: "#fff",
    borderRadius: "28px 28px 0 0",
    padding: "10px 20px 16px",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    gap: 12,
    boxShadow: "0 -6px 20px rgba(24,48,42,.12)",
    zIndex: 25,
    transition: "top .25s ease, height .25s ease",
  };
  // Drag the handle up to expand, down to collapse (fully down shows just time + next direction); tap toggles
  const up = () => setSize((x) => (x === "min" ? "mid" : "full"));
  const down = () => setSize((x) => (x === "full" ? "mid" : "min"));
  const handle = (
    <button
      aria-label={size === "full" ? "Show less route info" : size === "min" ? "Show route details" : "Show all route info"}
      aria-expanded={size !== "min"}
      onPointerDown={(e) => {
        drag.current = { y: e.clientY, moved: false };
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dy = e.clientY - d.y;
        if (dy < -30) (up(), (d.moved = true), (d.y = e.clientY));
        if (dy > 30) (down(), (d.moved = true), (d.y = e.clientY));
      }}
      onPointerUp={() => {
        if (drag.current && !drag.current.moved) setSize((x) => (x === "mid" ? "full" : "mid"));
        drag.current = null;
      }}
      style={{ alignSelf: "stretch", height: 22, margin: "-10px -20px -6px", border: 0, background: "none", cursor: "grab", display: "flex", justifyContent: "center", alignItems: "center", touchAction: "none", flex: "none" }}
    >
      <span style={{ width: 44, height: 5, borderRadius: 3, background: C.chipLine }} />
    </button>
  );
  const tabs = !navigating && trip.to && <ModeTabs />;
  if (tab !== "walk" && !selected && trip.to) {
    return (
      <div ref={measure} style={{ ...sheet, top: undefined, height: "min(312px, calc(100% - 200px))" }}>
        {handle}
        {tabs}
        <TransitStatus tab={tab} />
      </div>
    );
  }
  if (trip.status === "loading" || trip.status === "idle" || trip.status === "error" || !selected || (!selected.transit && !choice)) {
    return (
      <div ref={measure} style={{ ...sheet, top: undefined, height: "min(312px, calc(100% - 200px))" }}>
        <div style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, background: C.chipLine }} />
        <span style={{ fontSize: 20, fontWeight: 800, color: trip.status === "error" ? C.terracotta : C.green }}>
          {trip.status === "loading" ? "Finding your route…" : trip.status === "error" ? "No route yet" : "Where to?"}
        </span>
        <span style={{ fontSize: 14, fontWeight: 700, color: C.muted }}>
          {trip.status === "error" ? trip.error : trip.status === "loading" ? "Loading Camden's path network…" : "Search any place in Camden, or long-press the map."}
        </span>
      </div>
    );
  }
  const remaining = walkT !== null ? Math.max(1, Math.round(selected.analysis.durationMin * (1 - walkT))) : selected.analysis.durationMin;
  const durMs = (navigating ? remaining : selected.analysis.durationMin) * 60_000;
  const tr = selected.transit ?? null;
  // Public transport: TfL's timetable gives the leave and arrive times
  const planned = !navigating && (tripTime.mode !== "now" || (!!tr && tr.journey.dep.getTime() - now.getTime() > 90_000));
  const leave = tr && !navigating ? tr.journey.dep : planned ? (tripTime.mode === "depart" ? tripTime.at : new Date(tripTime.at.getTime() - durMs)) : now;
  const arrive = tr && !navigating ? tr.journey.arr : planned && tripTime.mode === "arrive" ? tripTime.at : new Date(leave.getTime() + durMs);
  const distLabel = tr ? `${formatDistance(tr.walkM)} walking` : formatDistance(walkT !== null ? selected.route.distanceM * (1 - walkT) : selected.route.distanceM);
  // Next direction: the first manoeuvre ahead of where you are on the route
  const nm = navigating ? nextManeuver(selected.route.steps, selected.route.distanceM, walkT ?? 0) : null;
  const nextText = nm ? (nm.inM > 5 ? `In ${formatDistance(nm.inM)}: ${nm.instruction}` : nm.instruction) : (selected.route.steps[0]?.instruction ?? "Follow the route");
  const safetyRow = safetyOn && (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none", flexWrap: "wrap" }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 28, padding: "0 10px", borderRadius: 14, background: "#FBE6DE", color: C.terracotta, font: `800 12px ${FONT}` }}>
        <Icon name="police" size={14} color={C.terracotta} />
        Safety tracking on{checkInAt ? ` · check in by ${formatClock(new Date(checkInAt))}` : ""}
      </span>
      {checkInAt && (
        <button onClick={onSafe} style={{ height: 30, padding: "0 12px", borderRadius: 15, border: 0, background: C.green, color: "#fff", font: `800 12px ${FONT}`, cursor: "pointer" }}>
          I'm safe
        </button>
      )}
    </div>
  );
  if (size === "min") {
    return (
      <div ref={measure} style={sheet}>
        {handle}
        <button onClick={() => setSize("mid")} aria-label="Show route details" style={{ border: 0, background: "none", padding: 0, textAlign: "left", cursor: "pointer", display: "flex", flexDirection: "column", gap: 4, font: `800 14px ${FONT}` }}>
          <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <span style={{ fontSize: 26, fontWeight: 800, color: C.green }}>{remaining} min</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: C.muted }}>
              {tr ? distLabel : formatDistance(selected.route.distanceM * (1 - (walkT ?? 0)))} · arrive {formatClock(arrive)}
              {live ? " · live" : ""}
            </span>
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, color: C.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            <span aria-hidden="true" style={{ flex: "none", width: 24, height: 24, borderRadius: 12, background: C.blue, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 14 }}>
              ↑
            </span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{nextText}</span>
          </span>
        </button>
        {checkInAt && (
          <button onClick={onSafe} style={{ position: "absolute", right: 16, top: 18, height: 32, padding: "0 12px", borderRadius: 16, border: 0, background: C.green, color: "#fff", font: `800 12px ${FONT}`, cursor: "pointer" }}>
            I'm safe
          </button>
        )}
      </div>
    );
  }
  const fastestV = choice?.fastest ?? selected;
  const safestV = choice?.all.find((v) => v.key === "safest") ?? null;
  const both = !safestV;
  const extraMin = Math.round((selected.route.durationS - fastestV.route.durationS) / 60);
  const switchChip = (v: ScoredVariant, label: string) => (
    <button
      key={v.key}
      aria-pressed={v === selected}
      onClick={() => selectVariant(v.key)}
      style={{ ...chip(v === selected, v.key === "safest" ? "green" : "blue"), height: 36, fontSize: 13, boxShadow: "none", flex: 1, justifyContent: "center", padding: "0 10px" }}
    >
      {label} · {v.analysis.durationMin} min
    </button>
  );
  return (
    <div ref={measure} style={sheet}>
      {handle}
      {tabs}
      {!navigating && <Recommended />}
      {tr ? (
        transitOptions[tr.tab].length > 1 && !navigating && (
          <div className="noscrollbar" style={{ display: "flex", gap: 8, flex: "none", overflowX: "auto", margin: "0 -20px", padding: "0 20px" }}>
            {transitOptions[tr.tab].map((o) => (
              <button
                key={o.key}
                aria-pressed={o === selected}
                onClick={() => selectVariant(o.key)}
                style={{ ...chip(o === selected, "blue"), height: 36, fontSize: 13, boxShadow: "none", flex: "none", padding: "0 12px" }}
              >
                {formatClock(o.transit!.journey.dep)} · {o.analysis.durationMin} min{o.transit!.changes ? ` · ${o.transit!.changes} change${o.transit!.changes > 1 ? "s" : ""}` : ""}
              </button>
            ))}
          </div>
        )
      ) : (
      <div style={{ display: "flex", gap: 8, flex: "none" }}>
        {both ? (
          <span style={{ ...chip(true, "green"), height: 36, fontSize: 13, boxShadow: "none", flex: 1, justifyContent: "center", display: "inline-flex", alignItems: "center" }}>Fastest and safest for you · {fastestV.analysis.durationMin} min</span>
        ) : (
          [switchChip(fastestV, "Fastest"), switchChip(safestV, "Safest for you")]
        )}
      </div>
      )}
      {safetyRow}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flex: "none" }}>
        <span style={{ fontSize: 32, fontWeight: 800, color: C.green, whiteSpace: "nowrap", flex: "none" }}>{remaining} min</span>
        <span style={{ fontSize: 15, fontWeight: 700, color: C.muted, textAlign: "right" }}>
          {planned ? `leave ${formatClock(leave)} · ` : ""}
          {distLabel} · arrive {formatClock(arrive)}
        </span>
      </div>
      {tr && <LegStrip legs={tr.journey.legs} />}
      <button onClick={onOpenNeeds} style={{ border: 0, background: "none", padding: 0, textAlign: "left", fontSize: 14, fontWeight: 700, color: C.blueDeep, font: `700 14px ${FONT}`, cursor: "pointer", flex: "none" }}>
        {needsSummary(state.needs, state.activeNeeds, flags)}
        {selected.failsNeeds && <span style={{ color: C.terracotta }}> · {selected.failReason === "steps" ? "no step-free way found" : selected.failReason === "lift" ? "a lift on this journey is out of order" : selected.failReason === "station" ? "a station on this journey isn't step-free" : "uses a street you blocked"}</span>}
      </button>
      {!expanded &&
        notes.slice(0, 1).map((n, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14, fontWeight: 700, flex: "none" }}>
            <span style={{ flex: "none", width: 32, height: 32, borderRadius: 16, background: n.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name={n.icon} size={20} color={n.fg} />
            </span>
            {n.text}
          </div>
        ))}
      {!expanded && (
        <button onClick={() => setExpanded(true)} style={{ border: 0, background: "none", padding: 0, textAlign: "left", font: `800 13px ${FONT}`, color: C.green, cursor: "pointer", flex: "none" }}>
          See all route info ›
        </button>
      )}
      {expanded && (
        <div className="noscrollbar" style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 14, margin: "0 -20px", padding: "0 20px" }}>
          {tr && <TransitDetails option={selected} />}
          {!tr && <Section title="Trip">
            <InfoGrid
              items={[
                ...(planned ? ([["Leave", formatClock(leave)]] as [string, string][]) : []),
                ["Arrive", formatClock(arrive)],
                ["Duration", `${remaining} min`],
                ["Distance", formatDistance(selected.route.distanceM)],
                ["vs fastest", extraMin > 0 ? `+${extraMin} min` : "Fastest"],
              ]}
            />
          </Section>}
          {!tr && choice && <Section title="How it matches your preferences">
            {preferenceMatch(selected, choice, prefs, flags, state.needs, state.activeNeeds).map((r, i) => (
              <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14 }}>
                <span aria-hidden="true" style={{ flex: "none", width: 24, height: 24, borderRadius: 12, marginTop: 1, background: r.ok === true ? C.paleGreen : r.ok === false ? "#FBE6DE" : C.land, color: r.ok === true ? C.green : r.ok === false ? C.terracotta : C.muted, display: "flex", alignItems: "center", justifyContent: "center", font: `800 13px ${FONT}` }}>
                  {r.ok === true ? "✓" : r.ok === false ? "!" : "i"}
                </span>
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span style={{ fontWeight: 800, color: C.ink }}>{r.label}</span>
                  <span style={{ fontWeight: 600, color: C.muted, fontSize: 13 }}>{r.value}</span>
                </span>
              </div>
            ))}
          </Section>}
          {notes.length > 0 && (
            <Section title="On this route">
              {notes.map((n, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14, fontWeight: 700 }}>
                  <span style={{ flex: "none", width: 32, height: 32, borderRadius: 16, background: n.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Icon name={n.icon} size={20} color={n.fg} />
                  </span>
                  {n.text}
                </div>
              ))}
            </Section>
          )}
          {selected.route.steps.length > 0 && (
            <Section title="Directions">
              <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 0 }}>
                {selected.route.steps.map((st, i) => (
                  <li key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "9px 0", borderTop: i ? `1px solid ${C.line}` : 0, fontSize: 14 }}>
                    <span style={{ fontWeight: 700, color: C.ink }}>{capitalise(st.instruction)}</span>
                    {st.distanceM > 0 && <span style={{ flex: "none", fontWeight: 700, color: C.muted }}>{formatDistance(st.distanceM)}</span>}
                  </li>
                ))}
              </ol>
            </Section>
          )}
          <span style={{ fontSize: 12, fontWeight: 600, color: C.muted, paddingBottom: 4 }}>
            {tr
              ? "Times, lines and step-free access: TfL Journey Planner (live). Walking parts: Movana's router on OpenStreetMap paths, Camden street lights, Met Police crime data and community reports."
              : "Routes use OpenStreetMap paths, Camden street lights, Met Police crime data, Safe Havens and community reports."}
          </span>
        </div>
      )}
      {navigating && !expanded && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 800, color: C.ink, flex: "none" }}>
          <span aria-hidden="true" style={{ flex: "none", width: 24, height: 24, borderRadius: 12, background: C.blue, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            ↑
          </span>
          {nextText}
        </div>
      )}
      {locIssue && (
        <div role="alert" style={{ background: "#FBE6DE", borderRadius: 14, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6, flex: "none" }}>
          <span style={{ font: `700 13px ${FONT}`, color: C.ink }}>
            {locIssue === "outside"
              ? "You're outside Camden. Movana can only guide you along routes in Camden."
              : "Couldn't get your live location. Allow location access for this page and press Start again. (Some embedded previews block location.)"}
          </span>
          <span style={{ display: "flex", gap: 14 }}>
            <button onClick={onPreview} style={{ border: 0, background: "none", padding: 0, font: `800 13px ${FONT}`, color: C.green, cursor: "pointer" }}>
              Preview the walk instead
            </button>
            <button onClick={onDismissIssue} style={{ border: 0, background: "none", padding: 0, font: `800 13px ${FONT}`, color: C.muted, cursor: "pointer" }}>
              Dismiss
            </button>
          </span>
        </div>
      )}
      <div style={{ display: "flex", gap: 10, flex: "none", marginTop: expanded ? 0 : "auto", position: "sticky", bottom: -16, background: "#fff", padding: "4px 0 16px", marginBottom: -16 }}>
        <button onClick={onStart} style={{ ...primaryBtn(navigating ? C.terracotta : C.green), flex: 2, fontSize: 17 }}>
          {navigating ? "Stop" : "Start"}
        </button>
        <button onClick={onSave} style={{ ...outlineBtn(52), flex: 1, fontSize: 16 }}>
          Save
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Public transport: mode tabs, recommendation, journey and safety      */
/* ------------------------------------------------------------------ */

const TAB_LABEL: Record<Tab, string> = { walk: "Walk", rail: "Tube & rail", bus: "Bus" };
const TAB_ICON: Record<Tab, string> = { walk: "walk", rail: "tube", bus: "bus" };

function ModeTabs() {
  const { tab, setTab, tripModes, bestByTab, transit, recommendation } = useApp();
  const tabs: Tab[] = [];
  if (tripModes.walk) tabs.push("walk");
  if (tripModes.tube || tripModes.overground || tripModes.rail) tabs.push("rail");
  if (tripModes.bus) tabs.push("bus");
  if (tabs.length < 2 && tab === tabs[0]) return null;
  return (
    <div role="tablist" aria-label="Ways to travel" style={{ display: "flex", gap: 6, flex: "none" }}>
      {tabs.map((t) => {
        const on = t === tab;
        const best = bestByTab[t];
        const st = t === "walk" ? null : transit[t].status;
        const sub = best ? `${best.analysis.durationMin} min` : st === "loading" ? "…" : st === "none" ? "none" : st === "error" ? "offline" : "–";
        const rec = recommendation?.tab === t;
        return (
          <button
            key={t}
            role="tab"
            aria-selected={on}
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              minWidth: 0,
              height: 52,
              borderRadius: 16,
              border: on ? 0 : `1.5px solid ${C.chipLine}`,
              background: on ? C.forest : "#fff",
              color: on ? "#fff" : C.forest,
              font: `800 13px ${FONT}`,
              cursor: "pointer",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 1,
              position: "relative",
              padding: "0 4px",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
              <Icon name={TAB_ICON[t]} size={15} color={on ? "#fff" : C.forest} />
              {TAB_LABEL[t]}
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.85 }}>{sub}</span>
            {rec && (
              <span aria-label="Recommended" style={{ position: "absolute", top: -7, right: 6, height: 16, padding: "0 6px", borderRadius: 8, background: C.amber, color: C.ink, font: `800 10px ${FONT}`, display: "inline-flex", alignItems: "center" }}>
                ★ For you
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Recommended() {
  const { recommendation, tab, setTab } = useApp();
  if (!recommendation) return null;
  const here = recommendation.tab === tab;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", background: here ? C.paleGreen : C.sand, borderRadius: 14, padding: "8px 12px", flex: "none", font: `700 13px ${FONT}`, color: C.ink }}>
      <span aria-hidden style={{ color: C.green, fontWeight: 800 }}>★</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <b style={{ color: C.green }}>{here ? "Recommended for you" : `Movana recommends ${TAB_LABEL[recommendation.tab]}`}</b>
        {": "}
        {recommendation.reason}.
      </span>
      {!here && (
        <button onClick={() => setTab(recommendation.tab)} style={{ flex: "none", border: 0, background: "none", padding: 0, font: `800 13px ${FONT}`, color: C.blueDeep, cursor: "pointer" }}>
          Show
        </button>
      )}
    </div>
  );
}

function TransitStatus({ tab }: { tab: Tab }) {
  const { transit } = useApp();
  if (tab === "walk") return null;
  const st = transit[tab];
  const text =
    st.status === "loading"
      ? "Asking TfL for live journeys…"
      : st.status === "none"
        ? (st.message ?? "TfL found no journey for this trip")
        : st.status === "error"
          ? `${st.message ?? "Couldn't reach TfL"}. Walking routes still work offline.`
          : st.status === "off"
            ? "This mode is switched off. Turn it on with the travel chips in search."
            : "No journey found.";
  return (
    <div role="status" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontSize: 18, fontWeight: 800, color: st.status === "loading" ? C.green : C.forest }}>{TAB_LABEL[tab]}</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: C.muted }}>{text}</span>
    </div>
  );
}

/** Walk 6 › Northern › Walk 4: badges in TfL colours */
function LegStrip({ legs }: { legs: TransitLeg[] }) {
  return (
    <div aria-label="Journey legs" style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", flex: "none" }}>
      {legs.map((l, i) => (
        <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {i > 0 && <span aria-hidden style={{ color: C.muted, fontWeight: 800 }}>›</span>}
          {l.kind === "walk" ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 2, font: `800 13px ${FONT}`, color: C.muted }}>
              <Icon name="walk" size={16} color={C.muted} />
              {l.durationMin}
            </span>
          ) : (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                height: 24,
                padding: "0 8px",
                borderRadius: l.kind === "bus" ? 4 : 12,
                background: legColour(l),
                color: "#fff",
                font: `800 12px ${FONT}`,
              }}
            >
              <Icon name={l.kind === "bus" ? "bus" : "tube"} size={13} color="#fff" />
              {l.line || "Train"}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

const BAND_STYLE = {
  low: { bg: C.paleGreen, fg: C.green, label: "lower than most" },
  medium: { bg: C.sand, fg: "#8A6512", label: "about average" },
  high: { bg: "#FBE6DE", fg: C.terracotta, label: "higher than most" },
} as const;

function TransitDetails({ option }: { option: Option }) {
  const { transitSafety } = useApp();
  const tr = option.transit!;
  return (
    <>
      <Section title="Journey">
        <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" }}>
          {tr.journey.legs.map((l, i) => (
            <li key={i} style={{ display: "flex", gap: 10, padding: "9px 0", borderTop: i ? `1px solid ${C.line}` : 0, fontSize: 14 }}>
              <span style={{ flex: "none", width: 44, fontWeight: 800, color: C.muted }}>{formatClock(l.dep)}</span>
              <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={{ fontWeight: 800, color: l.kind === "walk" ? C.ink : legColour(l) === "#000000" ? C.ink : legColour(l) }}>
                  {l.kind === "walk" ? `Walk to ${l.to.name}` : l.summary}
                </span>
                <span style={{ fontWeight: 600, color: C.muted, fontSize: 13 }}>
                  {l.kind === "walk"
                    ? `${l.durationMin} min${tr.legs[i]?.walk ? ` · ${formatDistance(tr.legs[i]!.walk!.route.distanceM)} on Movana's route for you` : ""}`
                    : `${l.detailed ? `${l.detailed} · ` : ""}${l.stops} stop${l.stops === 1 ? "" : "s"} · ${l.durationMin} min · get off at ${l.to.name}`}
                </span>
                {l.disruptions.map((d, k) => (
                  <span key={k} style={{ fontWeight: 700, color: C.terracotta, fontSize: 12 }}>
                    ⚠ {d}
                  </span>
                ))}
              </span>
            </li>
          ))}
          <li style={{ display: "flex", gap: 10, padding: "9px 0", borderTop: `1px solid ${C.line}`, fontSize: 14 }}>
            <span style={{ flex: "none", width: 44, fontWeight: 800, color: C.muted }}>{formatClock(tr.journey.arr)}</span>
            <span style={{ fontWeight: 800, color: C.green }}>Arrive</span>
          </li>
        </ol>
      </Section>
      <Section title="Safety on this route">
        {tr.places.map((p) => {
          const b = BAND_STYLE[p.band];
          return (
            <div key={p.name} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14 }}>
              <span aria-hidden style={{ flex: "none", width: 28, height: 28, borderRadius: 14, background: b.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Icon name={p.kind === "stop" ? "bus" : "tube"} size={16} color={b.fg} />
              </span>
              <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <span style={{ fontWeight: 800, color: C.ink }}>
                  {p.name}: <span style={{ color: b.fg }}>{p.count} crime{p.count === 1 ? "" : "s"} against people</span> ({b.label} {p.kind === "stop" ? "stops" : "stations"} nearby)
                </span>
                <span style={{ fontWeight: 600, color: C.muted, fontSize: 12 }}>
                  {p.kind === "station" ? "At the station, British Transport Police" : `Within ${transitSafety?.stops.radiusM ?? 150} m of the stop, Metropolitan Police`}, {p.period}
                  {p.top ? ` · mostly ${p.top}` : ""}
                </span>
              </span>
            </div>
          );
        })}
        {tr.busRoutes.map((b) => (
          <div key={b.line} style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>
            Bus {b.line}: {b.n} incident{b.n === 1 ? "" : "s"} reported to TfL ({BAND_STYLE[b.band].label} bus routes){transitSafety?.busRoutes ? `, ${transitSafety.busRoutes.period}` : ""}
          </div>
        ))}
        {tr.stepFreeBy && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 14 }}>
            <span style={{ fontWeight: 800, color: C.ink }}>
              Step-free access{tr.stepFreeBy === "tfl" ? ": planned step-free by TfL" : ""}
            </span>
            {tr.access.map((a) => (
              <span key={a.name} style={{ fontWeight: 700, color: a.w === "yes" ? C.green : a.w === "no" ? C.terracotta : "#8A6512" }}>
                {a.w === "yes" ? "✓" : a.w === "no" ? "✕" : "?"} {a.name}: {a.w === "yes" ? "step-free" : a.w === "limited" ? "limited step-free access" : a.w === "no" ? "not step-free" : "step-free access unknown"}
              </span>
            ))}
            {tr.journey.legs.some((l) => l.kind === "bus") && <span style={{ fontWeight: 700, color: C.green }}>✓ London buses are low-floor with a ramp</span>}
            {tr.stepFreeBy === "movana" && (
              <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>TfL's step-free planner found no journey here, so Movana checked the stations with OpenStreetMap data. Check TfL before you travel.</span>
            )}
          </div>
        )}
        {tr.lifts.map((m, i) => (
          <div key={i} role="alert" style={{ fontSize: 13, fontWeight: 700, color: C.terracotta, background: "#FBE6DE", borderRadius: 12, padding: "8px 10px" }}>
            Live from TfL: {m}
          </div>
        ))}
        {option.analysis.distanceM > 0 && (
          <div style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>
            Walking parts: {option.analysis.wellLitPct}% well lit{option.hasSteps ? ", some steps" : ""}
            {option.analysis.openHavensNearby > 0 ? `, ${option.analysis.openHavensNearby} Safe Haven${option.analysis.openHavensNearby === 1 ? "" : "s"} open nearby` : ""}
          </div>
        )}
        {!tr.places.length && !transitSafety && <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>Station and stop crime data isn't available offline.</span>}
        <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>
          Crimes against people = violence and sexual offences, robbery, theft from the person, public order and weapons, as recorded by the police (data.police.uk; locations are approximate). British Transport Police data on police.uk ends in{" "}
          {transitSafety ? monthLabel(transitSafety.stations.months[1]) : "January 2025"}, so station figures are the latest available.
          {!transitSafety?.busRoutes && " Bus-route incident data from TfL isn't loaded yet."}
        </span>
      </Section>
    </>
  );
}

/* Travel by: Walk, Tube, Overground & Elizabeth line, National Rail, Bus (like Citymapper / Google Maps) */
export function TripModeChips({ value, onChange, label = "Travel by" }: { value: Record<TransportMode, boolean>; onChange: (v: Record<TransportMode, boolean>) => void; label?: string }) {
  const modes: TransportMode[] = ["walk", "tube", "overground", "rail", "bus"];
  const count = modes.filter((m) => value[m]).length;
  return (
    <div role="group" aria-label={label} style={{ display: "flex", flexDirection: "column", gap: 6, flex: "none" }}>
      <span style={{ font: `800 12px ${FONT}`, color: C.muted }}>{label}</span>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {modes.map((m) => (
          <button
            key={m}
            aria-pressed={value[m]}
            disabled={value[m] && count === 1}
            title={value[m] && count === 1 ? "Keep at least one way to travel" : undefined}
            onClick={() => onChange({ ...value, [m]: !value[m] })}
            style={{ ...chip(value[m]), height: 34, fontSize: 12, boxShadow: "none", padding: "0 11px", display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <Icon name={m === "walk" ? "walk" : m === "bus" ? "bus" : "tube"} size={14} color={value[m] ? "#fff" : C.blueDeep} />
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
    </div>
  );
}

const capitalise = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: C.forest }}>{title}</h3>
      {children}
    </section>
  );
}

function InfoGrid({ items }: { items: [string, string][] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${items.length}, minmax(0,1fr))`, gap: 6 }}>
      {items.map(([k, v]) => (
        <div key={k} style={{ background: C.paleGreen, borderRadius: 14, padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 15, fontWeight: 800, color: C.ink, whiteSpace: "nowrap" }}>{v}</span>
          <span style={{ fontSize: 11, fontWeight: 700, color: C.muted }}>{k}</span>
        </div>
      ))}
    </div>
  );
}

interface MatchRow {
  ok: boolean | null;
  label: string;
  value: string;
}

/** One row per active need / preference, with the real figure behind it. */
function preferenceMatch(sel: ScoredVariant, choice: RouteChoice, prefs: ProfilePrefs, flags: NeedFlags, needs: { id: string; label: string }[], active: string[]): MatchRow[] {
  const a = sel.analysis;
  const m = sel.route.meta;
  const rows: MatchRow[] = [];
  const who = (ids: string[]) => active.map((id) => needs.find((n) => n.id === id)).filter((n) => n && ids.includes(n.id)).map((n) => n!.label);
  if (prefs.stepFree) {
    const label = `Step-free${who(["stroller", "broken-leg", "step-free"]).length ? ` (${who(["stroller", "broken-leg", "step-free"]).join(", ").toLowerCase()})` : ""}`;
    if (m) rows.push({ ok: m.stepsM === 0, label, value: m.stepsM === 0 ? "No steps on this route (OpenStreetMap)" : `Uses about ${Math.round(m.stepsM)} m of steps: no step-free way found` });
    else rows.push({ ok: !sel.hasSteps, label, value: sel.hasSteps ? "Passes close to mapped steps" : "No mapped steps nearby" });
    if (m && m.roughM > 20) rows.push({ ok: false, label: "Surface", value: `${Math.round(m.roughM)} m of cobbles, gravel or unpaved surface` });
  }
  if (prefs.brightMainRoads || a.darkStretches > 0)
    rows.push({ ok: a.wellLitPct >= 70, label: "Street lighting", value: `${a.wellLitPct}% well lit${a.darkStretches ? ` · ${a.darkStretches} poorly lit stretch${a.darkStretches === 1 ? "" : "es"}` : ""}` });
  if (prefs.avoidCrime) {
    const minCrime = Math.min(...choice.all.map((v) => v.analysis.crimeIncidents));
    rows.push({ ok: a.crimeIncidents <= minCrime, label: "Crime hotspots", value: `${a.crimeIncidents} recorded incidents within 75 m (Met Police)${a.crimeIncidents <= minCrime && choice.all.length > 1 ? " · lowest of your options" : ""}` });
    rows.push({ ok: a.phoneSnatches <= Math.min(...choice.all.map((v) => v.analysis.phoneSnatches)), label: "Phone snatches", value: `${a.phoneSnatches} thefts from the person nearby` });
  }
  if (prefs.avoidLoudRoads) {
    const loud = a.segments.length ? Math.round((a.segments.filter((s) => s.noiseDb >= 70).length / a.segments.length) * 100) : 0;
    rows.push({ ok: loud < 25, label: "Quiet streets", value: `${loud}% of the route on roads of 70 dB or more` });
  }
  if (flags.widePaths) {
    const reports = sel.nearbyReports.filter((r) => /narrow|tight|width/i.test(r.description) || r.category === "blocked_pavement").length;
    const parts = [];
    if (m?.narrowM) parts.push(`${Math.round(m.narrowM)} m mapped narrower than 1.5 m`);
    if (m?.wideM) parts.push(`${Math.round(m.wideM)} m mapped 2 m+ wide`);
    if (reports) parts.push(`${reports} narrow-path report${reports === 1 ? "" : "s"}`);
    rows.push({ ok: m?.narrowM || reports ? false : null, label: "Wide paths", value: parts.length ? parts.join(" · ") : "No width data on these streets yet: based on reports only" });
  }
  if (flags.lowSlope) {
    const reports = sel.nearbyReports.filter((r) => /steep|slope|hill|incline/i.test(r.description)).length;
    const parts = [];
    if (m?.steepM) parts.push(`${Math.round(m.steepM)} m mapped as steep or sloped`);
    if (reports) parts.push(`${reports} steep-path report${reports === 1 ? "" : "s"}`);
    rows.push({ ok: m?.steepM || reports ? false : null, label: "Low slope", value: parts.length ? parts.join(" · ") : "No slope data on these streets yet: based on reports only" });
  }
  if (prefs.blockedStreets.length) {
    const hit = sel.streets.filter((st) => prefs.blockedStreets.some((b) => b.toLowerCase() === st.toLowerCase()));
    rows.push({ ok: hit.length === 0, label: "Streets you avoid", value: hit.length ? `Uses ${hit.join(", ")}` : "Avoided" });
  }
  rows.push({ ok: a.openHavensNearby > 0 ? true : null, label: "Safe Havens", value: a.openHavensNearby ? `${a.openHavensNearby} open now along the way` : "None open along the way right now" });
  const w = getEffectiveWeights(prefs);
  const extra = Math.round((sel.route.durationS - choice.fastest.route.durationS) / 60);
  if (extra > 0) rows.push({ ok: extra <= w.maxDetourMin, label: "Extra time", value: `+${extra} min vs fastest · your limit ${w.maxDetourMin} min` });
  rows.push({ ok: null, label: "Match score", value: `${sel.adjusted}/100 for your needs (CamZen safety score with reports)` });
  return rows;
}

/* "I feel followed": CamZen's forward-only guidance, in Movana style */
function GuidanceCard({ g, path, onExit, onShare, sharing, onAlert }: { g: ActiveGuidance; path: RouteVariant | null; onExit: () => void; onShare: () => void; sharing: boolean; onAlert: () => void }) {
  const dist = path?.distanceM ?? g.distanceM;
  const mins = Math.max(1, Math.round((path?.durationS ?? dist / 1.33) / 60));
  return (
    <div role="region" aria-label="Forward-only reroute" style={{ position: "absolute", left: 0, right: 0, bottom: 76, background: "#fff", borderRadius: "28px 28px 0 0", padding: "16px 20px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 10, boxShadow: "0 -6px 20px rgba(24,48,42,.12)", zIndex: 25 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 800, color: C.terracotta, letterSpacing: ".02em" }}>
          <span style={{ width: 10, height: 10, borderRadius: 5, background: C.green, boxShadow: `0 0 0 4px ${C.paleGreen}` }} />
          Forward-only reroute · No U-turns
        </span>
        <button onClick={onExit} aria-label="Exit guidance" style={{ height: 36, border: 0, background: "none", font: `800 14px ${FONT}`, color: C.blueDeep, cursor: "pointer" }}>
          Exit
        </button>
      </div>
      <span style={{ fontSize: 19, fontWeight: 800, color: C.forest, lineHeight: 1.25 }}>
        {g.streetSummary}: well lit, {g.lightsAhead} street lights ahead
      </span>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, background: C.paleGreen, borderRadius: 16, padding: "10px 14px" }}>
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 800, color: C.green }}>→ {g.targetName}</span>
          <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>{g.address}</span>
        </span>
        <span style={{ flex: "none", textAlign: "right" }}>
          <span style={{ display: "block", fontSize: 18, fontWeight: 800, color: C.ink }}>{formatDistance(dist)}</span>
          <span style={{ fontSize: 12, fontWeight: 700, color: C.muted }}>~{mins} min walk</span>
        </span>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={onAlert} style={{ ...primaryBtn(C.terracotta, 48), flex: 2, fontSize: 15 }}>
          Alert my circle
        </button>
        <button onClick={onShare} style={{ ...outlineBtn(48), flex: 1, fontSize: 14 }}>
          {sharing ? "Sharing" : "Share live"}
        </button>
        {g.contactNumber && (
          <a href={`tel:${g.contactNumber.replace(/\s+/g, "")}`} aria-label={`Call ${g.targetName}`} style={{ ...outlineBtn(48), flex: 1, fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}>
            Call
          </a>
        )}
      </div>
      {g.contactNumber && <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>{g.targetName}: {g.contactNumber}</span>}
    </div>
  );
}

interface Note {
  icon: string;
  bg: string;
  fg: string;
  text: string;
}

/** Real, data-driven notes for the selected route vs. the others (what was avoided / what to expect). */
function routeNotes(all: ScoredVariant[], sel: ScoredVariant): Note[] {
  const notes: Note[] = [];
  const others = all.filter((v) => v !== sel);
  const selIds = new Set(sel.nearbyReports.map((r) => r.id));
  for (const o of others) {
    for (const r of o.nearbyReports as MovanaReport[]) {
      if (selIds.has(r.id)) continue;
      notes.push({ icon: TILEICON[reportKind(r)], bg: C.terracotta, fg: "#fff", text: `${reportLabel(r)} at ${r.streetName}, avoided` });
    }
    if (o.hasSteps && !sel.hasSteps) {
      const st = o.analysis.segments.find((s) => s.hasSteps)?.streetName;
      notes.push({ icon: "stairs", bg: C.amber, fg: C.ink, text: `Stairs${st ? ` near ${st}` : ""}, avoided` });
    }
    if (o.analysis.phoneSnatches > sel.analysis.phoneSnatches + 20)
      notes.push({ icon: "crime", bg: C.purple, fg: "#fff", text: `${o.analysis.phoneSnatches - sel.analysis.phoneSnatches} fewer phone-snatch reports than the ${o.key === "fastest" ? "fastest" : "safest-for-you"} route` });
  }
  for (const r of sel.nearbyReports as MovanaReport[])
    notes.push({ icon: TILEICON[reportKind(r)], bg: C.terracotta, fg: "#fff", text: `${reportLabel(r)} reported on ${r.streetName}` });
  const fastest = all.reduce((a, b) => (b.route.durationS < a.route.durationS ? b : a));
  const extra = Math.round((sel.route.durationS - fastest.route.durationS) / 60);
  if (extra > 0) notes.push({ icon: "accident", bg: C.blue, fg: "#fff", text: `Safer for your needs, adds ${extra} min` });
  if (sel.analysis.darkStretches > 0) notes.push({ icon: "lighting", bg: C.blueDeep, fg: "#fff", text: `${sel.analysis.darkStretches} poorly lit stretch${sel.analysis.darkStretches === 1 ? "" : "es"} · ${sel.analysis.wellLitPct}% well lit` });
  if (sel.analysis.openHavensNearby > 0) notes.push({ icon: "haven", bg: C.green, fg: "#fff", text: `${sel.analysis.openHavensNearby} Safe Haven${sel.analysis.openHavensNearby === 1 ? "" : "s"} open along the way` });
  if (sel.hasSteps) {
    const stepsM = sel.route.meta?.stepsM;
    const n = sel.analysis.segments.filter((s) => s.hasSteps).length;
    notes.unshift({ icon: "stairs", bg: C.amber, fg: C.ink, text: stepsM !== undefined ? `Uses about ${Math.max(1, Math.round(stepsM))} m of steps` : `${n} section${n === 1 ? "" : "s"} pass${n === 1 ? "es" : ""} close to mapped steps` });
  }
  if (notes.length === 0) notes.push({ icon: "lighting", bg: C.green, fg: "#fff", text: `${sel.analysis.wellLitPct}% well lit, no reported issues` });
  return notes;
}

const TILEICON: Record<TileId, string> = { accident: "accident", lift: "lift", stairs: "stairs", closed: "closed", lighting: "lighting", other: "other", crime: "crime" };

/* ------------------------------------------------------------------ */
/* Search: any place in Camden (local index + OpenStreetMap)           */
/* ------------------------------------------------------------------ */

function SearchPanel({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { data, trip, setTrip } = app;
  const [mode, setMode] = useState<"to" | "from">("to");
  const [q, setQ] = useState("");
  const [osm, setOsm] = useState<PlaceResult[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), [mode]);
  const local = useMemo(() => (data ? localSearch(q, data.datasets, data.streets) : []), [q, data]);
  useEffect(() => {
    setOsm([]);
    if (q.trim().length < 3) return;
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      setBusy(true);
      osmSearch(q, ac.signal)
        .then(setOsm)
        .catch(() => undefined)
        .finally(() => setBusy(false));
    }, 700);
    return () => {
      window.clearTimeout(t);
      ac.abort();
    };
  }, [q]);

  const pick = async (r: PlaceResult | "gps") => {
    if (r === "gps") {
      const c = await app.requestLocation();
      if (!c || !inCamden(c)) {
        app.toast(c ? "You're outside Camden. Movana covers Camden for now." : "Location unavailable. Pick a start place instead.");
        return;
      }
      if (mode === "from") setTrip(null, trip.to);
      else setTrip(trip.from, { name: "My location", coords: c });
    } else if (mode === "from") setTrip({ name: r.name, coords: r.coords }, trip.to);
    else setTrip(trip.from, { name: r.name, coords: r.coords });
    setQ("");
    if (mode === "from") setMode("to");
    else onClose();
  };

  const results = [...local, ...osm.filter((o) => !local.some((l) => distM(l.coords, o.coords) < 40))];
  return (
    <>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, bottom: 76, background: "rgba(24,48,42,.35)", zIndex: 40 }} />
      <div style={{ position: "absolute", top: 40, left: 12, right: 12, zIndex: 41, background: "#fff", borderRadius: 24, padding: 12, boxShadow: "0 6px 24px rgba(24,48,42,.25)", display: "flex", flexDirection: "column", gap: 8, maxHeight: "calc(100% - 140px)", overflowY: "auto" }}>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setMode("from")} style={{ ...chip(mode === "from"), height: 36, fontSize: 13 }}>
            From: {trip.from?.name ?? "My location"}
          </button>
          <button onClick={() => setMode("to")} style={{ ...chip(mode === "to", "green"), height: 36, fontSize: 13 }}>
            To: {trip.to?.name ?? "…"}
          </button>
        </div>
        <TripTimePicker />
        <TripModeChips value={app.tripModes} onChange={app.setTripModes} />
        <label>
          <span style={{ position: "absolute", left: -9999 }}>{mode === "from" ? "Start" : "Destination"}</span>
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={mode === "from" ? "Start: any place in Camden" : "Where to? Any place in Camden"} style={inputStyle} />
        </label>
        <button onClick={() => pick("gps")} style={resultRow}>
          <span style={{ fontWeight: 800 }}>My location</span>
          <span style={resultDetail}>Use GPS (inside Camden)</span>
        </button>
        {results.map((r) => (
          <button key={r.id} onClick={() => pick(r)} style={resultRow}>
            <span style={{ fontWeight: 800 }}>{r.name}</span>
            <span style={resultDetail}>{r.detail}</span>
          </button>
        ))}
        {busy && <span style={resultDetail}>Searching OpenStreetMap…</span>}
        {q.length >= 3 && !busy && results.length === 0 && <span style={resultDetail}>No matches in Camden. Movana covers Camden for now.</span>}
        <span style={{ ...resultDetail, padding: "4px 6px" }}>Tip: long-press the map to pick any point.</span>
      </div>
    </>
  );
}


/* Leave now / Depart at / Arrive by, chosen with the start and destination (like Google Maps or Citymapper) */
function TripTimePicker() {
  const { tripTime, setTripTime, selected, now } = useApp();
  const [timeOpen, setTimeOpen] = useState(tripTime.mode !== "now");
  const durMs = (selected?.analysis.durationMin ?? 0) * 60_000;
  const leave = tripTime.mode === "depart" ? tripTime.at : tripTime.mode === "arrive" ? new Date(tripTime.at.getTime() - durMs) : now;
  const arrive = tripTime.mode === "arrive" ? tripTime.at : new Date(leave.getTime() + durMs);
  const timeLabel =
    tripTime.mode === "now" ? "Leave now" : tripTime.mode === "depart" ? `Depart at ${formatClock(tripTime.at)}` : `Arrive by ${formatClock(tripTime.at)}`;
  const setTime = (mode: TripTime["mode"], hhmm?: string) => {
    if (mode === "now") return setTripTime({ mode, at: new Date() });
    const base = hhmm ?? `${String(tripTime.at.getHours()).padStart(2, "0")}:${String(tripTime.at.getMinutes()).padStart(2, "0")}`;
    const [h, m] = base.split(":").map(Number);
    const at = new Date();
    at.setHours(h ?? 0, m ?? 0, 0, 0);
    if (at.getTime() < Date.now() - 60_000) at.setDate(at.getDate() + 1); // earlier than now → tomorrow
    setTripTime({ mode, at });
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: "none" }}>
      <button
        aria-expanded={timeOpen}
        onClick={() => setTimeOpen((x) => !x)}
        style={{ alignSelf: "flex-start", height: 36, padding: "0 12px", borderRadius: 18, border: `1.5px solid ${C.chipLine}`, background: tripTime.mode === "now" ? "#fff" : C.paleBlue, color: C.blueDeep, font: `800 13px ${FONT}`, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        🕒 {timeLabel} {timeOpen ? "▴" : "▾"}
      </button>
      {timeOpen && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, background: C.paleGreen, borderRadius: 16, padding: 10 }}>
          <div role="radiogroup" aria-label="When" style={{ display: "flex", gap: 4, background: "#fff", borderRadius: 12, padding: 3 }}>
            {(
              [
                ["now", "Leave now"],
                ["depart", "Depart at"],
                ["arrive", "Arrive by"],
              ] as [TripTime["mode"], string][]
            ).map(([m, l]) => (
              <button
                key={m}
                role="radio"
                aria-checked={tripTime.mode === m}
                onClick={() => setTime(m)}
                style={{ flex: 1, height: 34, border: 0, borderRadius: 10, background: tripTime.mode === m ? C.green : "transparent", color: tripTime.mode === m ? "#fff" : C.forest, font: `800 12px ${FONT}`, cursor: "pointer" }}
              >
                {l}
              </button>
            ))}
          </div>
          {tripTime.mode !== "now" && (
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, font: `800 13px ${FONT}`, color: C.muted }}>
              {tripTime.mode === "depart" ? "Leave at" : "Arrive by"}
              <input
                type="time"
                value={`${String(tripTime.at.getHours()).padStart(2, "0")}:${String(tripTime.at.getMinutes()).padStart(2, "0")}`}
                onChange={(e) => e.target.value && setTime(tripTime.mode, e.target.value)}
                style={{ height: 38, border: `2px solid ${C.chipLine}`, borderRadius: 12, padding: "0 10px", font: `800 15px ${FONT}`, color: C.ink, background: "#fff" }}
              />
            </label>
          )}
          {tripTime.mode !== "now" && selected && (
            <span style={{ font: `600 12px ${FONT}`, color: C.muted }}>
              Leave {formatClock(leave)}
              {leave.getDate() !== now.getDate() ? " tomorrow" : ""} · arrive {formatClock(arrive)}. Lighting and Safe Haven opening hours are checked for that time.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const resultRow: React.CSSProperties = { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, textAlign: "left", border: 0, background: C.paleGreen, borderRadius: 14, padding: "10px 14px", font: `700 15px ${FONT}`, color: C.ink, cursor: "pointer", minHeight: 44 };
const resultDetail: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: C.muted };

/* ------------------------------------------------------------------ */
/* Your needs and AI routes                                            */
/* ------------------------------------------------------------------ */

function NeedsSheet() {
  const app = useApp();
  const { state, update, choice, trip, selectVariant, setNavSheet, prefs } = app;
  const [text, setText] = useState("");
  const add = () => {
    const label = text.trim();
    if (!label) return;
    const id = `custom-${Date.now()}`;
    update((s) => ({ ...s, needs: [...s.needs, { id, label, custom: true }], activeNeeds: [...s.activeNeeds, id] }));
    setText("");
  };
  const remove = (id: string, custom?: boolean) =>
    update((s) => ({ ...s, activeNeeds: s.activeNeeds.filter((x) => x !== id), needs: custom ? s.needs.filter((n) => n.id !== id) : s.needs }));
  const card = (v: ScoredVariant, kind: "pick" | "alt" | "nr") => {
    const facts = routeFacts(v, prefs);
    const pick = choice!.pick;
    const title =
      kind === "pick"
        ? "Best for your needs"
        : kind === "nr"
          ? v === choice!.fastest
            ? "Shortest"
            : v.failReason === "steps"
              ? "Has steps"
              : "Lower score for your needs"
          : v.route.durationS < pick.route.durationS
            ? "Shorter"
            : v.analysis.wellLitPct > pick.analysis.wellLitPct
              ? "Better lit"
              : v.analysis.crimeIncidents < pick.analysis.crimeIncidents
                ? "Fewer reported incidents"
                : "Another option";
    const styleBy = {
      pick: { bar: ROUTE_COLORS.pick, bg: C.paleGreen, border: C.green, tag: "AI PICK", tagColor: C.green, minColor: C.green },
      alt: { bar: ROUTE_COLORS.alt, bg: "#E7F1F6", border: C.line, tag: "ALTERNATIVE", tagColor: C.muted, minColor: C.ink },
      nr: { bar: ROUTE_COLORS.notRec, bg: C.sand, border: C.line, tag: "NOT RECOMMENDED", tagColor: C.muted, minColor: C.ink },
    }[kind];
    return (
      <button
        key={kind}
        onClick={() => {
          selectVariant(v.key);
          setNavSheet(null);
        }}
        style={{ display: "flex", gap: 12, alignItems: "center", background: styleBy.bg, borderRadius: 18, padding: "10px 14px", border: `2px solid ${styleBy.border}`, textAlign: "left", font: `600 14px ${FONT}`, color: C.ink, cursor: "pointer", flex: "none" }}
      >
        <span style={{ flex: "none", width: 6, height: 48, borderRadius: 3, background: styleBy.bar }} />
        <div style={{ flex: "none", fontSize: 22, fontWeight: 800, color: styleBy.minColor, minWidth: 62 }}>{v.analysis.durationMin} min</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: styleBy.tagColor }}>{styleBy.tag}</span>
          <span style={{ fontSize: 15, fontWeight: 800 }}>{title}</span>
          <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>{facts.join(" · ")}</span>
        </div>
      </button>
    );
  };
  return (
    <>
      <Sheet top={290} label="Your needs" style={{ boxShadow: "0 2px 10px rgba(24,48,42,.2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 18, fontWeight: 800, color: C.forest }}>Your needs</span>
          <button onClick={() => setNavSheet(null)} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
            Done
          </button>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {state.activeNeeds.length === 0 && <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>No needs selected. Tap a chip on the map or add your own.</span>}
          {state.activeNeeds.map((id) => {
            const n = state.needs.find((x) => x.id === id);
            if (!n) return null;
            return (
              <button key={id} onClick={() => remove(id, n.custom)} aria-label={`Remove ${n.label}`} style={chip(true, n.custom ? "green" : "blue")}>
                {n.label}
                {n.custom ? "  ✕" : ""}
              </button>
            );
          })}
          {state.needs
            .filter((n) => !state.activeNeeds.includes(n.id))
            .map((n) => (
              <button key={n.id} onClick={() => update((s) => ({ ...s, activeNeeds: [...s.activeNeeds, n.id] }))} style={{ ...chip(false), height: 36, fontSize: 13, boxShadow: "none" }}>
                + {n.label}
              </button>
            ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          style={{ display: "flex", gap: 8 }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add your own, e.g. bad knee, low vision" aria-label="Add your own need" style={{ ...inputStyle, flex: 1, minWidth: 0, fontSize: 14 }} />
          <button type="submit" style={{ ...primaryBtn(C.green, 48), padding: "0 18px", fontSize: 15 }}>
            Add
          </button>
        </form>
        {trip.status === "loading" && <span style={{ fontSize: 14, fontWeight: 700, color: C.muted }}>Finding routes…</span>}
        {trip.status === "error" && <span style={{ fontSize: 14, fontWeight: 700, color: C.terracotta }}>{trip.error}</span>}
        {choice && (
          <>
            {card(choice.pick, "pick")}
            {choice.alternative && card(choice.alternative, "alt")}
            {choice.notRecommended && card(choice.notRecommended, "nr")}
          </>
        )}
      </Sheet>
      {/* Destination box (Needs design) */}
      <button onClick={() => setNavSheet("search")} style={{ position: "absolute", top: 48, left: 16, right: 16, height: 52, borderRadius: 26, background: "#fff", padding: "0 20px", display: "flex", alignItems: "center", font: `700 16px ${FONT}`, color: C.ink, border: 0, boxShadow: "0 2px 10px rgba(24,48,42,.2)", zIndex: 32, cursor: "pointer" }}>
        {trip.to?.name ?? "Where to?"}
      </button>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Report an incident                                                  */
/* ------------------------------------------------------------------ */

function ReportSheet({ data, at: initialAt, onClose, initialText }: { data: Data; at: LngLat | null; onClose: () => void; initialText: string }) {
  const app = useApp();
  // The report can be about any place in Camden, not only where you are
  const [picked, setPicked] = useState<{ name: string; coords: LngLat } | null>(null);
  const [changing, setChanging] = useState(false);
  const [placeQ, setPlaceQ] = useState("");
  const placeResults = useMemo(() => (placeQ.trim().length >= 2 ? localSearch(placeQ, data.datasets, data.streets).slice(0, 5) : []), [placeQ, data]);
  const at = picked?.coords ?? initialAt;
  const [tile, setTile] = useState<TileId>(initialText ? "other" : "lift");
  const [details, setDetails] = useState(initialText);
  const [photo, setPhoto] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const street = at ? nearestStreet(at, data.spatial) : null;

  const onPhoto = (f: File | undefined) => {
    if (!f) return;
    const img = new Image();
    const url = URL.createObjectURL(f);
    img.onload = () => {
      const scale = Math.min(1, 640 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
      setPhoto(cv.toDataURL("image/jpeg", 0.7));
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const send = () => {
    if (!at || !street) {
      app.toast("Choose a location first: start a route or allow location");
      return;
    }
    const t = TILES.find((x) => x.id === tile)!;
    const description = details.trim() || t.label;
    const interpreted = fallbackInterpretReport(description, tile === "other" && details.trim() ? undefined : t.category);
    if (tile === "crime") {
      interpreted.conciseDescription = `Crime reported: ${description}`;
      interpreted.severity = "high";
    }
    const now = Date.now();
    app.update((s) => {
      const res = mergeOrCreateReport(s.reports, { coordinates: at, streetName: street, interpreted, ...(photo ? { photoDataUrl: photo } : {}) }, now);
      const reports = res.reports.map((r) => (r.id === res.affectedReport.id ? ({ ...r, description, movanaType: (r as MovanaReport).movanaType ?? tile } as MovanaReport) : r));
      return { ...s, reports };
    });
    app.toast(`${t.label} reported on ${street}. Routes updated.`);
    onClose();
  };

  return (
    <Sheet top={120} label="Report an incident" onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Report an incident</span>
        <button onClick={onClose} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
          Cancel
        </button>
      </div>
      <div style={{ background: C.land, borderRadius: 14, padding: "12px 14px", fontSize: 14, fontWeight: 700, display: "flex", justifyContent: "space-between", gap: 8, flex: "none" }}>
        <span>Location</span>
        <span style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <span style={{ color: C.green, textAlign: "right" }}>{picked ? `${picked.name}${street && street !== picked.name ? ` (${street})` : ""}` : street ? `${street} · now` : "Unknown: choose a place"}</span>
          <button onClick={() => setChanging((x) => !x)} aria-expanded={changing} style={{ flex: "none", border: 0, background: "#fff", borderRadius: 12, padding: "4px 10px", font: `800 12px ${FONT}`, color: C.blueDeep, cursor: "pointer", minHeight: 30 }}>
            Change
          </button>
        </span>
      </div>
      {changing && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "none" }}>
          <input autoFocus value={placeQ} onChange={(e) => setPlaceQ(e.target.value)} placeholder="Search a street or place in Camden" aria-label="Report location" style={inputStyle} />
          <button
            onClick={async () => {
              const c = await app.requestLocation();
              if (c && inCamden(c)) {
                setPicked({ name: "My location", coords: c });
                setChanging(false);
              } else app.toast("Location outside Camden or unavailable");
            }}
            style={{ textAlign: "left", border: 0, background: C.paleGreen, borderRadius: 12, padding: "10px 14px", font: `800 14px ${FONT}`, color: C.ink, cursor: "pointer" }}
          >
            📍 Use my location
          </button>
          {placeResults.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                setPicked({ name: r.name, coords: r.coords });
                setChanging(false);
                setPlaceQ("");
              }}
              style={{ textAlign: "left", border: 0, background: C.paleGreen, borderRadius: 12, padding: "10px 14px", font: `800 14px ${FONT}`, color: C.ink, cursor: "pointer" }}
            >
              {r.name} <span style={{ fontWeight: 600, color: C.muted, fontSize: 12 }}>· {r.detail}</span>
            </button>
          ))}
          <span style={{ font: `600 12px ${FONT}`, color: C.muted }}>Tip: you can also long-press any spot on the map to report there.</span>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, flex: "none" }}>
        {TILES.map((t) => (
          <button
            key={t.id}
            aria-pressed={tile === t.id}
            onClick={() => setTile(t.id)}
            style={{ height: 96, borderRadius: 18, border: `2px solid ${tile === t.id ? C.blue : C.line}`, background: tile === t.id ? C.paleBlue : C.sand, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, font: `800 13px ${FONT}`, color: C.ink, cursor: "pointer" }}
          >
            <Icon name={t.id} size={30} color={C.blueDeep} width={2} />
            {t.label}
          </button>
        ))}
      </div>
      <textarea value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Add details (optional)" aria-label="Details" style={{ height: 64, flex: "none", border: `2px solid ${C.chipLine}`, borderRadius: 16, padding: "12px 14px", font: `600 15px ${FONT}`, resize: "none", color: C.ink }} />
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
      <button onClick={() => fileRef.current?.click()} style={{ height: 56, flex: "none", border: `2px dashed ${C.blue}`, borderRadius: 18, background: C.paleBlue, color: C.blueDeep, font: `800 15px ${FONT}`, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, cursor: "pointer" }}>
        {photo ? (
          <>
            <img src={photo} alt="" style={{ width: 36, height: 36, borderRadius: 8, objectFit: "cover" }} /> Photo added · tap to change
          </>
        ) : (
          "Add a photo · AI identifies the obstacle"
        )}
      </button>
      <button onClick={send} style={{ ...primaryBtn(C.green, 52), fontSize: 17 }}>
        Send report
      </button>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* Ask for help                                                        */
/* ------------------------------------------------------------------ */

function HelpSheet({ data, at, onClose, followed = false, prefill = null }: { data: Data; at: LngLat | null; onClose: () => void; followed?: boolean; prefill?: string | null }) {
  const app = useApp();
  const { state, update, trip, now } = app;
  const street = at ? nearestStreet(at, data.spatial) : "my location";
  const [msg, setMsg] = useState(prefill ? prefill : followed ? `I feel followed near ${street}. I'm heading to a safe place, please check on me.` : state.helpMessage.replace("{place}", street));
  const haven = useMemo(() => (at ? nearestOpenHaven(at, data.datasets, data.spatial, now) : null), [at, data, now]);

  const send = async () => {
    const live = (await app.requestLocation()) ?? at;
    const selectedContacts = state.contacts.filter((c) => c.selected);
    if (selectedContacts.length === 0) {
      app.toast("Select at least one contact");
      return;
    }
    const lines = [msg];
    if (live) lines.push(`My live location: https://www.openstreetmap.org/?mlat=${live[1].toFixed(5)}&mlon=${live[0].toFixed(5)}#map=18/${live[1].toFixed(5)}/${live[0].toFixed(5)}`);
    if (trip.to) lines.push(`My route: ${trip.from?.name ?? "my location"} → ${trip.to.name}`);
    if (haven) lines.push(`Nearest ${haven.targetType === "safe-haven" ? "open Safe Haven" : "safe place"}: ${haven.targetName}, ${haven.address}${haven.contactNumber ? ` (${haven.contactNumber})` : ""}`);
    const text = lines.join("\n");
    const phones = selectedContacts.map((c) => c.phone.trim()).filter(Boolean);
    const names = selectedContacts.map((c) => c.name).join(", ");
    if (phones.length) {
      window.location.href = `sms:${phones.join(",")}${/iPhone|iPad/.test(navigator.userAgent) ? "&" : "?"}body=${encodeURIComponent(text)}`;
      app.toast(`Alert opened in your messages app for ${names}. Press send there.`);
      onClose();
      return;
    } else if (navigator.share) {
      try {
        await navigator.share({ title: "Movana help alert", text });
      } catch {
        return;
      }
      app.toast("Alert shared");
      onClose();
      return;
    } else {
      const copied = await navigator.clipboard?.writeText(text).then(() => true, () => false);
      app.toast(copied ? "Alert copied. Add phone numbers in Profile › Help contacts to text them directly." : "Couldn't open messages on this device. Add phone numbers in Profile › Help contacts.");
      return;
    }
  };

  return (
    <Sheet top={150} label="Ask for help" onClose={onClose}>
      <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Ask for help</span>
      <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>Your circle from Settings will get your live location, route and a message.</span>
      {state.contacts.map((c) => (
        <button
          key={c.id}
          role="checkbox"
          aria-checked={c.selected}
          onClick={() => update((s) => ({ ...s, contacts: s.contacts.map((x) => (x.id === c.id ? { ...x, selected: !x.selected } : x)) }))}
          style={{ display: "flex", alignItems: "center", gap: 12, background: C.paleGreen, border: `2px solid ${C.line}`, borderRadius: 16, padding: "10px 14px", minHeight: 44, textAlign: "left", font: `600 14px ${FONT}`, color: C.ink, cursor: "pointer", flex: "none" }}
        >
          <span style={{ flex: "none", width: 28, height: 28, borderRadius: 14, background: c.selected ? C.green : "#fff", border: `2px solid ${C.green}`, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 15, boxSizing: "border-box" }}>{c.selected ? "✓" : ""}</span>
          <span style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 16, fontWeight: 800 }}>{c.name}</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>{c.relation}</span>
          </span>
        </button>
      ))}
      <label style={{ flex: "none" }}>
        <span style={{ position: "absolute", left: -9999 }}>Message</span>
        <textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={2} style={{ width: "100%", boxSizing: "border-box", background: C.paleBlue, borderRadius: 14, padding: "12px 14px", font: `700 14px ${FONT}`, color: C.blueDeep, border: 0, resize: "none" }} />
      </label>
      {haven && (
        <span style={{ fontSize: 13, fontWeight: 700, color: C.green, flex: "none" }}>
          Nearest {haven.targetType === "safe-haven" ? "open Safe Haven" : "safe place"}: {haven.targetName} · {formatDistance(haven.distanceM)}
        </span>
      )}
      <button onClick={send} style={{ ...primaryBtn(C.terracotta, 56), fontSize: 17 }}>
        Send alert
      </button>
      <div style={{ display: "flex", gap: 10, flex: "none" }}>
        <a href="tel:999" style={{ ...outlineBtn(48), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none", boxSizing: "border-box" }}>
          Call emergency
        </a>
        <button onClick={onClose} style={{ flex: 1, height: 48, border: 0, borderRadius: 24, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* Layers: choose what shows on the map (user-requested addition)      */
/* ------------------------------------------------------------------ */

function LayersSheet({ onClose }: { onClose: () => void }) {
  const { state, update } = useApp();
  const L = state.layers;
  const toggle = (k: keyof Layers) => update((s) => ({ ...s, layers: { ...s.layers, [k]: !s.layers[k] } }));
  const havenNext: Record<HavenLayer, HavenLayer> = { open: "all", all: "off", off: "open" };
  const havenLabel: Record<HavenLayer, string> = { open: "Safe Havens · open now", all: "Safe Havens · all", off: "Safe Havens · off" };
  const t = (k: keyof Layers, label: string, icon: string) => (
    <button key={k} aria-pressed={Boolean(L[k])} onClick={() => toggle(k)} style={{ ...layerChip(Boolean(L[k])) }}>
      <Icon name={icon} size={16} color={L[k] ? "#fff" : C.blueDeep} />
      {label}
    </button>
  );
  return (
    <Sheet top={250} label="Map layers" onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 22, fontWeight: 800, color: C.forest }}>Show on map</span>
        <button onClick={onClose} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
          Done
        </button>
      </div>
      <span style={sectionTitle}>Your route</span>
      <div style={chipWrap}>{t("routeAlerts", "Alerts on my route", "accident")}</div>
      <span style={sectionTitle}>Safety · Camden data</span>
      <div style={chipWrap}>
        <button aria-pressed={L.safeHavens !== "off"} onClick={() => update((s) => ({ ...s, layers: { ...s.layers, safeHavens: havenNext[s.layers.safeHavens] } }))} style={layerChip(L.safeHavens !== "off")}>
          <Icon name="haven" size={16} color={L.safeHavens !== "off" ? "#fff" : C.blueDeep} />
          {havenLabel[L.safeHavens]}
        </button>
        {t("streetLights", "Poor lighting", "lighting")}
        {t("crimeHotspots", "Crime hotspots", "crime")}
        {t("phoneSnatches", "Phone snatches", "crime")}
        {t("policeStations", "Police stations", "police")}
        {t("loudRoads", "Loud roads", "noise")}
        {t("bikeTheft", "Bike theft", "bike")}
      </div>
      <span style={sectionTitle}>Public transport</span>
      <div style={chipWrap}>
        {t("tubeRail", "Tube & rail stations", "tube")}
        {t("busStops", "Bus stops", "bus")}
      </div>
      <span style={sectionTitle}>Accessibility · data + reports</span>
      <div style={chipWrap}>
        {t("steps", "Stairs", "stairs")}
        {t("rLift", "Broken lifts", "lift")}
        {t("rClosed", "Paths closed", "closed")}
        {t("rAccident", "Accidents", "accident")}
        {t("rCrime", "Crime reports", "crime")}
        {t("rLighting", "Lighting reports", "lighting")}
        {t("rOther", "Other reports", "other")}
      </div>
      <MapKey />
      <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>
        Sources: Camden Open Data (street lights), Metropolitan Police (crime), OpenStreetMap contributors (map, paths, steps, stations, bus stops), Camden Safe Havens, and reports from Movana users.
      </span>
    </Sheet>
  );
}

/* Map key: every symbol on the map with its meaning (uses the same artwork as the map) */
function MapKey() {
  const [open, setOpen] = useState(false);
  const img = (id: MapIconId) => <img src={svgUri(MAP_ICONS[id])} alt="" width={26} height={26} />;
  const pin = (k: keyof typeof PIN) => <span aria-hidden dangerouslySetInnerHTML={{ __html: pinHtml(k, undefined, true) }} style={{ display: "inline-flex" }} />;
  const line = (color: string, w = 6, dash = false) => (
    <svg width={30} height={14} aria-hidden>
      <line x1={3} y1={7} x2={27} y2={7} stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={dash ? "2 4" : undefined} />
    </svg>
  );
  const dot = (bg: string, border = "#fff", op = 1) => <span style={{ width: 16, height: 16, borderRadius: 8, background: bg, opacity: op, border: `2px solid ${border}`, display: "inline-block" }} />;
  const glow = (from: string, to: string) => <span style={{ width: 26, height: 16, borderRadius: 8, background: `radial-gradient(circle, ${to}, ${from})`, display: "inline-block" }} />;
  const rows: [string, React.ReactNode, string][] = [
    ["Public transport", img("icon-tube"), "London Underground station"],
    ["", img("icon-overground"), "London Overground station"],
    ["", img("icon-rail"), "National Rail station"],
    ["", img("icon-bus"), "Bus stop (letter shown when zoomed in)"],
    ["Places", pin("haven"), "Safe Haven, open now"],
    ["", pin("havenClosed"), "Safe Haven, closed now"],
    ["", pin("police"), "Police station"],
    ["Reports from Movana users", pin("lift"), "Lift out of order"],
    ["", pin("stairs"), "Stairs"],
    ["", pin("closed"), "Path closed"],
    ["", pin("accident"), "Accident"],
    ["", pin("lighting"), "Poor lighting"],
    ["", pin("crime"), "Crime"],
    ["", pin("other"), "Other issue"],
    ["Routes", line(ROUTE_COLORS.pick, 8), "Selected route"],
    ["", line(ROUTE_COLORS.alt), "Other option"],
    ["", line(ROUTE_COLORS.notRec), "Not recommended for you"],
    ["", line("#000000", 6), "Tube ride (in the line's colour, e.g. Northern)"],
    ["", line("#DC241F", 6), "Bus ride"],
    ["", pin("station"), "Where you board or get off a train"],
    ["", pin("busstop"), "Where you board or get off a bus"],
    ["", <svg width={30} height={14} aria-hidden><defs><linearGradient id="gk" gradientUnits="userSpaceOnUse" x1={3} y1={0} x2={27} y2={0}><stop offset="0" stopColor={C.terracotta} /><stop offset=".5" stopColor={C.amber} /><stop offset="1" stopColor={C.green} /></linearGradient></defs><line x1={3} y1={7} x2={27} y2={7} stroke="url(#gk)" strokeWidth={8} strokeLinecap="round" /></svg>, "I feel followed: walk forward to the safe place (green end)"],
    ["Data layers", glow("rgba(242,184,75,.4)", "rgba(255,236,170,1)"), "Street lights: brighter glow = better lit (map is dimmed)"],
    ["", glow("rgba(196,87,58,.2)", "rgba(196,87,58,.8)"), "Crime hotspot: stronger red = more recorded crime"],
    ["", dot(C.purple, "#fff", 0.7), "Phone-snatch hotspot (bigger = more)"],
    ["", dot("#A6791F", "#A6791F", 0.45), "Loud road (70 dB or more)"],
    ["", dot(C.blue, "#fff", 0.7), "Bike theft (bigger = more)"],
    ["", dot(C.amber, C.ink), "Mapped steps"],
    ["", line("#C9B58A", 4, true), "Steps on the base map (zoomed in)"],
  ];
  return (
    <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 6 }}>
      <button aria-expanded={open} onClick={() => setOpen((o) => !o)} style={{ width: "100%", height: 44, border: 0, background: "none", display: "flex", alignItems: "center", justifyContent: "space-between", padding: 0, cursor: "pointer", font: `800 15px ${FONT}`, color: C.forest }}>
        Map key · what each symbol means
        <span style={{ color: C.blueDeep, fontSize: 14 }}>{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div role="list" style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 8 }}>
          {rows.map(([group, sym, label], i) => (
            <div key={i} role="listitem">
              {group && <div style={{ ...sectionTitle, fontSize: 12, marginTop: i ? 8 : 0, marginBottom: 4 }}>{group}</div>}
              <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 30 }}>
                <span style={{ width: 34, display: "inline-flex", justifyContent: "center", flex: "none" }}>{sym}</span>
                <span style={{ fontSize: 14, fontWeight: 600, color: C.ink }}>{label}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const sectionTitle: React.CSSProperties = { fontSize: 13, fontWeight: 800, color: C.muted, textTransform: "uppercase", letterSpacing: 0.3 };
const chipWrap: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8 };
const layerChip = (on: boolean): React.CSSProperties => ({ ...chip(on), height: 40, fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6, padding: "0 14px", boxShadow: "none" });

/* ------------------------------------------------------------------ */
/* How was your journey? (ported from CamZen JourneyFeedbackSheet)     */
/* ------------------------------------------------------------------ */

const FEEDBACK_OPTIONS = [
  "The route suited my needs",
  "The journey was too long",
  "The streets were too noisy",
  "The lighting was inadequate",
  "The pavement was difficult to navigate",
  "The route was too crowded",
  "I felt uncomfortable",
  "I preferred having Safe Havens nearby",
  "The accessibility information was incorrect",
  "The path was too narrow",
  "The route was too steep",
  "Other feedback",
];

function FeedbackSheet({ v, onDone }: { v: ScoredVariant; onDone: (reportIssue: string | null) => void }) {
  const app = useApp();
  const { state, update, trip, prefs } = app;
  const [rating, setRating] = useState(4);
  const [tags, setTags] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [suggestions, setSuggestions] = useState<PreferenceSuggestion[] | null>(null);
  const [issue, setIssue] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const weights = getEffectiveWeights(prefs);

  const label = `${trip.from?.name ?? "My location"} → ${trip.to?.name ?? ""}`;

  const submit = () => {
    const res = fallbackInterpretFeedback(tags, text, weights);
    setSuggestions(res.suggestions);
    setSummary(res.summary.replace("CamZen", "Movana"));
    setIssue(res.detectedStreetIssue);
  };

  const finish = (accept: boolean) => {
    const lower = `${tags.join(" ")} ${text}`.toLowerCase();
    const narrow = lower.includes("narrow");
    const steep = lower.includes("steep") || lower.includes("slope") || lower.includes("hill");
    update((s) => {
      const w = { ...s.scoring.weights };
      if (accept && suggestions) for (const sg of suggestions) w[sg.field] = sg.to;
      const streetFlags = { ...s.streetFlags };
      if (narrow || steep)
        for (const st of v.streets) {
          const f = streetFlags[st] ?? { narrow: 0, steep: 0 };
          streetFlags[st] = { narrow: f.narrow + (narrow ? 1 : 0), steep: f.steep + (steep ? 1 : 0) };
        }
      return {
        ...s,
        scoring: { ...s.scoring, weights: w },
        streetFlags,
        finished: [{ id: `f${Date.now()}`, key: routeKey(trip.from?.name ?? "My location", trip.to?.name ?? ""), label, distanceM: v.route.distanceM, streets: v.streets, rating, finishedAt: Date.now() }, ...s.finished],
        feedback: [{ id: `fb${Date.now()}`, journeyId: label, journeyLabel: label, createdAt: Date.now(), rating, tags, freeText: text, appliedAdjustments: accept && suggestions ? suggestions : [] }, ...s.feedback],
      };
    });
    app.toast(accept && suggestions?.length ? "Thanks! Your route preferences were updated." : "Thanks for rating your journey");
    onDone(null);
  };

  return (
    <Sheet top={110} label="How was your journey?">
      <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>How was your journey?</span>
      <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>{label} · your rating helps Movana learn your needs and rate routes for others.</span>
      {!suggestions ? (
        <>
          <div role="radiogroup" aria-label="Journey rating" style={{ display: "flex", gap: 8 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} out of 5`} onClick={() => setRating(n)} style={{ width: 48, height: 48, borderRadius: 24, border: 0, background: n <= rating ? C.amber : C.land, cursor: "pointer" }}>
                <svg viewBox="0 0 24 24" width="24" height="24" fill={n <= rating ? "#fff" : "none"} stroke={n <= rating ? "#fff" : C.muted} strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z" />
                </svg>
              </button>
            ))}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {FEEDBACK_OPTIONS.map((t) => (
              <button key={t} aria-pressed={tags.includes(t)} onClick={() => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))} style={{ ...chip(tags.includes(t)), height: 38, fontSize: 13, boxShadow: "none" }}>
                {t}
              </button>
            ))}
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Anything else? (optional)" aria-label="Feedback" style={{ height: 64, flex: "none", border: `2px solid ${C.chipLine}`, borderRadius: 16, padding: "12px 14px", font: `600 15px ${FONT}`, resize: "none" }} />
          <button onClick={submit} style={{ ...primaryBtn(C.green, 52) }}>
            Send feedback
          </button>
          <button onClick={() => finish(false)} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer", flex: "none" }}>
            Skip
          </button>
        </>
      ) : (
        <>
          <span style={{ fontSize: 15, fontWeight: 700 }}>{summary}</span>
          {suggestions.map((s) => (
            <div key={s.field} style={{ background: C.paleGreen, borderRadius: 16, padding: "10px 14px", display: "flex", flexDirection: "column", gap: 2, flex: "none" }}>
              <span style={{ fontSize: 15, fontWeight: 800 }}>
                {s.label}: {s.from}
                {s.unit} → {s.to}
                {s.unit}
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>{s.reason}</span>
            </div>
          ))}
          {(tags.some((t) => t.includes("narrow")) || tags.some((t) => t.includes("steep"))) && (
            <span style={{ fontSize: 13, fontWeight: 700, color: C.blueDeep }}>Streets on this route will count against Wide paths / Low slope for you.</span>
          )}
          <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>Optional weights only. Your accessibility needs are never changed automatically.</span>
          {suggestions.length > 0 ? (
            <div style={{ display: "flex", gap: 10, flex: "none" }}>
              <button onClick={() => finish(true)} style={{ ...primaryBtn(C.green, 52), flex: 2 }}>
                Update my routes
              </button>
              <button onClick={() => finish(false)} style={{ ...outlineBtn(52), flex: 1 }}>
                Not now
              </button>
            </div>
          ) : (
            <button onClick={() => finish(false)} style={{ ...primaryBtn(C.green, 52) }}>
              Done
            </button>
          )}
          {issue && (
            <button
              onClick={() => {
                finish(Boolean(suggestions.length));
                onDone(issue);
              }}
              style={{ ...outlineBtn(48), flex: "none" }}
            >
              Report this street issue
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}

/* Save a route with need tags, and optionally share it with your communities */
export function SaveRouteSheet({ title, onClose, onSave, action = "Save route" }: { title: string; onClose: () => void; onSave: (tags: string[], groups: string[]) => void; action?: string }) {
  const { state } = useApp();
  const [tags, setTags] = useState<string[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const joined = state.groups.filter((g) => g.joined);
  return (
    <Sheet top={160} label={action} onClose={onClose} style={{ zIndex: 51 }}>
      <span style={{ fontSize: 22, fontWeight: 800, color: C.forest }}>{action}</span>
      <span style={{ fontSize: 15, fontWeight: 800, color: C.ink }}>{title}</span>
      <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>Tags</span>
      <TagPicker value={tags} onChange={setTags} />
      {joined.length > 0 && (
        <>
          <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>Share with your communities</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, flex: "none" }}>
            {joined.map((g) => {
              const on = groups.includes(g.id);
              return (
                <button
                  key={g.id}
                  aria-pressed={on}
                  onClick={() => setGroups(on ? groups.filter((x) => x !== g.id) : [...groups, g.id])}
                  style={{ height: 36, padding: "0 12px", borderRadius: 18, border: `1.5px solid ${on ? C.blue : C.chipLine}`, background: on ? C.blue : "#fff", color: on ? "#fff" : C.blueDeep, font: `800 12px ${FONT}`, cursor: "pointer" }}
                >
                  {g.name}
                </button>
              );
            })}
          </div>
        </>
      )}
      <button onClick={() => onSave(tags, groups)} style={{ ...primaryBtn(C.green, 52), marginTop: "auto" }}>
        {action}
      </button>
    </Sheet>
  );
}

/* Help quick action: tap opens Ask for help; with safety tracking, holding it for 3 s opens SOS */
function HelpHoldButton({ sosEnabled, onTap, onSos }: { sosEnabled: boolean; onTap: () => void; onSos: () => void }) {
  const [p, setP] = useState(0);
  const t0 = useRef<number | null>(null);
  const raf = useRef<number>();
  const fired = useRef(false);
  const cancel = () => {
    if (raf.current) cancelAnimationFrame(raf.current);
    t0.current = null;
    setP(0);
  };
  const down = () => {
    if (!sosEnabled) return;
    fired.current = false;
    t0.current = performance.now();
    if ("vibrate" in navigator) navigator.vibrate(40);
    const step = (t: number) => {
      if (t0.current === null) return;
      const k = Math.min(1, (t - t0.current) / 3000);
      setP(k);
      if (k >= 1) {
        fired.current = true;
        cancel();
        onSos();
      } else raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  return (
    <button
      aria-label={sosEnabled ? "Ask for help. Hold for 3 seconds for SOS" : "Ask for help"}
      onPointerDown={down}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (fired.current) {
          fired.current = false;
          return;
        }
        onTap();
      }}
      style={{ ...dockBtn(C.forest, "#fff"), position: "relative", touchAction: "none", userSelect: "none" }}
    >
      {p > 0 && (
        <svg viewBox="0 0 58 58" width="58" height="58" style={{ position: "absolute", inset: 0 }} aria-hidden="true">
          <circle cx="29" cy="29" r="26" fill="none" stroke={C.terracotta} strokeWidth="5" strokeDasharray={163.4} strokeDashoffset={163.4 * (1 - p)} transform="rotate(-90 29 29)" strokeLinecap="round" />
        </svg>
      )}
      <Icon name="help" size={20} />
      {p > 0 ? "SOS…" : "Help"}
    </button>
  );
}

/* Check-in time passed: ask before preparing an alert */
function AreYouOk({ destination, onSafe, onHelp }: { destination: string; onSafe: () => void; onHelp: () => void }) {
  const [left, setLeft] = useState(60);
  const help = useRef(onHelp);
  help.current = onHelp;
  useEffect(() => {
    if ("vibrate" in navigator) navigator.vibrate([400, 200, 400]);
    const t = window.setInterval(() => setLeft((x) => x - 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) help.current();
  }, [left]);
  return (
    <div role="alertdialog" aria-label="Are you OK?" style={{ position: "absolute", inset: 0, zIndex: 90, background: "rgba(24,48,42,.7)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: "#fff", borderRadius: 24, padding: 22, display: "flex", flexDirection: "column", gap: 14, width: "100%", maxWidth: 340, textAlign: "center" }}>
        <span style={{ fontSize: 26, fontWeight: 800, color: C.forest }}>Are you OK?</span>
        <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>
          You haven't checked in after your walk to {destination}. If you don't answer, Movana will prepare an alert to your help contacts in <b style={{ color: C.terracotta }}>{Math.max(0, left)} s</b>.
        </span>
        <button onClick={onSafe} style={primaryBtn(C.green, 56)}>
          I'm safe
        </button>
        <button onClick={onHelp} style={{ ...primaryBtn(C.terracotta, 52) }}>
          Get help now
        </button>
      </div>
    </div>
  );
}

/* Hold-to-SOS: call 999 or alert contacts */
function SosSheet({ onClose, onAlert }: { onClose: () => void; onAlert: () => void }) {
  return (
    <div role="alertdialog" aria-label="SOS" style={{ position: "absolute", inset: 0, zIndex: 90, background: "rgba(24,48,42,.75)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: "#fff", borderRadius: 24, padding: 22, display: "flex", flexDirection: "column", gap: 12, width: "100%", maxWidth: 340, textAlign: "center" }}>
        <span style={{ fontSize: 28, fontWeight: 800, color: C.terracotta }}>SOS</span>
        <a href="tel:999" style={{ ...primaryBtn(C.terracotta, 60), display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none", fontSize: 20 }}>
          Call 999
        </a>
        <button onClick={onAlert} style={primaryBtn(C.forest, 52)}>
          Alert my contacts
        </button>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>Opens your phone's dialer or messages app. Movana can't call or text by itself.</span>
        <button onClick={onClose} style={{ ...outlineBtn(44) }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
