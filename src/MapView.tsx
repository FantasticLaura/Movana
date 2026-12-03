import maplibregl, { type Map as MlMap, type Marker, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { CamdenDatasets, LngLat } from "@/types/safestride";
import type { Layers } from "@/store";
import { CAMDEN_CENTER, havenOpenNow } from "@/lib/movana";
import { C, pinHtml } from "@/ui";

/* Same basemap as CamZen (CARTO Voyager), recoloured to the Movana palette */
const STYLE_URL = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";

const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": C.land } }],
};

function recolour(map: MlMap) {
  const style = map.getStyle();
  for (const l of style.layers ?? []) {
    const id = l.id.toLowerCase();
    const set = (prop: string, value: unknown) => {
      try {
        map.setPaintProperty(l.id, prop, value);
      } catch {
        /* property not applicable */
      }
    };
    if (l.type === "background") set("background-color", C.land);
    else if (l.type === "fill") {
      if (id.includes("water")) set("fill-color", C.water);
      else if (id.includes("park") || id.includes("green") || id.includes("wood") || id.includes("grass") || id.includes("cemetery") || id.includes("pitch"))
        set("fill-color", C.park);
      else if (id.includes("building")) {
        set("fill-color", "#DCE7DF");
        set("fill-outline-color", "#D2DED6");
      } else set("fill-color", C.land);
    } else if (l.type === "line") {
      if (id.includes("water") || id.includes("river")) set("line-color", C.water);
      else if (id.includes("rail")) set("line-color", "#C9D6CE");
      else if (id.includes("case") || id.includes("casing")) set("line-color", C.line);
      else if (id.includes("road") || id.includes("bridge") || id.includes("tunnel") || id.includes("path") || id.includes("street")) set("line-color", "#ffffff");
      else if (id.includes("boundary") || id.includes("admin")) set("line-color", "#C9D6CE");
    } else if (l.type === "symbol") {
      set("text-color", C.muted);
      set("text-halo-color", "#ffffff");
      if (id.includes("poi")) {
        try {
          map.setLayoutProperty(l.id, "visibility", "none");
        } catch {
          /* ignore */
        }
      }
    }
  }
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

interface Props {
  datasets: CamdenDatasets | null;
  layers: Layers;
  routes: MapRoute[];
  origin?: LngLat | null;
  dest?: LngLat | null;
  walker?: LngLat | null;
  pins: MapPin[];
  fitKey: string;
  padding: { top: number; bottom: number };
  date: Date;
  onLongPress?: (c: LngLat) => void;
  style?: React.CSSProperties;
}

const EMPTY = { type: "FeatureCollection" as const, features: [] };

export default function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(0); // style version: bumps after every style load (incl. fallback)
  const markers = useRef<Marker[]>([]);
  const endpoints = useRef<Marker[]>([]);
  const walkerM = useRef<Marker | null>(null);
  const popup = useRef<maplibregl.Popup | null>(null);
  const longPressCb = useRef(p.onLongPress);
  longPressCb.current = p.onLongPress;

  /* init */
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: STYLE_URL,
      center: CAMDEN_CENTER,
      zoom: 14,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;
    let fellBack = false;
    map.on("error", (e) => {
      // Basemap blocked or offline: keep the app usable on a plain Movana-coloured background
      if (!fellBack && !map.isStyleLoaded() && String(e.error?.message ?? "").match(/style|fetch|Failed/i)) {
        fellBack = true;
        map.setStyle(FALLBACK_STYLE);
      }
    });
    map.on("style.load", () => {
      recolour(map);
      addOverlayLayers(map);
      setReady((r) => r + 1);
      map.fire("movana:refresh");
    });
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
    vis(map, ["night-shade", "lights-heat"], L.streetLights);
    vis(map, ["crime-heat"], L.crimeHotspots);
    vis(map, ["snatch-circles"], L.phoneSnatches);
    vis(map, ["noise-circles"], L.loudRoads);
    vis(map, ["bike-circles"], L.bikeTheft);
    vis(map, ["steps-circles"], L.steps);
  }, [ready, p.datasets, p.layers]);

  /* routes */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const ordered = [...p.routes].sort((a, b) => Number(a.primary) - Number(b.primary));
    setData(map, "routes", {
      type: "FeatureCollection",
      features: ordered.map((r) => ({
        type: "Feature",
        properties: { color: r.color, primary: r.primary ? 1 : 0 },
        geometry: { type: "LineString", coordinates: r.coords },
      })),
    });
  }, [ready, p.routes]);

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

function addOverlayLayers(map: MlMap) {
  for (const id of ["lights", "crimes", "noise", "bikes", "steps", "routes"]) {
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: EMPTY });
  }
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
  // Route (design: white casing 14, colour 8)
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
}
