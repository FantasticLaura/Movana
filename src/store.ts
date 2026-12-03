import { ALL_MODES, type TransportModes } from "@/lib/tfl";
import { useCallback, useEffect, useState } from "react";
import type { CommunityReport, JourneyFeedbackEntry } from "@/types/community";
import type { LngLat, RouteVariant } from "@/types/safestride";
import { BUILT_IN_NEEDS, DEFAULT_SCORING, type Need, type ScoringSettings, type StreetFlags } from "@/lib/movana";

export interface Contact {
  id: string;
  name: string;
  relation: string;
  phone: string;
  selected: boolean;
}

export interface PlacePoint {
  name: string;
  coords: LngLat;
}

export interface SavedRoute {
  id: string;
  from: PlacePoint;
  to: PlacePoint;
  createdAt: number;
  kind: "saved" | "created";
  variants?: RouteVariant[];
  /** Need tags (e.g. Step-free, Well lit) and community group ids this route is shared with */
  tags?: string[];
  groups?: string[];
}

export interface ChatMessage {
  id: string;
  groupId: string;
  channel: "announcements" | "chat";
  text: string;
  at: number;
  /** Set when the message shares one of your routes */
  routeId?: string;
}

export interface FinishedRoute {
  id: string;
  key: string;
  label: string;
  distanceM: number;
  streets: string[];
  rating: number;
  finishedAt: number;
}

export interface Group {
  id: string;
  name: string;
  detail: string;
  members: number;
  online?: number;
  unread?: number;
  joined: boolean;
  notify: boolean;
  color: string;
  tint: string;
  icon: "leaf" | "clock" | "moon" | "stroller" | "walk";
  createdByUser?: boolean;
}

export interface Profile {
  name: string;
  username: string;
  phone: string;
  email: string;
  initials: string;
  photo?: string;
  cover?: string;
}

export type HavenLayer = "open" | "all" | "off";

export interface Layers {
  routeAlerts: boolean;
  safeHavens: HavenLayer;
  policeStations: boolean;
  streetLights: boolean;
  crimeHotspots: boolean;
  phoneSnatches: boolean;
  loudRoads: boolean;
  bikeTheft: boolean;
  steps: boolean;
  tubeRail: boolean;
  busStops: boolean;
  rLift: boolean;
  rClosed: boolean;
  rAccident: boolean;
  rCrime: boolean;
  rLighting: boolean;
  rOther: boolean;
}

/** Quick-action buttons that can be shown on the Navigate screen (chosen in Profile) */
export type NavButton = "report" | "help" | "layers" | "followed" | "share";
export const NAV_BUTTONS: { id: NavButton; label: string; detail: string }[] = [
  { id: "report", label: "Report", detail: "Report an issue on the map" },
  { id: "help", label: "Help", detail: "Ask your contacts for help" },
  { id: "layers", label: "Layers", detail: "Choose what shows on the map" },
  { id: "followed", label: "I feel followed", detail: "Forward-only route to a safe place" },
  { id: "share", label: "Share live location", detail: "Share where you are with your contacts" },
];

/** Emergency safety tracking: opt-in, off by default (Profile › Emergency safety tracking) */
export interface SafetySettings {
  enabled: boolean;
  checkIn: boolean;
  bufferMin: number;
  voice: boolean;
  vibrate: boolean;
  nightMap: "auto" | "on" | "off";
  holdSos: boolean;
}

export interface SafetyCheckIn {
  deadline: number;
  destination: string;
}

export interface AppState {
  version: 1;
  needs: Need[];
  activeNeeds: string[];
  scoring: ScoringSettings;
  contacts: Contact[];
  helpMessage: string;
  reports: CommunityReport[];
  savedRoutes: SavedRoute[];
  finished: FinishedRoute[];
  feedback: JourneyFeedbackEntry[];
  streetFlags: StreetFlags;
  profile: Profile;
  groups: Group[];
  /** Messages you posted in community chats (demo messages come from data/communityDemo) */
  messages: ChatMessage[];
  layers: Layers;
  sharingLive: boolean;
  navButtons: NavButton[];
  safety: SafetySettings;
  safetyCheckIn: SafetyCheckIn | null;
  /** Default transport modes for new trips (Walk, Tube, Overground & Elizabeth line, National Rail, Bus) */
  transportModes: TransportModes;
}

/** Demo defaults taken from the Movana design canvas. Everything is editable in the app. */
export const DEFAULT_STATE: AppState = {
  version: 1,
  needs: [...BUILT_IN_NEEDS, { id: "custom-tires", label: "Tires after 200 m", custom: true }],
  activeNeeds: ["stroller", "broken-leg"],
  scoring: DEFAULT_SCORING,
  contacts: [
    { id: "c1", name: "Ana", relation: "Family", phone: "", selected: true },
    { id: "c2", name: "Marco", relation: "Friend", phone: "", selected: true },
    { id: "c3", name: "Care team", relation: "Added in Settings", phone: "", selected: false },
  ],
  helpMessage: "I need assistance near {place}.",
  reports: [],
  savedRoutes: [],
  finished: [],
  feedback: [],
  streetFlags: {},
  profile: {
    name: "Lucía Morales",
    username: "@lucia.m",
    phone: "+1 (555) 019-2234",
    email: "lucia.m@mail.com",
    initials: "LM",
  },
  groups: [
    { id: "g1", name: "Riverside Walkers", detail: "", members: 214, online: 6, unread: 3, joined: true, notify: true, color: "#1E6B4A", tint: "#E9F3EC", icon: "leaf" },
    { id: "g2", name: "Step-Free Commuters", detail: "", members: 89, joined: true, notify: true, color: "#1F6A8A", tint: "#E7F1F6", icon: "clock" },
    { id: "g3", name: "Night Safety Watch", detail: "Lit, monitored routes for after dark", members: 1200, joined: false, notify: false, color: "#1E4D3A", tint: "#EDEAF7", icon: "moon" },
    { id: "g4", name: "Stroller Parents Club", detail: "Ramp routes, nap-friendly stops", members: 540, joined: false, notify: false, color: "#F2B84B", tint: "#FCF1DC", icon: "stroller" },
    { id: "g5", name: "Low-Vision Navigators", detail: "Audio cues, tactile paving reports", members: 312, joined: false, notify: false, color: "#C4573A", tint: "#FBE9E3", icon: "walk" },
  ],
  messages: [],
  layers: {
    routeAlerts: true,
    safeHavens: "open",
    policeStations: false,
    tubeRail: true,
    busStops: false,
    streetLights: false,
    crimeHotspots: false,
    phoneSnatches: false,
    loudRoads: false,
    bikeTheft: false,
    steps: false,
    rLift: true,
    rClosed: true,
    rAccident: true,
    rCrime: true,
    rLighting: true,
    rOther: true,
  },
  sharingLive: false,
  navButtons: ["report", "help", "layers", "followed", "share"],
  safety: { enabled: false, checkIn: true, bufferMin: 10, voice: true, vibrate: true, nightMap: "auto", holdSos: true },
  safetyCheckIn: null,
  transportModes: { ...ALL_MODES },
};

const KEY = "movana-state-v1";

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return {
      ...DEFAULT_STATE,
      ...parsed,
      scoring: { ...DEFAULT_STATE.scoring, ...parsed.scoring, weights: { ...DEFAULT_STATE.scoring.weights, ...parsed.scoring?.weights } },
      layers: { ...DEFAULT_STATE.layers, ...parsed.layers },
      profile: { ...DEFAULT_STATE.profile, ...parsed.profile },
      safety: { ...DEFAULT_STATE.safety, ...parsed.safety },
      transportModes: { ...DEFAULT_STATE.transportModes, ...parsed.transportModes },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export function useAppState() {
  const [state, setState] = useState<AppState>(load);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // Storage full or blocked (private mode): keep working in memory
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...state, reports: state.reports.map((r) => ({ ...r, photoDataUrl: undefined })) }));
      } catch {
        /* ignore */
      }
    }
  }, [state]);
  const update = useCallback((fn: (s: AppState) => AppState) => setState((s) => fn(s)), []);
  const reset = useCallback(() => setState(DEFAULT_STATE), []);
  return { state, update, reset };
}

export type Update = (fn: (s: AppState) => AppState) => void;
