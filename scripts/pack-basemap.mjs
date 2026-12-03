// Packs the vector tiles (data-build/tiles/{z}/{x}/{y}.pbf, from tippecanoe) and label glyphs
// (data-build/fonts/<stack>/<range>.pbf) into one JSON file, public/data/basemap.json.
// The app reads it through a MapLibre custom protocol, so the map needs no tile server and
// works on hosts that don't serve .pbf files.
import fs from "node:fs";
import path from "node:path";

const root = "data-build";
const out = { tiles: {}, glyphs: {} };
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
for (const f of walk(path.join(root, "tiles")).filter((f) => f.endsWith(".pbf"))) {
  out.tiles[path.relative(path.join(root, "tiles"), f).replace(/\.pbf$/, "").split(path.sep).join("/")] = fs.readFileSync(f).toString("base64");
}
for (const f of walk(path.join(root, "fonts")).filter((f) => f.endsWith(".pbf"))) {
  out.glyphs[path.relative(path.join(root, "fonts"), f).replace(/\.pbf$/, "").split(path.sep).join("/")] = fs.readFileSync(f).toString("base64");
}
fs.writeFileSync("public/data/basemap.json", JSON.stringify(out));
console.log(`${Object.keys(out.tiles).length} tiles, ${Object.keys(out.glyphs).length} glyph ranges → public/data/basemap.json`);
