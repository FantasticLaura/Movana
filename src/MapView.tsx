import maplibregl, { type Map as MlMap, type Marker, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { CamdenDatasets, LngLat } from "@/types/safestride";
import type { Layers } from "@/store";
import { CAMDEN_CENTER, havenOpenNow } from "@/lib/movana";
import { C, pinHtml } from "@/ui";
import { MAP_ICONS, svgUri } from "@/mapIcons";

/*
 * Basemap: Camden from OpenStreetMap (© OpenStreetMap contributors), bundled as vector tiles in
 * public/data/basemap.json (built by scripts/build-data.mjs + tippecanoe + scripts/pack-basemap.mjs) and drawn in the Movana palette.
 * No tile server is needed, so the map looks the same offline and inside the claude.ai sandbox.
 */
const FONT_STACK = ["OpenSansSemibold"];

/* Tiles and glyphs are packed into one JSON file (scripts/pack-basemap.mjs) and served to MapLibre
   through the "movana://" protocol, so no tile server or .pbf hosting is needed. */
interface BasemapBundle {
  tiles: Record<string, string>;
  glyphs: Record<string, string>;
}
let bundlePromise: Promise<BasemapBundle> | null = null;
const loadBundle = () =>
  (bundlePromise ??= fetch(`${import.meta.env.BASE_URL}data/basemap.json`).then((r) => {
    if (!r.ok) throw new Error(`basemap ${r.status}`);
    return r.json() as Promise<BasemapBundle>;
  }));
const decoded = new Map<string, ArrayBuffer>();
function b64(key: string, s: string): ArrayBuffer {
  let buf = decoded.get(key);
  if (!buf) {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    buf = u.buffer;
    decoded.set(key, buf);
  }
  // MapLibre transfers the buffer to its worker, so hand over a copy
  return buf.slice(0);
}
let protocolAdded = false;
function ensureProtocol() {
  if (protocolAdded) return;
  protocolAdded = true;
  maplibregl.addProtocol("movana", async (params) => {
    const [kind, ...rest] = params.url.replace("movana://", "").split("/");
    const key = decodeURIComponent(rest.join("/"));
    const b = await loadBundle();
    const s = kind === "tiles" ? b.tiles[key] : b.glyphs[key];
    // Tiles outside Camden simply don't exist: return an empty tile
    return { data: s ? b64(`${kind}/${key}`, s) : new ArrayBuffer(0) };
  });
}

const ROAD_W = (major: number, minor: number, service: number, path: number) =>
  ["match", ["get", "c"], "major", major, "minor", minor, "service", service, path] as unknown as number;

function movanaStyle(): StyleSpecification {
  const z = (lo: number, hi: number) => ["interpolate", ["exponential", 1.6], ["zoom"], 13, lo, 18, hi] as unknown as number;
  return {
    version: 8,
    glyphs: "movana://glyphs/{fontstack}/{range}",
    sources: {
      camden: {
        type: "vector",
        tiles: ["movana://tiles/{z}/{x}/{y}"],
        minzoom: 12,
        maxzoom: 14,
        bounds: [-0.2227, 51.5054, -0.0966, 51.5806],
        attribution: "© OpenStreetMap contributors",
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": C.land } },
      { id: "green", type: "fill", source: "camden", "source-layer": "green", paint: { "fill-color": C.park } },
      { id: "water-area", type: "fill", source: "camden", "source-layer": "water", filter: ["==", ["get", "k"], "area"], paint: { "fill-color": C.water } },
      {
        id: "water-line",
        type: "line",
        source: "camden",
        "source-layer": "water",
        filter: ["==", ["get", "k"], "line"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.water, "line-width": z(4, 22) },
      },
      {
        id: "buildings",
        type: "fill",
        source: "camden",
        "source-layer": "buildings",
        minzoom: 14,
        paint: { "fill-color": "#DCE7DF", "fill-outline-color": "#CBDBD1", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 1] },
      },
      {
        id: "rail",
        type: "line",
        source: "camden",
        "source-layer": "rail",
        paint: { "line-color": "#B9C9BF", "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1, 17, 3], "line-dasharray": [3, 2] },
      },
      {
        id: "roads-casing",
        type: "line",
        source: "camden",
        "source-layer": "roads",
        filter: ["in", ["get", "c"], ["literal", ["major", "minor"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#D3E0D7", "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, ROAD_W(2.5, 1.2, 0, 0), 18, ROAD_W(30, 20, 0, 0)] },
      },
      {
        id: "paths",
        type: "line",
        source: "camden",
        "source-layer": "roads",
        minzoom: 14,
        filter: ["in", ["get", "c"], ["literal", ["path", "service"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FFFFFF", "line-opacity": 0.85, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 14, 1, 18, ROAD_W(0, 0, 8, 5)] },
      },
      {
        id: "path-steps",
        type: "line",
        source: "camden",
        "source-layer": "roads",
        minzoom: 15,
        filter: ["==", ["get", "c"], "steps"],
        paint: { "line-color": "#C9B58A", "line-width": ["interpolate", ["linear"], ["zoom"], 15, 2, 18, 6], "line-dasharray": [0.6, 0.4] },
      },
      {
        id: "roads",
        type: "line",
        source: "camden",
        "source-layer": "roads",
        filter: ["in", ["get", "c"], ["literal", ["major", "minor"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FFFFFF", "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, ROAD_W(1.6, 0.6, 0, 0), 18, ROAD_W(26, 17, 0, 0)] },
      },
      {
        id: "road-labels",
        type: "symbol",
        source: "camden",
        "source-layer": "roads",
        minzoom: 14.5,
        filter: ["all", ["has", "n"], ["in", ["get", "c"], ["literal", ["major", "minor"]]]],
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "n"],
          "text-font": FONT_STACK,
          "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 10, 18, 13],
          "text-max-angle": 30,
          "symbol-spacing": 260,
        },
        paint: { "text-color": C.muted, "text-halo-color": "#FFFFFF", "text-halo-width": 1.6 },
      },
      {
        id: "water-labels",
        type: "symbol",
        source: "camden",
        "source-layer": "water",
        minzoom: 14,
        filter: ["all", ["has", "n"], ["==", ["get", "k"], "line"]],
        layout: { "symbol-placement": "line", "text-field": ["get", "n"], "text-font": FONT_STACK, "text-size": 11, "symbol-spacing": 400 },
        paint: { "text-color": "#4F8CA8", "text-halo-color": C.water, "text-halo-width": 1.2 },
      },
    ],
  };
}

export interface MapRoute {
  id: string;
  coords: LngLat[];
  color: string;
  primary: boolean;
}

export interface MapPin {
  id: string;
  coords: LngLat;
  kind: string;
  label?: string;
  small?: boolean;
  title: string;
  detail?: string;
}

interface Transit {
  stations: { c: LngLat; n: string; k: "tube" | "overground" | "rail" }[];
  stops: { c: LngLat; n: string; r?: string }[];
}

interface Props {
  datasets: CamdenDatasets | null;
  layers: Layers;
  routes: MapRoute[];
  origin?: LngLat | null;
  dest?: LngLat | null;
  walker?: LngLat | null;
  guidance?: LngLat[] | null;
  pins: MapPin[];
  fitKey: string;
  padding: { top: number; bottom: number };
  date: Date;
  onLongPress?: (c: LngLat) => void;
  onRouteClick?: (id: string) => void;
  /** Night map (emergency safety tracking): darker basemap, lit streets shown */
  night?: boolean;
  style?: React.CSSProperties;
}

const EMPTY = { type: "FeatureCollection" as const, features: [] };
let transitPromise: Promise<Transit> | null = null;
const loadTransit = () =>
  (transitPromise ??= fetch(`${import.meta.env.BASE_URL}data/transit.json`)
    .then((r) => r.json() as Promise<Transit>)
    .catch(() => ({ stations: [], stops: [] })));

export default function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(0);
  const [transit, setTransit] = useState<Transit | null>(null);
  const markers = useRef<Marker[]>([]);
  const endpoints = useRef<Marker[]>([]);
  const walkerM = useRef<Marker | null>(null);
  const popup = useRef<maplibregl.Popup | null>(null);
  const longPressCb = useRef(p.onLongPress);
  longPressCb.current = p.onLongPress;
  const routeClickCb = useRef(p.onRouteClick);
  routeClickCb.current = p.onRouteClick;

  /* init */
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: (ensureProtocol(), movanaStyle()),
      center: CAMDEN_CENTER,
      zoom: 14,
      minZoom: 11.5,
      maxZoom: 18.5,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;
    const showPopup = (c: LngLat, title: string, detail?: string) => {
      popup.current?.remove();
      popup.current = new maplibregl.Popup({ offset: 12, closeButton: false, maxWidth: "240px" })
        .setLngLat(c)
        .setHTML(`<div style="font:800 13px Nunito,sans-serif;color:${C.ink}">${escape(title)}</div>${detail ? `<div style="font:600 12px Nunito,sans-serif;color:${C.muted};margin-top:2px">${escape(detail)}</div>` : ""}`)
        .addTo(map);
    };
    map.on("style.load", () => {
      // Station / bus symbols must be in the style before their layers draw
      loadIcons(map).finally(() => {
        if (mapRef.current !== map) return;
        addOverlayLayers(map);
        setReady((r) => r + 1);
      });
    });
    map.on("click", "routes-hit", (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (id) routeClickCb.current?.(String(id));
    });
    map.on("click", "stations", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const k = f.properties.k as string;
      showPopup((f.geometry as GeoJSON.Point).coordinates as LngLat, String(f.properties.n), k === "tube" ? "Underground station" : k === "overground" ? "Overground station" : "Rail station");
    });
    map.on("click", "bus-stops", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      showPopup((f.geometry as GeoJSON.Point).coordinates as LngLat, String(f.properties.n), f.properties.r ? `Bus stop ${f.properties.r}` : "Bus stop");
    });
    for (const l of ["stations", "bus-stops", "routes-hit"]) {
      map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
    }
    // Long-press (touch) / right-click (mouse) to choose a point
    let timer: number | undefined;
    let startPt: { x: number; y: number } | null = null;
    map.on("touchstart", (e) => {
      if (e.originalEvent.touches.length !== 1) return;
      startPt = e.point;
      const ll = e.lngLat;
      timer = window.setTimeout(() => longPressCb.current?.([ll.lng, ll.lat]), 600);
    });
    const cancel = () => window.clearTimeout(timer);
    map.on("touchend", cancel);
    map.on("touchmove", (e) => {
      if (startPt && Math.hypot(e.point.x - startPt.x, e.point.y - startPt.y) > 8) cancel();
    });
    map.on("contextmenu", (e) => longPressCb.current?.([e.lngLat.lng, e.lngLat.lat]));
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(el.current);
    loadTransit().then(setTransit);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  /* data layers */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !p.datasets) return;
    const d = p.datasets;
    setData(map, "lights", d.streetLights);
    setData(map, "crimes", d.crimeHotspots);
    setData(map, "noise", { ...d.roadNoise, features: d.roadNoise.features.filter((f) => f.properties.db >= 70) });
    setData(map, "bikes", d.bikeTheft);
    setData(map, "steps", d.steps);
    const L = p.layers;
    vis(map, ["night-shade"], L.streetLights && !p.night);
    vis(map, ["lights-heat"], L.streetLights || !!p.night);
    vis(map, ["crime-heat"], L.crimeHotspots);
    vis(map, ["snatch-circles"], L.phoneSnatches);
    vis(map, ["noise-circles"], L.loudRoads);
    vis(map, ["bike-circles"], L.bikeTheft);
    vis(map, ["steps-circles"], L.steps);
    vis(map, ["stations", "station-labels"], L.tubeRail);
    vis(map, ["bus-stops", "bus-stop-letters"], L.busStops);
  }, [ready, p.datasets, p.layers, p.night]);

  /* night map */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pal = p.night ? NIGHT : DAY;
    for (const [layer, prop, v] of pal) if (map.getLayer(layer)) map.setPaintProperty(layer, prop, v);
  }, [ready, p.night]);

  /* public transport */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !transit) return;
    setData(map, "stations", {
      type: "FeatureCollection",
      features: transit.stations.map((s) => ({ type: "Feature", properties: { n: s.n, k: s.k }, geometry: { type: "Point", coordinates: s.c } })),
    });
    setData(map, "busstops", {
      type: "FeatureCollection",
      features: transit.stops.map((s) => ({ type: "Feature", properties: { n: s.n, r: s.r ?? "" }, geometry: { type: "Point", coordinates: s.c } })),
    });
  }, [ready, transit]);

  /* routes */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const ordered = [...p.routes].sort((a, b) => Number(a.primary) - Number(b.primary));
    setData(map, "routes", {
      type: "FeatureCollection",
      features: ordered.map((r) => ({
        type: "Feature",
        properties: { id: r.id, color: r.color, primary: r.primary ? 1 : 0 },
        geometry: { type: "LineString", coordinates: r.coords },
      })),
    });
  }, [ready, p.routes]);

  /* "I feel followed" guidance (red → green, as in CamZen) */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    setData(map, "guidance", p.guidance && p.guidance.length > 1 ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: p.guidance } } : EMPTY);
    if (p.guidance && p.guidance.length > 1) {
      const b = new maplibregl.LngLatBounds(p.guidance[0]!, p.guidance[0]!);
      for (const c of p.guidance) b.extend(c);
      map.fitBounds(b, { padding: { top: p.padding.top, bottom: p.padding.bottom, left: 40, right: 80 }, duration: 700, maxZoom: 17 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, p.guidance]);

  /* fit */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pts = [...p.routes.flatMap((r) => r.coords), ...(p.origin ? [p.origin] : []), ...(p.dest ? [p.dest] : [])];
    if (pts.length < 2) {
      if (pts[0]) map.easeTo({ center: pts[0], zoom: 15, duration: 600 });
      return;
    }
    const b = new maplibregl.LngLatBounds(pts[0]!, pts[0]!);
    for (const c of pts) b.extend(c);
    map.fitBounds(b, { padding: { top: p.padding.top, bottom: p.padding.bottom, left: 36, right: 80 }, duration: 700, maxZoom: 16.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, p.fitKey]);

  /* endpoint markers (design: blue start dot, green destination dot) */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    endpoints.current.forEach((m) => m.remove());
    endpoints.current = [];
    const dot = (bg: string, r: number) => {
      const e = document.createElement("span");
      e.style.cssText = `width:${r * 2}px;height:${r * 2}px;border-radius:50%;background:${bg};border:4px solid #fff;box-sizing:content-box;box-shadow:0 1px 4px rgba(24,48,42,.3)`;
      return e;
    };
    if (p.origin) endpoints.current.push(new maplibregl.Marker({ element: dot(C.blue, 8) }).setLngLat(p.origin).addTo(map));
    if (p.dest) endpoints.current.push(new maplibregl.Marker({ element: dot(C.green, 9) }).setLngLat(p.dest).addTo(map));
  }, [ready, p.origin, p.dest]);

  /* walker */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!p.walker) {
      walkerM.current?.remove();
      walkerM.current = null;
      return;
    }
    if (!walkerM.current) {
      const e = document.createElement("span");
      e.style.cssText = `width:18px;height:18px;border-radius:50%;background:${C.blue};border:4px solid #fff;box-shadow:0 0 0 6px rgba(31,106,138,.25)`;
      walkerM.current = new maplibregl.Marker({ element: e }).setLngLat(p.walker).addTo(map);
    } else walkerM.current.setLngLat(p.walker);
  }, [ready, p.walker]);

  /* pins: route alerts, reports, Safe Havens, police */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !p.datasets) return;
    markers.current.forEach((m) => m.remove());
    markers.current = [];
    const add = (pin: MapPin) => {
      const e = document.createElement("button");
      e.type = "button";
      e.setAttribute("aria-label", pin.title);
      e.style.cssText = "border:0;background:none;padding:0;";
      e.innerHTML = pinHtml(pin.kind, pin.label, pin.small);
      e.addEventListener("click", (ev) => {
        ev.stopPropagation();
        popup.current?.remove();
        popup.current = new maplibregl.Popup({ offset: 18, closeButton: false, maxWidth: "240px" })
          .setLngLat(pin.coords)
          .setHTML(
            `<div style="font:800 13px Nunito,sans-serif;color:${C.ink}">${escape(pin.title)}</div>${pin.detail ? `<div style="font:600 12px Nunito,sans-serif;color:${C.muted};margin-top:2px">${escape(pin.detail)}</div>` : ""}`,
          )
          .addTo(map);
      });
      markers.current.push(new maplibregl.Marker({ element: e, anchor: pin.label ? "left" : "center", offset: pin.label ? [-17, 0] : [0, 0] }).setLngLat(pin.coords).addTo(map));
    };
    const L = p.layers;
    if (L.safeHavens !== "off") {
      for (const h of p.datasets.safeHavens.features) {
        const open = havenOpenNow(h, p.date);
        if (L.safeHavens === "open" && !open) continue;
        add({
          id: h.properties.id,
          coords: h.geometry.coordinates,
          kind: open ? "haven" : "havenClosed",
          small: true,
          title: h.properties.name,
          detail: `${open ? "Safe Haven · open now" : "Safe Haven · closed now"} · ${h.properties.address}${h.properties.contact_number ? ` · ${h.properties.contact_number}` : ""}`,
        });
      }
    }
    if (L.policeStations)
      for (const s of p.datasets.policeStations.features)
        add({ id: s.properties.id, coords: s.geometry.coordinates, kind: "police", small: true, title: s.properties.name, detail: s.properties.address });
    p.pins.forEach(add);
  }, [ready, p.pins, p.layers, p.datasets, p.date]);

  return <div ref={el} style={{ position: "absolute", inset: 0, background: C.land, ...p.style }} />;
}

function escape(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function setData(map: MlMap, id: string, data: unknown) {
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  src?.setData(data as GeoJSON.FeatureCollection);
}

function vis(map: MlMap, ids: string[], on: boolean) {
  for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}

const iconImages = new Map<string, Promise<HTMLImageElement>>();
function loadIcons(map: MlMap): Promise<unknown> {
  return Promise.all(
    Object.entries(MAP_ICONS).map(([id, svg]) => {
      let pr = iconImages.get(id);
      if (!pr) {
        pr = new Promise<HTMLImageElement>((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = svgUri(svg);
        });
        iconImages.set(id, pr);
      }
      return pr.then((img) => {
        if (!map.hasImage(id)) map.addImage(id, img, { pixelRatio: 1 });
      });
    }),
  );
}

/* Night map palette (emergency safety tracking → Night map); DAY restores the movanaStyle() values */
type Paint = [string, string, unknown];
const NIGHT: Paint[] = [
  ["background", "background-color", "#1B2622"],
  ["green", "fill-color", "#1F3329"],
  ["water-area", "fill-color", "#15303D"],
  ["water-line", "line-color", "#15303D"],
  ["buildings", "fill-color", "#26332E"],
  ["buildings", "fill-outline-color", "#30403A"],
  ["rail", "line-color", "#4A5C54"],
  ["roads-casing", "line-color", "#2C3A35"],
  ["roads", "line-color", "#46564F"],
  ["paths", "line-color", "#3A4943"],
  ["road-labels", "text-color", "#C9D6CF"],
  ["road-labels", "text-halo-color", "#1B2622"],
  ["water-labels", "text-color", "#8DB9CE"],
  ["water-labels", "text-halo-color", "#15303D"],
  ["station-labels", "text-color", "#E6EFE8"],
  ["station-labels", "text-halo-color", "#1B2622"],
];
const DAY: Paint[] = [
  ["background", "background-color", C.land],
  ["green", "fill-color", C.park],
  ["water-area", "fill-color", C.water],
  ["water-line", "line-color", C.water],
  ["buildings", "fill-color", "#DCE7DF"],
  ["buildings", "fill-outline-color", "#CBDBD1"],
  ["rail", "line-color", "#B9C9BF"],
  ["roads-casing", "line-color", "#D3E0D7"],
  ["roads", "line-color", "#FFFFFF"],
  ["paths", "line-color", "#FFFFFF"],
  ["road-labels", "text-color", C.muted],
  ["road-labels", "text-halo-color", "#FFFFFF"],
  ["water-labels", "text-color", "#4F8CA8"],
  ["water-labels", "text-halo-color", C.water],
  ["station-labels", "text-color", C.blueDeep],
  ["station-labels", "text-halo-color", "#fff"],
];

function addOverlayLayers(map: MlMap) {
  for (const id of ["lights", "crimes", "noise", "bikes", "steps", "routes", "stations", "busstops"]) {
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: EMPTY });
  }
  if (!map.getSource("guidance")) map.addSource("guidance", { type: "geojson", data: EMPTY, lineMetrics: true });
  const none = { visibility: "none" as const };
  // Poor lighting view: dim the map, lit streets glow (as CamZen's street-lighting layer)
  map.addLayer({ id: "night-shade", type: "background", layout: none, paint: { "background-color": C.ink, "background-opacity": 0.45 } });
  map.addLayer({
    id: "lights-heat",
    type: "heatmap",
    source: "lights",
    layout: none,
    paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "w"], 20, 0.3, 150, 1],
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 12, 4, 16, 18],
      "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 12, 0.6, 16, 1.4],
      "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(242,184,75,0)", 0.3, "rgba(242,184,75,.45)", 1, "rgba(255,236,170,.95)"],
    },
  });
  map.addLayer({
    id: "crime-heat",
    type: "heatmap",
    source: "crimes",
    layout: none,
    paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "count"], 1, 0.05, 400, 1],
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 12, 14, 16, 40],
      "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(196,87,58,0)", 0.4, "rgba(196,87,58,.35)", 1, "rgba(196,87,58,.75)"],
    },
  });
  map.addLayer({
    id: "snatch-circles",
    type: "circle",
    source: "crimes",
    layout: none,
    filter: [">=", ["get", "theft_person"], 5],
    paint: {
      "circle-color": C.purple,
      "circle-opacity": 0.55,
      "circle-radius": ["interpolate", ["linear"], ["get", "theft_person"], 5, 5, 140, 18],
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 1.5,
    },
  });
  map.addLayer({
    id: "noise-circles",
    type: "circle",
    source: "noise",
    layout: none,
    paint: { "circle-color": "#A6791F", "circle-opacity": 0.35, "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 2, 16, 6] },
  });
  map.addLayer({
    id: "bike-circles",
    type: "circle",
    source: "bikes",
    layout: none,
    paint: { "circle-color": C.blue, "circle-opacity": 0.6, "circle-radius": ["interpolate", ["linear"], ["get", "count"], 1, 4, 30, 12], "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 },
  });
  map.addLayer({
    id: "steps-circles",
    type: "circle",
    source: "steps",
    layout: none,
    paint: { "circle-color": C.amber, "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 2.5, 16, 6], "circle-stroke-color": C.ink, "circle-stroke-width": 1 },
  });
  // Public transport (OpenStreetMap): TfL-style symbols (src/mapIcons.ts)
  map.addLayer({
    id: "bus-stops",
    type: "symbol",
    source: "busstops",
    minzoom: 14,
    layout: {
      visibility: "none",
      "icon-image": "icon-bus",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 14, 0.28, 17, 0.5],
      "icon-allow-overlap": true,
    },
  });
  map.addLayer({
    id: "bus-stop-letters",
    type: "symbol",
    source: "busstops",
    layout: {
      visibility: "none",
      "text-field": ["get", "r"],
      "text-font": FONT_STACK,
      "text-size": 10,
      "text-offset": [0, 1.2],
      "text-anchor": "top",
      "text-allow-overlap": false,
    },
    minzoom: 16.5,
    paint: { "text-color": "#B01C18", "text-halo-color": "#fff", "text-halo-width": 1.4 },
  });
  map.addLayer({
    id: "stations",
    type: "symbol",
    source: "stations",
    layout: {
      visibility: "none",
      "icon-image": ["match", ["get", "k"], "tube", "icon-tube", "overground", "icon-overground", "icon-rail"],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.32, 16, 0.6],
      "icon-allow-overlap": true,
    },
  });
  map.addLayer({
    id: "station-labels",
    type: "symbol",
    source: "stations",
    minzoom: 13,
    layout: {
      visibility: "none",
      "text-field": ["get", "n"],
      "text-font": FONT_STACK,
      "text-size": ["interpolate", ["linear"], ["zoom"], 13, 10, 17, 13],
      // keep the name clear of the symbol, which grows with zoom
      "text-offset": ["interpolate", ["linear"], ["zoom"], 13, ["literal", [0, 0.9]], 16, ["literal", [0, 1.6]], 18, ["literal", [0, 1.8]]],
      "text-anchor": "top",
      "text-max-width": 8,
    },
    paint: { "text-color": C.blueDeep, "text-halo-color": "#fff", "text-halo-width": 1.6 },
  });
  // Routes (design: white casing 14, colour 8); a wide invisible line makes them easy to tap
  map.addLayer({
    id: "routes-casing",
    type: "line",
    source: "routes",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#fff", "line-width": ["case", ["==", ["get", "primary"], 1], 14, 11] },
  });
  map.addLayer({
    id: "routes-line",
    type: "line",
    source: "routes",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": ["case", ["==", ["get", "primary"], 1], 8, 6] },
  });
  map.addLayer({ id: "routes-hit", type: "line", source: "routes", paint: { "line-color": "#000", "line-opacity": 0, "line-width": 24 } });
  map.addLayer({
    id: "guidance-casing",
    type: "line",
    source: "guidance",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#fff", "line-width": 14 },
  });
  map.addLayer({
    id: "guidance-line",
    type: "line",
    source: "guidance",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-width": 8, "line-gradient": ["interpolate", ["linear"], ["line-progress"], 0, C.terracotta, 0.5, C.amber, 1, C.green] },
  });
}
