import { SpatialGrid } from "@/lib/geo";
import type {
  BikeTheftProps, CamdenDatasets, CrimeHotspotProps, PointCollection, PoliceStationProps,
  RoadNoiseProps, SafeHavenProps, StepProps, StreetLightProps,
} from "@/types/safestride";

// Same data + spatial index setup as CamZen src/context/DataProvider.tsx
export interface SpatialIndices {
  lights: SpatialGrid<StreetLightProps>;
  crimes: SpatialGrid<CrimeHotspotProps>;
  noise: SpatialGrid<RoadNoiseProps>;
  steps: SpatialGrid<StepProps>;
}

const BASE = import.meta.env.BASE_URL;
async function fetchJson<T>(name: string): Promise<T> {
  const res = await fetch(`${BASE}data/${name}.geojson`);
  if (!res.ok) throw new Error(`Failed to load ${name} (${res.status})`);
  return (await res.json()) as T;
}

let cache: Promise<{ datasets: CamdenDatasets; spatial: SpatialIndices }> | null = null;

export function loadCamdenData() {
  if (cache) return cache;
  cache = Promise.all([
    fetchJson<PointCollection<StreetLightProps>>("street-lights"),
    fetchJson<PointCollection<CrimeHotspotProps>>("crime-hotspots"),
    fetchJson<PointCollection<BikeTheftProps>>("bike-theft-hotspots"),
    fetchJson<PointCollection<RoadNoiseProps>>("road-noise"),
    fetchJson<PointCollection<StepProps>>("steps"),
    fetchJson<PointCollection<SafeHavenProps>>("safe-havens"),
    fetchJson<PointCollection<PoliceStationProps>>("police-stations"),
  ]).then(([streetLights, crimeHotspots, bikeTheft, roadNoise, steps, safeHavens, policeStations]) => {
    const datasets: CamdenDatasets = { streetLights, crimeHotspots, bikeTheft, roadNoise, steps, safeHavens, policeStations };
    const spatial: SpatialIndices = {
      lights: new SpatialGrid(streetLights.features, 80),
      crimes: new SpatialGrid(crimeHotspots.features, 120),
      noise: new SpatialGrid(roadNoise.features, 80),
      steps: new SpatialGrid(steps.features, 50),
    };
    return { datasets, spatial };
  });
  return cache;
}
