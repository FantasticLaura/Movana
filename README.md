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

## Online services (optional)
- Place search: OpenStreetMap Nominatim (limited to Camden), alongside the built-in Camden search.

Your reports, ratings, profile, saved routes, tags and chat messages are saved in the browser (localStorage).
