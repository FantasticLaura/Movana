#!/usr/bin/env node
/*
 * Public-transport safety data for Movana → public/data/transit-safety.json
 *
 * Sources (all open data, Open Government Licence):
 *  Only crimes against people are counted: violence and sexual offences, robbery, theft from the person,
 *  public order and weapons (police.uk categories in PERSONAL below).
 *  - British Transport Police (BTP) recorded crime at stations, from data.police.uk street-level crime
 *    (records with location_type "BTP"). police.uk's latest BTP month is used; BTP stopped publishing
 *    there after January 2025, so the window is the last 12 months that include BTP data.
 *  - Metropolitan Police street-level crime within 150 m of each bus stop, latest 12 published months.
 *  - Optional: TfL bus safety data (incidents per bus route). tfl.gov.uk blocks scripted downloads, so
 *    download the spreadsheet in a browser and pass it: node scripts/build-transit-safety.mjs --bus-safety file.csv
 *    (see parseBusSafety below for the columns read).
 *
 * Run (needs internet): NODE_USE_ENV_PROXY=1 node scripts/build-transit-safety.mjs
 * Raw API responses are cached in data-build/police/ (not committed) so re-runs are quick.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CACHE = path.join(ROOT, "data-build/police");
const OUT = path.join(ROOT, "public/data/transit-safety.json");
const transit = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/transit.json"), "utf8"));
fs.mkdirSync(CACHE, { recursive: true });

// Same bounds as the basemap; split into tiles so each police.uk request stays under its 10,000 limit
const [W, S, E, N] = [-0.2227, 51.5054, -0.0966, 51.5806];
const NX = 6, NY = 4;
const BUS_RADIUS_M = 150;
const STATION_MATCH_M = 300;

/* Only crimes against people count as "incidents" for travellers (no shoplifting, burglary, vehicle crime…).
   police.uk's "violent-crime" category includes sexual offences. */
const PERSONAL = new Set(["violent-crime", "robbery", "theft-from-the-person", "public-order", "possession-of-weapons"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const distM = ([a, b], [c, d]) => {
  const k = Math.PI / 180, x = (c - a) * k * Math.cos(((b + d) / 2) * k), y = (d - b) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
};
const months = (last, n) => {
  const [y, m] = last.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }).reverse();
};

async function get(url, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    if (r.status === 503 && url.includes("poly=")) return null; // too many results: caller splits
    await sleep(1000 * (i + 1));
  }
  throw new Error(`failed ${url}`);
}

async function crimesIn(month, w, s, e, n, depth = 0) {
  const file = path.join(CACHE, `${month}_${w.toFixed(4)}_${s.toFixed(4)}_${e.toFixed(4)}_${n.toFixed(4)}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const poly = `${s},${w}:${n},${w}:${n},${e}:${s},${e}`;
  await sleep(120); // police.uk allows 15 requests/s
  const d = await get(`https://data.police.uk/api/crimes-street/all-crime?date=${month}&poly=${poly}`);
  let out;
  if (d === null) {
    if (depth > 3) throw new Error(`too dense ${month}`);
    const mx = (w + e) / 2, my = (s + n) / 2;
    out = [
      ...(await crimesIn(month, w, s, mx, my, depth + 1)),
      ...(await crimesIn(month, mx, s, e, my, depth + 1)),
      ...(await crimesIn(month, w, my, mx, n, depth + 1)),
      ...(await crimesIn(month, mx, my, e, n, depth + 1)),
    ];
  } else {
    // keep only what Movana uses
    out = d.map((c) => ({
      id: c.id,
      t: c.location_type,
      k: c.category,
      c: [Number(c.location.longitude), Number(c.location.latitude)],
      s: c.location.street.name,
    }));
  }
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

async function monthCrimes(month) {
  // A crime on a tile edge can come back from two tiles: keep each police.uk crime id once
  const all = [];
  const seen = new Set();
  for (let i = 0; i < NX; i++)
    for (let j = 0; j < NY; j++) {
      const w = W + ((E - W) * i) / NX, e = W + ((E - W) * (i + 1)) / NX;
      const s = S + ((N - S) * j) / NY, n = S + ((N - S) * (j + 1)) / NY;
      for (const c of await crimesIn(month, w, s, e, n)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        all.push(c);
      }
    }
  return all;
}

const norm = (s) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/^\s*london\s+/, "")
    .replace(/['’.]/g, "")
    .replace(/&/g, "and")
    .replace(/\b(international|station|underground|overground|rail)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Camden-relative band by percentile: top third "high", bottom third "low" */
function bands(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const lo = q(1 / 3), hi = q(2 / 3);
  return (v) => (v > hi ? "high" : v > lo ? "medium" : "low");
}

const top = (counts, n = 3) =>
  Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => [k, v]);

/* Optional TfL bus safety spreadsheet (CSV export). Columns read, case-insensitive:
   route, year, quarter/period, and a count column ("incidents" / "injuries"). One row per incident is also accepted. */
function parseBusSafety(file) {
  const text = fs.readFileSync(file, "utf8");
  const rows = text.split(/\r?\n/).filter(Boolean).map((l) => l.split(",").map((x) => x.replace(/^"|"$/g, "").trim()));
  const head = rows.shift().map((h) => h.toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const iRoute = col(/route/), iCount = col(/incident|injur|count|victims/), iPeriod = col(/year|quarter|period|date/);
  if (iRoute < 0) throw new Error("bus safety file: no 'route' column");
  const byRoute = {};
  const periods = new Set();
  for (const r of rows) {
    const route = r[iRoute]?.toUpperCase();
    if (!route) continue;
    const n = iCount >= 0 ? Number(r[iCount]) || 0 : 1;
    byRoute[route] = (byRoute[route] ?? 0) + n;
    if (iPeriod >= 0 && r[iPeriod]) periods.add(r[iPeriod]);
  }
  const ps = [...periods].sort();
  return { byRoute, period: ps.length ? `${ps[0]} – ${ps[ps.length - 1]}` : "see source file" };
}

async function main() {
  const latest = (await get("https://data.police.uk/api/crime-last-updated")).date.slice(0, 7);
  const metMonths = months(latest, 12);

  // Find the latest month that still has BTP records (BTP stopped publishing to police.uk in 2025)
  let btpLast = null;
  for (const m of months(latest, 36).reverse()) {
    const kx = await crimesIn(m, -0.1300, 51.5280, -0.1180, 51.5340); // King's Cross / Euston
    if (kx.some((c) => c.t === "BTP")) {
      btpLast = m;
      break;
    }
  }
  if (!btpLast) throw new Error("no BTP data found in the last 36 months");
  const btpMonths = months(btpLast, 12);
  console.log(`Met months ${metMonths[0]}..${metMonths.at(-1)}, BTP months ${btpMonths[0]}..${btpMonths.at(-1)}`);

  // Stations: BTP crimes, matched by station name, else nearest station within 300 m
  const st = transit.stations.map((s) => ({ ...s, key: norm(s.n), count: 0, cats: {} }));
  let unmatched = 0;
  for (const m of btpMonths) {
    for (const c of await monthCrimes(m)) {
      if (c.t !== "BTP" || !PERSONAL.has(c.k)) continue;
      const nm = norm(c.s);
      let hits = st.filter((s) => s.key === nm && distM(s.c, c.c) < 1500);
      if (!hits.length) {
        const near = st.map((s) => [s, distM(s.c, c.c)]).filter(([, d]) => d < STATION_MATCH_M).sort((a, b) => a[1] - b[1]);
        hits = near.length ? [near[0][0]] : [];
      }
      if (!hits.length) {
        unmatched++;
        continue;
      }
      // A record names one station; if several entries share it (e.g. Tube + rail Euston), count it once for each
      for (const s of hits) {
        s.count++;
        s.cats[c.k] = (s.cats[c.k] ?? 0) + 1;
      }
    }
    process.stdout.write(".");
  }
  console.log(`\nBTP records not near a station: ${unmatched}`);
  const stBand = bands(st.map((s) => s.count));

  // Bus stops: Met street crime within 150 m
  const stops = transit.stops.map((s) => ({ ...s, count: 0, theft: 0, robbery: 0, violence: 0 }));
  const cell = (c) => `${Math.floor(c[0] / 0.003)}:${Math.floor(c[1] / 0.002)}`;
  const grid = new Map();
  for (const s of stops) {
    const k = cell(s.c);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(s);
  }
  for (const m of metMonths) {
    for (const c of await monthCrimes(m)) {
      if (c.t !== "Force" || !PERSONAL.has(c.k)) continue;
      const [gx, gy] = cell(c.c).split(":").map(Number);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const s of grid.get(`${gx + dx}:${gy + dy}`) ?? []) {
            if (distM(s.c, c.c) > BUS_RADIUS_M) continue;
            s.count++;
            if (c.k === "theft-from-the-person") s.theft++;
            if (c.k === "robbery") s.robbery++;
            if (c.k === "violent-crime") s.violence++;
          }
    }
    process.stdout.write(".");
  }
  console.log();
  const stopBand = bands(stops.map((s) => s.count));

  let bus = null;
  const bi = process.argv.indexOf("--bus-safety");
  if (bi > 0) {
    const b = parseBusSafety(process.argv[bi + 1]);
    const band = bands(Object.values(b.byRoute));
    bus = {
      source: "TfL bus safety data",
      period: b.period,
      routes: Object.fromEntries(Object.entries(b.byRoute).map(([r, n]) => [r, { n, band: band(n) }])),
    };
  }

  const out = {
    generated: new Date().toISOString().slice(0, 10),
    categories: [...PERSONAL],
    stations: {
      source: "British Transport Police via data.police.uk",
      months: [btpMonths[0], btpMonths.at(-1)],
      items: st.map((s) => ({ n: s.n, k: s.k, c: s.c, w: s.w, count: s.count, band: stBand(s.count), top: top(s.cats) })),
    },
    stops: {
      source: "Metropolitan Police via data.police.uk",
      months: [metMonths[0], metMonths.at(-1)],
      radiusM: BUS_RADIUS_M,
      items: stops.map((s) => ({ n: s.n, r: s.r ?? "", c: s.c, count: s.count, theft: s.theft, robbery: s.robbery, violence: s.violence, band: stopBand(s.count) })),
    },
    busRoutes: bus,
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} kB)`);
  const tops = [...st].sort((a, b) => b.count - a.count).slice(0, 6).map((s) => `${s.n} ${s.count}`);
  console.log("Top stations:", tops.join(", "));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
