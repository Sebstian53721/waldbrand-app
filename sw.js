/*
 * Service Worker (0.9.20): Die App startet ohne Netz.
 *
 * - Beim Einrichten lädt er ALLE Dateien der App in einen eigenen Speicher je Version. Fehlt eine, scheitert das Einrichten als
 *   Ganzes und die bisherige Fassung bleibt. Es gibt nie ein Gemisch aus zwei Versionen.
 * - Danach kommt die App immer aus diesem Speicher, auch mit Netz: Bei schwachem Empfang zählt der Start, nicht die neueste Fassung.
 *   Eine neue Version wird im Hintergrund geladen und erst auf Knopfdruck aktiv („Neue Version“, js/app.js) oder wenn die App
 *   überall geschlossen war. Sie lädt nie von selbst neu: Das würde mitten im Einsatz die Prognose verwerfen.
 * - Die Offline-Karte liegt in einem getrennten Speicher (js/offline.js) und übersteht Versionswechsel.
 * - Wetter, OSM und übrige Kacheln laufen unverändert ins Netz; dafür wird hier nichts gespeichert.
 *
 * VERSION muss PARAMS.version entsprechen (tests/offline.test.mjs). Der Browser erkennt eine neue Fassung an geänderten Bytes dieser Datei.
 */
"use strict";
const VERSION = "0.9.20-prototyp";
const APP = `wb-app-${VERSION}`, KARTE = "wb-karte-v1";
// Dateien außerhalb der Liste in index.html; mit ?v= werden sie so gespeichert, wie die App sie anfordert (WB_ASSET).
const DATEN = ["data/dgm25.json", "data/dgm25.bin", "data/fahrzeuge.json", "data/gemeindeteile.json", "data/suche-index.json", "data/rettungspunkte-kwf.json"];
const BILDER = ["vendor/leaflet/images/layers.png", "vendor/leaflet/images/layers-2x.png", "vendor/leaflet/images/marker-icon.png",
  "vendor/leaflet/images/marker-icon-2x.png", "vendor/leaflet/images/marker-shadow.png",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
const START = new URL("./", self.location).href, INDEX = new URL("index.html", START).href;

async function einrichten() {
  const cache = await caches.open(APP);
  const holen = async (pfad) => {
    const url = new URL(pfad, START).href;
    const r = await fetch(url, { cache: "no-cache" }); // beim Server nachfragen, unveränderte Dateien nicht erneut übertragen
    if (!r.ok) throw new Error(`${pfad}: HTTP ${r.status}`);
    return [url, r];
  };
  const [, seite] = await holen("index.html");
  const html = await seite.text();
  const v = (/loader\.js\?v=([^"]+)"/.exec(html) || [])[1];
  if (v !== VERSION) throw new Error(`index.html ist Version ${v}, sw.js ${VERSION}`); // Veröffentlichung läuft noch: später erneut
  const liste = JSON.parse(/id="wb-manifest">([\s\S]*?)<\/script>/.exec(html)[1]);
  const mitV = (p) => `${p}?v=${encodeURIComponent(VERSION)}`;
  const pfade = [mitV("loader.js"), ...[...liste.css, ...liste.js, ...DATEN].map(mitV), ...BILDER];
  // Jede Datei sofort schreiben: Offene, ungelesene Antworten belegen die wenigen Verbindungen des Browsers, das Einrichten bliebe sonst stehen.
  await Promise.all(pfade.map(async (p) => { const [url, r] = await holen(p); await cache.put(url, r); }));
  await cache.put(INDEX, new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })); // zuletzt: erst jetzt ist die Fassung vollständig
}

self.addEventListener("install", (e) => e.waitUntil(einrichten()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // Nur alte Fassungen der App löschen. Offline-Karte und OSM-Daten (js/offline.js) bleiben.
  for (const n of await caches.keys()) if (n.startsWith("wb-app-") && n !== APP) await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener("message", (e) => { if (e.data === "aktivieren") self.skipWaiting(); });

const ausSpeicher = async (name, url, req) => (await (await caches.open(name)).match(url)) || fetch(req);
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (req.mode === "navigate") {
    const ziel = url.origin + url.pathname;
    if (ziel === START || ziel === INDEX) e.respondWith(ausSpeicher(APP, INDEX, req)); // dist/vorschau.html u. a. gehen normal ins Netz
    return;
  }
  if (url.href.startsWith(START)) e.respondWith(ausSpeicher(APP, url.href, req));
  // Nur die Anzeige (<img>) aus dem Speicher; der Abruf beim Laden und Erneuern der Karte (fetch) muss ins Netz.
  else if (req.destination === "image" && url.hostname === "www.wms.nrw.de" && url.searchParams.get("WIDTH") === "1024") e.respondWith(ausSpeicher(KARTE, url.href, req));
});
