import type { PreferenceWeights, TravelMode } from "@/types/community";

export type LngLat = [number, number];

export interface StreetLightProps {
  street: string;
  w: number;
  ward: string;
}

export interface CrimeHotspotProps {
  count: number;
  top: string;
  theft_person: number;
  robbery: number;
  violence: number;
  street: string;
}

export interface BikeTheftProps {
  count: number;
  top: string;
}

export interface RoadNoiseProps {
  db: number;
}

export interface StepProps {
  name: string;
  highway: string;
}

export interface SafeHavenProps {
  id: string;
  name: string;
  address: string;
  ward: string;
  opening_hours: string | null;
  contact_number: string | null;
  wheelchair_access: string | null;
}

export interface PoliceStationProps {
  id: string;
  name: string;
  address: string;
  opening_hours: string | null;
}

export interface PointFeature<P> {
  type: "Feature";
  geometry: { type: "Point"; coordinates: LngLat };
  properties: P;
}

export interface PointCollection<P> {
  type: "FeatureCollection";
  features: PointFeature<P>[];
}

export interface CamdenDatasets {
  streetLights: PointCollection<StreetLightProps>;
  crimeHotspots: PointCollection<CrimeHotspotProps>;
  bikeTheft: PointCollection<BikeTheftProps>;
  roadNoise: PointCollection<RoadNoiseProps>;
  steps: PointCollection<StepProps>;
  safeHavens: PointCollection<SafeHavenProps>;
  policeStations: PointCollection<PoliceStationProps>;
}

export interface Place {
  id: string;
  name: string;
  shortName: string;
  coords: LngLat;
}

export interface RouteStep {
  name: string;
  distanceM: number;
  instruction: string;
  location: LngLat;
}

/** Facts from the OSM path network a route actually uses (Movana router). */
export interface RouteMeta {
  kind?: "fastest" | "safest" | "both";
  stepsPoints: LngLat[];
  stepsM: number;
  narrowM: number;
  steepM: number;
  wideM: number;
  flatM: number;
  roughM: number;
  litTaggedM: number;
  unlitTaggedM: number;
  wheelNoM: number;
  footwayM: number;
}

export interface RouteVariant {
  coordinates: LngLat[];
  distanceM: number;
  durationS: number;
  steps: RouteStep[];
  meta?: RouteMeta;
}

export interface Journey {
  id: string;
  label: string;
  from: Place;
  to: Place;
  fastest: RouteVariant;
  safest: RouteVariant;
}

export interface ScoredSegment {
  index: number;
  coordinates: LngLat[];
  midpoint: LngLat;
  lengthM: number;
  lighting: number; // 0-100
  lightCount: number;
  risk: number; // 0-100 normalised
  rawIncidents: number;
  theftPerson: number;
  havenProximity: number; // 0-100
  nearestHavenM: number;
  noiseDb: number;
  hasSteps: boolean;
  isBlocked: boolean;
  safety: number; // 0-100
  streetName: string;
}

export interface DangerCallout {
  id: string;
  coords: LngLat;
  title: string;
  detail: string;
  kind: "dark" | "snatch" | "crime" | "steps" | "blocked";
}

export interface RouteAnalysis {
  segments: ScoredSegment[];
  durationMin: number;
  distanceM: number;
  wellLitPct: number;
  darkStretches: number;
  crimeIncidents: number;
  phoneSnatches: number;
  openHavensNearby: number;
  avgSafety: number;
  callouts: DangerCallout[];
}

export interface ProfilePrefs {
  brightMainRoads: boolean;
  avoidCrime: boolean;
  avoidLoudRoads: boolean;
  stepFree: boolean;
  blockedStreets: string[];
  onboardingDone: boolean;
  travelMode?: TravelMode;
  weights?: PreferenceWeights;
}

export interface LayerVisibility {
  safeHavens: "open" | "all" | "off";
  policeStations: boolean;
  streetLights: boolean;
  crimeHotspots: boolean;
  phoneSnatches: boolean;
  bikeTheft: boolean;
  loudRoads: boolean;
  steps: boolean;
  communityReports: boolean;
}

export interface ActiveGuidance {
  mode: "haven" | "followed";
  targetName: string;
  targetType: "safe-haven" | "police" | "lit-street";
  targetId?: string;
  address: string;
  coordinates: LngLat[];
  distanceM: number;
  lightsAhead: number;
  streetSummary: string;
  contactNumber?: string | null;
  openingHours?: string | null;
  wheelchairAccess?: string | null;
}