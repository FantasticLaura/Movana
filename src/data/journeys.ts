import rawRoutes from "@/data/routes.json";
import type { Journey, Place } from "@/types/safestride";

export const CAMDEN_PLACES: Place[] = [
  { id: "ucl", name: "UCL Main Quad, Gower Street", shortName: "UCL", coords: [-0.134, 51.5246] },
  { id: "camden-town", name: "Camden Town Station", shortName: "Camden Town", coords: [-0.1426, 51.5392] },
  { id: "kings-cross", name: "King's Cross Station", shortName: "King's Cross", coords: [-0.1238, 51.5308] },
  { id: "euston", name: "Euston Station", shortName: "Euston", coords: [-0.1337, 51.5282] },
  { id: "kentish-town", name: "Kentish Town Station", shortName: "Kentish Town", coords: [-0.1403, 51.5503] },
];

const FALLBACK_JOURNEYS: Journey[] = [
  {
    id: "ucl-camden",
    label: "UCL → Camden Town",
    from: CAMDEN_PLACES[0]!,
    to: CAMDEN_PLACES[1]!,
    fastest: {
      coordinates: [
        [-0.134, 51.5246],
        [-0.1362, 51.5285],
        [-0.1391, 51.5335],
        [-0.1426, 51.5392],
      ],
      distanceM: 1850,
      durationS: 1370,
      steps: [],
    },
    safest: {
      coordinates: [
        [-0.134, 51.5246],
        [-0.1353, 51.5257],
        [-0.1386, 51.5295],
        [-0.1399, 51.5357],
        [-0.1426, 51.5392],
      ],
      distanceM: 2150,
      durationS: 1590,
      steps: [],
    },
  },
];

const loaded = (rawRoutes as { journeys?: Journey[] })?.journeys;
export const DEMO_JOURNEYS: Journey[] =
  Array.isArray(loaded) && loaded.length > 0 ? loaded : FALLBACK_JOURNEYS;