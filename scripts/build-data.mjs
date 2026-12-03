// Builds Movana's bundled Camden data from an OpenStreetMap extract (© OpenStreetMap contributors, ODbL).
//
// Inputs (made with osmium from an OSM London extract, see README):
//   walk.opl            walkable highway ways with node locations (osmium add-locations-to-ways -f opl)
//   *.geojsonseq        buildings, green, water, rail, public transport (osmium export)
// Outputs:
//   public/data/walk-graph.json      routing graph
//   public/data/transit.json         Tube/rail stations + bus stops
//   <tmp>/basemap-*.geojsonseq       inputs for tippecanoe (vector map tiles)
//
// Usage: node scripts/build-data.mjs <osm-dir>
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const SRC = process.argv[2];
if (!SRC) throw new Error("usage: node scripts/build-data.mjs <osm-dir>");
const OUT = path.resolve("public/data");
// Camden borough box + ~300 m margin
const BOX = [-0.219, 51.509, -0.1, 51.577];
const inBox = (x, y) => x >= BOX[0] && x <= BOX[2] && y >= BOX[1] && y <= BOX[3];

/* ---------------- walking graph ---------------- */
const EXCLUDED_ACCESS = new Set(["no", "private"]);
const FOOT_OK = new Set(["yes", "designated", "permissive", "destination"]);
const MAJOR = new Set(["primary", "primary_link", "secondary", "secondary_link", "trunk", "trunk_link"]);
const FOOTWAY = new Set(["footway", "pedestrian", "path", "living_street", "corridor"]);
const ROUGH = new Set(["cobblestone", "sett", "unhewn_cobblestone", "gravel", "fine_gravel", "unpaved", "dirt", "grass", "ground", "mud", "sand", "pebblestone", "woodchips"]);

export const F = { steps: 1, narrow: 2, steep: 4, litYes: 8, litNo: 16, wheelNo: 32, major: 64, footway: 128, wheelYes: 256, wide: 512, flat: 1024, rough: 2048 };

function parseTags(s) {
  const t = {};
  if (!s) return t;
  for (const kv of s.split(",")) {
    const i = kv.indexOf("=");
    if (i > 0) t[decode(kv.slice(0, i))] = decode(kv.slice(i + 1));
  }
  return t;
}
function decode(s) {
  return s.replace(/%([0-9a-f]+)%/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}
function metres(v) {
  if (!v) return null;
  const m = /^([\d.]+)\s*(m|cm|')?/.exec(v.trim());
  if (!m) return null;
  let n = Number(m[1]);
  if (m[2] === "cm") n /= 100;
  if (m[2] === "'") n *= 0.3048;
  return Number.isFinite(n) ? n : null;
}
function inclinePct(v) {
  if (!v) return null;
  if (v === "up" || v === "down") return 8; // tagged as a slope without a figure
  const m = /^-?([\d.]+)\s*(%|°)?/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "°" ? Math.tan((n * Math.PI) / 180) * 100 : n;
}

function wayFlags(t) {
  let f = 0;
  const hw = t.highway;
  if (hw === "steps") f |= F.steps;
  if (MAJOR.has(hw)) f |= F.major;
  if (FOOTWAY.has(hw)) f |= F.footway;
  if (t.lit === "yes" || t.lit === "24/7" || t.lit === "automatic") f |= F.litYes;
  if (t.lit === "no") f |= F.litNo;
  if (t.wheelchair === "no") f |= F.wheelNo;
  if (t.wheelchair === "yes") f |= F.wheelYes;
  const w = metres(t.width) ?? metres(t["footway:width"]) ?? metres(t["sidewalk:both:width"]) ?? metres(t["maxwidth:physical"]);
  if (w !== null) f |= w < 1.5 ? F.narrow : w >= 2 ? F.wide : 0;
  const inc = inclinePct(t.incline);
  if (inc !== null) f |= inc > 5 ? F.steep : inc <= 3 ? F.flat : 0;
  if (ROUGH.has(t.surface) || (t.smoothness && /bad|horrible|impassable/.test(t.smoothness))) f |= F.rough;
  return f;
}

async function buildGraph() {
  const nodeUse = new Map(); // osm node id -> count of uses (to find junctions)
  const ways = [];
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(SRC, "walk.opl")) });
  for await (const line of rl) {
    if (line[0] !== "w") continue;
    const tagStr = / T(\S*)/.exec(line)?.[1] ?? "";
    const t = parseTags(tagStr);
    if (!t.highway) continue;
    if (t.foot === "no" || ((EXCLUDED_ACCESS.has(t.access) || t.access === "customers") && !FOOT_OK.has(t.foot ?? ""))) continue;
    if (t.highway === "service" && (t.service === "parking_aisle" || t.service === "drive-through")) continue;
    if (t.highway === "cycleway" && t.foot !== "yes" && t.foot !== "designated" && t.segregated !== "yes" && t.segregated !== "no") continue;
    if (t.area === "yes" && t.highway !== "pedestrian") continue;
    const nds = / N(\S*)/.exec(line)?.[1];
    if (!nds) continue;
    const pts = [];
    for (const n of nds.split(",")) {
      const m = /^n(\d+)x([-\d.]+)y([-\d.]+)$/.exec(n);
      if (!m) continue;
      pts.push([m[1], Number(m[2]), Number(m[3])]);
    }
    if (pts.length < 2 || !pts.some(([, x, y]) => inBox(x, y))) continue;
    for (let i = 0; i < pts.length; i++) {
      const id = pts[i][0];
      nodeUse.set(id, (nodeUse.get(id) ?? 0) + (i === 0 || i === pts.length - 1 ? 2 : 1));
    }
    ways.push({ pts, flags: wayFlags(t), name: t.name || t["addr:street"] || "", hw: t.highway });
  }

  // Graph nodes = way endpoints + nodes shared by several ways
  const idx = new Map();
  const coords = [];
  const nodeOf = (p) => {
    let i = idx.get(p[0]);
    if (i === undefined) {
      i = coords.length / 2;
      idx.set(p[0], i);
      coords.push(Math.round(p[1] * 1e6), Math.round(p[2] * 1e6));
    }
    return i;
  };
  const names = [""];
  const nameIdx = new Map([["", 0]]);
  const nameOf = (n) => {
    let i = nameIdx.get(n);
    if (i === undefined) {
      i = names.length;
      names.push(n);
      nameIdx.set(n, i);
    }
    return i;
  };
  // edges: [a, b, lengthDm, flags, name, geomOffset, geomCount]; geometry = delta-encoded intermediate points
  const edges = [];
  const geom = [];
  const R = 6371008.8;
  const dist = (a, b) => {
    const dLat = ((b[2] - a[2]) * Math.PI) / 180;
    const dLon = ((b[1] - a[1]) * Math.PI) / 180;
    const la = (a[2] * Math.PI) / 180;
    const lb = (b[2] * Math.PI) / 180;
    return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(la) * Math.cos(lb) * Math.sin(dLon / 2) ** 2));
  };
  for (const w of ways) {
    let start = 0;
    for (let i = 1; i < w.pts.length; i++) {
      const isJunction = i === w.pts.length - 1 || (nodeUse.get(w.pts[i][0]) ?? 0) > 1;
      if (!isJunction) continue;
      const seg = w.pts.slice(start, i + 1);
      let len = 0;
      for (let k = 1; k < seg.length; k++) len += dist(seg[k - 1], seg[k]);
      const a = nodeOf(seg[0]);
      const b = nodeOf(seg[seg.length - 1]);
      if (a !== b || seg.length > 2) {
        const off = geom.length / 2;
        let px = Math.round(seg[0][1] * 1e6);
        let py = Math.round(seg[0][2] * 1e6);
        for (let k = 1; k < seg.length - 1; k++) {
          const x = Math.round(seg[k][1] * 1e6);
          const y = Math.round(seg[k][2] * 1e6);
          geom.push(x - px, y - py);
          px = x;
          py = y;
        }
        edges.push(a, b, Math.max(1, Math.round(len * 10)), w.flags, nameOf(w.name), off, seg.length - 2);
      }
      start = i;
    }
  }
  // Keep only the largest connected component (drops disconnected fragments)
  const n = coords.length / 2;
  const adj = Array.from({ length: n }, () => []);
  for (let e = 0; e < edges.length; e += 7) {
    adj[edges[e]].push(edges[e + 1]);
    adj[edges[e + 1]].push(edges[e]);
  }
  const comp = new Int32Array(n).fill(-1);
  let best = -1;
  let bestSize = 0;
  for (let s = 0; s < n; s++) {
    if (comp[s] !== -1) continue;
    const stack = [s];
    comp[s] = s;
    let size = 0;
    while (stack.length) {
      const u = stack.pop();
      size++;
      for (const v of adj[u]) if (comp[v] === -1) (comp[v] = s), stack.push(v);
    }
    if (size > bestSize) (bestSize = size), (best = s);
  }
  const remap = new Int32Array(n).fill(-1);
  const coords2 = [];
  for (let i = 0; i < n; i++) if (comp[i] === best) (remap[i] = coords2.length / 2), coords2.push(coords[2 * i], coords[2 * i + 1]);
  const edges2 = [];
  for (let e = 0; e < edges.length; e += 7) {
    if (comp[edges[e]] !== best) continue;
    edges2.push(remap[edges[e]], remap[edges[e + 1]], ...edges.slice(e + 2, e + 7));
  }
  const graph = { v: 1, source: "© OpenStreetMap contributors (ODbL)", flags: F, nodes: coords2, edges: edges2, geom, names };
  fs.writeFileSync(path.join(OUT, "walk-graph.json"), JSON.stringify(graph));
  console.log(`graph: ${coords2.length / 2} nodes, ${edges2.length / 7} edges (dropped ${n - coords2.length / 2} disconnected nodes), ${names.length} names`);
  return ways;
}

/* ---------------- basemap layers for tippecanoe ---------------- */
function roundCoords(g, p = 6) {
  const f = 10 ** p;
  const r = (c) => (typeof c[0] === "number" ? [Math.round(c[0] * f) / f, Math.round(c[1] * f) / f] : c.map(r));
  return { ...g, coordinates: r(g.coordinates) };
}
async function eachFeature(file, fn) {
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(SRC, file)) });
  for await (let line of rl) {
    line = line.replace(/^\x1e/, "").trim();
    if (line) fn(JSON.parse(line));
  }
}
const ROAD_CLASS = (hw) =>
  MAJOR.has(hw) ? "major" : ["tertiary", "tertiary_link", "unclassified", "residential", "living_street"].includes(hw) ? "minor" : hw === "service" ? "service" : hw === "steps" ? "steps" : "path";

async function buildBasemap(ways, tmp) {
  const out = (name) => fs.createWriteStream(path.join(tmp, `basemap-${name}.geojsonseq`));
  const roads = out("roads");
  for (const w of ways) {
    const coordinates = w.pts.map(([, x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);
    const c = ROAD_CLASS(w.hw);
    roads.write(JSON.stringify({ type: "Feature", properties: { c, n: w.name || undefined }, geometry: { type: "LineString", coordinates } }) + "\n");
  }
  roads.end();
  for (const [file, name, props] of [
    ["bld.geojsonseq", "buildings", () => ({})],
    ["green.geojsonseq", "green", () => ({})],
    ["water.geojsonseq", "water", (p) => ({ k: p.waterway ? "line" : "area", n: p.name })],
    ["rail.geojsonseq", "rail", (p) => ({ t: p.tunnel === "yes" || p.location === "underground" ? 1 : 0 })],
  ]) {
    const s = out(name);
    await eachFeature(file, (f) => {
      if (name === "rail" && (f.properties.tunnel === "yes" || f.properties.location === "underground")) return;
      if (name === "water" && f.properties.tunnel === "culvert") return;
      s.write(JSON.stringify({ type: "Feature", properties: props(f.properties), geometry: roundCoords(f.geometry) }) + "\n");
    });
    s.end();
  }
  await new Promise((r) => setTimeout(r, 300));
}

/* ---------------- public transport ---------------- */
function centroid(g) {
  if (g.type === "Point") return g.coordinates;
  const flat = JSON.stringify(g.coordinates).match(/-?\d+\.\d+/g).map(Number);
  let x = 0, y = 0;
  for (let i = 0; i < flat.length; i += 2) (x += flat[i]), (y += flat[i + 1]);
  return [x / (flat.length / 2), y / (flat.length / 2)];
}
async function buildTransit() {
  const stations = [];
  const stops = [];
  await eachFeature("pt.geojsonseq", (f) => {
    const p = f.properties;
    const c = centroid(f.geometry).map((v) => Math.round(v * 1e6) / 1e6);
    if (!inBox(c[0], c[1])) return;
    if (p.highway === "bus_stop" && f.geometry.type === "Point") {
      if (p.disused === "yes" || p["disused:highway"]) return;
      stops.push({ c, n: p.name ?? "Bus stop", r: p.local_ref ?? undefined });
      return;
    }
    const isStation = p.railway === "station" || p.railway === "halt" || (p.public_transport === "station" && (p.train === "yes" || p.subway === "yes" || p.light_rail === "yes"));
    if (!isStation || !p.name) return;
    const net = `${p.network ?? ""} ${p.station ?? ""} ${p.subway === "yes" ? "subway" : ""}`.toLowerCase();
    const kind = /underground|subway/.test(net) ? "tube" : /overground/.test(net) ? "overground" : "rail";
    const near = stations.find((s) => s.n === p.name && Math.hypot((s.c[0] - c[0]) * 0.62, s.c[1] - c[1]) < 0.0025);
    // wheelchair = yes / limited / no (OpenStreetMap step-free access), used for step-free journeys
    const w = ["yes", "limited", "no"].includes(p.wheelchair) ? p.wheelchair : undefined;
    if (near) {
      if (near.k === "rail" && kind !== "rail") near.k = kind;
      if (!near.w && w) near.w = w;
      return;
    }
    stations.push({ c, n: p.name, k: kind, l: p.line ?? undefined, w });
  });
  // a bus stop is often mapped twice (stop pole + platform); keep one per name/letter within 25 m
  const uniqStops = stops.filter((s, i) => stops.findIndex((o) => o.n === s.n && o.r === s.r && Math.hypot((o.c[0] - s.c[0]) * 0.62, o.c[1] - s.c[1]) < 0.00025) === i);
  fs.writeFileSync(path.join(OUT, "transit.json"), JSON.stringify({ source: "© OpenStreetMap contributors (ODbL)", stations, stops: uniqStops }));
  console.log(`transit: ${stations.length} stations, ${uniqStops.length} bus stops`);
}

const tmp = process.argv[3] ?? SRC;
const ways = await buildGraph();
await buildBasemap(ways, tmp);
await buildTransit();
