/*
 * Demo community content: the members, messages and member routes below are fictional samples
 * (labelled "Demo community" in the app). Places are real Camden stations from OpenStreetMap;
 * member-route times and stats are computed live by the router, not written here.
 */
import type { LngLat } from "@/types/safestride";

export interface DemoMember {
  id: string;
  name: string;
  initials: string;
  color: string;
  president?: boolean;
}

export interface DemoPost {
  author: string; // member id
  text: string;
  minsAgo: number;
}

export interface DemoRoute {
  id: string;
  author: string;
  from: { name: string; coords: LngLat };
  to: { name: string; coords: LngLat };
  tags: string[];
  note: string;
}

export interface DemoCommunity {
  description: string;
  members: DemoMember[];
  announcements: DemoPost[];
  chat: DemoPost[];
  routes: DemoRoute[];
}

const P = {
  camdenTown: { name: "Camden Town", coords: [-0.142696, 51.53944] as LngLat },
  kentishTown: { name: "Kentish Town", coords: [-0.138865, 51.550173] as LngLat },
  chalkFarm: { name: "Chalk Farm", coords: [-0.153481, 51.544114] as LngLat },
  belsizePark: { name: "Belsize Park", coords: [-0.164615, 51.550309] as LngLat },
  hampstead: { name: "Hampstead", coords: [-0.178425, 51.556597] as LngLat },
  morningtonCrescent: { name: "Mornington Crescent", coords: [-0.138092, 51.534061] as LngLat },
  euston: { name: "Euston", coords: [-0.133874, 51.528287] as LngLat },
  kingsCross: { name: "King's Cross St Pancras", coords: [-0.123949, 51.530609] as LngLat },
  russellSquare: { name: "Russell Square", coords: [-0.124253, 51.523053] as LngLat },
  holborn: { name: "Holborn", coords: [-0.120066, 51.517115] as LngLat },
  tufnellPark: { name: "Tufnell Park", coords: [-0.138457, 51.556801] as LngLat },
  swissCottage: { name: "Swiss Cottage", coords: [-0.174982, 51.543722] as LngLat },
  gospelOak: { name: "Gospel Oak", coords: [-0.151577, 51.555487] as LngLat },
  hampsteadHeath: { name: "Hampstead Heath", coords: [-0.165391, 51.55524] as LngLat },
  camdenRoad: { name: "Camden Road", coords: [-0.139528, 51.54195] as LngLat },
  kentishTownWest: { name: "Kentish Town West", coords: [-0.146755, 51.546994] as LngLat },
  goodgeStreet: { name: "Goodge Street", coords: [-0.134357, 51.520598] as LngLat },
  eustonSquare: { name: "Euston Square", coords: [-0.13557, 51.525687] as LngLat },
};

const m = (id: string, name: string, color: string, president = false): DemoMember => ({
  id,
  name,
  initials: name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2),
  color,
  president,
});

export const NEED_TAGS = ["Step-free", "Stroller", "Well lit", "Quiet", "Wide paths", "Low slope", "Night", "Scenic"];

export const COMMUNITY_DEMO: Record<string, DemoCommunity> = {
  g1: {
    description: "Relaxed walks along Regent's Canal and Camden's green spaces. Share your favourite stretches and meet-up routes.",
    members: [m("p1", "Hannah Okafor", "#1E6B4A", true), m("m1", "Tom Reyes", "#1F6A8A"), m("m2", "Priya Shah", "#C4573A"), m("m3", "Leo Brandt", "#6B4FA0"), m("m4", "Grace Kim", "#A6791F")],
    announcements: [
      { author: "p1", text: "Welcome to Riverside Walkers! 🌿 Pinned: please tag your canal and park routes with this group so everyone can find them under Routes.", minsAgo: 60 * 24 * 6 },
      { author: "p1", text: "Saturday social walk: we'll meet outside Camden Town station at 10:00 and follow Hannah's route below. Everyone welcome, any pace.", minsAgo: 60 * 26 },
      { author: "p1", text: "Reminder: if you spot a closed path or poor lighting, use Report so it shows on everyone's map.", minsAgo: 60 * 3 },
    ],
    chat: [
      { author: "m1", text: "Morning all! Did Chalk Farm → Camden Town yesterday, took the safest option. Only 2 min longer and much calmer.", minsAgo: 60 * 20 },
      { author: "m2", text: "Same here, I've started checking the lighting layer before evening walks, really helps.", minsAgo: 60 * 19 },
      { author: "m3", text: "Any recommendations for a loop that ends near Kentish Town? New to the area 🙂", minsAgo: 60 * 8 },
      { author: "p1", text: "Welcome Leo! Try Tom's Kentish Town route under Routes, it's tagged Quiet.", minsAgo: 60 * 7 + 40 },
      { author: "m4", text: "Feedback for the app: rating a walk after you finish actually changes the next suggestions. Mine now leans much more to lit streets.", minsAgo: 60 * 5 },
      { author: "m1", text: "Good tip! I'll rate mine from now on.", minsAgo: 60 * 4 + 50 },
      { author: "m2", text: "See you Saturday 👋", minsAgo: 90 },
    ],
    routes: [
      { id: "dr1", author: "p1", from: P.camdenTown, to: P.chalkFarm, tags: ["Scenic", "Quiet"], note: "Saturday social walk route" },
      { id: "dr2", author: "m1", from: P.camdenRoad, to: P.kentishTown, tags: ["Quiet"], note: "My weekday walk home" },
      { id: "dr3", author: "m2", from: P.chalkFarm, to: P.belsizePark, tags: ["Well lit"], note: "Evening option" },
    ],
  },
  g2: {
    description: "Step-free routes between stations, lifts and ramps across Camden. Tips for wheelchair users, crutches and anyone avoiding stairs.",
    members: [m("p2", "Marcus Bell", "#1F6A8A", true), m("m5", "Aisha Rahman", "#1E6B4A"), m("m6", "Daniel Novak", "#C4573A"), m("m7", "Sofia Lind", "#6B4FA0")],
    announcements: [
      { author: "p2", text: "Welcome! This group is for step-free commuting. When you share a route, please add the Step-free tag only if you've walked it without stairs.", minsAgo: 60 * 24 * 10 },
      { author: "p2", text: "If a lift is out of order, report it with Report → Lift out of order. Reports are confirmed by others and expire when resolved.", minsAgo: 60 * 30 },
    ],
    chat: [
      { author: "m5", text: "Has anyone found a good step-free way from Euston to Russell Square? The fastest option kept sending me via steps.", minsAgo: 60 * 22 },
      { author: "m6", text: "Turn on the Step-free need and pick 'Safest for you', it avoids the mapped steps. I shared mine under Routes.", minsAgo: 60 * 21 },
      { author: "m5", text: "That worked, thanks Daniel! 3 min longer but no stairs at all.", minsAgo: 60 * 18 },
      { author: "m7", text: "Suggestion: open 'See all route info' before leaving, it shows how much of the route has steps.", minsAgo: 60 * 6 },
      { author: "p2", text: "Great tip Sofia 👍", minsAgo: 60 * 5 + 30 },
    ],
    routes: [
      { id: "dr4", author: "m6", from: P.euston, to: P.russellSquare, tags: ["Step-free"], note: "Step-free commute" },
      { id: "dr5", author: "m5", from: P.kingsCross, to: P.eustonSquare, tags: ["Step-free", "Wide paths"], note: "Morning route" },
    ],
  },
  g3: {
    description: "Lit, monitored routes for after dark. Share what worked for you and look out for each other.",
    members: [m("p3", "Nadia Costa", "#1E4D3A", true), m("m8", "James Whitford", "#1F6A8A"), m("m9", "Yuki Tanaka", "#C4573A"), m("m10", "Olu Adeyemi", "#A6791F")],
    announcements: [
      { author: "p3", text: "Welcome to Night Safety Watch. Remember: 'I feel followed' on the map guides you forward to an open Safe Haven or a lit main street, with no U-turns.", minsAgo: 60 * 24 * 4 },
      { author: "p3", text: "Please keep chat kind and practical. In an emergency always call 999.", minsAgo: 60 * 24 * 2 },
    ],
    chat: [
      { author: "m8", text: "Walked Kentish Town → Camden Town at 11pm on the safest route. Main roads the whole way, felt fine.", minsAgo: 60 * 15 },
      { author: "m9", text: "I always turn on Share live location for late walks, my flatmate follows along.", minsAgo: 60 * 14 },
      { author: "m10", text: "Recommendation: switch on the Safe Havens layer before heading out so you know which ones are open.", minsAgo: 60 * 9 },
      { author: "p3", text: "Thanks Olu, adding that to the pinned tips next week.", minsAgo: 60 * 8 },
    ],
    routes: [
      { id: "dr6", author: "m8", from: P.kentishTown, to: P.camdenTown, tags: ["Night", "Well lit"], note: "Late walk home" },
      { id: "dr7", author: "m9", from: P.kingsCross, to: P.morningtonCrescent, tags: ["Night", "Well lit"], note: "After evening classes" },
    ],
  },
  g4: {
    description: "Ramp routes, nap-friendly stops and buggy-friendly paths for parents and carers.",
    members: [m("p4", "Emma Fischer", "#F2B84B", true), m("m11", "Ravi Patel", "#1F6A8A"), m("m12", "Chloé Martin", "#1E6B4A")],
    announcements: [
      { author: "p4", text: "Hello parents! Tag buggy-friendly routes with Stroller so they show up here. Step-free + Wide paths needs work well together.", minsAgo: 60 * 24 * 5 },
    ],
    chat: [
      { author: "m11", text: "Gospel Oak → Hampstead Heath with the double buggy today, chose the step-free option. Smooth all the way.", minsAgo: 60 * 12 },
      { author: "m12", text: "Lovely! Anyone have a quiet route for nap time around Belsize Park?", minsAgo: 60 * 10 },
      { author: "p4", text: "Try turning on Avoid loud roads in Preferences, it keeps you off the busiest streets.", minsAgo: 60 * 9 + 30 },
    ],
    routes: [
      { id: "dr8", author: "m11", from: P.gospelOak, to: P.hampsteadHeath, tags: ["Stroller", "Step-free"], note: "Buggy walk to the Heath" },
      { id: "dr9", author: "p4", from: P.belsizePark, to: P.swissCottage, tags: ["Stroller", "Quiet"], note: "Nap-time loop" },
    ],
  },
  g5: {
    description: "Audio cues, tactile paving reports and simple, predictable routes for blind and partially sighted walkers.",
    members: [m("p5", "Samuel Grant", "#C4573A", true), m("m13", "Irene Walsh", "#1F6A8A"), m("m14", "Kofi Mensah", "#1E6B4A")],
    announcements: [
      { author: "p5", text: "Welcome! Share routes with few turns and tag them Quiet or Wide paths. Directions are listed in 'See all route info'.", minsAgo: 60 * 24 * 7 },
    ],
    chat: [
      { author: "m13", text: "The step-by-step directions list is really useful with my screen reader.", minsAgo: 60 * 16 },
      { author: "m14", text: "Agreed. I prefer routes with fewer turns even if slightly longer.", minsAgo: 60 * 11 },
      { author: "p5", text: "Great feedback, keep it coming. I'll share a simple Goodge Street route this week.", minsAgo: 60 * 6 },
    ],
    routes: [
      { id: "dr10", author: "p5", from: P.goodgeStreet, to: P.eustonSquare, tags: ["Wide paths", "Quiet"], note: "Few turns" },
      { id: "dr11", author: "m13", from: P.russellSquare, to: P.holborn, tags: ["Well lit"], note: "Daily route" },
    ],
  },
};

