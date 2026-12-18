/*
 * svgimport.js - SVG file -> design paths (browser only, uses the SVG DOM).
 * Supports path, polygon, polyline, rect, circle, ellipse, line, including
 * transforms. Each sub-path of a <path> becomes its own design path.
 */
(function (G) {
  'use strict';
  const CC = (G.CC = G.CC || {});
  const P = CC.P;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

  /** Split a path "d" into independent sub-path strings, each starting with an absolute M. */
  function splitSubpaths(d) {
    const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const subs = [];
    let cur = null;
    let x = 0, y = 0, sx = 0, sy = 0;
    let i = 0, cmd = null;
    const num = () => parseFloat(tokens[i++]);
    while (i < tokens.length) {
      if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
      if (!cmd) { i++; continue; }
      const up = cmd.toUpperCase();
      const rel = cmd !== up;
      if (up === 'Z') {
        if (cur) cur.parts.push('Z');
        if (cur) cur.closed = true;
        x = sx; y = sy;
        cmd = null;
        continue;
      }
      const n = ARGS[up];
      if (n === undefined) { i++; continue; }
      const a = [];
      for (let k = 0; k < n; k++) a.push(num());
      if (a.some((v) => isNaN(v))) break;
      if (up === 'M') {
        const nx = rel ? x + a[0] : a[0], ny = rel ? y + a[1] : a[1];
        cur = { parts: ['M' + nx + ' ' + ny], closed: false };
        subs.push(cur);
        x = sx = nx; y = sy = ny;
        cmd = rel ? 'l' : 'L'; // subsequent pairs are line-tos
        continue;
      }
      if (!cur) { cur = { parts: ['M' + x + ' ' + y], closed: false }; subs.push(cur); }
      cur.parts.push(cmd + a.join(' '));
      if (up === 'H') x = rel ? x + a[0] : a[0];
      else if (up === 'V') y = rel ? y + a[0] : a[0];
      else { x = rel ? x + a[n - 2] : a[n - 2]; y = rel ? y + a[n - 1] : a[n - 1]; }
    }
    return subs.map((s) => ({ d: s.parts.join(' '), closed: s.closed }));
  }

  function samplePath(el, closedHint, root) {
    const len = el.getTotalLength();
    if (!(len > 0)) return null;
    const n = Math.max(12, Math.min(1500, Math.ceil(len / 0.5)));
    // element -> root user units (independent of the viewport size)
    let m = el.getCTM();
    const rm = root.getCTM();
    if (m && rm) m = rm.inverse().multiply(m);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const p = el.getPointAtLength((len * i) / n);
      const x = m ? m.a * p.x + m.c * p.y + m.e : p.x;
      const y = m ? m.b * p.x + m.d * p.y + m.f : p.y;
      pts.push([x, -y]); // flip to y-up
    }
    const a = pts[0], b = pts[pts.length - 1];
    const closed = closedHint || Math.hypot(a[0] - b[0], a[1] - b[1]) < len * 0.002;
    if (closed) pts.pop();
    return { pts, closed };
  }

  function importSVG(text) {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.querySelector('svg');
    if (!svg) throw new Error('No <svg> element');
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:-10000px;top:0;width:10px;height:10px;overflow:hidden;visibility:hidden';
    const live = document.importNode(svg, true);
    host.appendChild(live);
    document.body.appendChild(host);
    const raw = [];
    try {
      const els = live.querySelectorAll('path,polygon,polyline,rect,circle,ellipse,line');
      for (const el of els) {
        if (el.closest('defs,clipPath,mask,symbol,marker,pattern')) continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'path') {
          for (const sp of splitSubpaths(el.getAttribute('d') || '')) {
            const tmp = document.createElementNS(SVGNS, 'path');
            tmp.setAttribute('d', sp.d);
            const tr = el.getAttribute('transform');
            if (tr) tmp.setAttribute('transform', tr);
            el.parentNode.insertBefore(tmp, el);
            const r = samplePath(tmp, sp.closed, live);
            tmp.remove();
            if (r) raw.push(r);
          }
        } else {
          const closedTag = tag !== 'polyline' && tag !== 'line';
          const r = samplePath(el, closedTag, live);
          if (r) raw.push(r);
        }
      }
    } finally {
      host.remove();
    }
    if (!raw.length) throw new Error('No shapes found');
    const bb = P.bbox(raw.map((r) => r.pts));
    const eps = Math.max(bb.w, bb.h) / 3000;
    return raw.map((r) => CC.makePath(P.simplify(r.pts, eps, r.closed), r.closed));
  }

  CC.importSVG = importSVG;
})(typeof window !== 'undefined' ? window : globalThis);
