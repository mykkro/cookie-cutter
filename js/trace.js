/*
 * trace.js - raster image -> vector paths.
 *
 * Modes:
 *   'lines'  : line art. Dark lines are dilated (closing small gaps), thinned to a
 *              1px skeleton (Zhang-Suen), traced into polylines and joined at
 *              junctions / small gaps. Closed loops become closed paths.
 *   'filled' : silhouettes. Contours of dark areas (marching squares). All
 *              contours are outlines; holes follow the even-odd rule.
 *   'levels' : multi-level relief for stamps. The image is split into N grey
 *              levels; level 1 is the outline, higher levels become filled
 *              relief areas raised by level x relief height.
 *
 * Input: an ImageData-like object {width, height, data(RGBA)}.
 * Output: { paths, width, height } with pixel coordinates, y up (y = height - row).
 */
(function (G) {
  'use strict';
  const CC = (G.CC = G.CC || {});
  const P = CC.P;

  function luminance(img, invert) {
    const { width: W, height: H, data } = img;
    const L = new Float32Array(W * H);
    for (let i = 0, j = 0; i < W * H; i++, j += 4) {
      const a = data[j + 3] / 255;
      let l = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
      l = l * a + 255 * (1 - a); // transparent -> white
      L[i] = invert ? 255 - l : l;
    }
    return L;
  }

  /** Binary mask with a 1px empty border: (W+2) x (H+2). */
  function mask(L, W, H, test) {
    const w = W + 2, h = H + 2;
    const m = new Uint8Array(w * h);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(L[y * W + x])) m[(y + 1) * w + x + 1] = 1;
    return { m, w, h };
  }

  function dilate(M, r) {
    if (r <= 0) return M;
    const { m, w, h } = M;
    const out = new Uint8Array(w * h);
    const offs = [];
    const ri = Math.ceil(r);
    for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) if (dx * dx + dy * dy <= r * r + 0.5) offs.push([dx, dy]);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (!m[y * w + x]) continue;
      for (const [dx, dy] of offs) {
        const X = x + dx, Y = y + dy;
        if (X > 0 && Y > 0 && X < w - 1 && Y < h - 1) out[Y * w + X] = 1;
      }
    }
    return { m: out, w, h };
  }

  function erode(M, r) {
    if (r <= 0) return M;
    const { m, w, h } = M;
    const inv = { m: m.map((v, i) => { const x = i % w, y = (i / w) | 0; return x === 0 || y === 0 || x === w - 1 || y === h - 1 ? 0 : 1 - v; }), w, h };
    const d = dilate(inv, r);
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) out[y * w + x] = 1 - d.m[y * w + x];
    return { m: out, w, h };
  }

  // ---------- Zhang-Suen thinning ----------
  function thin(M) {
    const { m, w, h } = M;
    const del = [];
    let changed = true;
    while (changed) {
      changed = false;
      for (let pass = 0; pass < 2; pass++) {
        del.length = 0;
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (!m[i]) continue;
          const p2 = m[i - w], p3 = m[i - w + 1], p4 = m[i + 1], p5 = m[i + w + 1];
          const p6 = m[i + w], p7 = m[i + w - 1], p8 = m[i - 1], p9 = m[i - w - 1];
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;
          const A = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
          if (A !== 1) continue;
          if (pass === 0) { if (p2 && p4 && p6) continue; if (p4 && p6 && p8) continue; }
          else { if (p2 && p4 && p8) continue; if (p2 && p6 && p8) continue; }
          del.push(i);
        }
        for (const i of del) m[i] = 0;
        if (del.length) changed = true;
      }
    }
    return M;
  }

  // ---------- skeleton tracing ----------
  function traceSkeleton(M) {
    const { m, w } = M;
    const ring = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1]; // N NE E SE S SW W NW
    const order = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1];  // 4-neighbours first
    const n = m.length;
    const cn = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!m[i]) continue;
      let c = 0, any = 0;
      for (let k = 0; k < 8; k++) {
        const a = m[i + ring[k]], b = m[i + ring[(k + 1) % 8]];
        if (!a && b) c++;
        any |= a;
      }
      cn[i] = any ? c : 0;
    }
    const isNode = (i) => cn[i] !== 2;
    const visited = new Uint8Array(n);
    const lines = [];

    function walk(start, first) {
      const path = [start];
      let prev = start, cur = first;
      for (;;) {
        path.push(cur);
        if (isNode(cur)) break;
        visited[cur] = 1;
        let next = -1;
        for (const o of order) {
          const j = cur + o;
          if (!m[j] || j === prev) continue;
          if (path.length > 2 && j === path[path.length - 3]) continue;
          if (isNode(j)) { if (j !== start || path.length > 3) { next = j; break; } continue; }
          if (!visited[j]) { next = j; break; }
        }
        if (next < 0) break;
        prev = cur;
        cur = next;
      }
      return path;
    }

    // walks starting at nodes (end points and junctions)
    for (let i = 0; i < n; i++) {
      if (!m[i] || !isNode(i) || cn[i] === 0) continue;
      for (const o of order) {
        const j = i + o;
        if (!m[j] || isNode(j) || visited[j]) continue;
        lines.push({ px: walk(i, j), closed: false });
      }
    }
    // remaining pure cycles
    for (let i = 0; i < n; i++) {
      if (!m[i] || visited[i] || isNode(i)) continue;
      visited[i] = 1;
      let nb = -1;
      for (const o of order) if (m[i + o] && !visited[i + o]) { nb = i + o; break; }
      if (nb < 0) continue;
      const px = walk(i, nb);
      lines.push({ px, closed: true });
    }
    return lines.map((l) => ({
      pts: l.px.map((i) => [i % w - 1, ((i / w) | 0) - 1]),
      closed: l.closed,
      freeA: cn[l.px[0]] === 1,
      freeB: cn[l.px[l.px.length - 1]] === 1,
    }));
  }

  function endDir(pts, atEnd) {
    const n = pts.length;
    const a = atEnd ? pts[n - 1] : pts[0];
    const b = atEnd ? pts[Math.max(0, n - 6)] : pts[Math.min(n - 1, 5)];
    const dx = a[0] - b[0], dy = a[1] - b[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }

  /** Join polylines at junctions and across small gaps, close loops. */
  function joinLines(lines, junctionTol, gapTol, spurLen) {
    // drop short spurs with a free end
    lines = lines.filter((l) => l.closed || !((l.freeA || l.freeB) && P.length(l.pts) < spurLen));
    const isLoopCandidate = (l) => P.length(l.pts) > 4 * junctionTol;
    for (const l of lines) {
      if (l.closed) continue;
      const a = l.pts[0], b = l.pts[l.pts.length - 1];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= junctionTol && isLoopCandidate(l)) l.closed = true;
    }
    for (let guard = 0; guard < 10000; guard++) {
      const open = lines.filter((l) => !l.closed);
      let best = null;
      for (let i = 0; i < open.length; i++) {
        for (const ea of [0, 1]) {
          const A = open[i];
          const pa = ea ? A.pts[A.pts.length - 1] : A.pts[0];
          const da = endDir(A.pts, ea);
          const freeA = ea ? A.freeB : A.freeA;
          for (let j = i; j < open.length; j++) {
            for (const eb of [0, 1]) {
              if (i === j && eb <= ea) continue;
              const B = open[j];
              if (i === j && !isLoopCandidate(A)) continue;
              const pb = eb ? B.pts[B.pts.length - 1] : B.pts[0];
              const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
              const freeB = eb ? B.freeB : B.freeA;
              const tol = freeA && freeB ? gapTol : junctionTol;
              if (d > tol) continue;
              const db = endDir(B.pts, eb);
              const straight = 1 + (da[0] * db[0] + da[1] * db[1]); // 0 = perfect continuation
              // a gap must also point roughly towards the other end
              if (freeA && freeB && d > junctionTol) {
                const gx = (pb[0] - pa[0]) / d, gy = (pb[1] - pa[1]) / d;
                if (da[0] * gx + da[1] * gy < 0.3) continue;
              }
              const cost = d + straight * junctionTol;
              if (!best || cost < best.cost) best = { cost, A, ea, B, eb };
            }
          }
        }
      }
      if (!best) break;
      const { A, ea, B, eb } = best;
      if (A === B) { A.closed = true; continue; }
      const a = ea ? A.pts : A.pts.slice().reverse();      // ends at the joint
      const b = eb ? B.pts.slice().reverse() : B.pts;      // starts at the joint
      const freeStart = ea ? A.freeA : A.freeB;
      const freeEnd = eb ? B.freeA : B.freeB;
      const merged = { pts: a.concat(b), closed: false, freeA: freeStart, freeB: freeEnd };
      lines.splice(lines.indexOf(A), 1);
      lines.splice(lines.indexOf(B), 1);
      lines.push(merged);
    }
    return lines;
  }

  // ---------- marching squares ----------
  function contours(M) {
    const { m, w, h } = M;
    const segs = new Map(); // start key -> [end key, sx, sy, ex, ey]
    const K = (x2, y2) => y2 * (2 * w + 4) + x2; // doubled coordinates
    const corner = [[0, 0], [1, 0], [1, 1], [0, 1]]; // tl tr br bl
    const edgeMid = [[1, 0], [2, 1], [1, 2], [0, 1]]; // T R B L (doubled, relative)
    // edge e connects corner e and corner (e+1)%4
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
      const v = [m[y * w + x], m[y * w + x + 1], m[(y + 1) * w + x + 1], m[(y + 1) * w + x]];
      const sum = v[0] + v[1] + v[2] + v[3];
      if (sum === 0 || sum === 4) continue;
      const pairs = [];
      const saddle = sum === 2 && v[0] === v[2];
      if (saddle) {
        for (let c = 0; c < 4; c++) if (v[c]) pairs.push([(c + 3) % 4, c, c]); // edges adjacent to inside corner c
      } else {
        const cut = [];
        for (let e = 0; e < 4; e++) if (v[e] !== v[(e + 1) % 4]) cut.push(e);
        const inside = v.indexOf(1);
        pairs.push([cut[0], cut[1], inside]);
      }
      for (const [e1, e2, ci] of pairs) {
        let ax = 2 * x + edgeMid[e1][0], ay = 2 * y + edgeMid[e1][1];
        let bx = 2 * x + edgeMid[e2][0], by = 2 * y + edgeMid[e2][1];
        // orient so the inside corner is on the left (y down => left normal = (dy, -dx))
        const cx = 2 * (x + corner[ci][0]), cy = 2 * (y + corner[ci][1]);
        const dx = bx - ax, dy = by - ay;
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        if (dy * (cx - mx) - dx * (cy - my) < 0) { [ax, bx] = [bx, ax]; [ay, by] = [by, ay]; }
        segs.set(K(ax, ay), [K(bx, by), ax, ay, bx, by]);
      }
    }
    const loops = [];
    for (const [k0, s0] of segs) {
      if (s0.used) continue;
      const pts = [];
      let s = s0;
      while (s && !s.used) {
        s.used = true;
        pts.push([s[1] / 2 - 1, s[2] / 2 - 1]);
        s = segs.get(s[0]);
      }
      if (pts.length >= 3) loops.push(pts);
    }
    return loops;
  }

  function finishPath(pts, closed, H, opt) {
    let q = P.simplify(pts, opt.simplify || 0.8, closed);
    if (opt.smooth && q.length >= 3) q = P.simplify(P.chaikin(q, closed, 2), 0.15, closed);
    return q.map((p) => [p[0], H - p[1]]);
  }

  /**
   * opt: { mode, threshold(0..255), invert, gap(px), simplify(px), smooth, levels, minArea(px^2) }
   */
  function traceImage(img, opt) {
    opt = Object.assign({ mode: 'lines', threshold: 160, invert: false, gap: 2, simplify: 0.8, smooth: true, levels: 3, minArea: 30 }, opt);
    const W = img.width, H = img.height;
    const L = luminance(img, opt.invert);
    const paths = [];
    const mk = CC.makePath;

    if (opt.mode === 'lines') {
      let M = mask(L, W, H, (l) => l < opt.threshold);
      M = dilate(M, opt.gap);
      thin(M);
      let lines = traceSkeleton(M);
      const jt = 3, gt = Math.max(4, opt.gap * 4 + 4);
      lines = joinLines(lines, jt, gt, Math.max(6, opt.gap * 2 + 5));
      for (const l of lines) {
        const len = P.length(l.pts, l.closed);
        if (len < Math.max(6, opt.gap * 3)) continue;
        const pts = finishPath(l.pts, l.closed, H, opt);
        if (pts.length < 2) continue;
        if (l.closed && pts.length < 3) continue;
        paths.push(mk(pts, l.closed));
      }
    } else if (opt.mode === 'filled') {
      let M = mask(L, W, H, (l) => l < opt.threshold);
      if (opt.gap > 0) M = erode(dilate(M, opt.gap), opt.gap);
      for (const c of contours(M)) {
        if (Math.abs(P.area(c)) < opt.minArea) continue;
        const pts = finishPath(c, true, H, opt);
        if (pts.length >= 3) paths.push(mk(pts, true, { role: 'outline' }));
      }
    } else {
      const N = Math.max(2, Math.min(8, opt.levels | 0));
      // level k covers pixels darker than t_k; t_1 = threshold, others evenly towards black
      for (let k = 1; k <= N; k++) {
        const t = opt.threshold * (1 - (k - 1) / N);
        const M = mask(L, W, H, (l) => l < t);
        const group = 'lvl' + k + '-' + Date.now().toString(36);
        for (const c of contours(M)) {
          if (Math.abs(P.area(c)) < opt.minArea) continue;
          const pts = finishPath(c, true, H, opt);
          if (pts.length < 3) continue;
          if (k === 1) paths.push(mk(pts, true, { role: 'outline' }));
          else paths.push(mk(pts, true, { role: 'detail', style: 'fill', level: k - 1, group }));
        }
      }
    }
    return { paths, width: W, height: H };
  }

  CC.trace = { traceImage };
})(typeof window !== 'undefined' ? window : globalThis);
