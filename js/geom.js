/*
 * geom.js - 2D polygon operations (Clipper) and 2.5D mesh generation.
 *
 * All 2D regions are Clipper "Paths" in integer coordinates (1 unit = 1/SCALE mm).
 * Outer contours have positive area (CCW, y up), holes negative.
 * A 3D model is described as a list of "parts": { region, z0, z1, sub }.
 * buildMesh() slices the parts into horizontal slabs and emits a closed
 * triangle soup (no internal faces between stacked slabs).
 */
(function (G) {
  'use strict';
  const CC = (G.CC = G.CC || {});
  const CL = G.ClipperLib;
  const earcut = G.earcut;

  const SCALE = 1000;          // 1 mm = 1000 units (1 um resolution)
  const ARC_TOL = 0.015 * SCALE; // max deviation of round offsets (mm)
  const NZ = CL.PolyFillType.pftNonZero;
  const EO = CL.PolyFillType.pftEvenOdd;
  const CT = CL.ClipType;

  // ---------- conversion ----------
  function toC(pts) {
    const out = [];
    for (const p of pts) out.push({ X: Math.round(p[0] * SCALE), Y: Math.round(p[1] * SCALE) });
    return out;
  }
  function fromC(path) {
    return path.map((p) => [p.X / SCALE, p.Y / SCALE]);
  }

  function exec(type, subj, clip, subjFill, clipFill) {
    const c = new CL.Clipper();
    if (subj && subj.length) c.AddPaths(subj, CL.PolyType.ptSubject, true);
    if (clip && clip.length) c.AddPaths(clip, CL.PolyType.ptClip, true);
    const out = new CL.Paths();
    c.Execute(type, out, subjFill === undefined ? NZ : subjFill, clipFill === undefined ? NZ : clipFill);
    return out;
  }

  // ---------- region operations ----------
  const R = {
    SCALE,
    toC,
    fromC,
    union: (a) => exec(CT.ctUnion, a, null, NZ),
    unionEO: (a) => exec(CT.ctUnion, a, null, EO),
    add: (a, b) => exec(CT.ctUnion, a, b),
    sub: (a, b) => (a.length ? (b.length ? exec(CT.ctDifference, a, b) : a) : []),
    and: (a, b) => (a.length && b.length ? exec(CT.ctIntersection, a, b) : []),
    isEmpty: (a) => !a || a.length === 0,

    /** Offset a (normalised) region by d mm, round joins. */
    offset(a, d) {
      if (!a.length) return [];
      if (Math.abs(d) < 1e-6) return a;
      const co = new CL.ClipperOffset(2, ARC_TOL);
      co.AddPaths(a, CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
      const out = new CL.Paths();
      co.Execute(out, d * SCALE);
      return out;
    },

    /** Round-capped stroke of an open polyline (mm points), width w. */
    strokeOpen(pts, w) {
      if (pts.length < 2 || w <= 0) return [];
      const co = new CL.ClipperOffset(2, ARC_TOL);
      co.AddPath(toC(pts), CL.JoinType.jtRound, CL.EndType.etOpenRound);
      const out = new CL.Paths();
      co.Execute(out, (w / 2) * SCALE);
      return out;
    },

    /** Stroke of a closed polygon, centred on its contour. */
    strokeClosed(pts, w) {
      const P = R.union([toC(pts)]);
      return R.sub(R.offset(P, w / 2), R.offset(P, -w / 2));
    },

    /** Filled polygon (nonzero). */
    fill(pts) {
      return R.union([toC(pts)]);
    },

    area(a) {
      let s = 0;
      for (const p of a) s += CL.Clipper.Area(p);
      return s / (SCALE * SCALE);
    },

    translate(a, dx, dy) {
      const ix = Math.round(dx * SCALE), iy = Math.round(dy * SCALE);
      return a.map((p) => p.map((q) => ({ X: q.X + ix, Y: q.Y + iy })));
    },

    bounds(a) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of a) for (const q of p) {
        if (q.X < x0) x0 = q.X; if (q.X > x1) x1 = q.X;
        if (q.Y < y0) y0 = q.Y; if (q.Y > y1) y1 = q.Y;
      }
      if (x0 === Infinity) return null;
      return { x0: x0 / SCALE, y0: y0 / SCALE, x1: x1 / SCALE, y1: y1 / SCALE };
    },

    /** Point (mm) inside region? */
    contains(a, pt) {
      const ip = { X: Math.round(pt[0] * SCALE), Y: Math.round(pt[1] * SCALE) };
      let w = 0;
      for (const p of a) {
        if (CL.Clipper.PointInPolygon(ip, p) !== 0) w += CL.Clipper.Orientation(p) ? 1 : -1;
      }
      return w > 0;
    },

    /** Split region into polygons-with-holes: [{outer, holes:[...]}] (Clipper paths). */
    expolys(a) {
      if (!a.length) return [];
      const c = new CL.Clipper();
      c.AddPaths(a, CL.PolyType.ptSubject, true);
      const tree = new CL.PolyTree();
      c.Execute(CT.ctUnion, tree, NZ, NZ);
      const out = [];
      const walk = (node) => {
        for (const ch of node.Childs()) {
          out.push({ outer: ch.Contour(), holes: ch.Childs().map((h) => h.Contour()) });
          for (const h of ch.Childs()) walk(h);
        }
      };
      walk(tree);
      return out;
    },
  };
  CC.R = R;

  // ---------- plain polyline helpers (mm / design units, [x,y] arrays) ----------
  const P = {
    area(pts) {
      let s = 0;
      for (let i = 0, n = pts.length; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        s += a[0] * b[1] - b[0] * a[1];
      }
      return s / 2;
    },
    length(pts, closed) {
      let s = 0;
      for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (closed && pts.length > 2) s += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
      return s;
    },
    bbox(list) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const pts of list) for (const p of pts) {
        if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
      }
      if (x0 === Infinity) return null;
      return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
    },
    inside(pt, poly) {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    },
    segDist(p, a, b) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    },
    /** Ramer-Douglas-Peucker simplification. */
    simplify(pts, eps, closed) {
      if (pts.length < 3 || eps <= 0) return pts.slice();
      if (closed) {
        // split at the point farthest from pts[0] so both halves are open
        let far = 0, fd = -1;
        for (let i = 1; i < pts.length; i++) {
          const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
          if (d > fd) { fd = d; far = i; }
        }
        const a = P.simplify(pts.slice(0, far + 1), eps, false);
        const b = P.simplify(pts.slice(far).concat([pts[0]]), eps, false);
        const r = a.concat(b.slice(1, -1));
        return r.length >= 3 ? r : pts.slice();
      }
      const keep = new Uint8Array(pts.length);
      keep[0] = keep[pts.length - 1] = 1;
      const stack = [[0, pts.length - 1]];
      while (stack.length) {
        const [s, e] = stack.pop();
        let md = 0, mi = -1;
        for (let i = s + 1; i < e; i++) {
          const d = P.segDist(pts[i], pts[s], pts[e]);
          if (d > md) { md = d; mi = i; }
        }
        if (md > eps && mi > 0) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
      }
      return pts.filter((_, i) => keep[i]);
    },
    /** Chaikin corner cutting. */
    chaikin(pts, closed, iter) {
      let r = pts;
      for (let k = 0; k < (iter || 1); k++) {
        const out = [];
        const n = r.length;
        if (n < 3) return r;
        if (!closed) out.push(r[0]);
        const m = closed ? n : n - 1;
        for (let i = 0; i < m; i++) {
          const a = r[i], b = r[(i + 1) % n];
          out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
          out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
        }
        if (!closed) out.push(r[n - 1]);
        r = out;
      }
      return r;
    },
    circle(cx, cy, r, n) {
      n = n || Math.max(24, Math.ceil(r * 3));
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      return out;
    },
    arc(cx, cy, r, a0, a1, n) {
      const out = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      return out;
    },
  };
  CC.P = P;

  // ---------- 2.5D mesher ----------
  function pushTri(out, a, b, c) {
    out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  }

  /** Triangulate a region at height z; up=true -> normal +Z. */
  function capRegion(out, region, z, up) {
    for (const ex of R.expolys(region)) {
      const rings = [ex.outer].concat(ex.holes);
      const flat = [];
      const holeIdx = [];
      for (let r = 0; r < rings.length; r++) {
        if (r > 0) holeIdx.push(flat.length / 2);
        for (const q of rings[r]) flat.push(q.X / SCALE, q.Y / SCALE);
      }
      const idx = earcut(flat, holeIdx, 2);
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i] * 2, b = idx[i + 1] * 2, c = idx[i + 2] * 2;
        const A = [flat[a], flat[a + 1], z], B = [flat[b], flat[b + 1], z], C = [flat[c], flat[c + 1], z];
        const cross = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        if (Math.abs(cross) < 1e-12) continue;
        if ((cross > 0) === up) pushTri(out, A, B, C);
        else pushTri(out, A, C, B);
      }
    }
  }

  /** Vertical side walls of a region between z0 and z1 (outward normals). */
  function wallRegion(out, region, z0, z1) {
    for (const path of region) {
      const n = path.length;
      for (let i = 0; i < n; i++) {
        const a = path[i], b = path[(i + 1) % n];
        const ax = a.X / SCALE, ay = a.Y / SCALE, bx = b.X / SCALE, by = b.Y / SCALE;
        const a0 = [ax, ay, z0], b0 = [bx, by, z0], b1 = [bx, by, z1], a1 = [ax, ay, z1];
        pushTri(out, a0, b0, b1);
        pushTri(out, a0, b1, a1);
      }
    }
  }

  /**
   * parts: [{ region, z0, z1, sub? }]
   * returns Float32Array of triangle vertices (x,y,z * 3 per triangle).
   */
  function buildMesh(parts) {
    parts = parts.filter((p) => p.region && p.region.length && p.z1 - p.z0 > 1e-4);
    const zs = Array.from(new Set(parts.flatMap((p) => [+p.z0.toFixed(4), +p.z1.toFixed(4)]))).sort((a, b) => a - b);
    const slabs = [];
    for (let i = 0; i < zs.length - 1; i++) {
      const za = zs[i], zb = zs[i + 1];
      const adds = [], subs = [];
      for (const p of parts) {
        if (p.z0 <= za + 1e-5 && p.z1 >= zb - 1e-5) (p.sub ? subs : adds).push(...p.region);
      }
      let r = adds.length ? R.union(adds) : [];
      if (subs.length && r.length) r = R.sub(r, R.union(subs));
      slabs.push(r);
    }
    const out = [];
    for (let j = 0; j < zs.length; j++) {
      const below = j > 0 ? slabs[j - 1] : [];
      const above = j < slabs.length ? slabs[j] : [];
      const up = R.sub(below, above);
      const down = R.sub(above, below);
      if (up.length) capRegion(out, up, zs[j], true);
      if (down.length) capRegion(out, down, zs[j], false);
    }
    for (let i = 0; i < slabs.length; i++) wallRegion(out, slabs[i], zs[i], zs[i + 1]);
    return new Float32Array(fillHoles(fixTJunctions(out)));
  }

  /** Close leftover planar boundary loops (e.g. a sliver earcut skipped). */
  function fillHoles(tris) {
    const key = (x, y, z) => Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
    const coord = new Map();
    const m = new Map();
    for (let t = 0; t < tris.length; t += 9) {
      const k = [];
      for (let j = 0; j < 3; j++) {
        const x = tris[t + j * 3], y = tris[t + j * 3 + 1], z = tris[t + j * 3 + 2];
        const kk = key(x, y, z);
        if (!coord.has(kk)) coord.set(kk, [x, y, z]);
        k.push(kk);
      }
      for (let e = 0; e < 3; e++) {
        const u = k[e], v = k[(e + 1) % 3];
        const rev = v + '|' + u;
        const c = m.get(rev);
        if (c) { if (c === 1) m.delete(rev); else m.set(rev, c - 1); }
        else m.set(u + '|' + v, (m.get(u + '|' + v) || 0) + 1);
      }
    }
    if (!m.size) return tris;
    const next = new Map();
    for (const [e, c] of m) {
      if (c !== 1) return tris; // non-trivial defect, leave untouched
      const [u, v] = e.split('|');
      if (next.has(u)) return tris;
      next.set(u, v);
    }
    const seen = new Set();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const loop = [];
      let cur = start;
      while (cur && !seen.has(cur)) { seen.add(cur); loop.push(coord.get(cur)); cur = next.get(cur); }
      if (cur !== start || loop.length < 3) continue;
      const z = loop[0][2];
      if (loop.some((p) => Math.abs(p[2] - z) > 1e-6)) continue;
      // the hole boundary runs opposite to the missing faces -> reverse it
      loop.reverse();
      const flat = [];
      for (const p of loop) flat.push(p[0], p[1]);
      const sa = P.area(loop.map((p) => [p[0], p[1]]));
      const idx = earcut(flat, null, 2);
      for (let i = 0; i < idx.length; i += 3) {
        let a = loop[idx[i]], b = loop[idx[i + 1]], c = loop[idx[i + 2]];
        const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if ((cr > 0) !== (sa > 0)) [b, c] = [c, b];
        tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      }
    }
    return tris;
  }

  /**
   * Remove T-junctions: where a vertex lies in the middle of another triangle's
   * edge (caps vs. walls meet at Clipper intersection points), split that
   * triangle so every edge is shared by exactly two triangles.
   */
  function fixTJunctions(tris) {
    const Q = 1e4; // vertex key quantum: 0.1 um
    const key = (x, y, z) => Math.round(x * Q) + ',' + Math.round(y * Q) + ',' + Math.round(z * Q);
    const edgeCount = () => {
      const m = new Map();
      for (let t = 0; t < tris.length; t += 9) {
        const k = [key(tris[t], tris[t + 1], tris[t + 2]), key(tris[t + 3], tris[t + 4], tris[t + 5]), key(tris[t + 6], tris[t + 7], tris[t + 8])];
        for (let e = 0; e < 3; e++) {
          const u = k[e], v = k[(e + 1) % 3];
          const rev = v + '|' + u;
          const c = m.get(rev);
          if (c) { if (c === 1) m.delete(rev); else m.set(rev, c - 1); }
          else m.set(u + '|' + v, (m.get(u + '|' + v) || 0) + 1);
        }
      }
      return m;
    };
    for (let iter = 0; iter < 4; iter++) {
      const open = edgeCount();
      if (!open.size) break;
      // candidate vertices: endpoints of unmatched edges, bucketed by z then grid
      const ends = new Set();
      for (const e of open.keys()) for (const s of e.split('|')) ends.add(s);
      const verts = new Map(); // exact coordinates of those vertices
      for (let i = 0; i < tris.length; i += 3) {
        const k = key(tris[i], tris[i + 1], tris[i + 2]);
        if (ends.has(k) && !verts.has(k)) verts.set(k, [tris[i], tris[i + 1], tris[i + 2]]);
      }
      const cell = 2; // mm
      const grid = new Map();
      for (const [k, v] of verts) {
        const gk = Math.floor(v[0] / cell) + ',' + Math.floor(v[1] / cell) + ',' + Math.round(v[2] * 1000);
        if (!grid.has(gk)) grid.set(gk, []);
        grid.get(gk).push(v);
      }
      const out = [];
      let changed = false;
      for (let t = 0; t < tris.length; t += 9) {
        const V = [[tris[t], tris[t + 1], tris[t + 2]], [tris[t + 3], tris[t + 4], tris[t + 5]], [tris[t + 6], tris[t + 7], tris[t + 8]]];
        const K = V.map((v) => key(v[0], v[1], v[2]));
        let split = null;
        for (let e = 0; e < 3 && !split; e++) {
          if (!open.has(K[e] + '|' + K[(e + 1) % 3])) continue;
          const A = V[e], B = V[(e + 1) % 3];
          if (Math.abs(A[2] - B[2]) > 1e-6) continue; // only horizontal edges get T-junctions
          const found = [];
          const gx0 = Math.floor(Math.min(A[0], B[0]) / cell), gx1 = Math.floor(Math.max(A[0], B[0]) / cell);
          const gy0 = Math.floor(Math.min(A[1], B[1]) / cell), gy1 = Math.floor(Math.max(A[1], B[1]) / cell);
          const zk = Math.round(A[2] * 1000);
          const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy;
          if (l2 < 1e-12) continue;
          for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
            const list = grid.get(gx + ',' + gy + ',' + zk);
            if (!list) continue;
            for (const p of list) {
              const tt = ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2;
              if (tt <= 1e-6 || tt >= 1 - 1e-6) continue;
              const ex = A[0] + tt * dx - p[0], ey = A[1] + tt * dy - p[1];
              if (ex * ex + ey * ey < 4e-6) found.push([tt, p]);
            }
          }
          if (found.length) split = { e, found };
        }
        if (!split) { for (let j = 0; j < 9; j++) out.push(tris[t + j]); continue; }
        changed = true;
        const { e, found } = split;
        found.sort((a, b) => a[0] - b[0]);
        const A = V[e], B = V[(e + 1) % 3], C = V[(e + 2) % 3];
        const chain = [A].concat(found.map((f) => [f[1][0], f[1][1], A[2]]), [B]);
        for (let i = 0; i < chain.length - 1; i++) {
          const a = chain[i], b = chain[i + 1];
          out.push(a[0], a[1], a[2], b[0], b[1], b[2], C[0], C[1], C[2]);
        }
      }
      tris = out;
      if (!changed) break;
    }
    return tris;
  }

  /** Binary STL from triangle soup. */
  function toSTL(tris, name) {
    const n = tris.length / 9;
    const buf = new ArrayBuffer(84 + n * 50);
    const dv = new DataView(buf);
    const head = ('Cookie Cutter Studio ' + (name || '')).slice(0, 80);
    for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i) & 0x7f);
    dv.setUint32(80, n, true);
    let o = 84;
    for (let t = 0; t < n; t++) {
      const k = t * 9;
      const ux = tris[k + 3] - tris[k], uy = tris[k + 4] - tris[k + 1], uz = tris[k + 5] - tris[k + 2];
      const vx = tris[k + 6] - tris[k], vy = tris[k + 7] - tris[k + 1], vz = tris[k + 8] - tris[k + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
      o += 12;
      for (let j = 0; j < 9; j++) { dv.setFloat32(o, tris[k + j], true); o += 4; }
      dv.setUint16(o, 0, true);
      o += 2;
    }
    return buf;
  }

  function meshBounds(tris) {
    const b = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
    for (let i = 0; i < tris.length; i += 3) {
      const x = tris[i], y = tris[i + 1], z = tris[i + 2];
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      if (z < b.z0) b.z0 = z; if (z > b.z1) b.z1 = z;
    }
    return b;
  }

  CC.mesh = { buildMesh, toSTL, meshBounds };
})(typeof window !== 'undefined' ? window : globalThis);
