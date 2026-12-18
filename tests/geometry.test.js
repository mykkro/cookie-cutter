/*
 * Geometry smoke tests (run with: node tests/geometry.test.js)
 * Builds every preset in every mode, checks the mesh is non-empty, closed
 * (every edge used by an opposite-oriented edge, allowing for T-junctions),
 * and that STL / OpenSCAD export produce output.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..');
globalThis.ClipperLib = require(path.join(root, 'vendor/clipper.js'));
globalThis.earcut = require(path.join(root, 'vendor/earcut.min.js'));
for (const f of ['geom.js', 'model.js', 'presets.js', 'trace.js']) require(path.join(root, 'js', f));
const CC = globalThis.CC;

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.log('  FAIL: ' + msg); }
}

/** Signed volume and boundary-edge statistics of a triangle soup. */
function analyse(tris) {
  let vol = 0;
  const key = (i) => Math.round(tris[i] * 1000) + ',' + Math.round(tris[i + 1] * 1000) + ',' + Math.round(tris[i + 2] * 1000);
  const edges = new Map();
  for (let t = 0; t < tris.length; t += 9) {
    const a = [tris[t], tris[t + 1], tris[t + 2]], b = [tris[t + 3], tris[t + 4], tris[t + 5]], c = [tris[t + 6], tris[t + 7], tris[t + 8]];
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    const k = [key(t), key(t + 3), key(t + 6)];
    for (let e = 0; e < 3; e++) {
      const u = k[e], v = k[(e + 1) % 3];
      const fwd = u + '|' + v, rev = v + '|' + u;
      if (edges.get(rev) > 0) edges.set(rev, edges.get(rev) - 1);
      else edges.set(fwd, (edges.get(fwd) || 0) + 1);
    }
  }
  let open = 0;
  for (const v of edges.values()) open += v;
  return { vol, open, tris: tris.length / 9 };
}

const modes = ['cutter', 'stamp', 'both'];
for (const name of Object.keys(CC.presets)) {
  const design = CC.presets[name]();
  for (const mode of modes) {
    const params = Object.assign(CC.model.defaults(), { mode });
    const t0 = Date.now();
    const built = CC.model.build(design, params);
    const tris = CC.mesh.buildMesh(built.parts);
    const a = analyse(tris);
    const ms = Date.now() - t0;
    const b = CC.mesh.meshBounds(tris);
    console.log(`${name.padEnd(12)} ${mode.padEnd(7)} tris=${String(a.tris).padStart(6)} vol=${a.vol.toFixed(0).padStart(7)} mm3 open-edges=${a.open} ` +
      `size=${(b.x1 - b.x0).toFixed(1)}x${(b.y1 - b.y0).toFixed(1)}x${(b.z1 - b.z0).toFixed(1)} ${ms}ms warn=[${built.warnings}]`);
    check(a.tris > 0, `${name}/${mode}: empty mesh`);
    check(a.vol > 0, `${name}/${mode}: non-positive volume (inverted normals?)`);
    check(a.open === 0, `${name}/${mode}: mesh not watertight (${a.open} open edges)`);
    const stl = CC.mesh.toSTL(tris, name);
    check(stl.byteLength === 84 + a.tris * 50, `${name}/${mode}: STL size`);
    const scad = CC.model.toSCAD(design, params, { name });
    check(scad && scad.includes('module cutter()') && scad.includes('outline_pts'), `${name}/${mode}: SCAD`);
    if (process.env.SCAD_OUT) fs.writeFileSync(path.join(process.env.SCAD_OUT, `${name}-${mode}.scad`), scad);
  }
}

// variants: taper, outside wall, grooves, no outline
{
  const design = CC.presets.gingerbread();
  const p = Object.assign(CC.model.defaults(), { taper: true, wallPos: 'outside' });
  const a = analyse(CC.mesh.buildMesh(CC.model.build(design, p).parts));
  console.log('gingerbread taper/outside', a);
  check(a.vol > 0 && a.open === 0, "taper variant");
  design.paths.forEach((q) => { if (q.style === 'fill') q.style = 'groove'; });
  const s = Object.assign(CC.model.defaults(), { mode: 'stamp', rim: true, knob: true });
  const b = analyse(CC.mesh.buildMesh(CC.model.build(design, s).parts));
  console.log('gingerbread stamp grooves+rim+knob', b);
  check(b.vol > 0, 'groove variant');
  const open = { paths: [CC.makePath([[0, 0], [10, 10], [20, 0]], false)] };
  const c = CC.model.build(open, CC.model.defaults());
  check(c.warnings.includes('noOutline'), 'open-only design warns');
  check(CC.mesh.buildMesh(c.parts).length > 0, 'open-only design still builds walls');
}

// image tracing on a synthetic image: a ring + a short line
if (CC.trace) {
  const W = 120, H = 100;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const dot = (x, y) => { const i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; };
  for (let a = 0; a < 2000; a++) {
    const t = (a / 2000) * Math.PI * 2;
    dot(Math.round(60 + 35 * Math.cos(t)), Math.round(50 + 35 * Math.sin(t)));
  }
  for (let x = 45; x < 75; x++) dot(x, 50);
  const img = { width: W, height: H, data };
  const lines = CC.trace.traceImage(img, { mode: 'lines', threshold: 128, gap: 1, simplify: 0.8, smooth: true });
  console.log('trace lines:', lines.paths.map((p) => `${p.closed ? 'closed' : 'open'}(${p.pts.length})`).join(' '));
  check(lines.paths.some((p) => p.closed) && lines.paths.some((p) => !p.closed), 'trace: expected one closed loop and one open line');
  const filled = CC.trace.traceImage(img, { mode: 'filled', threshold: 128, gap: 1, simplify: 0.8 });
  console.log('trace filled:', filled.paths.length, 'contours');
  check(filled.paths.length >= 2, 'trace filled: ring gives >=2 contours');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nAll geometry tests passed.');
process.exit(failures ? 1 : 0);
