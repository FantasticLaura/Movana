import { useState } from "react";
import { useApp } from "@/App";
import { DEFAULT_WEIGHTS, STATUS_LABELS, TRAVEL_MODE_LABELS, computeReportStatus, getCategoryMeta } from "@/lib/communityIntelligence";
import { formatDistance } from "@/lib/movana";
import type { PreferenceWeights, TravelMode } from "@/types/community";
import { C, FONT, Sheet, chip, inputStyle, outlineBtn, primaryBtn } from "@/ui";

export type InsightsTab = "stats" | "prefs" | "insights";
const shadow = "0 2px 10px rgba(24,48,42,.1)";

/* "Your stats & insights": Stats + CamZen's Preferences wizard and "Your journey insights" (ProfileModal) */
export default function InsightsSheet({ initialTab, onClose }: { initialTab: InsightsTab; onClose: () => void }) {
  const [tab, setTab] = useState<InsightsTab>(initialTab);
  const tabs: [InsightsTab, string][] = [
    ["stats", "Stats"],
    ["prefs", "Preferences"],
    ["insights", "Your journey insights"],
  ];
  return (
    <Sheet top={56} label="Your stats and insights" onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flex: "none" }}>
        <span style={{ fontSize: 22, fontWeight: 800, color: C.forest }}>Your stats & insights</span>
        <button onClick={onClose} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
          Done
        </button>
      </div>
      <div role="tablist" style={{ display: "flex", gap: 6, flex: "none", background: C.paleGreen, borderRadius: 16, padding: 4 }}>
        {tabs.map(([id, l]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            style={{
              flex: id === "insights" ? 1.6 : 1,
              minHeight: 40,
              border: 0,
              borderRadius: 12,
              background: tab === id ? C.green : "transparent",
              color: tab === id ? "#fff" : C.forest,
              font: `800 12px ${FONT}`,
              cursor: "pointer",
              padding: "0 6px",
            }}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === "stats" && <StatsTab />}
      {tab === "prefs" && <PrefsWizard onDone={onClose} />}
      {tab === "insights" && <JourneyInsights />}
    </Sheet>
  );
}

function StatsTab() {
  const { state } = useApp();
  const myReports = state.reports.filter((r) => r.submittedByUser);
  const totalKm = state.finished.reduce((a, f) => a + f.distanceM, 0);
  const joined = state.groups.filter((g) => g.joined).length;
  const created = state.savedRoutes.filter((r) => r.kind === "created").length;
  const avg = state.finished.length ? state.finished.reduce((a, f) => a + f.rating, 0) / state.finished.length : null;
  const tiles: [string, string][] = [
    [formatDistance(totalKm), "walked with Movana"],
    [String(state.finished.length), "journeys finished"],
    [String(myReports.length), "reports shared"],
    [String(state.savedRoutes.length), `routes saved (${created} yours)`],
    [String(joined), "communities"],
    [avg !== null ? `${avg.toFixed(1)}/5` : "–", "average journey rating"],
  ];
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, flex: "none" }}>
        {tiles.map(([v, l]) => (
          <div key={l} style={{ background: C.paleGreen, borderRadius: 16, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 20, fontWeight: 800, color: C.green }}>{v}</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: C.muted }}>{l}</span>
          </div>
        ))}
      </div>
      <WeekCard />
      <GardenCard />
    </>
  );
}

/* "This week" card from the Profile artboard */
export function WeekCard() {
  const { state } = useApp();
  const myReports = state.reports.filter((r) => r.submittedByUser);
  const weekAgo = Date.now() - 7 * 86400_000;
  const weekTrips = state.finished.filter((f) => f.finishedAt >= weekAgo);
  const weekKm = weekTrips.reduce((a, f) => a + f.distanceM, 0) / 1000;
  const weekReports = myReports.filter((r) => r.createdAt >= weekAgo).length;
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (6 - i));
    const end = start.getTime() + 86400_000;
    return weekTrips.filter((f) => f.finishedAt >= start.getTime() && f.finishedAt < end).reduce((a, f) => a + f.distanceM, 0);
  });
  const maxDay = Math.max(1, ...days);
  const ring = (value: number, goal: number) => 163.4 * (1 - Math.min(1, value / goal));
  return (
    <div style={{ background: "#fff", borderRadius: 22, padding: 18, display: "flex", flexDirection: "column", gap: 14, boxShadow: shadow, flex: "none" }}>
      <span style={{ fontSize: 15, fontWeight: 800, color: C.ink }}>This week</span>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        {[
          [weekKm.toFixed(1), "km", ring(weekKm, 10), C.green],
          [String(weekTrips.length), "journeys", ring(weekTrips.length, 10), C.blue],
          [String(weekReports), "reports", ring(weekReports, 5), C.amber],
        ].map(([v, l, off, col]) => (
          <div key={l as string} style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
              <circle cx="32" cy="32" r="26" fill="none" stroke={C.land} strokeWidth="7" />
              <circle cx="32" cy="32" r="26" fill="none" stroke={col as string} strokeWidth="7" strokeLinecap="round" strokeDasharray="163.4" strokeDashoffset={off as number} transform="rotate(-90 32 32)" />
            </svg>
            <div style={{ position: "absolute", display: "flex", flexDirection: "column", alignItems: "center" }}>
              <span style={{ fontSize: 13, fontWeight: 800 }}>{v}</span>
              <span style={{ fontSize: 9, fontWeight: 700, color: C.muted }}>{l}</span>
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 46, paddingTop: 4 }} aria-label={`Distance per day: ${days.map((d) => formatDistance(d)).join(", ")}`}>
        {days.map((d, i) => (
          <div key={i} style={{ width: 9, height: Math.max(4, (d / maxDay) * 46), borderRadius: 5, background: i === 6 ? C.green : d ? C.blue : C.land }} />
        ))}
      </div>
    </div>
  );
}

/* "Your garden" card from the Profile artboard */
export function GardenCard() {
  const { state } = useApp();
  const points = state.reports.filter((r) => r.submittedByUser).length + state.savedRoutes.length + state.finished.length;
  const level = 1 + Math.floor(points / 5);
  const progress = ((points % 5) / 5) * 100;
  return (
    <div style={{ background: "#fff", borderRadius: 22, padding: 18, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, boxShadow: shadow, flex: "none" }}>
      <span style={{ fontSize: 15, fontWeight: 800, color: C.ink, alignSelf: "flex-start" }}>Your garden</span>
      <span style={{ fontSize: 13, fontWeight: 600, color: C.muted, alignSelf: "flex-start" }}>Grows every time you report an issue or add a route</span>
      <svg viewBox="0 0 200 150" width="200" height="150" aria-hidden="true">
        <ellipse cx="100" cy="138" rx="70" ry="10" fill="#CFE3D3" />
        <rect x="94" y="80" width="12" height="60" rx="6" fill="#6B8F7A" />
        <ellipse cx="70" cy="95" rx="16" ry="25.6" fill="#1E6B4A" transform="rotate(20 70 95)" />
        <ellipse cx="130" cy="90" rx="18" ry="28.8" fill="#2E8B6F" transform="rotate(20 130 90)" />
        <ellipse cx="100" cy="68" rx="20" ry="32" fill="#1E6B4A" transform="rotate(20 100 68)" />
        <ellipse cx="78" cy="70" rx="14" ry="22.4" fill="#7FB18F" transform="rotate(20 78 70)" />
        <ellipse cx="122" cy="72" rx="14" ry="22.4" fill="#7FB18F" transform="rotate(20 122 72)" />
        <circle cx="100" cy="55" r="9" fill="#F2B84B" />
      </svg>
      <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
        <div style={{ flex: 1, height: 10, borderRadius: 5, background: C.land, overflow: "hidden" }}>
          <div style={{ width: `${progress}%`, height: "100%", background: C.green }} />
        </div>
        <span style={{ fontSize: 12, fontWeight: 800, color: C.green }}>Level {level}</span>
      </div>
    </div>
  );
}

function Toggle({ title, sub, on, onChange }: { title: string; sub: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, background: C.paleGreen, borderRadius: 16, padding: "12px 14px", cursor: "pointer", flex: "none" }}>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: C.ink }}>{title}</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>{sub}</span>
      </span>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} style={{ width: 22, height: 22, accentColor: C.green, flex: "none" }} />
    </label>
  );
}

const h3: React.CSSProperties = { fontSize: 18, fontWeight: 800, color: C.forest, margin: 0 };
const subText: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: C.muted, margin: 0 };
const label: React.CSSProperties = { fontSize: 13, fontWeight: 800, color: C.muted, flex: "none" };

/* CamZen's 3-step preferences wizard, in Movana style */
function PrefsWizard({ onDone }: { onDone: () => void }) {
  const { state, update } = useApp();
  const s = state.scoring;
  const set = (patch: Partial<typeof s>) => update((st) => ({ ...st, scoring: { ...st.scoring, ...patch } }));
  const [step, setStep] = useState(0);
  const [street, setStreet] = useState("");
  const modes: TravelMode[] = ["pedestrian", "wheelchair", "cyclist", "sensory_sensitive"];
  const activeMode = s.travelMode ?? "pedestrian";
  return (
    <>
      {step === 0 && (
        <>
          <h3 style={h3}>How do you like to walk at night?</h3>
          <p style={subText}>Your preferences change how Movana scores every stretch of street in Camden.</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, flex: "none" }}>
            {modes.map((m) => (
              <button
                key={m}
                aria-pressed={activeMode === m}
                onClick={() => set({ travelMode: m, stepFree: m === "wheelchair" ? true : s.stepFree, avoidLoudRoads: m === "sensory_sensitive" ? true : s.avoidLoudRoads })}
                style={{ ...chip(activeMode === m, "green"), height: 44, fontSize: 13, boxShadow: "none", width: "100%" }}
              >
                {TRAVEL_MODE_LABELS[m]}
              </button>
            ))}
          </div>
          <Toggle title="Prefer bright main roads" sub="Raises street-lighting weight in route scores" on={s.brightMainRoads} onChange={(v) => set({ brightMainRoads: v })} />
          <Toggle title="Avoid crime hotspots" sub="Raises police incident & phone-snatch penalty" on={s.avoidCrime} onChange={(v) => set({ avoidCrime: v })} />
        </>
      )}
      {step === 1 && (
        <>
          <h3 style={h3}>Comfort & accessibility</h3>
          <p style={subText}>Uses Defra road-noise data, Camden's mapped steps and OpenStreetMap paths.</p>
          <span style={label}>Your needs</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, flex: "none" }}>
            {state.needs.map((n) => (
              <button
                key={n.id}
                aria-pressed={state.activeNeeds.includes(n.id)}
                onClick={() => update((st) => ({ ...st, activeNeeds: st.activeNeeds.includes(n.id) ? st.activeNeeds.filter((x) => x !== n.id) : [...st.activeNeeds, n.id] }))}
                style={{ ...chip(state.activeNeeds.includes(n.id)), height: 40, fontSize: 13, boxShadow: "none" }}
              >
                {n.label}
              </button>
            ))}
          </div>
          <Toggle title="Avoid loud / rowdy roads" sub="Penalises stretches ≥70 dB on main arteries" on={s.avoidLoudRoads} onChange={(v) => set({ avoidLoudRoads: v })} />
          <Toggle title="Step-free walking" sub="Heavily penalises segments with stairs or steps" on={s.stepFree} onChange={(v) => set({ stepFree: v })} />
        </>
      )}
      {step === 2 && (
        <>
          <h3 style={h3}>Streets I don't like</h3>
          <p style={subText}>Routes steer away from these streets.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (street.trim() && !s.blockedStreets.includes(street.trim())) set({ blockedStreets: [...s.blockedStreets, street.trim()] });
              setStreet("");
            }}
            style={{ display: "flex", gap: 8, flex: "none" }}
          >
            <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="e.g. Camden High Street" aria-label="Street to avoid" style={{ ...inputStyle, flex: 1 }} />
            <button type="submit" style={{ ...primaryBtn(C.green, 48), padding: "0 18px" }}>
              Add
            </button>
          </form>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, flex: "none" }}>
            {s.blockedStreets.length === 0 && <span style={subText}>No streets added.</span>}
            {s.blockedStreets.map((st) => (
              <button
                key={st}
                onClick={() => set({ blockedStreets: s.blockedStreets.filter((x) => x !== st) })}
                aria-label={`Remove ${st}`}
                style={{ height: 36, padding: "0 14px", borderRadius: 18, border: 0, background: "#FBE6DE", color: C.terracotta, font: `800 13px ${FONT}`, cursor: "pointer" }}
              >
                {st} ✕
              </button>
            ))}
          </div>
        </>
      )}
      <div style={{ marginTop: "auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flex: "none", paddingTop: 8 }}>
        <div style={{ display: "flex", gap: 6 }} aria-label={`Step ${step + 1} of 3`}>
          {[0, 1, 2].map((i) => (
            <span key={i} style={{ height: 6, width: i === step ? 24 : 8, borderRadius: 3, background: i === step ? C.green : C.chipLine }} />
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {step > 0 && (
            <button onClick={() => setStep(step - 1)} style={{ ...outlineBtn(44), padding: "0 18px" }}>
              Back
            </button>
          )}
          <button onClick={() => (step < 2 ? setStep(step + 1) : onDone())} style={{ ...primaryBtn(C.green, 44), padding: "0 22px" }}>
            {step < 2 ? "Next" : "Done"}
          </button>
        </div>
      </div>
    </>
  );
}

function JourneyInsights() {
  const { state, update, now } = useApp();
  const s = state.scoring;
  const w = s.weights;
  const mode = s.travelMode ?? (s.stepFree ? "wheelchair" : "pedestrian");
  const setW = (k: keyof PreferenceWeights, v: number) => update((st) => ({ ...st, scoring: { ...st.scoring, weights: { ...st.scoring.weights, [k]: v } } }));
  const myReports = state.reports.filter((r) => r.submittedByUser);
  const learnedStreets = Object.keys(state.streetFlags).length;
  const sliders: [keyof PreferenceWeights, string, number, number, string][] = [
    ["lightingWeight", "Lighting", 1, 10, "/10"],
    ["crimeAvoidanceWeight", "Crime avoid", 1, 10, "/10"],
    ["safeHavenWeight", "Safe Havens", 1, 10, "/10"],
    ["quietRouteWeight", "Quiet streets", 1, 10, "/10"],
    ["maxDetourMin", "Max detour", 2, 15, " min"],
  ];
  const box: React.CSSProperties = { background: C.paleGreen, borderRadius: 16, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8, flex: "none" };
  const empty: React.CSSProperties = { ...subText, fontSize: 12, background: C.sand, borderRadius: 14, padding: "10px 12px" };
  return (
    <>
      <div style={box}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 14, fontWeight: 800, color: C.forest }}>Personalised preference weights</span>
          <button
            onClick={() => update((st) => ({ ...st, scoring: { ...st.scoring, weights: { ...DEFAULT_WEIGHTS } }, streetFlags: {} }))}
            style={{ border: 0, background: "#fff", borderRadius: 12, padding: "6px 10px", font: `800 12px ${FONT}`, color: C.blueDeep, cursor: "pointer", minHeight: 32 }}
          >
            Reset learned
          </button>
        </div>
        <span style={{ fontSize: 12, fontWeight: 700, color: C.muted }}>
          Mode: <b style={{ color: C.forest }}>{TRAVEL_MODE_LABELS[mode]}</b>
          {learnedStreets > 0 && ` · ${learnedStreets} street${learnedStreets === 1 ? "" : "s"} learned from ratings`}
        </span>
        {sliders.map(([k, l, min, max, unit]) => (
          <label key={k} style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 13, fontWeight: 700, color: C.ink }}>
            <span style={{ display: "flex", justifyContent: "space-between" }}>
              {l}
              <span style={{ color: C.green }}>
                {w[k]}
                {unit}
              </span>
            </span>
            <input type="range" min={min} max={max} value={w[k]} onChange={(e) => setW(k, Number(e.target.value))} style={{ accentColor: C.green }} />
          </label>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flex: "none" }}>
        <span style={{ fontSize: 14, fontWeight: 800, color: C.forest }}>Recent journey feedback ({state.feedback.length})</span>
        {state.feedback.length > 0 && (
          <button onClick={() => update((st) => ({ ...st, feedback: [] }))} style={{ border: 0, background: "none", font: `800 12px ${FONT}`, color: C.terracotta, cursor: "pointer", minHeight: 32 }}>
            Delete history
          </button>
        )}
      </div>
      {state.feedback.length === 0 ? (
        <p style={empty}>No journey feedback yet. Finish a walk and rate it to teach Movana your preferences (stored privately on this device).</p>
      ) : (
        state.feedback.map((f) => (
          <div key={f.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 14, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4, flex: "none" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: C.forest }}>{f.journeyLabel}</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: C.green }}>★ {f.rating}/5</span>
            </div>
            {f.freeText && <span style={{ fontSize: 12, fontWeight: 600, color: C.ink }}>{f.freeText}</span>}
            {f.appliedAdjustments.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {f.appliedAdjustments.map((a) => (
                  <span key={a.field} style={{ background: C.paleGreen, color: C.green, borderRadius: 10, padding: "2px 8px", font: `800 11px ${FONT}` }}>
                    {a.label}: {a.from}
                    {a.unit} → {a.to}
                    {a.unit}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))
      )}

      <span style={{ fontSize: 14, fontWeight: 800, color: C.forest, flex: "none" }}>Your community reports ({myReports.length})</span>
      {myReports.length === 0 ? (
        <p style={empty}>No reports yet. Use Report on the bottom bar to share a street update.</p>
      ) : (
        myReports.map((r) => (
          <div key={r.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 14, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 2, flex: "none" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: C.forest, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getCategoryMeta(r.category).label}</span>
              <span style={{ flex: "none", background: C.paleBlue, color: C.blueDeep, borderRadius: 10, padding: "2px 8px", font: `800 11px ${FONT}` }}>{STATUS_LABELS[computeReportStatus(r, now.getTime())]}</span>
            </div>
            <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>
              {r.streetName} · {r.confirmations} confirmation{r.confirmations === 1 ? "" : "s"}
            </span>
          </div>
        ))
      )}
    </>
  );
}
