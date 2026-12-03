import { useRef, useState } from "react";
import { useApp } from "@/App";
import { DEFAULT_WEIGHTS } from "@/lib/communityIntelligence";
import { formatDistance } from "@/lib/movana";
import type { Contact, Profile } from "@/store";
import type { PreferenceWeights, TravelMode } from "@/types/community";
import { C, FONT, Sheet, chip, inputStyle, outlineBtn, primaryBtn } from "@/ui";

const shadow = "0 2px 10px rgba(24,48,42,.1)";
type SheetId = null | "edit" | "needs" | "contacts" | "support";

function readImage(f: File, max: number, cb: (url: string) => void) {
  const img = new Image();
  const url = URL.createObjectURL(f);
  img.onload = () => {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.width * s);
    cv.height = Math.round(img.height * s);
    cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
    cb(cv.toDataURL("image/jpeg", 0.75));
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

export default function ProfileScreen() {
  const app = useApp();
  const { state, update, prefs } = app;
  const p = state.profile;
  const [sheet, setSheet] = useState<SheetId>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const weekRef = useRef<HTMLDivElement>(null);
  const setProfile = (patch: Partial<Profile>) => update((s) => ({ ...s, profile: { ...s.profile, ...patch } }));

  const myReports = state.reports.filter((r) => r.submittedByUser);
  const joined = state.groups.filter((g) => g.joined).length;
  const helped = myReports.reduce((a, r) => a + Math.max(0, r.confirmations - 1), 0);
  const needLabels = state.activeNeeds.map((id) => state.needs.find((n) => n.id === id)?.label).filter(Boolean) as string[];

  // This week: from finished journeys and reports in the app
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
  const points = myReports.length + state.savedRoutes.length + state.finished.length;
  const level = 1 + Math.floor(points / 5);
  const progress = ((points % 5) / 5) * 100;
  const ring = (value: number, goal: number) => 163.4 * (1 - Math.min(1, value / goal));

  const row = (bg: string, stroke: string, icon: string, title: string, sub: string | null, onClick: () => void) => (
    <button
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "12px 4px",
        border: 0,
        background: "none",
        textAlign: "left",
        font: `600 14px ${FONT}`,
        color: C.ink,
        cursor: "pointer",
        minHeight: 44,
      }}
    >
      <span style={{ flex: "none", width: 42, height: 42, borderRadius: 14, background: bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          stroke={stroke}
          strokeWidth="2"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: icon }}
        />
      </span>
      <span style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span style={{ fontSize: 15, fontWeight: 800, color: C.ink }}>{title}</span>
        {sub && <span style={{ fontSize: 12, fontWeight: 600, color: C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</span>}
      </span>
      <span style={{ color: "#B9C6BE", fontSize: 18, fontWeight: 800 }} aria-hidden="true">
        ›
      </span>
    </button>
  );

  const info = (icon: string, label: string, value: string) => (
    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
      <span style={{ flex: "none", width: 34, height: 34, borderRadius: 17, background: C.land, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          stroke={C.forest}
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: icon }}
        />
      </span>
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: C.muted }}>{label}</span>
        <span style={{ fontSize: 14, fontWeight: 800, color: C.ink, overflowWrap: "anywhere" }}>{value || "–"}</span>
      </div>
    </div>
  );

  const PHONE = '<path d="M7 3h7l1 4-2.5 1.5a11 11 0 006 6L19 12l4 1v5a2 2 0 01-2 2C10.5 20 4 13.5 4 5a2 2 0 013-2z"/>';
  const MAIL = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M4 6l8 7 8-7"/>';
  const HEART = '<path d="M12 20s-7-4.4-9.2-9A5 5 0 0112 7a5 5 0 019.2 4C19 15.6 12 20 12 20z"/>';
  const PEOPLE = '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 20c.3-2 2-3.4 4.5-3.6"/>';

  return (
    <>
      <div style={{ position: "absolute", inset: 0, bottom: 76, overflowY: "auto", background: C.cream }}>
        <div style={{ position: "relative", height: 230, borderRadius: "0 0 28px 28px", overflow: "hidden" }}>
          {p.cover ? (
            <img src={p.cover} alt="" style={{ width: "100%", height: 230, objectFit: "cover", display: "block" }} />
          ) : (
            <svg viewBox="0 0 390 230" width="100%" height="230" preserveAspectRatio="xMidYMid slice" style={{ display: "block" }} aria-hidden="true">
              <rect width="390" height="230" fill="#1E4D3A" />
              <path d="M-20 60C60 10 120 90 200 50S340 10 410 40V0H-20Z" fill="#2E8B6F" />
              <path d="M-20 230V150C60 110 140 170 230 140S380 110 410 150V230Z" fill="#1F6A8A" />
              <path d="M-20 230V190C80 160 160 210 260 185S380 160 410 185V230Z" fill="#7FB18F" />
              <circle cx="330" cy="55" r="34" fill="#F2B84B" opacity="0.9" />
              <circle cx="60" cy="40" r="16" fill="#fff" opacity="0.18" />
            </svg>
          )}
          <button aria-label="Back" onClick={() => app.go("navigate")} style={glass("left")}>
            ‹
          </button>
          <button aria-label="Edit cover photo" onClick={() => coverRef.current?.click()} style={glass("right")}>
            ✎
          </button>
          <input ref={coverRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && readImage(e.target.files[0], 900, (url) => setProfile({ cover: url }))} />
        </div>
        <div style={{ position: "relative", margin: "-56px auto 0", width: 108, height: 108 }}>
          <div
            style={{
              width: 108,
              height: 108,
              borderRadius: 54,
              background: C.park,
              border: "4px solid #fff",
              boxSizing: "border-box",
              boxShadow: shadow,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              font: `800 38px ${FONT}`,
              color: C.forest,
              overflow: "hidden",
            }}
          >
            {p.photo ? <img src={p.photo} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : p.initials}
          </div>
          <span style={{ position: "absolute", bottom: 3, right: 3, width: 18, height: 18, borderRadius: 9, background: C.green, border: "3px solid #fff" }} aria-label="Online" />
          <button
            aria-label="Change photo"
            onClick={() => photoRef.current?.click()}
            style={{
              position: "absolute",
              bottom: -2,
              left: -2,
              width: 30,
              height: 30,
              borderRadius: 15,
              background: C.green,
              border: "3px solid #fff",
              color: "#fff",
              font: `800 13px ${FONT}`,
              cursor: "pointer",
            }}
          >
            +
          </button>
          <input ref={photoRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && readImage(e.target.files[0], 320, (url) => setProfile({ photo: url }))} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 4, padding: "0 20px" }}>
          <div
            style={{ display: "inline-flex", alignItems: "center", gap: 6, background: C.paleBlue, color: C.blueDeep, borderRadius: 14, padding: "4px 12px", font: `800 12px ${FONT}`, marginTop: 8 }}
          >
            {modeLabel(prefs.travelMode, prefs.stepFree)}
          </div>
          <span style={{ fontSize: 22, fontWeight: 800, color: C.ink, marginTop: 6 }}>{p.name}</span>
          <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>{p.username}</span>
          <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
            <a aria-label={`Call ${p.phone}`} href={p.phone ? `tel:${p.phone.replace(/[^\d+]/g, "")}` : undefined} style={contactBubble}>
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                stroke={C.forest}
                strokeWidth="2.2"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: PHONE }}
              />
            </a>
            <a aria-label={`Email ${p.email}`} href={p.email ? `mailto:${p.email}` : undefined} style={contactBubble}>
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                stroke={C.forest}
                strokeWidth="2.2"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                dangerouslySetInnerHTML={{ __html: MAIL }}
              />
            </a>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "18px 18px 24px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px 10px", background: "#fff", borderRadius: 20, padding: 16, boxShadow: shadow }}>
            {info(PHONE, "Phone", p.phone)}
            {info(MAIL, "Email", p.email)}
            {info(
              HEART,
              "Mode / need",
              needLabels
                .join(", ")
                .toLowerCase()
                .replace(/^./, (c) => c.toUpperCase()),
            )}
            {info(PEOPLE, "Communities", `${joined} joined`)}
          </div>
          <div style={{ display: "flex", alignItems: "center", background: "#fff", borderRadius: 20, padding: "14px 6px", boxShadow: shadow }}>
            {[
              [myReports.length, "Reports"],
              [state.savedRoutes.length, "Routes"],
              [joined, "Communities"],
              [helped, "Helped"],
            ].map(([v, l], i) => (
              <div key={l as string} style={{ display: "contents" }}>
                {i > 0 && <div style={{ width: 1, alignSelf: "stretch", background: C.land }} />}
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, flex: 1 }}>
                  <span style={{ fontSize: 20, fontWeight: 800, color: C.green }}>{v}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: C.muted }}>{l}</span>
                </div>
              </div>
            ))}
          </div>
          <div style={{ background: "#fff", borderRadius: 20, padding: "6px 14px", display: "flex", flexDirection: "column", boxShadow: shadow }}>
            {row("#E8DFF5", C.purple, '<path d="M4 20l1-4L17 4l3 3L8 19l-4 1z"/>', "Edit profile", "Name, photo, username", () => setSheet("edit"))}
            {row(
              C.land,
              C.green,
              '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 00-.2-1.6l2-1.5-2-3.4-2.3.9a7 7 0 00-2.8-1.6L13.2 2h-2.4l-.5 2.8a7 7 0 00-2.8 1.6l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .5.1 1.1.2 1.6l-2 1.6 2 3.4 2.3-1a7 7 0 002.8 1.7l.5 2.7h2.4l.5-2.7a7 7 0 002.8-1.7l2.3 1 2-3.4-2-1.6c.1-.5.2-1.1.2-1.6z"/>',
              "My stats",
              "Routes, reports, impact",
              () => weekRef.current?.scrollIntoView({ behavior: "smooth" }),
            )}
            {row(
              C.paleBlue,
              C.blue,
              '<circle cx="12" cy="5" r="2"/><path d="M5 9h14M12 9v6M8 20l4-5 4 5M9 13l-3 3M15 13l3 3"/>',
              "Accessibility & needs",
              needLabels.join(", ") || "None selected",
              () => setSheet("needs"),
            )}
            {row("#FBE6DE", C.terracotta, '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><path d="M17 8h4M19 6v4"/>', "Help contacts", "Who gets alerted for help", () =>
              setSheet("contacts"),
            )}
            {row("#FCEFD2", "#A6791F", '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><path d="M18 8v6M15 11h6"/>', "Communities", "Joined and suggested groups", () =>
              app.go("community"),
            )}
            <div style={{ height: 1, background: "#EEF2EC", margin: "0 4px" }} />
            {row(C.land, C.muted, '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.5 2.5 0 014.9.8c0 1.6-2.4 2-2.4 3.5M12 17h.01"/>', "Help & support", null, () => setSheet("support"))}
          </div>
          <div ref={weekRef} style={{ background: "#fff", borderRadius: 22, padding: 18, display: "flex", flexDirection: "column", gap: 14, boxShadow: shadow }}>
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
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      stroke={col as string}
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray="163.4"
                      strokeDashoffset={off as number}
                      transform="rotate(-90 32 32)"
                    />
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
          <div style={{ background: "#fff", borderRadius: 22, padding: 18, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, boxShadow: shadow }}>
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
        </div>
      </div>
      {sheet === "edit" && <EditProfileSheet onClose={() => setSheet(null)} />}
      {sheet === "needs" && <NeedsSettingsSheet onClose={() => setSheet(null)} />}
      {sheet === "contacts" && <ContactsSheet onClose={() => setSheet(null)} />}
      {sheet === "support" && <SupportSheet onClose={() => setSheet(null)} />}
    </>
  );
}

function modeLabel(mode: TravelMode | undefined, stepFree: boolean) {
  if (stepFree || mode === "wheelchair") return "Step-free mode";
  if (mode === "sensory_sensitive") return "Quiet-route mode";
  if (mode === "cyclist") return "Cycling mode";
  return "Walking mode";
}

const glass = (side: "left" | "right"): React.CSSProperties => ({
  position: "absolute",
  [side]: 16,
  top: 48,
  width: 44,
  height: 44,
  borderRadius: 22,
  border: 0,
  background: "rgba(255,255,255,.25)",
  color: "#fff",
  font: `800 18px ${FONT}`,
  cursor: "pointer",
});
const contactBubble: React.CSSProperties = { width: 44, height: 44, borderRadius: 22, background: "#fff", boxShadow: shadow, display: "flex", alignItems: "center", justifyContent: "center" };
const label: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, fontSize: 13, fontWeight: 800, color: C.muted, flex: "none" };

/* Edit profile (demo values are editable) */
function EditProfileSheet({ onClose }: { onClose: () => void }) {
  const { state, update, toast } = useApp();
  const [f, setF] = useState(state.profile);
  const set = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const save = () => {
    const initials =
      f.name
        .trim()
        .split(/\s+/)
        .map((w) => w[0]?.toUpperCase() ?? "")
        .slice(0, 2)
        .join("") || f.initials;
    update((s) => ({ ...s, profile: { ...f, initials, username: f.username.startsWith("@") ? f.username : `@${f.username}` } }));
    toast("Profile updated");
    onClose();
  };
  return (
    <Sheet top={80} label="Edit profile" onClose={onClose}>
      <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Edit profile</span>
      <label style={label}>
        Name
        <input value={f.name} onChange={set("name")} style={inputStyle} />
      </label>
      <label style={label}>
        Username
        <input value={f.username} onChange={set("username")} style={inputStyle} />
      </label>
      <label style={label}>
        Phone
        <input value={f.phone} onChange={set("phone")} type="tel" style={inputStyle} />
      </label>
      <label style={label}>
        Email
        <input value={f.email} onChange={set("email")} type="email" style={inputStyle} />
      </label>
      <button onClick={save} style={primaryBtn(C.green, 52)}>
        Save profile
      </button>
    </Sheet>
  );
}

/* Accessibility & needs: ported from CamZen ProfileModal (travel mode, preferences, weights, blocked streets) */
function NeedsSettingsSheet({ onClose }: { onClose: () => void }) {
  const { state, update } = useApp();
  const s = state.scoring;
  const set = (patch: Partial<typeof s>) => update((st) => ({ ...st, scoring: { ...st.scoring, ...patch } }));
  const setW = (k: keyof PreferenceWeights, v: number) => set({ weights: { ...s.weights, [k]: v } });
  const [street, setStreet] = useState("");
  const modes: [TravelMode, string][] = [
    ["pedestrian", "Walking"],
    ["wheelchair", "Wheelchair / step-free"],
    ["sensory_sensitive", "Sensory-sensitive"],
    ["cyclist", "Cyclist"],
  ];
  const toggles: [keyof typeof s, string][] = [
    ["stepFree", "Always step-free"],
    ["brightMainRoads", "Bright main roads"],
    ["avoidCrime", "Avoid crime hotspots"],
    ["avoidLoudRoads", "Avoid loud roads"],
  ];
  const sliders: [keyof PreferenceWeights, string, number, number][] = [
    ["lightingWeight", "Street lighting priority", 1, 10],
    ["crimeAvoidanceWeight", "Crime avoidance", 1, 10],
    ["safeHavenWeight", "Safe Haven proximity", 1, 10],
    ["quietRouteWeight", "Quiet routes", 1, 10],
    ["maxDetourMin", "Maximum detour (min)", 2, 15],
  ];
  return (
    <Sheet top={60} label="Accessibility and needs" onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Accessibility & needs</span>
        <button onClick={onClose} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
          Done
        </button>
      </div>
      <span style={label}>How you travel</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {modes.map(([m, l]) => (
          <button
            key={m}
            aria-pressed={s.travelMode === m}
            onClick={() => set({ travelMode: s.travelMode === m ? undefined : m })}
            style={{ ...chip(s.travelMode === m), height: 40, fontSize: 13, boxShadow: "none" }}
          >
            {l}
          </button>
        ))}
      </div>
      <span style={label}>Needs</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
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
      <span style={label}>Route preferences</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {toggles.map(([k, l]) => (
          <button key={k} aria-pressed={Boolean(s[k])} onClick={() => set({ [k]: !s[k] } as never)} style={{ ...chip(Boolean(s[k]), "green"), height: 40, fontSize: 13, boxShadow: "none" }}>
            {l}
          </button>
        ))}
      </div>
      <span style={label}>Weights (learned from your journey ratings)</span>
      {sliders.map(([k, l, min, max]) => (
        <label key={k} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 14, fontWeight: 700, color: C.ink, flex: "none" }}>
          <span style={{ display: "flex", justifyContent: "space-between" }}>
            {l}
            <span style={{ color: C.green }}>{s.weights[k]}</span>
          </span>
          <input type="range" min={min} max={max} value={s.weights[k]} onChange={(e) => setW(k, Number(e.target.value))} style={{ accentColor: C.green }} />
        </label>
      ))}
      <button onClick={() => set({ weights: { ...DEFAULT_WEIGHTS } })} style={{ ...outlineBtn(44), flex: "none" }}>
        Reset weights
      </button>
      <span style={label}>Streets I don't like</span>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (street.trim()) set({ blockedStreets: [...s.blockedStreets, street.trim()] });
          setStreet("");
        }}
        style={{ display: "flex", gap: 8, flex: "none" }}
      >
        <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="e.g. Camden High Street" aria-label="Street to avoid" style={{ ...inputStyle, flex: 1 }} />
        <button type="submit" style={{ ...primaryBtn(C.green, 48), padding: "0 18px" }}>
          Add
        </button>
      </form>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {s.blockedStreets.map((st) => (
          <button
            key={st}
            onClick={() => set({ blockedStreets: s.blockedStreets.filter((x) => x !== st) })}
            aria-label={`Remove ${st}`}
            style={{ ...chip(true, "green"), height: 36, fontSize: 13, boxShadow: "none" }}
          >
            {st} ✕
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function ContactsSheet({ onClose }: { onClose: () => void }) {
  const { state, update } = useApp();
  const setC = (id: string, patch: Partial<Contact>) => update((s) => ({ ...s, contacts: s.contacts.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  return (
    <Sheet top={80} label="Help contacts" onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Help contacts</span>
        <button onClick={onClose} style={{ height: 44, border: 0, background: "none", color: C.blueDeep, font: `800 15px ${FONT}`, cursor: "pointer" }}>
          Done
        </button>
      </div>
      <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>These people get your alert from Ask for help. Add a phone number to text them directly.</span>
      {state.contacts.map((c) => (
        <div key={c.id} style={{ background: C.paleGreen, borderRadius: 16, padding: 12, display: "flex", flexDirection: "column", gap: 8, flex: "none" }}>
          <div style={{ display: "flex", gap: 8 }}>
            <input value={c.name} onChange={(e) => setC(c.id, { name: e.target.value })} aria-label="Name" style={{ ...inputStyle, flex: 1 }} />
            <input value={c.relation} onChange={(e) => setC(c.id, { relation: e.target.value })} aria-label="Relation" style={{ ...inputStyle, flex: 1 }} />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input value={c.phone} onChange={(e) => setC(c.id, { phone: e.target.value })} placeholder="Phone number" type="tel" aria-label={`${c.name} phone`} style={{ ...inputStyle, flex: 1 }} />
            <button onClick={() => update((s) => ({ ...s, contacts: s.contacts.filter((x) => x.id !== c.id) }))} style={{ ...outlineBtn(48), padding: "0 14px" }}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <button
        onClick={() => update((s) => ({ ...s, contacts: [...s.contacts, { id: `c${Date.now()}`, name: "New contact", relation: "Friend", phone: "", selected: true }] }))}
        style={primaryBtn(C.green, 52)}
      >
        Add contact
      </button>
    </Sheet>
  );
}

function SupportSheet({ onClose }: { onClose: () => void }) {
  const { resetDemo, toast } = useApp();
  return (
    <Sheet top={300} label="Help and support" onClose={onClose}>
      <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Help & support</span>
      <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>
        Movana covers the London Borough of Camden. Data: Camden Open Data, Metropolitan Police, Camden Safe Havens and OpenStreetMap. Your reports, ratings and profile are stored on this device.
      </span>
      <button
        onClick={() => {
          resetDemo();
          toast("Demo data reset");
          onClose();
        }}
        style={outlineBtn(48)}
      >
        Reset demo data
      </button>
    </Sheet>
  );
}
