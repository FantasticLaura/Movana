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

## Online services (when reachable)
- Map tiles: CARTO Voyager (recoloured to the Movana palette)
- Place search: OpenStreetMap Nominatim (limited to Camden)
- Walking routes: OSRM foot router at routing.openstreetmap.de

Without them the app still works: plain map background, search over Camden data,
and CamZen's cached routes (UCL, Camden Town, King's Cross, Euston, Kentish Town).
Your reports, ratings, profile and groups are saved in the browser (localStorage).
