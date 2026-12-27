/*
 * Lage-Datei (0.9.20): die Eingaben einer Lage sichern und auf einem anderen Gerät öffnen, auch ohne Netz.
 * Enthalten sind die EINGABEN, nicht die Prognose: Sie wird auf dem Zielgerät neu gerechnet und beginnt dort zur aktuellen Uhrzeit.
 *
 * Eine fremde Datei ist nicht vertrauenswürdig. pruefen() baut die Lage deshalb aus bekannten Feldern neu auf und reicht nichts
 * durch; Textregeln und Koordinatengrenzen wie beim Fahrzeugimport (js/validate.js). DOM-frei, Tests: tests/offline.test.mjs.
 */
(function (root) {
  "use strict";
  const V = () => root.WbValidate, FORMAT = 1, TYP = "waldbrand-lage", MAX_MB = 80;
  const zahl = (x, lo, hi) => (typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi ? x : null);
  const text = (x) => (typeof x === "string" && x && !V().TEXT_BAD.test(x) ? x.slice(0, V().TEXT_MAX) : null);
  const liste = (x, max) => (Array.isArray(x) ? x.slice(0, max) : []);
  const punkt = (a, b) => { const la = zahl(a, -90, 90), lo = zahl(b, -180, 180); return la === null || lo === null ? null : [la, lo]; };
  // Grenzen wie die Eingabefelder in index.html
  const WETTER = { windKmh: [0, 150], windDirDeg: [0, 360], gustKmh: [0, 200], tempC: [-20, 50], rh: [1, 100], rain24: [0, 200], rain72: [0, 400] };
  const REIHE = { tempC: [-60, 60], rh: [0, 100], precipMm: [0, 500], windKmh: [0, 300], windDirDeg: [0, 360], gustKmh: [0, 400] };
  const zeit = (t, now) => { const z = zahl(t, 1, 4e12); return z === null ? null : Math.min(z, now); }; // Stand in der Zukunft würde als „frisch“ gelten

  function bauen(daten, { version, now }) {
    return { typ: TYP, format: FORMAT, version, erstellt: now, hinweis: "TESTVERSION – nicht für den Einsatz. Modellprognose, unvalidiert.", daten };
  }

  /** Einfache Felder (Zahl, ja/nein, Text) eines Objekts übernehmen, sonst nichts. */
  function flach(o) {
    const aus = {};
    for (const [k, w] of Object.entries(o || {})) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k) || k === "constructor") continue;
      if (typeof w === "boolean" || w === null || zahl(w, 0, 1e6) !== null) aus[k] = w;
      else if (text(w) !== null) aus[k] = text(w);
    }
    return aus;
  }
  function reihe(rows, felder, max) {
    const aus = [];
    for (const r of liste(rows, max)) {
      const t = zahl(r && r.t, 1, 4e12);
      if (t === null) continue;
      const z = { t };
      for (const [k, [lo, hi]] of Object.entries(felder)) z[k] = zahl(r[k], lo, hi);
      aus.push(z);
    }
    return aus;
  }

  /** @returns {{fehler: string|null, lage: object, hinweise: string[]}} */
  function pruefen(roh, { now, version }) {
    const nein = (fehler) => ({ fehler, lage: null, hinweise: [] });
    if (!roh || roh.typ !== TYP || typeof roh.daten !== "object" || !roh.daten) return nein("Das ist keine Lage-Datei dieser App.");
    if (roh.format !== FORMAT) return nein("Die Datei stammt aus einer anderen Fassung der App. Bitte beide Geräte auf dieselbe Version bringen.");
    const d = roh.daten, hinweise = [], l = {};
    if (roh.version !== version) hinweise.push(`Gesichert mit Version ${text(roh.version) || "unbekannt"}, dieses Gerät hat ${version}. Die Prognose kann abweichen.`);
    l.erstellt = zeit(roh.erstellt, now);
    if (!l.erstellt) return nein("Der Datei fehlt der Zeitpunkt der Sicherung.");

    const poly = liste(d.poly, 2000).map((p) => punkt(p && p[0], p && p[1]));
    if (poly.length < 3 || poly.includes(null)) return nein("Die Datei enthält keine brauchbare Brandfläche.");
    l.poly = poly;
    const k = d.polyCircle, km = k && punkt(k.lat, k.lon), kr = k && zahl(k.r, 1, 5000);
    l.polyCircle = km && kr ? { lat: km[0], lon: km[1], r: kr } : null;

    l.wx = null;
    if (d.wx) {
      const rows = reihe(d.wx.rows, REIHE, 400), geladen = zeit(d.wx.fetchedAt, now);
      if (rows.length && geladen) {
        l.wx = { source: text(d.wx.source) || "Lage-Datei", kind: d.wx.kind === "live" ? "live" : "sample", fetchedAt: geladen, rows }; // im Zweifel als Beispieldaten kennzeichnen
        const o = punkt(d.wx.lat, d.wx.lon); if (o) [l.wx.lat, l.wx.lon] = o;
      } else hinweise.push("Wetterdaten der Datei sind unbrauchbar und wurden weggelassen.");
    }
    l.overrides = {};
    for (const [f, [lo, hi]] of Object.entries(WETTER)) { const w = zahl(d.overrides && d.overrides[f], lo, hi); if (w !== null) l.overrides[f] = w; }
    const wo = d.windOv || {};
    l.wind = { dirDeg: zahl(wo.dirDeg, 0, 360), kmh: zahl(wo.kmh, 0, 150), gustKmh: zahl(wo.gustKmh, 0, 200),
      schedule: liste(wo.schedule, 100).map((e) => ({ t: zahl(e && e.t, 1, 4e12), dirDeg: zahl(e && e.dirDeg, 0, 360), kmh: zahl(e && e.kmh, 0, 150), gustKmh: zahl(e && e.gustKmh, 0, 200) }))
        .filter((e) => e.t !== null && e.dirDeg !== null && e.kmh !== null) };

    l.manualWater = [];
    for (const w of liste(d.manualWater, 1000)) {
      const p = w && punkt(w.lat, w.lon), id = w && text(w.id);
      if (p && id && /^manuell\/\d+$/.test(id)) l.manualWater.push({ id, lat: p[0], lon: p[1], kind: "manuell erfasst", source: "manuell", verified: w.verified === true });
    }
    l.waterEdits = {};
    for (const [id, e] of Object.entries(d.waterEdits || {}).slice(0, 5000)) if (/^(manuell|node|way|relation)\/\d+$/.test(id)) {
      const f = flach(e);
      for (const x of ["id", "lat", "lon"]) delete f[x]; // Ort und Kennung stehen am Punkt selbst
      l.waterEdits[id] = f;
    }
    l.fahrzeuge = [];
    for (const r of liste(d.fahrzeuge, 500)) {
      const p = r && punkt(r.lat, r.lon), id = r && text(r.id);
      if (p && id) l.fahrzeuge.push({ id, label: text(r.label) || id, lat: p[0], lon: p[1], locked: r.locked !== false });
    }
    l.dismissed = liste(d.dismissed, 500).map(text).filter(Boolean);

    const e = d.einstellungen || {};
    l.einstellungen = { brennstoff: text(e.brennstoff), teil: text(e.teil), maxAnf: zahl(e.maxAnf, 5, 240),
      tw: { wind: e.tw ? e.tw.wind !== false : true, moisture: e.tw ? e.tw.moisture !== false : true } };

    l.osm = null;
    if (d.osm && d.osm.json && Array.isArray(d.osm.json.elements)) {
      const b = d.osm.bounds || {}, sw = punkt(b.south, b.west), no = punkt(b.north, b.east), geladen = zeit(d.osm.loadedAt, now);
      const ok = (x) => x && typeof x === "object" && ["node", "way", "relation"].includes(x.type) && Number.isSafeInteger(x.id);
      if (sw && no && geladen) l.osm = { json: { osm3s: { timestamp_osm_base: text(d.osm.json.osm3s && d.osm.json.osm3s.timestamp_osm_base) }, elements: d.osm.json.elements.filter(ok) },
        bounds: { south: sw[0], west: sw[1], north: no[0], east: no[1] }, loadedAt: geladen };
    }
    if (!l.osm) hinweise.push("Ohne OSM-Daten: Brennstoffkarte und Wege müssen auf diesem Gerät geladen werden.");

    l.vorgeschichte = null;
    const h = d.vorgeschichte;
    if (h) {
      const rows = reihe(h.rows, REIHE, 2600), geladen = zeit(h.fetchedAt, now), tage = zahl(h.tage, 1, 100), o = punkt(h.lat, h.lon);
      if (rows.length && geladen && tage && o) l.vorgeschichte = { rows, fetchedAt: geladen, tage, lat: o[0], lon: o[1], source: text(h.source) || "Lage-Datei", kind: text(h.kind) || "live" };
    }
    return { fehler: null, lage: l, hinweise };
  }

  // ------------------------------------------------------------------ Packen (gzip), nur im Browser
  const strom = (blob, s) => new Response(blob.stream().pipeThrough(s)).blob();
  async function packen(obj) {
    const b = new Blob([JSON.stringify(obj)], { type: "application/json" });
    return typeof CompressionStream === "undefined" ? { blob: b, endung: "json" } : { blob: await strom(b, new CompressionStream("gzip")), endung: "json.gz" };
  }
  async function entpacken(datei) {
    if (datei.size > MAX_MB * 1e6) throw new Error(`Datei größer als ${MAX_MB} MB`);
    const kopf = new Uint8Array(await datei.slice(0, 2).arrayBuffer());
    let b = datei;
    if (kopf[0] === 0x1f && kopf[1] === 0x8b) {
      if (typeof DecompressionStream === "undefined") throw new Error("Dieser Browser kann die gepackte Datei nicht öffnen, bitte Browser aktualisieren");
      b = await strom(datei, new DecompressionStream("gzip"));
    }
    try { return JSON.parse(await b.text()); } catch { throw new Error("Die Datei ist beschädigt oder keine Lage-Datei"); }
  }

  const LageDatei = { FORMAT, TYP, bauen, pruefen, packen, entpacken };
  root.LageDatei = LageDatei;
  if (typeof module !== "undefined" && module.exports) module.exports = LageDatei;
})(typeof globalThis !== "undefined" ? globalThis : this);
