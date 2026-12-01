const test = require('node:test');
const assert = require('node:assert');
const PR = require('../web/core/projekt.js');
const BIB = require('../web/core/bibliothek.js');
const FU = require('../web/core/fusion.js');

function wing() {
  const project = PR.createProject('t');
  const p = PR.addProfile(project, { datText: BIB.LIB ? Object.values(BIB.LIB)[0] : Object.values(BIB)[0], source: 'bibliothek' });
  const s = (y, chord, offset, dihedral = 0, extra = {}) => ({ y, chord, offset, dihedral, twist: 0, profileId: p.id, thickness: null, camber: null, xThickness: null, xCamber: null, flapDepth: 0, flap: 0, ...extra });
  const model = {
    name: 'Test', drag: { te: 0.7 },
    wing: { incidence: 0, stations: [s(0, 250, 0), s(60, 250, 0), s(500, 200, 10, 5), s(900, 120, 30, 5), s(960, 80, 45, 5)] },
    tail: { x: 900, z: 0, stations: [s(0, 120, 0), s(300, 50, 30)] },
  };
  return { project, model };
}

test('Fusion: Rumpfstation weggelassen, Knick, Zwischenschnitte, Randspitze', () => {
  const { project, model } = wing();
  const r = FU.sections(model, project.profiles, 'wing');
  assert.strictEqual(r.skipped, 1);
  assert.strictEqual(r.start, 60);
  const real = r.sections.filter(s => !s.between);
  assert.deepStrictEqual(real.map(s => s.name), ['WG_Y0000', 'WG_Y0440', 'WG_Y0840', 'WG_Y0900']);
  assert.ok(real[1].kink && !real[2].kink);
  // Abstand höchstens 100 mm
  for (let i = 1; i < r.sections.length; i++) assert.ok(r.sections[i].y - r.sections[i - 1].y <= 100 + 1e-9);
  // Nullpunkt an der Nasenleiste der ersten Station, Endleiste offen mit 0,7 mm
  const s0 = r.sections[0], n = s0.pts.length;
  const le = s0.pts.reduce((a, p) => (p[0] < a[0] ? p : a));
  assert.ok(Math.abs(le[0]) < 1e-6 && Math.abs(le[1]) < 1e-9);
  assert.ok(Math.abs(s0.pts[0][2] - s0.pts[n - 1][2] - 0.7) < 1e-3);
  assert.ok(Math.abs(s0.pts[0][0] - 250) < 1e-6);
  // V-Form: aussen höher
  assert.ok(real[3].pts[0][2] > 30);
  // Randspitze ausserhalb der letzten Station, c² linear: 80²/((120²-80²)/60) = 48 mm
  assert.ok(r.tip && Math.abs(r.tip.dist - 48) < 1e-6);
  assert.ok(r.tip.pt[1] > real[3].pts[0][1]);
});

test('Fusion: Skript enthält Daten und Loft', () => {
  const { project, model } = wing();
  const py = FU.script(model, project.profiles, 'tail');
  assert.match(py, /^# HLW Test für Autodesk Fusion/);
  assert.match(py, /\('HLW_Y0000', False, \[/);
  assert.match(py, /loftFeatures/);
  assert.match(py, /RANDSPITZE = True/);
  assert.strictEqual(FU.fileName({ name: 'Flügel v4' }, 'wing'), 'Fluegel_v4_Fluegel_Fusion.py');
});

test('Fusion: scharfe Endleiste wird minimal geöffnet', () => {
  const { project, model } = wing();
  model.drag.te = 0;
  const s0 = FU.sections(model, project.profiles, 'wing').sections[0], n = s0.pts.length;
  assert.ok(Math.abs(s0.pts[0][2] - s0.pts[n - 1][2] - FU.MIN_TE) < 1e-3);
});

test('Fusion: ZIP mit Skriptordner, von unzip lesbar', () => {
  const { project, model } = wing();
  const z = FU.scriptZip(model, project.profiles, 'wing');
  assert.strictEqual(z.name, 'Test_Fluegel_Fusion.zip');
  assert.strictEqual(FU.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-'));
  fs.writeFileSync(path.join(dir, z.name), z.bytes);
  try { cp.execSync('unzip -q ' + z.name, { cwd: dir }); } catch (e) { return; } // ohne unzip nur die Prüfsumme
  const py = fs.readFileSync(path.join(dir, 'Test_Fluegel_Fusion', 'Test_Fluegel_Fusion.py'), 'utf8');
  assert.match(py, /Für Autodesk Fusion|für Autodesk Fusion/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'Test_Fluegel_Fusion', 'Test_Fluegel_Fusion.manifest'), 'utf8')).type, 'script');
});

test('Fusion: Ellipsenschnitte am Randbogen', () => {
  const { project, model } = wing();
  const r = FU.sections(model, project.profiles, 'wing');
  const tipS = r.sections.filter(s => s.tipSection);
  assert.deepStrictEqual(tipS.map(s => s.name), ['WG_Y0900_Rand1', 'WG_Y0900_Rand2', 'WG_Y0900_Rand3', 'WG_Y0900_Rand4']);
  // c² linear: Abstand zur Spitze ∝ f²
  const last = r.sections[r.sections.length - 5];
  tipS.forEach(s => { const f = s.chord / last.chord; assert.ok(Math.abs((r.tip.dist - (s.y - last.y)) / r.tip.dist - f * f) < 1e-9); });
  assert.ok(tipS.every((s, i) => i === 0 || s.y > tipS[i - 1].y));
});

test('Fusion: Start ab gewählter Station', () => {
  const { project, model } = wing();
  assert.strictEqual(FU.sections(model, project.profiles, 'wing', { fromY: 0 }).skipped, 0);
  const r = FU.sections(model, project.profiles, 'wing', { fromY: 500 });
  assert.strictEqual(r.start, 500);
  assert.strictEqual(r.stations[0].name, 'WG_Y0000');
  assert.strictEqual(FU.startIndex(model.wing.stations, { fromY: 960 }), 3); // letzte Station geht nicht, eine davor
  assert.strictEqual(FU.startIndex(model.wing.stations, {}), 1);
});

test('Fusion: Baubrett-Ausrichtung legt die Unterseite je Abschnitt in eine Ebene', () => {
  const { project, model } = wing();
  // AG-35s-artig: Unterseite ab 20 % gerade
  // Nase 2 % über der geraden Unterseite (wie AG-35): Unterseite schräg zur Sehne
  const nose = x => (x < 0.2 ? 0.02 * (1 - x / 0.2) ** 2 : 0);
  const pts = [];
  for (let k = 40; k >= 0; k--) { const x = (1 - Math.cos(Math.PI * k / 40)) / 2; pts.push([x, 0.18 * Math.sqrt(x) * (1 - x) + nose(x)]); }
  for (let k = 1; k <= 40; k++) { const x = (1 - Math.cos(Math.PI * k / 40)) / 2; pts.push([x, x < 0.2 ? nose(x) - 0.05 * Math.sqrt(x) * (0.2 - x) / 0.2 : 0]); }
  const flat = PR.addProfile(project, { datText: 'Flach\n' + pts.map(p => p[0].toFixed(6) + ' ' + p[1].toFixed(6)).join('\n'), source: 'import' });
  model.wing.stations.forEach(s => { s.profileId = flat.id; });
  // Wurzel dünner (wie holmgleich: Dicke und Wölbung gemeinsam ×0,85): Unterseite anders geneigt
  const thin = PR.addProfile(project, { datText: 'Duenn\n' + pts.map(p => p[0].toFixed(6) + ' ' + (p[1] * 0.85).toFixed(6)).join('\n'), source: 'import' });
  model.wing.stations[0].profileId = model.wing.stations[1].profileId = thin.id;
  const plain = FU.sections(model, project.profiles, 'wing');
  const r = FU.sections(model, project.profiles, 'wing', { board: true });
  assert.ok(!plain.board && r.board);
  assert.strictEqual(r.board.stations.length, r.stations.length);
  assert.strictEqual(r.board.boards.length, 2);
  // Brettwinkel quer: Unterschied etwa die V-Form 5°
  assert.ok(Math.abs(r.board.boards[1].roll - r.board.boards[0].roll - 5) < 0.3);
  const low = q => { const p = q.pts, i = p.reduce((m, v, k) => (v[0] < p[m][0] ? k : m), 0); return p.slice(i).filter(v => (v[0] - p[i][0]) / q.chord >= 0.3); };
  const segs = [[]];
  r.sections.filter(s => !s.tipSection).forEach(s => { segs[segs.length - 1].push(s); if (s.kink) segs.push([s]); });
  for (const g of segs) {
    // Ebene durch drei Punkte: Unterseite der ersten Station bei 40 % und 90 %, letzte Station bei 60 %
    const a = low(g[0]), b = low(g[g.length - 1]);
    const p1 = a[Math.floor(a.length * 0.2)], p2 = a[a.length - 2], p3 = b[Math.floor(b.length / 2)];
    const u = p2.map((v, k) => v - p1[k]), v = p3.map((w, k) => w - p1[k]);
    const nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...nrm);
    for (const s of g) for (const p of low(s)) {
      const dist = Math.abs(nrm.reduce((acc, c, k) => acc + c * (p[k] - p1[k]), 0)) / len;
      assert.ok(dist < 0.05, `${s.name}: ${dist.toFixed(3)} mm neben dem Brett`);
    }
  }
  // dünne Wurzel und dicke Station dagegen verdreht, aber nur wenig
  const tw = r.board.stations.map(b => b.twist);
  assert.ok(Math.max(...tw) - Math.min(...tw) > 0.05);
  assert.ok(r.board.stations.every(b => Math.abs(b.twist) < 0.5));
  assert.ok(FU.script(model, project.profiles, 'wing', { board: true }).includes('# Baubrett-Ausrichtung'));
});

test('Fusion: schräge Wurzelrippe', () => {
  const { project, model } = wing();
  const r = FU.sections(model, project.profiles, 'wing', { rootAngle: 2 });
  const s0 = r.sections[0], le = s0.pts.reduce((a, p) => (p[0] < a[0] ? p : a)), te = s0.pts[0];
  // Endleiste 250·tan 2° = 8,73 mm zur Rumpfmitte hin, Nasenleiste bleibt
  assert.ok(Math.abs(le[1]) < 1e-9);
  assert.ok(Math.abs(te[1] + 250 * Math.tan(2 * Math.PI / 180)) < 0.05);
  assert.strictEqual(r.rootAngle, 2);
  const py = FU.script(model, project.profiles, 'wing', { rootAngle: 2 });
  assert.ok(py.includes('setByAngle') && py.includes('Wurzelrippe in der Draufsicht um 2°') && py.includes('addRail'));
  // andere Stationen unverändert quer zur Spannweite; Zwischenschnitte zur Wurzel hin anteilig schräg,
  // aber jeder Schnitt liegt in einer senkrechten Ebene (y linear in x)
  assert.ok(r.sections.filter(s => !s.between).slice(1).every(s => Math.max(...s.pts.map(p => p[1])) - Math.min(...s.pts.map(p => p[1])) < 1e-9));
  for (const s of r.sections) {
    const a = s.pts.reduce((m, p) => (p[0] < m[0] ? p : m)), b = s.pts[0];
    const k = (b[1] - a[1]) / (b[0] - a[0]);
    assert.ok(s.pts.every(p => Math.abs(p[1] - a[1] - k * (p[0] - a[0])) < 1e-6), s.name);
  }
});

test('Fusion: Tiefe der Wurzelrippe aus dem Bauplan, Höhe bleibt', () => {
  const { project, model } = wing();
  const a = FU.sections(model, project.profiles, 'wing', { rootAngle: 2 });
  const b = FU.sections(model, project.profiles, 'wing', { rootAngle: 2, rootChord: 270, board: true });
  const h = q => Math.max(...q.pts.map(p => p[2])) - Math.min(...q.pts.map(p => p[2]));
  const s0 = b.sections[0], le = s0.pts.reduce((m, p) => (p[0] < m[0] ? p : m));
  assert.ok(Math.abs(s0.pts[0][0] - le[0] - 270) < 0.5);
  assert.ok(Math.abs(s0.pts[0][1] + 270 * Math.tan(2 * Math.PI / 180)) < 0.05);
  assert.ok(Math.abs(h(s0) - h(a.sections[0])) < 0.6);
  assert.ok(FU.script(model, project.profiles, 'wing', { rootAngle: 2, rootChord: 270 }).includes('# Wurzelrippe: Tiefe 270'));
});
