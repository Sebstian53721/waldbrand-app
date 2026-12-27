// End-to-End-Test des Betriebs ohne Netz (0.9.20), MIT Service Worker. Externe Dienste sind nachgestellt (keine echten Daten).
// „Ohne Netz“ heißt hier: Browser offline UND Testserver abgeschaltet.
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("/opt/node22/lib/node_modules/playwright")); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const OUT = process.env.SHOT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "waldbrand-offline-")); fs.mkdirSync(OUT, { recursive: true });
console.log(`Screenshots: ${OUT}`);
const PORT = Number(process.env.PORT || 8097), BASIS = `http://localhost:${PORT}/waldbrand-app/`;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };
let ersetze = (p, b) => b, fehlt = null, server = null;
const start = () => new Promise((ok) => {
  server = http.createServer((q, r) => {
    const p = decodeURIComponent(q.url.split("?")[0]).replace(/^\/waldbrand-app/, "").replace(/\/$/, "/index.html"), f = path.join(root, p);
    if (!f.startsWith(root) || p === fehlt || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-store" });
    r.end(ersetze(p, fs.readFileSync(f)));
  }).listen(PORT, ok);
});
const stop = () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); });
await start();
let schlecht = 0;
const check = (name, ok, info = "") => { if (!ok) schlecht++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${info !== "" ? ` – ${info}` : ""}`); };

// 1024 × 1024 einfarbiges PNG als Kartenbild
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const teil = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); const l = Buffer.alloc(4), e = Buffer.alloc(4); l.writeUInt32BE(d.length); e.writeUInt32BE((c ^ 0xffffffff) >>> 0); return Buffer.concat([l, b, e]); };
const PNG = (() => { const n = 1024, h = Buffer.alloc(13); h.writeUInt32BE(n, 0); h.writeUInt32BE(n, 4); h[8] = 8; h[9] = 2; const z = Buffer.alloc(1 + n * 3); for (let i = 1; i < z.length; i += 3) { z[i] = 190; z[i + 1] = 225; z[i + 2] = 180; } return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), teil("IHDR", h), teil("IDAT", zlib.deflateSync(Buffer.concat(Array(n).fill(z)))), teil("IEND", Buffer.alloc(0))]); })();
const M = [50.858, 7.335], dy = (m) => m / 111195, dx = (m) => m / (111195 * Math.cos((M[0] * Math.PI) / 180));
const pt = (x, y) => ({ lat: M[0] + dy(y), lon: M[1] + dx(x) }), rect = (a, b, c, d) => [pt(a, b), pt(c, b), pt(c, d), pt(a, d), pt(a, b)];
const OSM = [
  { type: "way", id: 1, tags: { landuse: "meadow" }, geometry: rect(-6000, -6000, 6000, 6000) }, { type: "way", id: 2, tags: { landuse: "forest", leaf_type: "needleleaved" }, geometry: rect(-1500, -1200, 700, 1500) },
  { type: "way", id: 3, tags: { highway: "track", tracktype: "grade1", name: "Testweg" }, geometry: [pt(400, 2200), pt(1300, 1100), pt(2200, 0)] }, { type: "way", id: 4, tags: { highway: "tertiary" }, geometry: [pt(1750, -3000), pt(1750, 3000)] },
  { type: "node", id: 7, lat: pt(1760, 300).lat, lon: pt(1760, 300).lon, tags: { emergency: "fire_hydrant" } }];

const browser = await chromium.launch(), konsole = [];
const zaehl = { overpass: 0, karte: 0, kacheln: 0 };
let cors = true, overpassKaputt = 0;
async function geraet(opt = {}) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, ...opt });
  await c.route((u) => u.hostname !== "localhost", (route) => {
    const u = new URL(route.request().url());
    if (!server.listening) return route.abort("internetdisconnected"); // ohne Netz antworten auch die nachgestellten Dienste nicht
    if (u.hostname === "overpass-api.de") {
      zaehl.overpass++;
      if (overpassKaputt > 0) { overpassKaputt--; return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, contentType: "application/json", body: JSON.stringify({ elements: [], remark: "runtime error: Query timed out" }) }); }
      return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, contentType: "application/json", body: JSON.stringify({ osm3s: { timestamp_osm_base: "SYNTHETISCH" }, elements: OSM }) });
    }
    if (u.hostname === "www.wms.nrw.de" && u.searchParams.get("WIDTH") === "1024") { zaehl.karte++; return route.fulfill({ status: 200, headers: cors ? { "Access-Control-Allow-Origin": "*" } : {}, contentType: "image/png", body: PNG }); }
    zaehl.kacheln++; return route.abort("failed");
  });
  return c;
}
async function seite(c, bestaetigen = true) {
  const p = await c.newPage();
  p.on("pageerror", (e) => konsole.push(`PAGEERROR ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_|CORS policy/.test(m.text())) konsole.push(m.text()); });
  await p.goto(BASIS, { waitUntil: "load" });
  if (bestaetigen) { await p.check("#chk-ack"); await p.click("#btn-ack"); }
  return p;
}
const appDa = (p) => p.waitForFunction(() => navigator.serviceWorker.controller && document.querySelector("#off-stand li.da"), null, { timeout: 20000 });
const flaeche = (p) => p.evaluate(([a, b]) => window.__wb.setIgnitionPoint(a, b, 50), M);
const text = (p, s) => p.evaluate((q) => document.querySelector(q).innerText, s);
try {
  // ------------------------------------------------------------ Gerät A: Vorsorge
  const A = await geraet(); let p = await seite(A);
  await appDa(p);
  await p.click("#tab-info");
  check("Nach dem ersten Öffnen ist die App gespeichert; fehlende OSM-Daten, Karte und Wetter werden benannt", /✓ App/.test(await text(p, "#off-stand")) && (await p.locator("#off-stand li.fehlt").count()) === 3);
  await p.click("#btn-off-laden");
  await p.waitForFunction(() => /Geladen\.|Nicht vollständig/.test(document.getElementById("off-lauf").innerText), null, { timeout: 60000 });
  check("Vorsorge: vier OSM-Abfragen, Karte vollständig", zaehl.overpass === 4 && (await p.locator("#off-stand li.da").count()) === 3, `${zaehl.overpass} OSM, ${zaehl.karte} Kartenbilder, ${(await text(p, "#off-lauf")).trim()}`);
  await p.evaluate(() => { const e = document.querySelector("#sec-offline"); e.scrollIntoView(); }); await p.screenshot({ path: path.join(OUT, "offline-vorsorge.png") });
  const netz = zaehl.karte;
  const da = await p.waitForFunction(() => [...document.querySelectorAll(".leaflet-ersatz-pane img")].some((i) => i.naturalWidth === 1024 && getComputedStyle(i).opacity === "1"), null, { timeout: 8000 }).then(() => true, () => false);
  check("Mit Netz, aber ohne Luftbild: Offline-Karte ist sichtbar und kommt vom Gerät", da && zaehl.karte === netz, `${zaehl.karte - netz} Abrufe beim Dienst`);
  await p.close();

  // ------------------------------------------------------------ Kaltstart ohne Netz
  await stop(); await A.setOffline(true);
  p = await seite(A);
  await p.waitForFunction(() => window.__wb && window.__wb.state.dem && window.__wb.state.vehicles.length > 0, null, { timeout: 20000 });
  const kopf = await text(p, "#hdr-offline");
  check("Kaltstart ohne Netz: App, Geländemodell und Fahrzeuge da, Kopfzeile nennt Ausfall und Bestand", /KEIN NETZ/.test(kopf) && /Vom Gerät: OSM-Daten, Karte/.test(kopf), kopf);
  await p.waitForFunction(() => [...document.querySelectorAll(".leaflet-ersatz-pane img")].filter((i) => i.naturalWidth === 1024).length > 0, null, { timeout: 15000 });
  check("Offline-Karte erscheint von selbst unter dem ausgefallenen Luftbild", true, `${await p.locator(".leaflet-ersatz-pane img").count()} Bilder`);
  await p.fill("#sx-input", "Seelscheid"); await p.waitForSelector("#sx-list [role=option]", { timeout: 10000 });
  check("Ortssuche ohne Netz", (await p.locator("#sx-list [role=option]").count()) > 0); await p.click("#sx-clear");
  await flaeche(p); await p.click("#tab-lage"); await p.click("#btn-osm");
  await p.waitForFunction(() => /Gerätespeicher/.test(document.getElementById("osm-status").innerText), null, { timeout: 10000 });
  check("OSM-Daten kommen vom Gerät, mit Ladezeit; doppelte Elemente sind entfernt", (await p.evaluate(() => window.__wb.state.osm.json.elements.length)) === OSM.length, (await text(p, "#osm-status")).replace(/\s+/g, " ").slice(0, 150));
  await p.evaluate(() => window.__wb.useSampleWeather()); await p.evaluate(() => window.__wb.run());
  const l = await p.evaluate(() => ({ osm: !!window.__wb.state.run.osmApplied, hang: window.__wb.state.run.terrain.hang, f: window.__wb.state.sug.vehicles.length, ha: window.__wb.state.run.metrics.perH.length }));
  check("Prognose und Einsatzvorschläge ohne Netz, mit Brennstoffkarte und Hang", l.osm && l.hang && l.f > 0 && l.ha === 4, JSON.stringify(l));
  await p.screenshot({ path: path.join(OUT, "offline-lage.png") });
  await p.click("#btn-osm-frisch");
  await p.waitForFunction(() => /nicht aus dem Netz geladen/.test(document.getElementById("osm-status").innerText), null, { timeout: 10000 });
  check("Neu laden ohne Netz: Grund genannt, Bestand bleibt in Gebrauch", /Gerätespeicher/.test(await text(p, "#osm-status")));
  // Ebenenwahl
  await p.evaluate(() => window.__wb.setBase("Offline-Karte (Topografie)")); await p.waitForTimeout(500);
  check("Offline-Karte als Hintergrund wählbar, keine Störungsmeldung, kein doppeltes Bild", (await p.locator(".leaflet-ersatz-pane img").count()) === 0 && (await p.locator(".leaflet-tile-pane img").count()) > 0 && !/lädt nicht/.test(await text(p, "#hdr-status")));

  // ------------------------------------------------------------ Lage-Datei ohne Netz: A sichert, B öffnet
  const fzg = await p.evaluate((m) => { const s = window.__wb, v = s.state.vehicles.find((x) => x.verfuegbar); s.manual().drop({ id: v.id, label: v.funkrufname || v.id, vehicle: v }, m[0] - 0.012, m[1] - 0.012); s.setWindOverride(window.Windrose.setDirection(window.Windrose.emptyOverride(), 200)); return v.id; }, M);
  await p.click("#tab-protokoll");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#btn-lage-sichern")]);
  const datei = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(datei);
  const roh = JSON.parse(zlib.gunzipSync(fs.readFileSync(datei)).toString());
  check("Lage-Datei gesichert, gepackt, mit Testhinweis", roh.typ === "waldbrand-lage" && /TESTVERSION/.test(roh.hinweis) && roh.daten.osm.json.elements.length === OSM.length, dl.suggestedFilename());
  const soll = await p.evaluate(() => ({ poly: window.__wb.state.poly, wx: window.__wb.state.wx }));
  await start();
  const B = await geraet(); let q = await seite(B); await appDa(q); await stop(); await B.setOffline(true);
  await q.click("#tab-protokoll");
  await q.setInputFiles("#file-lage", { name: "x.json", mimeType: "application/json", buffer: Buffer.from('{"typ":"anders"}') });
  await q.waitForFunction(() => /keine Lage-Datei/.test(document.getElementById("lage-status").innerText));
  check("Fremde Datei wird abgelehnt, nichts übernommen", await q.evaluate(() => !window.__wb.state.poly));
  await q.setInputFiles("#file-lage", datei); await q.waitForSelector("#modal-lage:not([hidden])");
  const vorschau = await text(q, "#lage-inhalt"); await q.screenshot({ path: path.join(OUT, "lage-oeffnen.png") });
  check("Vor der Übernahme: Zeitpunkt, Beispielwetter und Windüberschreibung genannt", /Gesichert am/.test(vorschau) && /BEISPIELDATEN/.test(vorschau) && /MANUELL ÜBERSCHRIEBEN/.test(vorschau), vorschau.replace(/\s+/g, " ").slice(0, 220));
  const ausschnitt = await q.evaluate(() => window.__wb.map.getBounds().toBBoxString());
  await q.click("#btn-lage-uebernehmen"); await q.waitForFunction(() => /übernommen/.test(document.getElementById("lage-status").innerText));
  const ist = await q.evaluate(() => ({ poly: window.__wb.state.poly, wx: window.__wb.state.wx, wind: window.__wb.windOverride().dirDeg, man: window.__wb.manual().store.all.map((r) => r.id), karte: window.__wb.map.getBounds().toBBoxString(), run: !!window.__wb.state.run }));
  check("Zweites Gerät ohne Netz: gleiche Fläche, Wetter, Wind, Fahrzeug; keine alte Prognose, Kartenausschnitt bleibt", JSON.stringify(ist.poly) === JSON.stringify(soll.poly) && JSON.stringify(ist.wx.rows) === JSON.stringify(soll.wx.rows) && ist.wind === 200 && ist.man.join() === fzg && !ist.run && ist.karte === ausschnitt);
  await q.evaluate(() => window.__wb.run());
  check("Zweites Gerät rechnet damit eine Prognose", await q.evaluate(() => !!window.__wb.state.run.osmApplied && window.__wb.state.sug.vehicles.some((v) => v.moved)));
  await B.close(); await A.close();

  // ------------------------------------------------------------ Neue Version: nichts lädt von selbst neu, kein Gemisch
  await start();
  const C = await geraet(); p = await seite(C); await appDa(p);
  const NEU = "9.9.9-test"; ersetze = (f, b) => (/\.(html|js)$/.test(f) ? Buffer.from(b.toString("utf8").replaceAll(VERSION, NEU)) : b);
  fehlt = "/js/model.js";
  await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update().catch(() => {}); }); await p.waitForTimeout(1500);
  check("Unvollständig geladene neue Version wird verworfen, die alte bleibt", await p.evaluate(() => document.getElementById("hdr-update").hidden));
  fehlt = null;
  await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
  await p.waitForSelector("#hdr-update:not([hidden])", { timeout: 15000 });
  await p.reload(); await p.waitForSelector("#hdr-update:not([hidden])", { timeout: 15000 });
  const alt = await text(p, "#hdr-version");
  await Promise.all([p.waitForEvent("load"), p.click("#hdr-update")]); await p.waitForTimeout(800);
  const neu = await text(p, "#hdr-version"), speicher = await p.evaluate(() => caches.keys());
  check("Neue Version erst auf Knopfdruck aktiv, alter Startspeicher danach weg", alt.includes(VERSION) && neu.includes(NEU) && speicher.filter((n) => n.startsWith("wb-app-")).length === 1, `${alt} → ${neu}`);
  ersetze = (f, b) => b; await C.close();

  // ------------------------------------------------------------ Kartendienst ohne CORS, Overpass mit unvollständiger Antwort
  cors = false; const D = await geraet(); p = await seite(D); await appDa(p);
  const r = await p.evaluate(async () => {
    const b = window.WbOffline.gebiet(window.__wb.state.dem ? window.__wb.state.dem.meta : (await window.__wb.demReady(), window.__wb.state.dem.meta));
    await window.WbOffline.karteLaden(b); return { karte: !!(await window.WbOffline.stand()).karte, b };
  });
  check("Kartendienst ohne CORS-Freigabe: Karte trotzdem gespeichert und als Bild geprüft", r.karte);
  overpassKaputt = 1; let n0 = zaehl.overpass;
  await p.evaluate(async (b) => { await window.WbOffline.osmLaden(b, (t, s) => window.Osm.fetchOsm(t, window.APP_CONFIG.overpassUrl, s), { pauseMs: 5, wartenMs: 5 }); }, r.b);
  check("Overpass-Antwort mit Zeitüberschreitung (HTTP 200) wird wiederholt, nicht gespeichert", zaehl.overpass - n0 === 5);
  overpassKaputt = 99; const alterLauf = await p.evaluate(async () => (await window.WbOffline.stand()).osm.lauf);
  const gescheitert = await p.evaluate((b) => window.WbOffline.osmLaden(b, (t, s) => window.Osm.fetchOsm(t, window.APP_CONFIG.overpassUrl, s), { pauseMs: 5, wartenMs: 5 }).then(() => "", (e) => e.message), r.b);
  check("Gescheitertes Erneuern lässt den alten OSM-Bestand stehen", !!gescheitert && alterLauf === await p.evaluate(async () => (await window.WbOffline.stand()).osm.lauf), gescheitert);
  await p.click("#tab-info"); await p.click("#btn-off-weg"); await p.waitForFunction(() => /gelöscht/.test(document.getElementById("off-lauf").innerText));
  check("Offline-Daten löschen: Karte und OSM weg, App bleibt", await p.evaluate(async () => { const s = await window.WbOffline.stand(); return s.app && !s.osm && !s.karte; }));
  // Bedienbarkeit auf dem Handy
  await p.setViewportSize({ width: 375, height: 667 }); await p.waitForTimeout(300);
  check("Handy: Karte „Betrieb ohne Netz“ läuft nicht seitlich über", await p.evaluate(() => { const e = document.getElementById("sec-offline"); return e.scrollWidth <= e.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }));
  await p.evaluate(() => document.querySelector("#sec-offline").scrollIntoView()); await p.screenshot({ path: path.join(OUT, "offline-handy.png") });
  await D.close();
  check("Keine Fehler in der Konsole", konsole.length === 0, konsole.slice(0, 5).join(" | "));
} catch (e) { check("Testablauf", false, e.stack); }
await browser.close(); await stop().catch(() => {});
console.log(schlecht ? `\n${schlecht} FEHLGESCHLAGEN` : "\nAlles bestanden"); process.exit(schlecht ? 1 : 0);
