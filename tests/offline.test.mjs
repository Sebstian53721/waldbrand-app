// 0.9.20: Betrieb ohne Netz (sw.js, js/offline.js) und Lage-Datei (js/lagedatei.js)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
require("../js/validate.js");
const O = require("../js/offline.js"), L = require("../js/lagedatei.js");
const rd = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const META = JSON.parse(rd("data/dgm25.json"));
const NOW = Date.UTC(2026, 11, 27, 12), V = "0.9.20-prototyp";

test("sw.js: Version gleich, alle Daten- und Bilddateien gelistet und vorhanden", () => {
  const sw = rd("sw.js");
  assert.equal(/const VERSION = "([^"]+)"/.exec(sw)[1], JSON.parse(rd("package.json")).version);
  const listen = [...sw.matchAll(/const (?:DATEN|BILDER) = \[([\s\S]*?)\]/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
  for (const f of listen) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} fehlt`);
  for (const f of fs.readdirSync(path.join(ROOT, "data"))) assert.ok(listen.includes(`data/${f}`), `data/${f} fehlt in sw.js`);
  for (const i of JSON.parse(rd("manifest.webmanifest")).icons) assert.ok(listen.includes(i.src));
});

test("Vorsorgegebiet: deckt das Rechengebiet überall in der Gemeinde, OSM-Teile decken das Gebiet lückenlos", () => {
  const Grid = require("../js/grid.js"), b = O.gebiet(META);
  const gem = JSON.parse(rd("data/gemeindeteile.json"));
  const ecken = []; (function lauf(x) { if (Array.isArray(x) && typeof x[0] === "number" && x.length === 2) ecken.push(x); else if (x && typeof x === "object") Object.values(x).forEach(lauf); })(gem);
  const punkte = ecken.map(([p, q]) => (p > q ? [p, q] : [q, p])).filter(([la, lo]) => la > 50 && la < 52 && lo > 6 && lo < 9);
  assert.ok(punkte.length > 50);
  const G = Grid.makeGrid ? Grid : globalThis.Grid;
  for (const f of [0, 1]) { // äußerste Punkte in Breite und Länge
    const s = punkte.slice().sort((p, q) => p[f] - q[f]);
    for (const p of [s[0], s[s.length - 1]]) assert.ok(O.deckt(b, G.makeGrid(p[0], p[1], 5000, 25, ["x"]).bounds), `Rechengebiet um ${p} nicht gedeckt`);
  }
  const t = O.teile(b);
  assert.equal(t.length, 4);
  assert.ok(Math.abs(t[0].north - t[2].south) < 1e-12 && Math.abs(t[0].east - t[1].west) < 1e-12 && t[3].north === b.north && Math.abs(t[3].east - b.east) < 1e-12);
});

test("OSM vereinen: doppelte Elemente einmal, Reihenfolge wie Overpass, nur Elemente am Rechengebiet", () => {
  const g = (id, la, lo) => ({ type: "way", id, tags: {}, geometry: [{ lat: la, lon: lo }, { lat: la + 0.01, lon: lo + 0.01 }] });
  const a = { osm3s: { timestamp_osm_base: "2026-12-02" }, elements: [g(5, 1, 1), { type: "relation", id: 1, members: [{ type: "way", geometry: [{ lat: 1, lon: 1 }] }] }, { type: "node", id: 9, lat: 1, lon: 1 }] };
  const b = { osm3s: { timestamp_osm_base: "2026-12-01" }, elements: [g(3, 1, 1), g(5, 1, 1), { type: "way", id: 5, center: { lat: 1, lon: 1 } }, g(7, 9, 9), { type: "way", id: 8 }] };
  const m = O.osmVereinen([a, b], { south: 0.5, north: 1.5, west: 0.5, east: 1.5 });
  assert.deepEqual(m.elements.map((e) => `${e.type}/${e.id}/${e.center ? "m" : "g"}`), ["way/3/g", "way/5/g", "relation/1/g", "node/9/g", "way/5/m"]);
  assert.equal(m.osm3s.timestamp_osm_base, "2026-12-01"); // ältester Stand
  // Fläche, die das Gebiet ganz umschließt, bleibt
  const um = { type: "way", id: 1, geometry: [{ lat: 0, lon: 0 }, { lat: 2, lon: 0 }, { lat: 2, lon: 2 }, { lat: 0, lon: 2 }] };
  assert.equal(O.osmVereinen([{ elements: [um] }], { south: 0.9, north: 1.1, west: 0.9, east: 1.1 }).elements.length, 1);
});

test("Offline-Karte: Bilder decken das Gebiet, begrenzte Zahl, Adresse wie Leaflet sie rechnet", () => {
  const u = O.kartenBilder(O.gebiet(META));
  assert.equal(new Set(u).size, u.length);
  assert.ok(u.length > 60 && u.length < 140, `${u.length} Bilder`);
  const HALB = Math.PI * 6378137, bb = u.filter((x) => { const q = new URL(x).searchParams.get("BBOX").split(",").map(Number); return Math.abs(q[2] - q[0] - (2 * HALB) / 2 ** 13) < 1; }).map((x) => new URL(x).searchParams.get("BBOX").split(",").map(Number));
  const mx = (l) => (l / 180) * HALB, my = (l) => (Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360)) / Math.PI) * HALB;
  assert.ok(Math.min(...bb.map((q) => q[0])) <= mx(META.west) && Math.max(...bb.map((q) => q[2])) >= mx(META.east));
  assert.ok(Math.min(...bb.map((q) => q[1])) <= my(META.south) && Math.max(...bb.map((q) => q[3])) >= my(META.north));
});

const daten = () => ({
  poly: [[50.85, 7.33], [50.86, 7.33], [50.86, 7.34]], polyCircle: null,
  wx: { source: "Open-Meteo", kind: "live", fetchedAt: NOW - 3600e3, lat: 50.85, lon: 7.33, rows: [{ t: NOW, tempC: 20, rh: 40, precipMm: 0, windKmh: 10, windDirDeg: 270, gustKmh: null }] },
  overrides: { windKmh: 33 }, windOv: { dirDeg: 180, kmh: null, gustKmh: null, schedule: [{ id: "x", t: NOW, dirDeg: 10, kmh: 5 }] },
  manualWater: [{ id: "manuell/1", lat: 50.85, lon: 7.33, verified: true }], waterEdits: { "node/5": { verified: true, wasserTyp: "hydrant", lat: 3 } }, dismissed: ["sa1"],
  fahrzeuge: [{ id: "f1", label: "TLF", lat: 50.85, lon: 7.33, locked: true }], einstellungen: { brennstoff: "laubwald", teil: "auto", maxAnf: 60, tw: { wind: false, moisture: true } },
  osm: { json: { osm3s: { timestamp_osm_base: "2026" }, elements: [{ type: "node", id: 5, lat: 50.85, lon: 7.33, tags: { emergency: "fire_hydrant" } }] }, bounds: { south: 50.8, west: 7.2, north: 50.9, east: 7.4 }, loadedAt: NOW - 864e5 },
});
const pr = (d, kopf = {}) => L.pruefen(JSON.parse(JSON.stringify({ ...L.bauen(d, { version: V, now: NOW - 1000 }), ...kopf })), { now: NOW, version: V });

test("Lage-Datei: Eingaben kommen unverändert an", () => {
  const d = daten(), { fehler, lage, hinweise } = pr(d);
  assert.equal(fehler, null); assert.deepEqual(hinweise, []);
  assert.deepEqual(lage.poly, d.poly); assert.deepEqual(lage.wx, d.wx); assert.deepEqual(lage.overrides, d.overrides);
  assert.equal(lage.wind.dirDeg, 180); assert.equal(lage.wind.schedule.length, 1);
  assert.deepEqual(lage.osm.json.elements, d.osm.json.elements); assert.deepEqual(lage.waterEdits, { "node/5": { verified: true, wasserTyp: "hydrant" } });
  assert.deepEqual(lage.fahrzeuge, d.fahrzeuge); assert.deepEqual(lage.einstellungen, d.einstellungen); assert.deepEqual(lage.dismissed, ["sa1"]);
});

test("Lage-Datei: Fremddaten werden nicht durchgereicht", () => {
  for (const x of [null, 5, [], {}, { typ: "waldbrand-lage", format: 1 }]) assert.ok(L.pruefen(x, { now: NOW, version: V }).fehler);
  assert.ok(pr(daten(), { format: 2 }).fehler);
  const p = daten(); p.poly[1] = [950, 7]; assert.ok(pr(p).fehler, "Koordinate außerhalb");
  const b = daten(), boese = "<img src=x onerror=alert(1)>";
  b.wx.source = boese; b.wx.fetchedAt = NOW + 9e9; b.wx.kind = "echt"; b.wx.rows[0].windKmh = "50"; b.overrides = { windKmh: 9999, rh: 50, __proto__x: 1 };
  b.manualWater.push({ id: boese, lat: 1, lon: 1 }); b.waterEdits[boese] = { x: 1 }; b.waterEdits["node/6"] = { notiz: boese, o: { a: 1 }, flow_lpm: -5 };
  b.fahrzeuge.push({ id: boese, lat: 1, lon: 1 }, { id: "f2", label: boese, lat: 1, lon: 1 }); b.dismissed.push(boese); b.fremd = boese;
  const { lage } = pr(b);
  assert.ok(!JSON.stringify(lage).includes("onerror"));
  assert.equal(lage.wx.fetchedAt, NOW, "Stand in der Zukunft gälte als frisch");
  assert.equal(lage.wx.kind, "sample"); assert.equal(lage.wx.rows[0].windKmh, null);
  assert.deepEqual(lage.overrides, { rh: 50 }); assert.deepEqual(lage.waterEdits["node/6"], {}); assert.equal(lage.fahrzeuge[1].label, "f2");
  assert.ok(!("fremd" in lage));
});

test("Lage-Datei: andere Version und fehlende OSM-Daten werden gemeldet", () => {
  const d = daten(); d.osm = null;
  const { hinweise } = pr(d, { version: "0.9.99" });
  assert.equal(hinweise.length, 2); assert.match(hinweise[0], /0\.9\.99/); assert.match(hinweise[1], /OSM/);
});
