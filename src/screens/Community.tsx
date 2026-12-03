import { useState } from "react";
import { useApp } from "@/App";
import type { Group } from "@/store";
import { C, FONT, Sheet, inputStyle, primaryBtn } from "@/ui";
import GroupScreen from "@/screens/Group";

const GROUP_ICON: Record<Group["icon"], string> = {
  leaf: '<path d="M5 19C5 10 10 5 19 5c0 9-5 14-14 14z"/><path d="M5 19L19 5"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 4v8l6 3"/>',
  moon: '<path d="M20 14.5A8 8 0 1110 4a6.5 6.5 0 0010 10.5z"/>',
  stroller: '<circle cx="8" cy="19" r="2"/><circle cx="17" cy="19" r="2"/><path d="M8 17V9l9 1-2 7M8 9h6"/>',
  walk: '<circle cx="13" cy="5" r="2"/><path d="M10 22l2-7-3-2 1-5 4 1 3 4-2 1M8 15l-3 3"/>',
};

const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));
const shadow = "0 2px 10px rgba(24,48,42,.1)";

export function GIcon({ g }: { g: Group }) {
  return (
    <span style={{ flex: "none", width: 48, height: 48, borderRadius: 24, background: g.color, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        stroke="#fff"
        strokeWidth="2.2"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: GROUP_ICON[g.icon] }}
      />
    </span>
  );
}

export default function CommunityScreen() {
  const app = useApp();
  const { state, update } = app;
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = state.groups.filter((g) => g.joined);
  const discover = state.groups.filter((g) => !g.joined && (!q.trim() || `${g.name} ${g.detail}`.toLowerCase().includes(q.trim().toLowerCase())));
  const setG = (id: string, patch: Partial<Group>) => update((s) => ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));
  const myReports = state.reports.filter((r) => r.submittedByUser).length;

  return (
    <>
      <div style={{ position: "absolute", inset: 0, bottom: 76, overflowY: "auto", background: C.cream }}>
        <svg viewBox="0 0 394 180" width="100%" height="180" preserveAspectRatio="xMidYMid slice" style={{ display: "block" }} aria-hidden="true">
          <defs>
            <filter id="bl">
              <feGaussianBlur stdDeviation="9" />
            </filter>
          </defs>
          <rect width="394" height="180" fill="#EAF2EC" />
          <g filter="url(#bl)">
            <circle cx="60" cy="40" r="55" fill="#1F6A8A" opacity="0.5" />
            <circle cx="150" cy="30" r="60" fill="#2E8B6F" opacity="0.45" />
            <circle cx="260" cy="50" r="65" fill="#F2B84B" opacity="0.4" />
            <circle cx="340" cy="100" r="55" fill="#7FB18F" opacity="0.5" />
            <circle cx="100" cy="140" r="70" fill="#1E6B4A" opacity="0.35" />
            <circle cx="230" cy="150" r="60" fill="#1F6A8A" opacity="0.3" />
          </g>
          <g stroke="#1E4D3A" strokeWidth="5" strokeLinecap="round">
            <path d="M197 180V95" />
            <path d="M197 120l-24-18M197 110l26-20M197 135l-30-4M197 95l30 2" />
          </g>
          <g fill="#1E6B4A" opacity="0.9">
            <ellipse cx="197" cy="60" rx="55" ry="34" />
            <ellipse cx="150" cy="78" rx="30" ry="20" />
            <ellipse cx="250" cy="78" rx="30" ry="20" />
            <ellipse cx="197" cy="38" rx="34" ry="22" />
          </g>
          <g fill="#F2B84B" opacity="0.8">
            <circle cx="175" cy="55" r="4" />
            <circle cx="215" cy="45" r="4" />
            <circle cx="195" cy="75" r="4" />
          </g>
          {[
            [120, 160, "#C4573A"],
            [145, 166, "#F2B84B"],
            [170, 160, "#1F6A8A"],
            [225, 160, "#6B4FA0"],
            [250, 166, "#1E6B4A"],
            [275, 160, "#1E4D3A"],
          ].map(([x, y, c]) => (
            <g key={`${x}`} transform={`translate(${x} ${y})`}>
              <circle cx="0" cy="-20" r="7" fill={c as string} />
              <path d="M-9 10C-9 -2 9 -2 9 10z" fill={c as string} />
            </g>
          ))}
        </svg>
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px 0", marginTop: -56 }}>
          <button aria-label="Home" onClick={() => app.go("navigate")} style={roundWhite}>
            <svg viewBox="0 0 24 24" width="19" height="19" stroke="#1E4D3A" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 11l8-7 8 7" />
              <path d="M6 10v9h12v-9" />
            </svg>
          </button>
          <span style={{ fontSize: 18, fontWeight: 800, color: "#fff", textShadow: "0 1px 4px rgba(0,0,0,.25)" }}>Movana</span>
          <button aria-label="Profile" onClick={() => app.go("profile")} style={{ ...roundWhite, font: `800 15px ${FONT}`, color: C.forest, overflow: "hidden", padding: 0 }}>
            {state.profile.photo ? <img src={state.profile.photo} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : state.profile.initials}
          </button>
        </div>
        <div style={{ padding: "18px 20px 4px", display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 32, fontWeight: 800, color: C.ink }}>Community</span>
          <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>Grow it together, one route and report at a time</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22, padding: "16px 20px 24px" }}>
          <div style={{ background: "linear-gradient(135deg,#1E4D3A,#1E6B4A 60%,#2E8B6F)", borderRadius: 20, padding: 18, display: "flex", alignItems: "center", gap: 14, boxShadow: shadow }}>
            <svg viewBox="0 0 24 24" width="30" height="30" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 19C5 10 10 5 19 5c0 9-5 14-14 14z" />
              <path d="M5 19L19 5" />
            </svg>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: "#fff" }}>
                {myReports} report{myReports === 1 ? "" : "s"} shared by you
              </span>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#E6EFE8" }}>Every report and journey rating improves routes for everyone in Camden</span>
            </div>
          </div>

          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 2px" }}>
              <span style={{ fontSize: 18, fontWeight: 800, color: C.ink }}>My groups</span>
              <button
                aria-label="Create group"
                onClick={() => setCreating(true)}
                style={{ width: 44, height: 44, borderRadius: 22, border: 0, background: C.green, color: "#fff", font: `800 18px ${FONT}`, cursor: "pointer" }}
              >
                +
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
              {mine.length === 0 && <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>Join a group below or create your own.</span>}
              {mine.map((g) => (
                <div
                  key={g.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${g.name}`}
                  onClick={() => setOpenId(g.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpenId(g.id))}
                  style={{ position: "relative", display: "flex", alignItems: "center", gap: 12, background: g.tint, borderRadius: 18, padding: "12px 12px 12px 14px", boxShadow: shadow, cursor: "pointer" }}
                >
                  <GIcon g={g} />
                  <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
                    <span style={{ fontSize: 15, fontWeight: 800, color: C.ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.name}</span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>
                      {fmt(g.members)} members{g.online ? ` · ${g.online} online` : ""}
                    </span>
                  </div>
                  {g.notify && g.unread ? (
                    <span
                      style={{
                        position: "absolute",
                        top: -4,
                        right: 30,
                        minWidth: 18,
                        height: 18,
                        borderRadius: 9,
                        background: C.terracotta,
                        color: "#fff",
                        font: `800 11px ${FONT}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: "0 4px",
                      }}
                    >
                      {g.unread}
                    </span>
                  ) : null}
                  <button
                    aria-label={g.notify ? `Mute ${g.name}` : `Turn on notifications for ${g.name}`}
                    aria-pressed={g.notify}
                    onClick={(e) => {
                      e.stopPropagation();
                      setG(g.id, { notify: !g.notify });
                    }}
                    style={{ flex: "none", width: 44, height: 44, borderRadius: 22, border: 0, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill={g.notify ? C.green : "none"} stroke={g.notify ? "none" : C.muted} strokeWidth="2" aria-hidden="true">
                      <path d="M12 22a2.2 2.2 0 002.2-2.2h-4.4A2.2 2.2 0 0012 22zM18 16v-5a6 6 0 10-12 0v5l-2 2v1h16v-1z" />
                    </svg>
                  </button>
                  <button
                    aria-label={`Leave ${g.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setG(g.id, { joined: false, members: Math.max(0, g.members - 1) });
                      app.toast(`Left ${g.name}`);
                    }}
                    style={{ flex: "none", height: 32, padding: "0 10px", borderRadius: 16, border: `1.5px solid ${C.chipLine}`, background: "#fff", font: `800 12px ${FONT}`, color: C.muted, cursor: "pointer" }}
                  >
                    Leave
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <span style={{ fontSize: 18, fontWeight: 800, color: C.ink }}>Discover</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10, background: "#fff", borderRadius: 24, padding: "0 16px", height: 52, boxShadow: shadow }}>
              <svg viewBox="0 0 24 24" width="18" height="18" stroke={C.muted} strokeWidth="2.2" fill="none" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M21 21l-4-4" />
              </svg>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search communities"
                aria-label="Search communities"
                style={{ flex: 1, border: 0, outline: "none", font: `600 15px ${FONT}`, background: "transparent", color: C.ink }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {discover.length === 0 && <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>No communities found.</span>}
              {discover.map((g) => (
                <div
                  key={g.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Preview ${g.name}`}
                  onClick={() => setOpenId(g.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpenId(g.id))}
                  style={{ display: "flex", alignItems: "flex-start", gap: 14, background: g.tint, borderRadius: 18, padding: 14, boxShadow: shadow, cursor: "pointer" }}
                >
                  <GIcon g={g} />
                  <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <span style={{ fontSize: 15, fontWeight: 800, color: C.ink }}>{g.name}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: C.green }}>{fmt(g.members)} members</span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>{g.detail}</span>
                  </div>
                  <button
                    aria-label={`Join ${g.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setG(g.id, { joined: true, notify: true, members: g.members + 1 });
                      app.toast(`Joined ${g.name}`);
                    }}
                    style={{
                      flex: "none",
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      border: `2px solid ${C.green}`,
                      background: "#fff",
                      color: C.green,
                      font: `800 18px ${FONT}`,
                      lineHeight: 1,
                      cursor: "pointer",
                    }}
                  >
                    +
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      {creating && <CreateGroupSheet onClose={() => setCreating(false)} />}
      {openId && <GroupScreen groupId={openId} onBack={() => setOpenId(null)} />}
    </>
  );
}

const roundWhite: React.CSSProperties = {
  width: 44,
  height: 44,
  borderRadius: 22,
  border: 0,
  background: "#fff",
  boxShadow: shadow,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
};

function CreateGroupSheet({ onClose }: { onClose: () => void }) {
  const { update, toast } = useApp();
  const [name, setName] = useState("");
  const [detail, setDetail] = useState("");
  const icons: Group["icon"][] = ["leaf", "clock", "moon", "stroller", "walk"];
  const [icon, setIcon] = useState<Group["icon"]>("leaf");
  const palette: Record<Group["icon"], [string, string]> = {
    leaf: ["#1E6B4A", "#E9F3EC"],
    clock: ["#1F6A8A", "#E7F1F6"],
    moon: ["#1E4D3A", "#EDEAF7"],
    stroller: ["#F2B84B", "#FCF1DC"],
    walk: ["#C4573A", "#FBE9E3"],
  };
  const create = () => {
    if (!name.trim()) return;
    const [color, tint] = palette[icon];
    update((s) => ({
      ...s,
      groups: [{ id: `g${Date.now()}`, name: name.trim(), detail: detail.trim(), members: 1, joined: true, notify: true, color, tint, icon, createdByUser: true }, ...s.groups],
    }));
    toast(`Created ${name.trim()}`);
    onClose();
  };
  return (
    <Sheet top={200} label="Create group" onClose={onClose}>
      <span style={{ fontSize: 24, fontWeight: 800, color: C.forest }}>Create a group</span>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group name" aria-label="Group name" style={inputStyle} />
      <input value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="What is it about?" aria-label="Description" style={inputStyle} />
      <div style={{ display: "flex", gap: 10 }}>
        {icons.map((i) => (
          <button
            key={i}
            aria-label={i}
            aria-pressed={icon === i}
            onClick={() => setIcon(i)}
            style={{ border: icon === i ? `3px solid ${C.ink}` : "3px solid transparent", borderRadius: 30, padding: 0, background: "none", cursor: "pointer" }}
          >
            <GIcon g={{ icon: i, color: palette[i][0] } as Group} />
          </button>
        ))}
      </div>
      <button onClick={create} style={primaryBtn(C.green, 52)}>
        Create group
      </button>
    </Sheet>
  );
}
