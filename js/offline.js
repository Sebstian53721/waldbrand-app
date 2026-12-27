/*
 * Daten für den Betrieb ohne Netz (0.9.20). Speicher: Cache Storage dieses Browsers, getrennt vom Startspeicher der App (sw.js).
 *
 * - OSM-Daten: das ganze Vorsorgegebiet (Ausschnitt des Geländemodells = Gemeinde + 5 km) in vier Abfragen von je rund 10 × 11 km. Das ist die
 *   Größe, die die App auch sonst je Brandfläche abfragt. Dazu die zuletzt von Hand geladenen Daten.
 * - Offline-Karte: Topografische Karte NRW (DTK) in Bildern von 1024 × 1024 Punkten für drei Zoomstufen, rund 100 Abrufe.
 *   Gespeichert wird nur diese Karte: Die Lizenz (dl-de/zero-2-0, kleine Maßstäbe dl-de/by-2-0) erlaubt es. Kacheln von OpenStreetMap
 *   werden nicht auf Vorrat geladen.
 * - Antwortet der Kartendienst ohne CORS-Freigabe, ist das Bild für die App „undurchsichtig“: speicherbar, aber nicht lesbar. Dann
 *   prüft bildOk(), ob es sich als Bild öffnen lässt, sonst läge womöglich eine Fehlermeldung im Speicher.
 */
(function (root) {
  "use strict";
  const OSM = "wb-osm-v1", KARTE = "wb-karte-v1";
  const TEILE = 2;                    // 2 × 2 OSM-Abfragen
  const RAND = 0.005;                 // Grad; damit das Rechengebiet am Gemeinderand sicher innen liegt
  const STUFEN = [13, 14, 15], PX = 1024;
  const OSM_ALT_TAGE = 30;            // [A] danach Hinweis „neu laden“
  const HALB = Math.PI * 6378137;     // halbe Kantenlänge der Web-Mercator-Welt

  // ------------------------------------------------------------------ Rechnen (ohne Browser prüfbar)
  /** Vorsorgegebiet aus den Metadaten des Geländemodells. */
  const gebiet = (m) => ({ south: m.south - RAND, west: m.west - RAND, north: m.north + RAND, east: m.east + RAND });
  const deckt = (a, b, tol = 1e-4) => !!a && !!b && b.south >= a.south - tol && b.north <= a.north + tol && b.west >= a.west - tol && b.east <= a.east + tol;
  function teile(b, n = TEILE) {
    const aus = [], dy = (b.north - b.south) / n, dx = (b.east - b.west) / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) aus.push({ south: b.south + j * dy, west: b.west + i * dx, north: b.south + (j + 1) * dy, east: b.west + (i + 1) * dx });
    return aus;
  }
  function beruehrt(el, b) {
    let s = Infinity, n = -Infinity, w = Infinity, o = -Infinity;
    const p = (q) => { if (!q || typeof q.lat !== "number" || typeof q.lon !== "number") return; s = Math.min(s, q.lat); n = Math.max(n, q.lat); w = Math.min(w, q.lon); o = Math.max(o, q.lon); };
    p(el); p(el.center); (el.geometry || []).forEach(p);
    for (const m of el.members || []) { p(m); (m.geometry || []).forEach(p); }
    return s <= b.north && n >= b.south && w <= b.east && o >= b.west;
  }
  /**
   * Teilabfragen zusammenführen, doppelte Elemente entfernen, auf das Rechengebiet beschränken. Reihenfolge wie bei Overpass
   * (Block mit Geometrie: Wege, Relationen; Block mit Mittelpunkt: Punkte, Wege; je nach Nummer): Bei gleichrangigen Flächen gewinnt
   * im Modell die spätere, die Prognose hinge sonst davon ab, ob die Daten aus dem Speicher oder aus dem Netz kommen.
   */
  function osmVereinen(jsons, b) {
    const m = new Map(), RANG = { node: 0, way: 1, relation: 2 };
    for (const j of jsons) for (const el of (j && j.elements) || []) {
      const block = el.geometry || el.members ? 0 : 1, k = `${block}/${el.type}/${el.id}`;
      if (!m.has(k) && (!b || beruehrt(el, b))) m.set(k, [block, RANG[el.type] ?? 3, el.id, el]);
    }
    const elements = [...m.values()].sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]).map((x) => x[3]);
    const staende = jsons.map((j) => j && j.osm3s && j.osm3s.timestamp_osm_base).filter(Boolean).sort();
    return { version: 0.6, osm3s: { timestamp_osm_base: staende[0] || null }, elements }; // der älteste Stand gilt
  }

  const merc = (lat, lon) => [(lon / 180) * HALB, (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) * HALB];
  /** Adresse eines Kartenbildes. Dieselbe Funktion für Speichern und Anzeigen, sonst fände der Service Worker das Bild nicht. */
  function kartenUrl(z, x, y) {
    const k = (2 * HALB) / 2 ** z * (PX / 256), f = (v) => v.toFixed(3);
    return "https://www.wms.nrw.de/geobasis/wms_nw_dtk?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=nw_dtk_col&STYLES=&FORMAT=image/png&TRANSPARENT=false"
      + `&SRS=EPSG:3857&WIDTH=${PX}&HEIGHT=${PX}&BBOX=${f(x * k - HALB)},${f(HALB - (y + 1) * k)},${f((x + 1) * k - HALB)},${f(HALB - y * k)}`;
  }
  function kartenBilder(b) {
    const aus = [], [x0, y0] = merc(b.south, b.west), [x1, y1] = merc(b.north, b.east);
    for (const z of STUFEN) {
      const k = (2 * HALB) / 2 ** z * (PX / 256), t = (v) => Math.floor(v / k);
      for (let y = t(HALB - y1); y <= t(HALB - y0); y++) for (let x = t(x0 + HALB); x <= t(x1 + HALB); x++) aus.push(kartenUrl(z, x, y));
    }
    return aus;
  }

  // ------------------------------------------------------------------ Speicher
  const moeglich = () => { try { return !!root.caches && !!(root.navigator && navigator.serviceWorker) && root.isSecureContext !== false; } catch { return false; } };
  const adr = (name) => new URL(`offline-speicher/${name}`, root.location.href).href; // nur Schlüssel, wird nie abgerufen
  async function lies(name, schluessel) {
    try { const r = await (await caches.open(name)).match(adr(schluessel)); return r ? await r.json() : null; } catch { return null; }
  }
  const schreib = async (name, schluessel, wert) => (await caches.open(name)).put(adr(schluessel), new Response(JSON.stringify(wert), { headers: { "Content-Type": "application/json" } }));
  const warte = (ms, signal) => new Promise((ok, nein) => {
    const t = setTimeout(ok, ms);
    if (signal) signal.addEventListener("abort", () => { clearTimeout(t); nein(new Error("abgebrochen")); }, { once: true });
  });

  /** Zuletzt von Hand geladene OSM-Daten merken (überstehen das Schließen der App). */
  async function osmMerken(json, bounds, loadedAt = Date.now()) {
    if (!moeglich()) return;
    try { await schreib(OSM, "osm/letzte", { bounds, loadedAt, json }); } catch (e) { console.warn("OSM-Daten nicht gespeichert:", e.message); }
  }
  /** OSM-Daten aus dem Speicher für ein Rechengebiet; null, wenn keine passen. teilweise = auch, wenn sie es nur zum Teil decken. */
  async function osmFuer(b, teilweise) {
    if (!moeglich()) return null;
    const auswahl = [];
    const meta = await lies(OSM, "osm/meta"), letzte = await lies(OSM, "osm/letzte");
    if (meta) auswahl.push(meta);
    if (letzte) auswahl.push(letzte);
    const passt = (a) => deckt(a.bounds, b) || (teilweise && a.bounds.south < b.north && a.bounds.north > b.south && a.bounds.west < b.east && a.bounds.east > b.west);
    const a = auswahl.filter(passt).sort((p, q) => deckt(q.bounds, b) - deckt(p.bounds, b) || q.loadedAt - p.loadedAt)[0];
    if (!a) return null;
    let jsons = [a.json];
    if (a.lauf) { // nur die Teile lesen, die das Rechengebiet berühren
      const noetig = teile(a.bounds).map((t, k) => [t, k]).filter(([t]) => t.south <= b.north && t.north >= b.south && t.west <= b.east && t.east >= b.west);
      jsons = await Promise.all(noetig.map(([, k]) => lies(OSM, `osm/${a.lauf}/${k}`)));
      if (jsons.some((j) => !j)) return null;
    }
    return { json: osmVereinen(jsons, b), bounds: a.bounds, loadedAt: a.loadedAt };
  }
  /** Vorsorgegebiet laden. Der alte Bestand gilt, bis der neue vollständig ist. */
  async function osmLaden(b, abruf, { melde = () => {}, signal, pauseMs = 3000, wartenMs = 30000 } = {}) {
    const lauf = String(Date.now()), t = teile(b);
    let anzahl = 0;
    const weg = async (behalten) => { const c = await caches.open(OSM); for (const r of await c.keys()) { const m = /\/osm\/(\d+)\//.exec(r.url); if (m && m[1] !== behalten) await c.delete(r); } };
    const alt = await lies(OSM, "osm/meta");
    try {
      for (let k = 0; k < t.length; k++) {
        if (k) await warte(pauseMs, signal); // Rücksicht auf den öffentlichen Dienst
        for (let versuch = 1; ; versuch++) {
          melde(`OSM-Daten: Teil ${k + 1} von ${t.length}${versuch > 1 ? `, Versuch ${versuch}` : ""} …`);
          try {
            const j = await abruf(t[k], signal);
            // Overpass meldet eine abgebrochene Abfrage mit HTTP 200 und „remark“ – unvollständige Daten nicht als Bestand speichern
            if (!Array.isArray(j.elements) || (j.remark && /error|timed out|out of memory/i.test(j.remark))) throw new Error("Antwort unvollständig");
            anzahl += j.elements.length;
            await schreib(OSM, `osm/${lauf}/${k}`, j);
            break;
          } catch (e) {
            if ((signal && signal.aborted) || versuch >= 3 || e.name === "QuotaExceededError") throw e;
            await warte(wartenMs, signal);
          }
        }
      }
      if (!anzahl) throw new Error("Dienst lieferte keine Daten");
      await schreib(OSM, "osm/meta", { bounds: b, loadedAt: Date.now(), lauf, anzahl });
      await weg(lauf);
    } catch (e) { await weg(alt && alt.lauf).catch(() => {}); throw e; }
  }

  const bildOk = (url) => new Promise((fertig) => { const i = new Image(); i.onload = () => fertig(i.naturalWidth === PX); i.onerror = () => fertig(false); i.src = url; });
  /** Offline-Karte laden. Vorhandene Bilder werden übersprungen (Fortsetzen nach Abbruch), mit neu = true ersetzt. */
  async function karteLaden(b, { melde = () => {}, signal, neu = false } = {}) {
    const c = await caches.open(KARTE), urls = kartenBilder(b), offen = [];
    for (const u of urls) if (neu || !(await c.match(u))) offen.push(u);
    let fertig = urls.length - offen.length, fehler = 0, inFolge = 0, ohneCors = false;
    const eins = async (u) => {
      let r = null;
      if (!ohneCors) {
        try { r = await fetch(u, { signal, cache: "no-cache" }); } catch (e) { if (signal && signal.aborted) throw e; }
        if (r && !(r.ok && /^image\//.test(r.headers.get("Content-Type") || ""))) throw new Error(`Kartendienst: HTTP ${r.status}`);
      }
      if (!r) {
        r = await fetch(u, { signal, mode: "no-cors", cache: "no-cache" }); // ohne Netz wirft auch das
        ohneCors = true;
      }
      const vorher = await c.match(u);
      await c.put(u, r);
      if (!(await bildOk(u))) { if (vorher) await c.put(u, vorher); else await c.delete(u); throw new Error("kein lesbares Kartenbild"); }
    };
    const arbeiter = async () => {
      while (offen.length) {
        if (signal && signal.aborted) throw new Error("abgebrochen");
        const u = offen.shift();
        try { await eins(u); fertig++; inFolge = 0; } catch (e) {
          if ((signal && signal.aborted) || e.name === "QuotaExceededError") throw e;
          fehler++;
          if (++inFolge >= 6) throw new Error(`Kartendienst nicht erreichbar (${e.message})`);
        }
        melde(`Karte: ${fertig} von ${urls.length} Bildern …`);
      }
    };
    await Promise.all([arbeiter(), arbeiter(), arbeiter()]);
    if (fehler) throw new Error(`${fehler} von ${urls.length} Kartenbildern fehlen, bitte erneut laden`);
    await schreib(KARTE, "karte/meta", { bounds: b, loadedAt: Date.now(), bilder: urls.length });
  }
  /** Stand der Vorsorge. karte nur, wenn wirklich alle Bilder da sind: Der Browser darf Speicher räumen. */
  async function stand() {
    if (!moeglich()) return { moeglich: false };
    const s = { moeglich: true, app: false, osm: null, karte: null };
    try {
      s.app = !!navigator.serviceWorker.controller && (await caches.keys()).includes(`wb-app-${root.WB_VERSION}`);
      const o = await lies(OSM, "osm/meta");
      if (o) {
        const c = await caches.open(OSM);
        const da = await Promise.all(teile(o.bounds).map((_, k) => c.match(adr(`osm/${o.lauf}/${k}`))));
        if (da.every(Boolean)) s.osm = o;
      }
      const k = await lies(KARTE, "karte/meta");
      if (k) {
        const c = await caches.open(KARTE), da = new Set((await c.keys()).map((r) => r.url));
        if (kartenBilder(k.bounds).every((u) => da.has(new URL(u).href))) s.karte = k;
      }
    } catch (e) { s.fehler = e.message; }
    return s;
  }
  async function loeschen() { await caches.delete(OSM); await caches.delete(KARTE); }

  const WbOffline = { gebiet, deckt, teile, osmVereinen, kartenUrl, kartenBilder, STUFEN, PX, OSM_ALT_TAGE, moeglich, osmMerken, osmFuer, osmLaden, karteLaden, stand, loeschen };
  root.WbOffline = WbOffline;
  if (typeof module !== "undefined" && module.exports) module.exports = WbOffline;
})(typeof globalThis !== "undefined" ? globalThis : this);
