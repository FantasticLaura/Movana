# Movana (Camden demo)

Interactive build of the Movana design canvas, with CamZen's Camden data
(street lights, crime hotspots, Safe Havens, steps, road noise, police, bike theft)
copied read-only from github.com/rufusgsmith/camzen.

## Run
    npm install
    npm run dev        # local dev server
    npm run build      # static site in dist/
    npm test           # scoring, opening hours, offline fallback

`dist/` is a static site: host it anywhere (GitHub Pages, Netlify, any web server).

## What's built in (works offline)
- **Walking routes**: an in-browser A* router over Camden's OpenStreetMap path network
  (`public/data/walk-graph.json`). Any start and end in Camden gives two options:
  *Fastest* and *Safest for you* (weighted by your needs, preferences, reports and learned streets).
- **Map**: Camden vector tiles (z12–14: streets, names, buildings, parks, water, rail) and label
  fonts, packed into `public/data/basemap.json` and styled in the Movana palette. No tile server needed.
- **Public transport layer**: Tube / Overground / rail stations and bus stops (`public/data/transit.json`).
- **Communities**: WhatsApp-style groups (announcements by the president, chat, member routes,
  members, info). The members and messages are fictional demo content (`src/data/communityDemo.ts`),
  labelled "Demo community" in the app; member route stats are computed live.

## Rebuilding the OpenStreetMap data
Map, routing and transport data are © OpenStreetMap contributors (ODbL). To rebuild them
you need `osmium` and `tippecanoe`, plus a London `.osm.pbf` extract (e.g. from BBBike):

    osmium extract -b -0.222,51.506,-0.097,51.580 london.osm.pbf -o osm/camden.osm.pbf
    # then filter to walkable ways / basemap layers / transit (see scripts/build-data.mjs header)
    node scripts/build-data.mjs osm
    O=osm
    tippecanoe -q -e data-build/tiles -Z12 -z14 --no-tile-compression --simplification=2 \
      --no-feature-limit --no-tile-size-limit \
      -j '{"buildings":[">=","$zoom",14],"roads":["any",["==","c","major"],[">=","$zoom",14],["all",["==","c","minor"],[">=","$zoom",13]]]}' \
      -L roads:$O/basemap-roads.geojsonseq -L buildings:$O/basemap-buildings.geojsonseq \
      -L green:$O/basemap-green.geojsonseq -L water:$O/basemap-water.geojsonseq \
      -L rail:$O/basemap-rail.geojsonseq --force

Label fonts (Open Sans Semibold glyph ranges, from demotiles.maplibre.org) go in
`data-build/fonts/OpenSansSemibold/`. Then pack tiles + fonts into `public/data/basemap.json`:

    node scripts/pack-basemap.mjs

## Public transport (Tube, trains, buses)

Movana compares walking with public transport and recommends one option for your needs.

- **Choose how you travel**, like Citymapper or Google Maps: Walk, Tube, Overground & Elizabeth line,
  National Rail, Bus. Defaults in Profile → *Ways to travel*, per trip in search.
- **Tabs** on the route card (Walk · Tube & rail · Bus) show the best option of each; ★ marks Movana's pick,
  with the reason (time, walking distance, lighting, step-free access, recorded crime at stops/stations).
- **Live journeys** from the TfL Journey Planner (`api.tfl.gov.uk`, `src/lib/tfl.ts`): lines, times, stops,
  disruptions and live lift outages. Works without a key at low volume; for a public release register a free
  app key at api-portal.tfl.gov.uk and add `app_key` to the requests.
- **Walking parts** of each journey are re-planned with Movana's own router and scored like walking routes.
- **Step-free:** Movana first asks TfL for step-free journeys. TfL often finds none (even for buses), so Movana
  then plans normally and checks each station's step-free access from OpenStreetMap (`wheelchair` tag in
  `public/data/transit.json`); London buses are low-floor with a ramp. The app says which check was used.
- **How options are compared** (`optionCost` in `src/lib/transit.ts`): door-to-door minutes including the wait,
  + walking minutes weighted by how unsafe that walking is (3× with Night-safe), + a few minutes for stations
  or stops with more recorded crime, + 2 min per boarding; options that fail a need go last.
- Without internet (or if the preview blocks TfL), the transit tabs say so and walking works as before.

### Incident data (`public/data/transit-safety.json`)

Built by `NODE_USE_ENV_PROXY=1 node scripts/build-transit-safety.mjs` from data.police.uk (Open Government
Licence). Only **crimes against people** are counted: violence and sexual offences, robbery, theft from the
person, public order, weapons.

- **Stations:** British Transport Police records, matched to stations by name. BTP stopped publishing on
  police.uk after **January 2025**, so stations use Feb 2024 – Jan 2025, the latest available.
- **Bus stops:** Metropolitan Police records within 150 m of each stop, latest 12 months.
- Each place is banded *lower than most / about average / higher than most* compared with the other
  stations or stops on the map. police.uk locations are approximate.
- **TfL bus safety data** (incidents per bus route): tfl.gov.uk blocks scripted downloads, so download the
  spreadsheet in a browser, save it as CSV and run the script with `--bus-safety file.csv`; bus routes then
  show their incident counts too.

## Emergency safety tracking (opt-in)

Off by default; switch it on in **Profile → Emergency safety tracking**. When on, Navigate adds:

- **Let me know I got home**: on Start, a check-in deadline (ETA + 5–20 min). If you haven't arrived or tapped
  *I'm safe* by then, an *Are you OK?* card appears; after 60 s without an answer it opens the alert to your help contacts.
- **Voice and vibration directions** (browser speech synthesis, en-GB; mute button on the map).
- **Night map**: darker map with lit streets shown, after sunset (or always / never).
- **Hold-to-SOS**: hold the Help button for 3 s → Call 999 / Alert my contacts.

Limits without a backend: a web page cannot send texts by itself, so alerts open your phone's messages app with
the message and contacts filled in, and you press send. *Call 999* opens the phone dialer.

## Station and bus-stop symbols: permission needed

The map and the Layers sheet's **Map key** use the London Underground and Overground roundels, a red
bus-stop roundel, and the National Rail double-arrow (`src/mapIcons.ts`). These are registered trademarks of
**Transport for London** and the **Rail Delivery Group**. They are fine for a private prototype, but you need
their permission (TfL's design and licensing team; the Rail Delivery Group for the double-arrow) before
publishing the app publicly. Otherwise, swap the SVGs in `src/mapIcons.ts` for generic symbols; the map and
the key both read from that one file.

## Online services (optional)
- Place search: OpenStreetMap Nominatim (limited to Camden), alongside the built-in Camden search.

Your reports, ratings, profile, saved routes, tags and chat messages are saved in the browser (localStorage).
