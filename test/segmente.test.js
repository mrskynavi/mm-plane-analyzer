const test = require('node:test');
const assert = require('node:assert');
const SG = require('../web/core/segmente.js');

const xs = Array.from({ length: 21 }, (_, k) => (1 - Math.cos(Math.PI * k / 20)) / 2);
const shape = (t = 0.1) => ({ xs, yu: xs.map(x => t * Math.sqrt(x) * (1 - x)), yl: xs.map(x => -0.5 * t * Math.sqrt(x) * (1 - x)) });
const st = (y, chord, extra = {}) => ({ y, chord, offset: 0, dihedral: 0, twist: 0, ...extra });

test('Stationen auf einem geraden Stück fallen weg, Knicke bleiben', () => {
  // Trapez 0..1000 (300 -> 200), dann Knick, gerade weiter bis 1500 (200 -> 100)
  const list = [st(0, 300), st(250, 275), st(500, 250), st(1000, 200), st(1250, 150), st(1500, 100)];
  const r = SG.simplify(list, () => shape(), { tol: 0.1 });
  assert.deepStrictEqual(r.keep, [0, 3, 5]);
  assert.ok(r.maxDev < 1e-6);
  assert.deepStrictEqual(SG.apply(list, r).map(s => s.y), [0, 1000, 1500]);
});

test('V-Form-Knick und Klappenwechsel bleiben immer', () => {
  const list = [st(0, 300), st(300, 270), st(600, 240, { dihedral: 3 }), st(900, 210, { dihedral: 3, flapDepth: 25 }), st(1200, 180)];
  const r = SG.simplify(list, () => shape(), { tol: 5 });
  assert.deepStrictEqual(r.keep, [0, 2, 3, 4]);
  assert.deepStrictEqual(r.forced, [2, 3]);
});

test('Toleranz in mm: Profil- und Tiefenabweichung zählen', () => {
  // mittlere Station 2 mm tiefer als die Gerade
  const list = [st(0, 300), st(500, 252), st(1000, 200)];
  assert.deepStrictEqual(SG.simplify(list, () => shape(), { tol: 1 }).keep, [0, 1, 2]);
  const r = SG.simplify(list, () => shape(), { tol: 3 });
  assert.deepStrictEqual(r.keep, [0, 2]);
  assert.ok(r.dev[1] > 1.9 && r.dev[1] < 2.6, String(r.dev[1]));
  // gleiche Tiefe, aber dickeres Profil in der Mitte: 4 % von 250 mm = rund 1 mm mehr Höhe
  const prof = [shape(0.1), shape(0.14), shape(0.1)];
  const flat = [st(0, 250, { k: 0 }), st(500, 250, { k: 1 }), st(1000, 250, { k: 2 })];
  assert.deepStrictEqual(SG.simplify(flat, s => prof[s.k], { tol: 0.5 }).keep, [0, 1, 2]);
});

test('Längstes Segment wird eingehalten', () => {
  const list = Array.from({ length: 11 }, (_, i) => st(i * 100, 300 - i * 10));
  assert.deepStrictEqual(SG.simplify(list, () => shape(), { tol: 0.1 }).keep, [0, 10]);
  const r = SG.simplify(list, () => shape(), { tol: 0.1, maxLen: 400 });
  assert.strictEqual(r.keep.length, 4);
  for (let q = 1; q < r.keep.length; q++) assert.ok(list[r.keep[q]].y - list[r.keep[q - 1]].y <= 400);
});
