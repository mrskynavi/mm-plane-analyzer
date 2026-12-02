// Segmente zusammenfassen: Stationen einer Fläche weglassen, die auf einem geraden Stück liegen.
// Gerade heisst: Tiefe, Versatz, Schränkung, Profilform (Dicke, Wölbung, auch ein Wechsel des Profils) und
// Endleistendicke verlaufen zwischen den Nachbarstationen linear, so wie ein Heissdraht-Schnitt zwischen
// zwei Rippenschablonen. Gemessen wird in mm: an jeder Zwischenstation der grösste Abstand zwischen ihrem
// echten Profilschnitt (Ober- und Unterseite, mit Tiefe, Versatz und Schränkung) und dem Schnitt, den das
// zusammengefasste Segment dort hätte. Bleibt er unter der Toleranz, darf die Station weg.
// Immer bleiben: erste und letzte Station und jede Station, an der sich V-Form oder Klappe ändern
// (die gelten bis zur nächsten Station). Unter allen erlaubten Lösungen wird die mit den wenigsten
// Stationen gewählt, bei gleicher Anzahl die mit der kleinsten Abweichung.
(function (root) {
  'use strict';

  const RAD = Math.PI / 180;
  const ANG_TOL = 0.05;   // Grad: V-Form gilt als gleich
  // Werte, die für das ganze Segment bis zur nächsten Station gelten
  const SEG_KEYS = ['dihedral', 'flapDepth', 'flap', 'flapMix'];
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const sameSeg = (a, b) => Math.abs(num(a.dihedral) - num(b.dihedral)) <= ANG_TOL &&
    Math.abs(num(a.flapDepth) - num(b.flapDepth)) < 1e-6 && Math.abs(num(a.flap) - num(b.flap)) < 1e-6 &&
    (a.flapMix ?? null) === (b.flapMix ?? null);

  // Schnitt einer Station in mm: Punkte [x, z] in der Profilebene. shape: { xs, yu, yl } über x/c (oder null,
  // dann nur Nasen- und Endleiste). Schränkung dreht um die Nasenleiste (wie die Lage der Stationen im Modell).
  function sectionMm(st, shape) {
    const c = num(st.chord), x0 = num(st.offset), a = -num(st.twist) * RAD;
    const ca = Math.cos(a), sa = Math.sin(a);
    const pts = [];
    const put = (u, v) => pts.push([x0 + c * (u * ca - v * sa), c * (u * sa + v * ca)]);
    if (shape && shape.xs) {
      shape.xs.forEach((u, k) => put(u, shape.yu[k]));
      shape.xs.forEach((u, k) => put(u, shape.yl[k]));
    } else { put(0, 0); put(1, 0); }
    return pts;
  }

  // Grösste Abweichung (mm) der Station k von der Geraden zwischen den Stationen i und j
  function deviation(st, sec, te, i, k, j) {
    const t = (st[k].y - st[i].y) / (st[j].y - st[i].y);
    const A = sec[i], B = sec[k], C = sec[j];
    let d = 0;
    if (A.length !== B.length || C.length !== B.length) {
      // Schnitte verschieden fein (eine Station ohne Profil): nur Nasen- und Endleiste vergleichen
      const ends = s => [s[0], s[s.length > 2 ? (s.length / 2 - 1) : 1]];
      const a = ends(A), b = ends(B), c = ends(C);
      for (let q = 0; q < 2; q++) d = Math.max(d, Math.hypot(b[q][0] - (a[q][0] + (c[q][0] - a[q][0]) * t), b[q][1] - (a[q][1] + (c[q][1] - a[q][1]) * t)));
    } else {
      for (let q = 0; q < B.length; q++) {
        const dx = B[q][0] - (A[q][0] + (C[q][0] - A[q][0]) * t);
        const dz = B[q][1] - (A[q][1] + (C[q][1] - A[q][1]) * t);
        const e = Math.hypot(dx, dz);
        if (e > d) d = e;
      }
    }
    // Endleistendicke (mm), nur wenn an allen drei Stationen bekannt
    if (te[i] != null && te[k] != null && te[j] != null) d = Math.max(d, Math.abs(te[k] - (te[i] + (te[j] - te[i]) * t)));
    return d;
  }

  // stations: Stationen der Fläche (nach y sortiert). shapeOf(station) -> { xs, yu, yl } (x/c, z/c) oder null.
  // opts.tol: Toleranz in mm. opts.maxLen: längstes erlaubtes Segment in mm (optional, z. B. Styroporblock).
  // opts.keep: Indizes, die auf jeden Fall bleiben.
  function simplify(stations, shapeOf, opts = {}) {
    const st = stations;
    const n = st.length;
    const tol = Math.max(0, num(opts.tol));
    const maxLen = opts.maxLen > 0 ? opts.maxLen : Infinity;
    const keep = new Set(opts.keep || []);
    if (n <= 2) return { keep: st.map((_, i) => i), removed: [], dev: st.map(() => 0), maxDev: 0, forced: [] };
    const sec = st.map(s => sectionMm(s, shapeOf ? shapeOf(s) : null));
    const te = st.map(s => (typeof s.te === 'number' && Number.isFinite(s.te) ? s.te : null));
    // Stationen, an denen sich V-Form oder Klappe ändern, müssen bleiben
    const forced = [];
    for (let k = 1; k < n - 1; k++) if (!sameSeg(st[k - 1], st[k])) forced.push(k);
    forced.forEach(k => keep.add(k));
    // ok(i, j): Segment i..j erlaubt; devMax(i, j): grösste Abweichung darin
    const best = new Array(n).fill(Infinity), cost = new Array(n).fill(Infinity), prev = new Array(n).fill(-1);
    best[0] = 1; cost[0] = 0;
    const segDev = new Map();
    for (let j = 1; j < n; j++) {
      for (let i = j - 1; i >= 0; i--) {
        if (st[j].y - st[i].y > maxLen + 1e-9 && i < j - 1) break;
        // zwischen i und j darf keine Pflichtstation liegen
        let blocked = false;
        for (let k = i + 1; k < j; k++) if (keep.has(k)) { blocked = true; break; }
        if (blocked) break;
        let dmax = 0, ok = true;
        for (let k = i + 1; k < j && ok; k++) {
          const d = deviation(st, sec, te, i, k, j);
          if (d > tol + 1e-9) ok = false; else dmax = Math.max(dmax, d);
        }
        if (!ok) continue;   // weiter innen kann es wieder passen (Rundung über einen Knick hinweg)
        if (best[i] === Infinity) continue;
        const b = best[i] + 1, c = Math.max(cost[i], dmax);
        if (b < best[j] || (b === best[j] && c < cost[j])) { best[j] = b; cost[j] = c; prev[j] = i; segDev.set(j, dmax); }
      }
    }
    const kept = [];
    for (let j = n - 1; j >= 0; j = prev[j]) { kept.unshift(j); if (j === 0) break; }
    // Abweichung jeder weggelassenen Station
    const dev = st.map(() => 0);
    for (let q = 1; q < kept.length; q++) {
      const i = kept[q - 1], j = kept[q];
      for (let k = i + 1; k < j; k++) dev[k] = deviation(st, sec, te, i, k, j);
    }
    const ks = new Set(kept);
    const removed = st.map((_, i) => i).filter(i => !ks.has(i));
    return { keep: kept, removed, dev, maxDev: removed.reduce((m, k) => Math.max(m, dev[k]), 0), forced };
  }

  // Neue Stationsliste (Kopien) aus dem Ergebnis von simplify
  const apply = (stations, res) => res.keep.map(i => JSON.parse(JSON.stringify(stations[i])));

  // Abweichung von Nasen- und Endleiste im Grundriss (mm) über die ganze Spannweite, fein abgetastet
  function planformDeviation(stations, res, steps = 400) {
    const kept = res.keep.map(i => stations[i]);
    const at = (list, y) => {
      let k = 1;
      while (k < list.length - 1 && list[k].y < y) k++;
      const a = list[k - 1], b = list[k], t = b.y > a.y ? Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y))) : 0;
      const le = num(a.offset) + (num(b.offset) - num(a.offset)) * t;
      return [le, le + num(a.chord) + (num(b.chord) - num(a.chord)) * t];
    };
    const y0 = stations[0].y, y1 = stations[stations.length - 1].y;
    let d = 0, yAt = y0;
    for (let s = 0; s <= steps; s++) {
      const y = y0 + (y1 - y0) * s / steps;
      const p = at(stations, y), q = at(kept, y);
      const e = Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));
      if (e > d) { d = e; yAt = y; }
    }
    return { max: d, y: yAt };
  }

  const api = { simplify, apply, planformDeviation, sectionMm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.MMPA = root.MMPA || {}).segmente = api;
})(typeof self !== 'undefined' ? self : this);
