import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/App";
import { DEMO_JOURNEYS } from "@/data/journeys";
import { chooseRoutes, formatDistance, inCamden, localSearch, osmSearch, routeKey, scoreVariants, type PlaceResult } from "@/lib/movana";
import type { PlacePoint } from "@/store";
import type { RouteVariant } from "@/types/safestride";
import { C, FONT, Sheet, chip, inputStyle, primaryBtn } from "@/ui";

interface Item {
  id: string;
  tag: string;
  from: PlacePoint;
  to: PlacePoint;
  variants: RouteVariant[];
}

export default function RoutesScreen() {
  const app = useApp();
  const { data, state, update, prefs, flags, now } = app;
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const items: Item[] = useMemo(() => {
    const saved: Item[] = state.savedRoutes
      .filter((r) => r.variants?.length)
      .map((r) => ({ id: r.id, tag: r.kind === "created" ? "MY ROUTE" : "SAVED ROUTE", from: r.from, to: r.to, variants: r.variants! }));
    const camden: Item[] = DEMO_JOURNEYS.map((j) => ({
      id: j.id,
      tag: "CAMDEN ROUTE",
      from: { name: j.from.shortName, coords: j.from.coords },
      to: { name: j.to.shortName, coords: j.to.coords },
      variants: [j.fastest, j.safest],
    }));
    return [...saved, ...camden];
  }, [state.savedRoutes]);

  const scoredItems = useMemo(() => {
    if (!data) return [];
    return items.map((it) => {
      const s = scoreVariants(it.variants, data.datasets, data.spatial, prefs, flags, state.reports, state.streetFlags, now);
      const ch = chooseRoutes(s);
      const ratings = state.finished.filter((f) => f.key === routeKey(it.from.name, it.to.name));
      const avg = ratings.length ? ratings.reduce((a, b) => a + b.rating, 0) / ratings.length : null;
      return { it, pick: ch.pick, avg, nRatings: ratings.length };
    });
  }, [items, data, prefs, flags, state.reports, state.streetFlags, state.finished, now]);

  const filtered = scoredItems
    .filter(({ it }) => !q.trim() || `${it.from.name} ${it.to.name}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(a.pick.failsNeeds) - Number(b.pick.failsNeeds) || b.pick.adjusted - a.pick.adjusted);
  const bestId = filtered[0]?.it.id;

  const placeMatches = useMemo(() => (data && q.trim().length >= 2 ? localSearch(q, data.datasets, data.streets).slice(0, 3) : []), [q, data]);

  const toggle = (id: string) => update((s) => ({ ...s, activeNeeds: s.activeNeeds.includes(id) ? s.activeNeeds.filter((x) => x !== id) : [...s.activeNeeds, id] }));
  const open = (it: Item) => {
    app.setTrip(it.from, it.to, it.variants);
    app.go("navigate");
  };
  const goTo = (p: PlaceResult) => {
    app.setTrip(app.trip.from, { name: p.name, coords: p.coords });
    app.go("navigate");
  };

  return (
    <>
      <div style={{ position: "absolute", inset: 0, bottom: 76, overflowY: "auto", background: C.cream }}>
        <svg viewBox="0 0 390 150" width="100%" height="150" preserveAspectRatio="xMidYMid slice" style={{ display: "block" }} aria-hidden="true">
          <defs>
            <filter id="bl2">
              <feGaussianBlur stdDeviation="8" />
            </filter>
          </defs>
          <rect width="390" height="150" fill="#EAF2EC" />
          <g filter="url(#bl2)">
            <circle cx="40" cy="30" r="45" fill="#1F6A8A" opacity="0.5" />
            <circle cx="120" cy="20" r="50" fill="#2E8B6F" opacity="0.45" />
            <circle cx="220" cy="40" r="55" fill="#F2B84B" opacity="0.4" />
            <circle cx="300" cy="90" r="46" fill="#7FB18F" opacity="0.5" />
            <circle cx="90" cy="110" r="58" fill="#1E6B4A" opacity="0.35" />
          </g>
          <g fill="#1E6B4A" opacity="0.9">
            <ellipse cx="170" cy="55" rx="40" ry="26" />
            <ellipse cx="140" cy="68" rx="22" ry="15" />
            <ellipse cx="200" cy="68" rx="22" ry="15" />
          </g>
        </svg>
        <div style={{ padding: "16px 20px 0", display: "flex", flexDirection: "column", gap: 14 }}>
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800, color: C.forest }}>Find your route</h1>
          <label style={{ display: "block" }}>
            <span style={{ position: "absolute", left: -9999 }}>Search destination</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Where to? Say or type a place"
              style={{
                width: "100%",
                boxSizing: "border-box",
                height: 52,
                border: `2px solid ${C.chipLine}`,
                borderRadius: 26,
                padding: "0 20px",
                font: `600 16px ${FONT}`,
                background: "#fff",
                color: C.ink,
              }}
            />
          </label>
          {placeMatches.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {placeMatches.map((p) => (
                <button
                  key={p.id}
                  onClick={() => goTo(p)}
                  style={{ textAlign: "left", border: 0, background: "#fff", borderRadius: 14, padding: "10px 14px", font: `800 14px ${FONT}`, color: C.ink, cursor: "pointer" }}
                >
                  Go to {p.name} <span style={{ fontWeight: 600, color: C.muted, fontSize: 12 }}>· {p.detail}</span>
                </button>
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[
              ["step-free", "Step-free"],
              ["wide-paths", "Wide paths"],
              ["low-slope", "Low slope"],
            ].map(([id, label]) => (
              <button key={id} aria-pressed={state.activeNeeds.includes(id!)} onClick={() => toggle(id!)} style={{ ...chip(state.activeNeeds.includes(id!), "green"), boxShadow: "none" }}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div style={{ padding: "18px 20px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          {!data && <span style={{ fontWeight: 700, color: C.muted }}>Loading Camden data…</span>}
          {filtered.map(({ it, pick, avg, nRatings }) => {
            const best = it.id === bestId;
            const feature = pick.hasSteps ? "near mapped steps" : `${pick.analysis.wellLitPct}% well lit`;
            return (
              <button
                key={it.id}
                onClick={() => open(it)}
                style={{
                  background: best ? C.paleGreen : "#fff",
                  borderRadius: 20,
                  padding: 16,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  border: best ? `2px solid ${C.green}` : "2px solid transparent",
                  textAlign: "left",
                  font: `600 14px ${FONT}`,
                  color: C.ink,
                  cursor: "pointer",
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 800, color: best ? C.green : C.blueDeep }}>{best ? "BEST MATCH" : it.tag}</span>
                <span style={{ fontSize: 18, fontWeight: 800 }}>
                  {it.from.name} to {it.to.name}
                </span>
                <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>
                  {pick.analysis.durationMin} min · {formatDistance(pick.route.distanceM)} · {feature} · {avg !== null ? `${avg.toFixed(1)} rating (${nRatings})` : "No ratings yet"}
                </span>
              </button>
            );
          })}
          <button onClick={() => setCreating(true)} style={{ ...primaryBtn(C.blue, 52), fontSize: 16 }}>
            Create my own route
          </button>
        </div>
      </div>
      {creating && <CreateRouteSheet onClose={() => setCreating(false)} />}
    </>
  );
}

function PlaceField({ label, value, onPick }: { label: string; value: PlacePoint | null; onPick: (p: PlacePoint | null) => void }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [osm, setOsm] = useState<PlaceResult[]>([]);
  const local = useMemo(() => (app.data ? localSearch(q, app.data.datasets, app.data.streets) : []), [q, app.data]);
  useEffect(() => {
    setOsm([]);
    if (q.trim().length < 3) return;
    const ac = new AbortController();
    const t = window.setTimeout(
      () =>
        osmSearch(q, ac.signal)
          .then(setOsm)
          .catch(() => undefined),
      700,
    );
    return () => {
      window.clearTimeout(t);
      ac.abort();
    };
  }, [q]);
  const results = [...local, ...osm].slice(0, 6);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "none" }}>
      <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>
        {label}: <span style={{ color: C.green }}>{value?.name ?? (label === "From" ? "My location" : "not set")}</span>
      </span>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Any place in Camden" aria-label={label} style={inputStyle} />
      {label === "From" && (
        <button
          onClick={async () => {
            const c = await app.requestLocation();
            if (c && inCamden(c)) onPick(null);
            else app.toast("Location outside Camden or unavailable");
          }}
          style={resultBtn}
        >
          My location
        </button>
      )}
      {q &&
        results.map((r) => (
          <button
            key={r.id}
            onClick={() => {
              onPick({ name: r.name, coords: r.coords });
              setQ("");
            }}
            style={resultBtn}
          >
            {r.name} <span style={{ fontWeight: 600, color: C.muted, fontSize: 12 }}>· {r.detail}</span>
          </button>
        ))}
    </div>
  );
}

const resultBtn: React.CSSProperties = {
  textAlign: "left",
  border: 0,
  background: C.paleGreen,
  borderRadius: 14,
  padding: "10px 14px",
  font: `800 14px ${FONT}`,
  color: C.ink,
  cursor: "pointer",
  minHeight: 44,
};

function CreateRouteSheet({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [from, setFrom] = useState<PlacePoint | null>(null);
  const [to, setTo] = useState<PlacePoint | null>(null);
  const create = async () => {
    if (!to) {
      app.toast("Choose where the route goes");
      return;
    }
    let start = from;
    if (!start) {
      const c = app.location ?? (await app.requestLocation());
      if (!c || !inCamden(c)) {
        app.toast("Choose a start place in Camden");
        return;
      }
      start = { name: "My location", coords: c };
    }
    app.update((s) => ({ ...s, savedRoutes: [{ id: `r${Date.now()}`, from: start!, to, createdAt: Date.now(), kind: "created" }, ...s.savedRoutes] }));
    app.setTrip(from, to);
    app.go("navigate");
  };
  return (
    <Sheet top={90} label="Create my own route" onClose={onClose}>
      <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Create my own route</span>
      <PlaceField label="From" value={from} onPick={setFrom} />
      <PlaceField label="To" value={to} onPick={setTo} />
      <button onClick={create} style={{ ...primaryBtn(C.blue, 52) }}>
        Plan and save route
      </button>
    </Sheet>
  );
}
