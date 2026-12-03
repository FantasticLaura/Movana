import { useEffect, useMemo, useRef, useState } from "react";
import { useApp, type Data } from "@/App";
import MapView, { type MapPin, type MapRoute } from "@/MapView";
import { pointAlongLine, distM } from "@/lib/geo";
import {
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
import type { LngLat } from "@/types/safestride";
import type { HavenLayer, Layers, PlacePoint } from "@/store";
import { C, FONT, Icon, Sheet, TILES, chip, inputStyle, outlineBtn, primaryBtn, type TileId } from "@/ui";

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
  const [reportDraft, setReportDraft] = useState("");
  const anim = useRef<number>();
  const watchId = useRef<number>();

  const walker: LngLat | null = gpsWalker ?? (walkT !== null && selected ? pointAlongLine(selected.route.coordinates, walkT) : null);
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
    return [{ id: "sel", coords: selected.route.coordinates, color: C.blue, primary: true }];
  }, [choice, selected, navSheet]);

  const pins: MapPin[] = useMemo(() => {
    if (!data) return [];
    const out: MapPin[] = [];
    const near = new Set<string>();
    if (selected && state.layers.routeAlerts) {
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
  }, [data, selected, state.reports, state.layers, app.prefs.stepFree]);

  const fitKey = `${trip.from?.name}|${trip.to?.name}|${trip.variants.length}|${trip.status}|${navSheet === "needs"}`;

  /* navigation (Start): one run along the route, or real GPS when you're on it */
  const stop = () => {
    if (anim.current) cancelAnimationFrame(anim.current);
    if (watchId.current !== undefined) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = undefined;
    setWalkT(null);
    setGpsWalker(null);
  };
  useEffect(() => stop, []);

  const arrive = (v: ScoredVariant) => {
    stop();
    setFinishedInfo(v);
    setNavSheet("feedback");
  };

  const start = async () => {
    if (!selected) return;
    if (navigating) {
      stop();
      return;
    }
    const v = selected;
    const here = app.location;
    const onRoute = here && inCamden(here) && distM(here, v.route.coordinates[0]!) < 250;
    if (onRoute && "geolocation" in navigator) {
      setGpsWalker(here);
      toast("Navigating with your live location");
      watchId.current = navigator.geolocation.watchPosition(
        (p) => {
          const c: LngLat = [p.coords.longitude, p.coords.latitude];
          setGpsWalker(c);
          if (distM(c, v.route.coordinates.at(-1)!) < 30) arrive(v);
        },
        () => undefined,
        { enableHighAccuracy: true },
      );
      return;
    }
    // Demo run: animate once along the route (no loop)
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

  const save = () => {
    if (!trip.to || !originPoint) return;
    const from: PlacePoint = trip.from ?? { name: "My location", coords: originPoint };
    update((s) => ({
      ...s,
      savedRoutes: [
        { id: `r${Date.now()}`, from, to: trip.to!, createdAt: Date.now(), kind: "saved", variants: trip.variants },
        ...s.savedRoutes.filter((r) => !(r.from.name === from.name && r.to.name === trip.to!.name)),
      ],
    }));
    toast("Route saved to Routes");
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
        pins={pins}
        fitKey={fitKey}
        padding={navSheet === "needs" ? { top: 120, bottom: 600 } : { top: 230, bottom: 420 }}
        date={now}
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

      {showMain && (
        <>
          <button onClick={() => setNavSheet("report")} style={{ position: "absolute", right: 16, top: 236, height: 48, padding: "0 18px", border: 0, borderRadius: 24, background: C.terracotta, color: "#fff", font: `800 15px ${FONT}`, boxShadow: "0 2px 10px rgba(24,48,42,.2)", zIndex: 20, cursor: "pointer" }}>
            + Report
          </button>
          <button aria-label="Ask for help" onClick={() => setNavSheet("help")} style={roundBtn(296)}>
            <Icon name="help" size={22} />
            Help
          </button>
          <button aria-label="Choose what shows on the map" onClick={() => setNavSheet(navSheet === "layers" ? null : "layers")} style={roundBtn(366, C.blueDeep)}>
            <Icon name="layers" size={22} />
            Layers
          </button>
          <button onClick={shareLive} aria-pressed={state.sharingLive} style={{ position: "absolute", left: 16, top: 406, height: 44, padding: "0 16px", border: 0, borderRadius: 22, background: "#fff", color: C.blueDeep, font: `800 13px ${FONT}`, display: "flex", alignItems: "center", gap: 8, boxShadow: "0 2px 10px rgba(24,48,42,.2)", zIndex: 20, cursor: "pointer" }}>
            <span style={{ width: 10, height: 10, borderRadius: 5, background: state.sharingLive ? C.green : "#9DB0A6" }} />
            {state.sharingLive ? `Sharing live${sharingContacts ? ` · ${sharingContacts} contact${sharingContacts === 1 ? "" : "s"}` : ""}` : "Share live location"}
          </button>
        </>
      )}

      {/* Route summary sheet (Navigate design) */}
      {(navSheet === null || navSheet === "search") && <RouteSheet navigating={navigating} walkT={walkT} onStart={start} onSave={save} onOpenNeeds={() => setNavSheet("needs")} />}

      {navSheet === "search" && <SearchPanel onClose={() => setNavSheet(null)} />}
      {navSheet === "needs" && <NeedsSheet />}
      {navSheet === "layers" && <LayersSheet onClose={() => setNavSheet(null)} />}
      {navSheet === "report" && data && (
        <ReportSheet
          data={data}
          at={walker ?? (app.location && inCamden(app.location) ? app.location : null) ?? originPoint ?? trip.to?.coords ?? null}
          initialText={reportDraft}
          onClose={() => {
            setReportDraft("");
            setNavSheet(null);
          }}
        />
      )}
      {navSheet === "help" && data && <HelpSheet data={data} at={walker ?? (app.location && inCamden(app.location) ? app.location : null) ?? originPoint} onClose={() => setNavSheet(null)} />}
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
        </div>
      )}
    </div>
  );
}

function roundBtn(top: number, bg: string = C.forest): React.CSSProperties {
  return { position: "absolute", right: 16, top, width: 60, height: 60, borderRadius: 30, border: 0, background: bg, color: "#fff", font: `800 12px ${FONT}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, boxShadow: "0 2px 10px rgba(24,48,42,.3)", zIndex: 20, cursor: "pointer" };
}

/* ------------------------------------------------------------------ */

function RouteSheet({ navigating, walkT, onStart, onSave, onOpenNeeds }: { navigating: boolean; walkT: number | null; onStart: () => void; onSave: () => void; onOpenNeeds: () => void }) {
  const { trip, selected, choice, state, flags, now } = useApp();
  const notes = useMemo(() => (choice && selected ? routeNotes(choice.all, selected) : []), [choice, selected]);
  const sheet: React.CSSProperties = { position: "absolute", left: 0, right: 0, top: 456, bottom: 76, background: "#fff", borderRadius: "28px 28px 0 0", padding: "10px 20px 16px", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 12, boxShadow: "0 -6px 20px rgba(24,48,42,.12)", zIndex: 25 };
  const handle = <div style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, background: C.chipLine }} />;
  if (trip.status === "loading" || trip.status === "idle" || trip.status === "error" || !selected) {
    return (
      <div style={sheet}>
        {handle}
        <span style={{ fontSize: 20, fontWeight: 800, color: trip.status === "error" ? C.terracotta : C.green }}>
          {trip.status === "loading" ? "Finding your route…" : trip.status === "error" ? "No route yet" : "Where to?"}
        </span>
        <span style={{ fontSize: 14, fontWeight: 700, color: C.muted }}>
          {trip.status === "error" ? trip.error : trip.status === "loading" ? "Comparing the fastest and safer options with Camden lighting, crime, steps and Safe Havens." : "Search any place in Camden, or long-press the map."}
        </span>
      </div>
    );
  }
  const remaining = walkT !== null ? Math.max(1, Math.round(selected.analysis.durationMin * (1 - walkT))) : selected.analysis.durationMin;
  const arrive = new Date(now.getTime() + remaining * 60_000);
  return (
    <div style={sheet}>
      {handle}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontSize: 32, fontWeight: 800, color: C.green }}>{remaining} min</span>
        <span style={{ fontSize: 15, fontWeight: 700, color: C.muted }}>
          {formatDistance(walkT !== null ? selected.route.distanceM * (1 - walkT) : selected.route.distanceM)} · arrive {formatClock(arrive)}
        </span>
      </div>
      <button onClick={onOpenNeeds} style={{ border: 0, background: "none", padding: 0, textAlign: "left", fontSize: 14, fontWeight: 700, color: C.blueDeep, font: `700 14px ${FONT}`, cursor: "pointer" }}>
        {needsSummary(state.needs, state.activeNeeds, flags)}
        {selected.failsNeeds && <span style={{ color: C.terracotta }}> · every route passes mapped steps</span>}
      </button>
      {notes.slice(0, 2).map((n, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14, fontWeight: 700 }}>
          <span style={{ flex: "none", width: 32, height: 32, borderRadius: 16, background: n.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name={n.icon} size={20} color={n.fg} />
          </span>
          {n.text}
        </div>
      ))}
      <div style={{ display: "flex", gap: 10 }}>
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
      notes.push({ icon: "crime", bg: C.purple, fg: "#fff", text: `${o.analysis.phoneSnatches - sel.analysis.phoneSnatches} fewer phone-snatch reports than the fastest route` });
  }
  for (const r of sel.nearbyReports as MovanaReport[])
    notes.push({ icon: TILEICON[reportKind(r)], bg: C.terracotta, fg: "#fff", text: `${reportLabel(r)} reported on ${r.streetName}` });
  const fastest = all.reduce((a, b) => (b.route.durationS < a.route.durationS ? b : a));
  const extra = Math.round((sel.route.durationS - fastest.route.durationS) / 60);
  if (extra > 0) notes.push({ icon: "accident", bg: C.blue, fg: "#fff", text: `Safer for your needs, adds ${extra} min` });
  if (sel.analysis.darkStretches > 0) notes.push({ icon: "lighting", bg: C.blueDeep, fg: "#fff", text: `${sel.analysis.darkStretches} poorly lit stretch${sel.analysis.darkStretches === 1 ? "" : "es"} · ${sel.analysis.wellLitPct}% well lit` });
  if (sel.analysis.openHavensNearby > 0) notes.push({ icon: "haven", bg: C.green, fg: "#fff", text: `${sel.analysis.openHavensNearby} Safe Haven${sel.analysis.openHavensNearby === 1 ? "" : "s"} open along the way` });
  if (sel.hasSteps) notes.unshift({ icon: "stairs", bg: C.amber, fg: C.ink, text: `${sel.analysis.segments.filter((s) => s.hasSteps).length} sections pass close to mapped steps` });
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

function ReportSheet({ data, at, onClose, initialText }: { data: Data; at: LngLat | null; onClose: () => void; initialText: string }) {
  const app = useApp();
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
        <span style={{ color: C.green, textAlign: "right" }}>{street ? `${street} · now` : "Unknown: start a route or allow location"}</span>
      </div>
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

function HelpSheet({ data, at, onClose }: { data: Data; at: LngLat | null; onClose: () => void }) {
  const app = useApp();
  const { state, update, trip, now } = app;
  const street = at ? nearestStreet(at, data.spatial) : "my location";
  const [msg, setMsg] = useState(state.helpMessage.replace("{place}", street));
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
    <Sheet top={330} label="Map layers" onClose={onClose}>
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
      <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>
        Sources: Camden Open Data (street lights), Metropolitan Police (crime), OpenStreetMap (steps, map), Camden Safe Havens, and reports from Movana users.
      </span>
    </Sheet>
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
