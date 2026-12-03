import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/App";
import { COMMUNITY_DEMO, NEED_TAGS, type DemoMember } from "@/data/communityDemo";
import { formatDistance } from "@/lib/movana";
import { routeChoiceFor } from "@/lib/pick";
import type { Group, PlacePoint } from "@/store";
import { C, FONT, Sheet, primaryBtn } from "@/ui";
import { GIcon } from "@/screens/Community";

type Tab = "announcements" | "chat" | "routes" | "members" | "info";

interface Msg {
  id: string;
  author: DemoMember | "me";
  text: string;
  at: number;
  routeId?: string;
}

const ME_COLOR = C.green;

function timeLabel(at: number, now: number): string {
  const d = new Date(at);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (at >= today.getTime()) return hm;
  if (at >= today.getTime() - 86400_000) return `Yesterday ${hm}`;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export default function GroupScreen({ groupId, onBack }: { groupId: string; onBack: () => void }) {
  const app = useApp();
  const { state, update, now } = app;
  const g = state.groups.find((x) => x.id === groupId);
  const demo = COMMUNITY_DEMO[groupId];
  const [tab, setTab] = useState<Tab>("chat");
  const [sharing, setSharing] = useState(false);
  const setG = (patch: Partial<Group>) => update((s) => ({ ...s, groups: s.groups.map((x) => (x.id === groupId ? { ...x, ...patch } : x)) }));

  // Opening the group clears its unread badge
  useEffect(() => {
    if (g?.joined && g.unread) setG({ unread: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  if (!g) return null;
  const isPresident = Boolean(g.createdByUser);
  const members = demo?.members ?? [];
  const president = members.find((mm) => mm.president);
  const description = demo?.description ?? g.detail ?? "";
  const nowMs = now.getTime();

  const messages = (channel: "announcements" | "chat"): Msg[] => {
    const demoPosts = (channel === "announcements" ? demo?.announcements : demo?.chat) ?? [];
    const base: Msg[] = demoPosts.map((p, i) => ({ id: `d${channel}${i}`, author: members.find((mm) => mm.id === p.author)!, text: p.text, at: nowMs - p.minsAgo * 60_000 }));
    const mine: Msg[] = state.messages.filter((x) => x.groupId === groupId && x.channel === channel).map((x) => ({ id: x.id, author: "me", text: x.text, at: x.at, routeId: x.routeId }));
    return [...base, ...mine].sort((a, b) => a.at - b.at);
  };

  const post = (channel: "announcements" | "chat", text: string, routeId?: string) => {
    if (!text.trim()) return;
    update((s) => ({ ...s, messages: [...s.messages, { id: `msg${Date.now()}`, groupId, channel, text: text.trim(), at: Date.now(), routeId }] }));
  };

  const tabs: [Tab, string][] = [
    ["announcements", "Announcements"],
    ["chat", "Chat"],
    ["routes", "Routes"],
    ["members", "Members"],
    ["info", "Info"],
  ];

  return (
    <div style={{ position: "absolute", inset: 0, bottom: 76, zIndex: 40, background: C.cream, display: "flex", flexDirection: "column" }}>
      <header style={{ background: C.forest, color: "#fff", padding: "14px 12px 0", flex: "none" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button aria-label="Back to communities" onClick={onBack} style={{ width: 40, height: 44, border: 0, background: "none", color: "#fff", font: `800 26px ${FONT}`, cursor: "pointer" }}>
            ‹
          </button>
          <span style={{ transform: "scale(.85)", margin: -4 }}>
            <GIcon g={g} />
          </span>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 17, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.name}</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#CFE3D3" }}>
              {g.members.toLocaleString("en-GB")} members{g.online ? ` · ${g.online} online` : ""}
            </span>
          </div>
          {g.joined && (
            <button
              aria-label={g.notify ? "Mute notifications" : "Turn on notifications"}
              aria-pressed={g.notify}
              onClick={() => setG({ notify: !g.notify })}
              style={{ width: 44, height: 44, borderRadius: 22, border: 0, background: "rgba(255,255,255,.14)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill={g.notify ? "#fff" : "none"} stroke="#fff" strokeWidth="2" aria-hidden="true">
                <path d="M12 22a2.2 2.2 0 002.2-2.2h-4.4A2.2 2.2 0 0012 22zM18 16v-5a6 6 0 10-12 0v5l-2 2v1h16v-1z" />
                {!g.notify && <path d="M3 3l18 18" />}
              </svg>
            </button>
          )}
        </div>
        <nav role="tablist" style={{ display: "flex", overflowX: "auto", gap: 2, marginTop: 8, scrollbarWidth: "none" }}>
          {tabs.map(([id, l]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              style={{
                flex: "none",
                height: 42,
                padding: "0 8px",
                border: 0,
                borderBottom: `3px solid ${tab === id ? C.amber : "transparent"}`,
                background: "none",
                color: tab === id ? "#fff" : "#B9D3C4",
                font: `800 12.5px ${FONT}`,
                cursor: "pointer",
              }}
            >
              {l}
            </button>
          ))}
        </nav>
      </header>

      {demo && (tab === "chat" || tab === "announcements") && (
        <div style={{ flex: "none", textAlign: "center", padding: "6px 12px", font: `700 11px ${FONT}`, color: C.muted, background: "#FCF1DC" }}>Demo community · sample members and messages</div>
      )}

      {(tab === "chat" || tab === "announcements") && (
        <ChatView
          key={tab}
          channel={tab}
          msgs={messages(tab)}
          nowMs={nowMs}
          joined={g.joined}
          canPost={tab === "chat" ? g.joined : g.joined && isPresident}
          lockedText={tab === "announcements" ? `Only the president${president ? `, ${president.name},` : ""} can post announcements` : ""}
          onSend={(t) => post(tab, t)}
          onJoin={() => {
            setG({ joined: true, notify: true, members: g.members + 1 });
            app.toast(`Joined ${g.name}`);
          }}
          onOpenRoute={(id) => {
            const r = state.savedRoutes.find((x) => x.id === id);
            if (r) {
              app.setTrip(r.from, r.to, r.variants);
              app.go("navigate");
            }
          }}
        />
      )}
      {tab === "routes" && <RoutesTab groupId={groupId} joined={g.joined} onShare={() => setSharing(true)} />}
      {tab === "members" && (
        <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: C.muted, padding: "0 4px 6px" }}>{g.members.toLocaleString("en-GB")} members</span>
          {g.joined && <MemberRow name={`${state.profile.name} (you)`} initials={state.profile.initials} color={ME_COLOR} role={isPresident ? "President" : "Member"} />}
          {members.map((mm) => (
            <MemberRow key={mm.id} name={mm.name} initials={mm.initials} color={mm.color} role={mm.president ? "President" : "Member"} />
          ))}
          {demo && <span style={{ fontSize: 12, fontWeight: 600, color: C.muted, padding: "8px 4px" }}>Sample members shown in this demo community.</span>}
        </div>
      )}
      {tab === "info" && (
        <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ background: "#fff", borderRadius: 18, padding: 16, display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>About</span>
            <span style={{ fontSize: 14, fontWeight: 600, color: C.ink }}>{description || "No description yet."}</span>
            {president && <span style={{ fontSize: 13, fontWeight: 700, color: C.muted }}>President: {president.name}</span>}
            {isPresident && <span style={{ fontSize: 13, fontWeight: 700, color: C.muted }}>You created this group, so you're its president.</span>}
            {demo && <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>Demo community · sample members and messages</span>}
          </div>
          {g.joined ? (
            <>
              <label style={{ background: "#fff", borderRadius: 18, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
                <span style={{ fontSize: 14, fontWeight: 800, color: C.ink }}>Notifications</span>
                <input type="checkbox" checked={g.notify} onChange={(e) => setG({ notify: e.target.checked })} style={{ width: 22, height: 22, accentColor: C.green }} />
              </label>
              <button
                onClick={() => {
                  setG({ joined: false, members: Math.max(0, g.members - 1) });
                  app.toast(`Left ${g.name}`);
                  onBack();
                }}
                style={{ height: 48, borderRadius: 24, border: `2px solid ${C.terracotta}`, background: "#fff", color: C.terracotta, font: `800 15px ${FONT}`, cursor: "pointer" }}
              >
                Leave group
              </button>
            </>
          ) : (
            <button onClick={() => setG({ joined: true, notify: true, members: g.members + 1 })} style={primaryBtn(C.green, 52)}>
              Join group
            </button>
          )}
        </div>
      )}
      {sharing && (
        <ShareRouteSheet
          groupId={groupId}
          onClose={() => setSharing(false)}
          onShared={(id, label) => {
            post("chat", `Shared a route: ${label}`, id);
            setSharing(false);
            app.toast("Route shared with the group");
          }}
        />
      )}
    </div>
  );
}

function Avatar({ initials, color, size = 34 }: { initials: string; color: string; size?: number }) {
  return (
    <span style={{ flex: "none", width: size, height: size, borderRadius: size / 2, background: color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", font: `800 ${Math.round(size * 0.38)}px ${FONT}` }}>
      {initials}
    </span>
  );
}

function MemberRow({ name, initials, color, role }: { name: string; initials: string; color: string; role: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, background: "#fff", borderRadius: 16, padding: "10px 12px" }}>
      <Avatar initials={initials} color={color} size={40} />
      <span style={{ flex: 1, fontSize: 15, fontWeight: 800, color: C.ink }}>{name}</span>
      <span style={{ fontSize: 11, fontWeight: 800, color: role === "President" ? C.forest : C.muted, background: role === "President" ? "#FCF1DC" : C.land, borderRadius: 10, padding: "3px 8px" }}>{role}</span>
    </div>
  );
}

function ChatView({
  channel,
  msgs,
  nowMs,
  joined,
  canPost,
  lockedText,
  onSend,
  onJoin,
  onOpenRoute,
}: {
  channel: "announcements" | "chat";
  msgs: Msg[];
  nowMs: number;
  joined: boolean;
  canPost: boolean;
  lockedText: string;
  onSend: (t: string) => void;
  onJoin: () => void;
  onOpenRoute: (id: string) => void;
}) {
  const { state } = useApp();
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [msgs.length]);
  return (
    <>
      <div style={{ flex: 1, overflowY: "auto", padding: "12px 12px 8px", display: "flex", flexDirection: "column", gap: 8, background: "#EFEADF" }}>
        {msgs.length === 0 && (
          <span style={{ alignSelf: "center", marginTop: 24, background: "#fff", borderRadius: 12, padding: "8px 14px", font: `700 13px ${FONT}`, color: C.muted }}>
            {channel === "announcements" ? "No announcements yet" : "No messages yet. Say hello!"}
          </span>
        )}
        {msgs.map((msg) => {
          const me = msg.author === "me";
          const a = me ? null : (msg.author as DemoMember);
          const announce = channel === "announcements";
          return (
            <div key={msg.id} style={{ display: "flex", gap: 8, alignItems: "flex-end", justifyContent: me ? "flex-end" : "flex-start" }}>
              {!me && a && <Avatar initials={a.initials} color={a.color} size={30} />}
              <div
                style={{
                  maxWidth: announce ? "86%" : "76%",
                  background: me ? "#D7EEDC" : "#fff",
                  borderRadius: me ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
                  padding: "8px 12px 6px",
                  boxShadow: "0 1px 1px rgba(24,48,42,.08)",
                  borderLeft: announce && !me ? `4px solid ${C.amber}` : undefined,
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 6, font: `800 12px ${FONT}`, color: me ? C.green : (a?.color ?? C.green) }}>
                  {me ? `${state.profile.name} (you)` : a?.name}
                  {(a?.president || (me && announce)) && <span style={{ background: "#FCF1DC", color: "#8A5B0F", borderRadius: 8, padding: "1px 6px", fontSize: 10 }}>President</span>}
                </span>
                <span style={{ font: `600 14px ${FONT}`, color: C.ink, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{msg.text}</span>
                {msg.routeId && (
                  <button onClick={() => onOpenRoute(msg.routeId!)} style={{ alignSelf: "flex-start", marginTop: 4, border: 0, background: C.green, color: "#fff", borderRadius: 12, padding: "6px 10px", font: `800 12px ${FONT}`, cursor: "pointer" }}>
                    Open route on map ›
                  </button>
                )}
                <span style={{ alignSelf: "flex-end", font: `600 10px ${FONT}`, color: C.muted }}>{timeLabel(msg.at, nowMs)}</span>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <div style={{ flex: "none", padding: "8px 10px", background: "#F6F2EA", borderTop: `1px solid ${C.line}` }}>
        {!joined ? (
          <button onClick={onJoin} style={{ ...primaryBtn(C.green, 48), width: "100%" }}>
            Join group to take part
          </button>
        ) : canPost ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSend(text);
              setText("");
            }}
            style={{ display: "flex", gap: 8 }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={channel === "announcements" ? "Post an announcement" : "Message"}
              aria-label={channel === "announcements" ? "Announcement" : "Message"}
              style={{ flex: 1, minWidth: 0, height: 46, border: `1px solid ${C.line}`, borderRadius: 23, padding: "0 16px", font: `600 15px ${FONT}`, background: "#fff", color: C.ink, outline: "none" }}
            />
            <button type="submit" aria-label="Send" style={{ width: 46, height: 46, borderRadius: 23, border: 0, background: C.green, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flex: "none" }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="#fff" aria-hidden="true">
                <path d="M3 20l18-8L3 4v6l12 2-12 2z" />
              </svg>
            </button>
          </form>
        ) : (
          <div style={{ textAlign: "center", padding: "10px 8px", font: `700 13px ${FONT}`, color: C.muted }}>🔒 {lockedText}</div>
        )}
      </div>
    </>
  );
}

interface GroupRouteItem {
  id: string;
  author: string;
  authorColor: string;
  initials: string;
  from: PlacePoint;
  to: PlacePoint;
  tags: string[];
  note?: string;
  variants?: import("@/types/safestride").RouteVariant[];
}

function RoutesTab({ groupId, joined, onShare }: { groupId: string; joined: boolean; onShare: () => void }) {
  const app = useApp();
  const { state } = app;
  const demo = COMMUNITY_DEMO[groupId];
  const [tag, setTag] = useState<string | null>(null);

  const items: GroupRouteItem[] = useMemo(() => {
    const mine: GroupRouteItem[] = state.savedRoutes
      .filter((r) => r.groups?.includes(groupId))
      .map((r) => ({ id: r.id, author: `${state.profile.name} (you)`, authorColor: ME_COLOR, initials: state.profile.initials, from: r.from, to: r.to, tags: r.tags ?? [], variants: r.variants }));
    const theirs: GroupRouteItem[] = (demo?.routes ?? []).map((r) => {
      const a = demo!.members.find((mm) => mm.id === r.author)!;
      return { id: r.id, author: a.name, authorColor: a.color, initials: a.initials, from: r.from, to: r.to, tags: r.tags, note: r.note };
    });
    return [...mine, ...theirs];
  }, [state.savedRoutes, state.profile, groupId, demo]);

  const scored = useMemo(
    () => items.map((it) => ({ it, ch: routeChoiceFor(app, it.from.coords, it.to.coords, it.variants) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, app.data, app.graph, app.planCtx, app.prefs, app.flags],
  );
  const allTags = Array.from(new Set(items.flatMap((i) => i.tags)));
  const shown = scored.filter(({ it }) => !tag || it.tags.includes(tag));

  return (
    <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      {joined && (
        <button onClick={onShare} style={{ ...primaryBtn(C.blue, 48), width: "100%" }}>
          + Share a route with this group
        </button>
      )}
      {allTags.length > 0 && (
        <div style={{ display: "flex", gap: 6, overflowX: "auto", flex: "none", paddingBottom: 2 }}>
          {[null, ...allTags].map((t) => (
            <button
              key={t ?? "all"}
              aria-pressed={tag === t}
              onClick={() => setTag(t)}
              style={{ flex: "none", height: 34, padding: "0 12px", borderRadius: 17, border: `1.5px solid ${tag === t ? C.green : C.chipLine}`, background: tag === t ? C.green : "#fff", color: tag === t ? "#fff" : C.forest, font: `800 12px ${FONT}`, cursor: "pointer" }}
            >
              {t ?? "All"}
            </button>
          ))}
        </div>
      )}
      {!app.data && <span style={{ fontWeight: 700, color: C.muted }}>Loading Camden data…</span>}
      {shown.length === 0 && <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>No routes tagged to this group yet.</span>}
      {shown.map(({ it, ch }) => {
        const pick = ch?.pick;
        const steps = pick?.route.meta ? pick.route.meta.stepsM > 0 : pick?.hasSteps;
        return (
          <button
            key={it.id}
            onClick={() => {
              app.setTrip(it.from, it.to, it.variants);
              app.go("navigate");
            }}
            style={{ textAlign: "left", background: "#fff", border: 0, borderRadius: 18, padding: 14, display: "flex", flexDirection: "column", gap: 6, cursor: "pointer", font: `600 14px ${FONT}`, color: C.ink, flex: "none" }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Avatar initials={it.initials} color={it.authorColor} size={26} />
              <span style={{ fontSize: 12, fontWeight: 800, color: C.muted }}>
                {it.author}
                {it.note ? ` · ${it.note}` : ""}
              </span>
            </span>
            <span style={{ fontSize: 16, fontWeight: 800 }}>
              {it.from.name} → {it.to.name}
            </span>
            {pick ? (
              <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>
                Safest for you: {pick.analysis.durationMin} min · {formatDistance(pick.route.distanceM)} · {pick.analysis.wellLitPct}% well lit · {steps ? "has steps" : "no steps"}
              </span>
            ) : (
              <span style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>{app.data ? "Route unavailable" : "Calculating…"}</span>
            )}
            {it.tags.length > 0 && (
              <span style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {it.tags.map((t) => (
                  <span key={t} style={{ background: C.paleGreen, color: C.green, borderRadius: 10, padding: "2px 8px", font: `800 11px ${FONT}` }}>
                    {t}
                  </span>
                ))}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* Pick one of your saved / created routes and tag it to this group */
function ShareRouteSheet({ groupId, onClose, onShared }: { groupId: string; onClose: () => void; onShared: (routeId: string, label: string) => void }) {
  const app = useApp();
  const { state, update } = app;
  const [routeId, setRouteId] = useState<string | null>(state.savedRoutes[0]?.id ?? null);
  const sel = state.savedRoutes.find((r) => r.id === routeId);
  const [tags, setTags] = useState<string[]>(sel?.tags ?? []);
  useEffect(() => {
    setTags(sel?.tags ?? []);
  }, [routeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const share = () => {
    if (!sel) return;
    update((s) => ({
      ...s,
      savedRoutes: s.savedRoutes.map((r) => (r.id === sel.id ? { ...r, tags, groups: Array.from(new Set([...(r.groups ?? []), groupId])) } : r)),
    }));
    onShared(sel.id, `${sel.from.name} → ${sel.to.name}`);
  };
  return (
    <Sheet top={110} label="Share a route" onClose={onClose}>
      <span style={{ fontSize: 22, fontWeight: 800, color: C.forest }}>Share a route</span>
      {state.savedRoutes.length === 0 ? (
        <>
          <span style={{ fontSize: 14, fontWeight: 600, color: C.muted }}>Save a route on Navigate or create one in Routes first, then share it here.</span>
          <button
            onClick={() => {
              onClose();
              app.go("routes");
            }}
            style={primaryBtn(C.blue, 48)}
          >
            Go to Routes
          </button>
        </>
      ) : (
        <>
          <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>Your routes</span>
          {state.savedRoutes.map((r) => (
            <button
              key={r.id}
              aria-pressed={r.id === routeId}
              onClick={() => setRouteId(r.id)}
              style={{
                textAlign: "left",
                flex: "none",
                minHeight: 48,
                borderRadius: 14,
                border: `2px solid ${r.id === routeId ? C.green : C.chipLine}`,
                background: r.id === routeId ? C.paleGreen : "#fff",
                padding: "8px 14px",
                font: `800 14px ${FONT}`,
                color: C.ink,
                cursor: "pointer",
              }}
            >
              {r.from.name} → {r.to.name}
              <span style={{ display: "block", fontSize: 11, fontWeight: 700, color: C.muted }}>
                {r.kind === "created" ? "Created by you" : "Saved"}
                {r.groups?.includes(groupId) ? " · already shared here" : ""}
              </span>
            </button>
          ))}
          <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>Tags</span>
          <TagPicker value={tags} onChange={setTags} />
          <button onClick={share} disabled={!sel} style={primaryBtn(C.green, 52)}>
            Share with group
          </button>
        </>
      )}
    </Sheet>
  );
}

export function TagPicker({ value, onChange }: { value: string[]; onChange: (t: string[]) => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, flex: "none" }}>
      {NEED_TAGS.map((t) => {
        const on = value.includes(t);
        return (
          <button
            key={t}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== t) : [...value, t])}
            style={{ height: 36, padding: "0 12px", borderRadius: 18, border: `1.5px solid ${on ? C.green : C.chipLine}`, background: on ? C.green : "#fff", color: on ? "#fff" : C.forest, font: `800 12px ${FONT}`, cursor: "pointer" }}
          >
            {t}
          </button>
        );
      })}
    </div>
  );
}
