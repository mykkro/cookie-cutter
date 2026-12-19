/*
 * model.js - turns a 2D design + parameters into 3D parts (for the mesher)
 * and into a parametric OpenSCAD script.
 *
 * Design format:
 *   { paths: [ { id, pts:[[x,y],...], closed, role, style, height, level, group } ] }
 *   role:  'auto' | 'outline' | 'detail' | 'off'
 *   style: 'line' | 'fill' | 'groove'      (stamp relief style of a detail)
 *   height: null or mm (overrides detail height / relief height)
 *   level: relief multiplier (image "levels" import), default 1
 *   group: paths sharing a group are filled together with even-odd rule
 * Design units are arbitrary; the design is scaled so its larger side = params.size mm.
 */
(function (G) {
  'use strict';
  const CC = (G.CC = G.CC || {});
  const R = CC.R, P = CC.P;

  const TAPER_STEPS = 4;
  const MIN_GROOVE_FLOOR = 0.6; // mm of plate left under a groove

  // UI schema: key, type, default, range, group, visibility
  const SCHEMA = [
    { key: 'mode', type: 'select', def: 'cutter', options: ['cutter', 'stamp', 'both'], group: 'general' },
    { key: 'size', type: 'num', def: 80, min: 15, max: 250, step: 1, unit: 'mm', group: 'general' },
    { key: 'mirror', type: 'bool', def: true, group: 'general' },

    { key: 'height', type: 'num', def: 15, min: 4, max: 50, step: 0.5, unit: 'mm', group: 'cutter' },
    { key: 'wall', type: 'num', def: 1.0, min: 0.4, max: 4, step: 0.1, unit: 'mm', group: 'cutter' },
    { key: 'wallPos', type: 'select', def: 'center', options: ['center', 'outside', 'inside'], group: 'cutter' },
    { key: 'flange', type: 'bool', def: true, group: 'cutter' },
    { key: 'flangeW', type: 'num', def: 4, min: 0.5, max: 20, step: 0.5, unit: 'mm', group: 'cutter', when: (p) => p.flange },
    { key: 'flangeH', type: 'num', def: 2, min: 0.4, max: 8, step: 0.2, unit: 'mm', group: 'cutter' },
    { key: 'taper', type: 'bool', def: false, group: 'cutter' },
    { key: 'tipWall', type: 'num', def: 0.6, min: 0.3, max: 3, step: 0.05, unit: 'mm', group: 'cutter', when: (p) => p.taper },
    { key: 'taperH', type: 'num', def: 4, min: 0.5, max: 20, step: 0.5, unit: 'mm', group: 'cutter', when: (p) => p.taper },
    { key: 'detailHeight', type: 'num', def: 12, min: 1, max: 50, step: 0.5, unit: 'mm', group: 'cutter' },
    { key: 'detailWall', type: 'num', def: 1.0, min: 0.4, max: 4, step: 0.1, unit: 'mm', group: 'cutter' },
    { key: 'bridges', type: 'bool', def: true, group: 'cutter' },
    { key: 'bridgeW', type: 'num', def: 3, min: 1, max: 15, step: 0.5, unit: 'mm', group: 'cutter', when: (p) => p.bridges },
    { key: 'bridgeAngle', type: 'num', def: 0, min: 0, max: 180, step: 5, unit: '°', group: 'cutter', when: (p) => p.bridges },

    { key: 'plateT', type: 'num', def: 3, min: 1, max: 15, step: 0.2, unit: 'mm', group: 'stamp' },
    { key: 'inset', type: 'num', def: 1.0, min: -5, max: 10, step: 0.1, unit: 'mm', group: 'stamp' },
    { key: 'reliefH', type: 'num', def: 2, min: 0.2, max: 15, step: 0.1, unit: 'mm', group: 'stamp' },
    { key: 'reliefW', type: 'num', def: 1.2, min: 0.4, max: 6, step: 0.1, unit: 'mm', group: 'stamp' },
    { key: 'rim', type: 'bool', def: false, group: 'stamp' },
    { key: 'rimW', type: 'num', def: 1.2, min: 0.4, max: 6, step: 0.1, unit: 'mm', group: 'stamp', when: (p) => p.rim },
    { key: 'knob', type: 'bool', def: false, group: 'stamp' },
    { key: 'knobD', type: 'num', def: 14, min: 5, max: 40, step: 1, unit: 'mm', group: 'stamp', when: (p) => p.knob },
    { key: 'knobH', type: 'num', def: 15, min: 5, max: 50, step: 1, unit: 'mm', group: 'stamp', when: (p) => p.knob },
  ];


  /** Centre of a detail: area centroid of a closed path, bounding-box centre otherwise. */
  function detailCentre(d) {
    const pts = d.pts;
    if (d.closed && pts.length >= 3) {
      let A = 0, cx = 0, cy = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const c = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
        A += c; cx += (pts[j][0] + pts[i][0]) * c; cy += (pts[j][1] + pts[i][1]) * c;
      }
      if (Math.abs(A) > 1e-9) return [cx / (3 * A), cy / (3 * A)];
    }
    const b = P.bbox([pts]);
    return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  }
  function defaults() {
    const o = {};
    for (const s of SCHEMA) o[s.key] = s.def;
    return o;
  }

  // ---------- resolve design into mm coordinates and roles ----------
  function resolve(design, params) {
    const src = design.paths.filter((p) => p.role !== 'off' && p.pts && p.pts.length >= 2);
    if (!src.length) return null;
    const bb = P.bbox(src.map((p) => p.pts));
    const span = Math.max(bb.w, bb.h);
    if (!(span > 0)) return null;
    const s = params.size / span;
    const cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
    const mx = params.mirror ? -1 : 1;

    const items = src.map((p) => {
      let pts = p.pts.map((q) => [(q[0] - cx) * s * mx, (q[1] - cy) * s]);
      let closed = !!p.closed && pts.length >= 3;
      if (closed) {
        const a = pts[0], b = pts[pts.length - 1];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) pts = pts.slice(0, -1);
        if (pts.length < 3) closed = false;
      }
      // drop consecutive duplicates
      pts = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-4);
      return {
        id: p.id,
        pts,
        closed,
        role: p.role || 'auto',
        style: p.style || 'line',
        height: p.height === null || p.height === undefined || p.height === '' ? null : +p.height,
        level: p.level || 1,
        group: p.group || null,
        absArea: closed ? Math.abs(P.area(pts)) : 0,
      };
    });

    const closedItems = items.filter((i) => i.closed);
    for (const it of items) {
      if (it.role !== 'auto') continue;
      if (!it.closed) { it.role = 'detail'; continue; }
      const inner = closedItems.some((o) => o !== it && o.absArea > it.absArea && P.inside(it.pts[0], o.pts));
      it.role = inner ? 'detail' : 'outline';
    }
    for (const it of items) {
      if (!it.closed && (it.style === 'fill')) it.style = 'line';
    }
    return {
      outlines: items.filter((i) => i.role === 'outline'),
      details: items.filter((i) => i.role === 'detail'),
      scale: s,
      width: bb.w * s,
      depth: bb.h * s,
    };
  }

  function wallOffsets(pos, t) {
    if (pos === 'outside') return [t, 0];
    if (pos === 'inside') return [0, -t];
    return [t / 2, -t / 2];
  }

  function detailStroke(d, w) {
    return d.closed ? R.strokeClosed(d.pts, w) : R.strokeOpen(d.pts, w);
  }

  // ---------- cookie cutter ----------
  function buildCutter(res, p) {
    const parts = [];
    const warnings = [];
    const R0 = R.unionEO(res.outlines.map((o) => R.toC(o.pts)));
    const hasOutline = R0.length > 0;
    const t = p.wall;
    const wallR = (tt) => {
      const [o, i] = wallOffsets(p.wallPos, tt);
      return R.sub(R.offset(R0, o), R.offset(R0, i));
    };
    let clip = null, mainWall = [];
    const bridgePolys = [];
    let baseTop = p.height;

    if (hasOutline) {
      baseTop = p.taper ? Math.max(p.height - p.taperH, p.flange ? p.flangeH : 0.1) : p.height;
      mainWall = wallR(t);
      parts.push({ region: mainWall, z0: 0, z1: baseTop });
      if (p.taper && baseTop < p.height) {
        for (let i = 0; i < TAPER_STEPS; i++) {
          const tt = t + ((p.tipWall - t) * (i + 1)) / TAPER_STEPS;
          const z0 = baseTop + ((p.height - baseTop) * i) / TAPER_STEPS;
          const z1 = baseTop + ((p.height - baseTop) * (i + 1)) / TAPER_STEPS;
          parts.push({ region: wallR(tt), z0, z1 });
        }
      }
      const [oo, io] = wallOffsets(p.wallPos, t);
      if (p.flange && p.flangeW > 0) {
        // the lip grows outward from every wall, but must not close a through-hole (an outline
        // nested in another one, e.g. a mug handle): stop it at the hole's wall
        const filled = R.union(R.expolys(R0).map((ex) => ex.outer));
        const holes = R.offset(R.sub(filled, R0), -oo);
        parts.push({ region: R.sub(R.sub(R.offset(R0, oo + p.flangeW), R.offset(R0, io)), holes), z0: 0, z1: p.flangeH });
      }
      clip = R.offset(R0, oo);
    } else {
      warnings.push('noOutline');
    }

    // details (inner imprint lines)
    const detailRegions = [];
    for (const d of res.details) {
      let region = detailStroke(d, p.detailWall);
      if (clip) region = R.and(region, clip);
      if (!region.length) continue;
      const h = d.height !== null ? d.height : hasOutline ? p.detailHeight : p.height;
      parts.push({ region, z0: 0, z1: Math.min(h, 200) });
      detailRegions.push({ d, region });
    }

    // bridges holding floating details
    if (hasOutline && detailRegions.length) {
      const bb = R.bounds(clip);
      const L = bb ? Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) + 10 : 500;
      const ang = (p.bridgeAngle * Math.PI) / 180;
      const ux = Math.cos(ang), uy = Math.sin(ang), vx = -uy, vy = ux;
      const hw = p.bridgeW / 2;
      const touch = R.offset(mainWall, 0.05);
      // details that touch the wall, directly or via other details, are anchored
      const anchored = new Array(detailRegions.length).fill(false);
      let changed = true;
      let anchorRegion = touch;
      while (changed) {
        changed = false;
        for (let k = 0; k < detailRegions.length; k++) {
          if (anchored[k]) continue;
          if (R.and(detailRegions[k].region, anchorRegion).length) {
            anchored[k] = true;
            changed = true;
            anchorRegion = R.add(anchorRegion, R.offset(detailRegions[k].region, 0.05));
          }
        }
      }
      // Floating details that touch each other form one group, held as a whole.
      const groups = [];
      const seen = new Array(detailRegions.length).fill(false);
      for (let k = 0; k < detailRegions.length; k++) {
        if (anchored[k] || seen[k]) continue;
        const members = [k];
        seen[k] = true;
        let grow = R.offset(detailRegions[k].region, 0.05);
        for (let added = true; added;) {
          added = false;
          for (let j = 0; j < detailRegions.length; j++) {
            if (anchored[j] || seen[j] || !R.and(detailRegions[j].region, grow).length) continue;
            seen[j] = added = true;
            members.push(j);
            grow = R.add(grow, R.offset(detailRegions[j].region, 0.05));
          }
        }
        const region = R.union([].concat(...members.map((j) => detailRegions[j].region)));
        // extent across the bridge direction
        let s0 = Infinity, s1 = -Infinity;
        for (const ring of region) for (const q of R.fromC(ring)) { const s = q[0] * vx + q[1] * vy; s0 = Math.min(s0, s); s1 = Math.max(s1, s); }
        groups.push({ members, region, s0, s1, mid: (s0 + s1) / 2, held: false });
      }
      // A bridge is a strip along u at offset s across it. It holds a group when it crosses the
      // group within the middle half of its extent, so it never just clips a tip. Candidate offsets
      // run through the centre of each group and of each detail; the one holding the most groups
      // wins, repeatedly, so one bridge can serve several details.
      const bc = bb ? [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2] : [0, 0];
      const bcs = bc[0] * vx + bc[1] * vy;
      const stripAt = (s) => {
        const a = [bc[0] + (s - bcs) * vx, bc[1] + (s - bcs) * vy];
        return R.union([R.toC([
          [a[0] - ux * L - vx * hw, a[1] - uy * L - vy * hw],
          [a[0] + ux * L - vx * hw, a[1] + uy * L - vy * hw],
          [a[0] + ux * L + vx * hw, a[1] + uy * L + vy * hw],
          [a[0] - ux * L + vx * hw, a[1] - uy * L + vy * hw],
        ])]);
      };
      const cands = [];
      for (const g of groups) {
        cands.push(g.mid);
        for (const j of g.members) { const c = detailCentre(detailRegions[j].d); cands.push(c[0] * vx + c[1] * vy); }
      }
      const holds = (g, s, strip) => Math.abs(s - g.mid) <= (g.s1 - g.s0) / 4 + 1e-6 && R.and(strip, g.region).length > 0;
      const addBridge = (strip, gs) => {
        for (const ex of R.expolys(R.and(strip, clip))) {
          const piece = [ex.outer].concat(ex.holes);
          if (gs.some((g) => R.and(piece, g.region).length)) bridgePolys.push(piece);
        }
        for (const g of gs) g.held = true;
      };
      for (;;) {
        const open = groups.filter((g) => !g.held);
        if (!open.length) break;
        let best = null;
        for (const s of cands) {
          const near = open.filter((g) => Math.abs(s - g.mid) <= (g.s1 - g.s0) / 4 + 1e-6);
          if (!near.length || (best && near.length < best.gs.length)) continue;
          const strip = stripAt(s);
          const gs = near.filter((g) => holds(g, s, strip));
          const off = gs.reduce((t, g) => t + Math.abs(s - g.mid), 0);
          if (gs.length && (!best || gs.length > best.gs.length || (gs.length === best.gs.length && off < best.off))) best = { strip, gs, off };
        }
        if (best) { addBridge(best.strip, best.gs); continue; }
        // no centred bridge crosses this group (e.g. a curved open line): use a point on the line
        const g = open[0], d = detailRegions[g.members[0]].d;
        const a = d.pts[Math.floor(d.pts.length / 2)];
        addBridge(stripAt(a[0] * vx + a[1] * vy), [g]);
      }
      if (p.bridges && bridgePolys.length) {
        parts.push({ region: R.union([].concat(...bridgePolys)), z0: 0, z1: p.flangeH });
      }
    }
    return { parts, warnings, bridgePolys };
  }

  // ---------- stamp ----------
  function buildStamp(res, p) {
    const parts = [];
    const warnings = [];
    const R0 = R.unionEO(res.outlines.map((o) => R.toC(o.pts)));
    if (!R0.length) {
      warnings.push('stampNeedsOutline');
      return { parts, warnings, fillGroups: [], knobX: 0 };
    }
    const plate = R.offset(R0, -p.inset);
    if (!plate.length) {
      warnings.push('insetTooLarge');
      return { parts, warnings, fillGroups: [], knobX: 0 };
    }
    parts.push({ region: plate, z0: 0, z1: p.plateT });
    const top = p.plateT;
    let maxRelief = 0;
    const reliefH = (d) => (d.height !== null ? d.height : p.reliefH * d.level);

    const groups = new Map();
    for (const d of res.details) {
      const h = reliefH(d);
      if (d.style === 'fill') {
        const key = d.group || 'p' + d.id;
        if (!groups.has(key)) groups.set(key, { h, level: d.level, height: d.height, items: [] });
        groups.get(key).items.push(d);
        continue;
      }
      const region = R.and(detailStroke(d, p.reliefW), plate);
      if (!region.length) continue;
      if (d.style === 'groove') {
        const depth = Math.max(0.2, Math.min(h, p.plateT - MIN_GROOVE_FLOOR));
        parts.push({ region, z0: top - depth, z1: top + 100, sub: true });
      } else {
        parts.push({ region, z0: top, z1: top + h });
        maxRelief = Math.max(maxRelief, h);
      }
    }
    const fillGroups = [];
    for (const g of groups.values()) {
      const region = R.and(R.unionEO(g.items.map((d) => R.toC(d.pts))), plate);
      fillGroups.push(g);
      if (!region.length) continue;
      parts.push({ region, z0: top, z1: top + g.h });
      maxRelief = Math.max(maxRelief, g.h);
    }
    if (p.rim) {
      parts.push({ region: R.sub(plate, R.offset(plate, -p.rimW)), z0: top, z1: top + p.reliefH });
    }
    // trim grooves to the real top
    for (const pt of parts) if (pt.sub) pt.z1 = top + Math.max(maxRelief, p.reliefH) + 1;

    let knobX = 0;
    if (p.knob) {
      const bb = R.bounds(plate);
      const baseD = p.knobD + 8;
      knobX = bb.x1 + 8 + baseD / 2;
      parts.push({ region: R.fill(P.circle(knobX, 0, baseD / 2, 64)), z0: 0, z1: 2 });
      parts.push({ region: R.fill(P.circle(knobX, 0, p.knobD / 2, 64)), z0: 0, z1: p.knobH });
    }
    return { parts, warnings, fillGroups, knobX };
  }

  function shiftParts(parts, dx) {
    return parts.map((q) => Object.assign({}, q, { region: R.translate(q.region, dx, 0) }));
  }

  /**
   * Full build. Returns { res, parts, warnings, cutter, stamp, stampDx } or null.
   */
  function build(design, params) {
    const res = resolve(design, params);
    if (!res) return null;
    const out = { res, parts: [], warnings: [], cutter: null, stamp: null, stampDx: 0 };
    const mode = params.mode;
    if (mode === 'cutter' || mode === 'both') {
      out.cutter = buildCutter(res, params);
      out.parts.push(...out.cutter.parts);
      out.warnings.push(...out.cutter.warnings);
    }
    if (mode === 'stamp' || mode === 'both') {
      out.stamp = buildStamp(res, params);
      let parts = out.stamp.parts;
      if (mode === 'both') {
        const cb = R.bounds([].concat(...out.cutter.parts.map((q) => q.region)));
        const sb = R.bounds([].concat(...parts.filter((q) => !q.sub).map((q) => q.region)));
        if (cb && sb) out.stampDx = Math.ceil(cb.x1 - sb.x0 + 10);
        parts = shiftParts(parts, out.stampDx);
      }
      out.parts.push(...parts);
      out.warnings.push(...out.stamp.warnings);
    }
    if (params.wall < 0.8 && mode !== 'stamp') out.warnings.push('thinWall');
    if (params.taper && params.tipWall < 0.5 && mode !== 'stamp') out.warnings.push('thinTip');
    return out;
  }

  // ---------- OpenSCAD export ----------
  function num(v) {
    const s = (Math.round(v * 1000) / 1000).toString();
    return s === '-0' ? '0' : s;
  }
  function ptsStr(pts) {
    return '[' + pts.map((q) => '[' + num(q[0]) + ',' + num(q[1]) + ']').join(',') + ']';
  }
  function multiPoly(list) {
    // list of point arrays -> [points, paths] for polygon()
    const pts = [], paths = [];
    for (const ring of list) {
      const idx = [];
      for (const q of ring) { idx.push(pts.length); pts.push(q); }
      paths.push(idx);
    }
    return [ptsStr(pts), '[' + paths.map((a) => '[' + a.join(',') + ']').join(',') + ']'];
  }
  function str(v) { return '"' + v + '"'; }
  function bool(v) { return v ? 'true' : 'false'; }

  function toSCAD(design, params, meta) {
    const built = build(design, params);
    if (!built) return null;
    const res = built.res;
    const p = params;
    const [olPts, olPaths] = multiPoly(res.outlines.map((o) => o.pts));
    // outer rings only (outlines not nested in another outline), to find through-holes
    let olIdx = 0;
    const olOuter = [];
    for (const o of res.outlines) {
      const idx = o.pts.map(() => olIdx++);
      if (!res.outlines.some((q) => q !== o && q.absArea > o.absArea && P.inside(o.pts[0], q.pts))) olOuter.push(idx);
    }
    const details = res.details.map((d) =>
      '  [' + bool(d.closed) + ', ' + (d.height === null ? -1 : num(d.height)) + ', ' + str(d.style) + ', ' + num(d.level) + ', ' + ptsStr(d.pts) + ']'
    );
    const fillGroups = (built.stamp ? built.stamp.fillGroups : collectFillGroups(res)).map((g) => {
      const [a, b] = multiPoly(g.items.map((d) => d.pts));
      return '  [' + (g.height === null ? -1 : num(g.height)) + ', ' + num(g.level) + ', ' + a + ', ' + b + ']';
    });
    const bridges = (built.cutter ? built.cutter.bridgePolys : []).map((piece) => {
      const [a, b] = multiPoly(piece.map((path) => R.fromC(path)));
      return '  [' + a + ', ' + b + ']';
    });
    const knobX = built.stamp ? built.stamp.knobX : 0;
    const L = [];
    L.push('// Cookie cutter / stamp generated by Cookie Cutter Studio');
    L.push('// ' + (meta && meta.name ? 'Design: ' + meta.name + ' | ' : '') + 'Generated: ' + new Date().toISOString());
    L.push('// Units: mm. Shape coordinates are already scaled to size=' + num(p.size) + ' mm' + (p.mirror ? ' and mirrored for use.' : '.'));
    L.push('// Edit the parameters below (Customizer-friendly), then F6 render and export STL.');
    L.push('');
    L.push('/* [General] */');
    L.push('mode = ' + str(p.mode) + '; // [cutter, stamp, both]');
    L.push('');
    L.push('/* [Cutter] */');
    L.push('height = ' + num(p.height) + ';        // cutting wall height');
    L.push('wall = ' + num(p.wall) + ';            // wall thickness');
    L.push('wall_pos = ' + str(p.wallPos) + '; // [center, outside, inside]');
    L.push('flange = ' + bool(p.flange) + ';         // reinforcing lip at the bottom (print bed side)');
    L.push('flange_w = ' + num(p.flangeW) + ';');
    L.push('flange_h = ' + num(p.flangeH) + ';         // also thickness of the bridges');
    L.push('taper = ' + bool(p.taper) + ';         // thinner cutting edge at the top');
    L.push('tip_wall = ' + num(p.tipWall) + ';');
    L.push('taper_h = ' + num(p.taperH) + ';');
    L.push('taper_steps = ' + TAPER_STEPS + ';');
    L.push('detail_height = ' + num(p.detailHeight) + '; // inner imprint lines');
    L.push('detail_wall = ' + num(p.detailWall) + ';');
    L.push('bridges = ' + bool(p.bridges) + ';       // bridge polygons below are precomputed (width ' + num(p.bridgeW) + ' mm, angle ' + num(p.bridgeAngle) + ' deg)');
    L.push('');
    L.push('/* [Stamp] */');
    L.push('plate_t = ' + num(p.plateT) + ';');
    L.push('inset = ' + num(p.inset) + ';          // plate shrink vs. outline (clearance in the cutter)');
    L.push('relief_h = ' + num(p.reliefH) + ';');
    L.push('relief_w = ' + num(p.reliefW) + ';');
    L.push('rim = ' + bool(p.rim) + ';');
    L.push('rim_w = ' + num(p.rimW) + ';');
    L.push('knob = ' + bool(p.knob) + ';          // separate handle to glue on the back');
    L.push('knob_d = ' + num(p.knobD) + ';');
    L.push('knob_h = ' + num(p.knobH) + ';');
    L.push('');
    L.push('/* [Hidden] */');
    L.push('$fn = 24;');
    L.push('min_groove_floor = ' + MIN_GROOVE_FLOOR + ';');
    L.push('stamp_dx = ' + num(built.stampDx) + ';  // stamp offset in "both" mode');
    L.push('knob_x = ' + num(knobX) + ';');
    L.push('');
    L.push('// ---- shape data ----');
    L.push('outline_pts = ' + olPts + ';');
    L.push('outline_paths = ' + olPaths + ';');
    L.push('outline_outer_paths = ' + '[' + olOuter.map((a) => '[' + a.join(',') + ']').join(',') + ']' + ';  // without through-holes');
    L.push('// [closed, height (-1 = default), style, level, points]');
    L.push('details = [');
    L.push(details.join(',\n'));
    L.push('];');
    L.push('// [height (-1 = relief_h*level), level, points, paths]  filled relief areas (even-odd)');
    L.push('fill_groups = [');
    L.push(fillGroups.join(',\n'));
    L.push('];');
    L.push('// [points, paths]  bridges holding inner details (already clipped)');
    L.push('bridge_polys = [');
    L.push(bridges.join(',\n'));
    L.push('];');
    L.push('');
    L.push(SCAD_LIB);
    return L.join('\n');
  }

  function collectFillGroups(res) {
    const groups = new Map();
    for (const d of res.details) {
      if (d.style !== 'fill') continue;
      const key = d.group || 'p' + d.id;
      if (!groups.has(key)) groups.set(key, { level: d.level, height: d.height, items: [] });
      groups.get(key).items.push(d);
    }
    return Array.from(groups.values());
  }

  const SCAD_LIB = `// ---- geometry ----
has_outline = len(outline_pts) > 0;

module outline2d() { if (has_outline) polygon(outline_pts, outline_paths); }
module holes2d() { if (has_outline) difference() { polygon(outline_pts, outline_outer_paths); outline2d(); } }
function o_out(t) = wall_pos == "center" ? t/2 : wall_pos == "outside" ? t : 0;
function o_in(t)  = wall_pos == "center" ? -t/2 : wall_pos == "outside" ? 0 : -t;
module grow(d) { if (d == 0) children(); else offset(r = d) children(); }
module wall2d(t) { difference() { grow(o_out(t)) outline2d(); grow(o_in(t)) outline2d(); } }

module stroke2d(pts, w, closed) {
  if (closed)
    difference() { offset(r = w/2) polygon(pts); offset(r = -w/2) polygon(pts); }
  else
    for (i = [0 : len(pts) - 2])
      hull() { translate(pts[i]) circle(d = w); translate(pts[i+1]) circle(d = w); }
}

module clip2d() {
  if (has_outline) intersection() { children(); grow(o_out(wall)) outline2d(); }
  else children();
}

module cutter() {
  top = taper ? max(height - taper_h, flange ? flange_h : 0.1) : height;
  if (has_outline) {
    linear_extrude(top) wall2d(wall);
    if (taper && top < height)
      for (i = [0 : taper_steps - 1])
        translate([0, 0, top + (height - top) * i / taper_steps])
          linear_extrude((height - top) / taper_steps)
            wall2d(wall + (tip_wall - wall) * (i + 1) / taper_steps);
    if (flange && flange_w > 0)
      linear_extrude(flange_h)
        difference() {
          offset(r = o_out(wall) + flange_w) outline2d();
          grow(o_in(wall)) outline2d();
          grow(-o_out(wall)) holes2d();   // keep through-holes open
        }
    if (bridges && len(bridge_polys) > 0)
      linear_extrude(flange_h) for (b = bridge_polys) polygon(b[0], b[1]);
  }
  for (d = details)
    linear_extrude(d[1] < 0 ? (has_outline ? detail_height : height) : d[1])
      clip2d() stroke2d(d[4], detail_wall, d[0]);
}

function relief_of(h, level) = h < 0 ? relief_h * level : h;
module plate2d() { grow(-inset) outline2d(); }

module stamp() {
  difference() {
    union() {
      linear_extrude(plate_t) plate2d();
      for (d = details) if (d[2] == "line")
        translate([0, 0, plate_t]) linear_extrude(relief_of(d[1], d[3]))
          intersection() { stroke2d(d[4], relief_w, d[0]); plate2d(); }
      for (g = fill_groups)
        translate([0, 0, plate_t]) linear_extrude(relief_of(g[0], g[1]))
          intersection() { polygon(g[2], g[3]); plate2d(); }
      if (rim)
        translate([0, 0, plate_t]) linear_extrude(relief_h)
          difference() { plate2d(); offset(r = -rim_w) plate2d(); }
    }
    for (d = details) if (d[2] == "groove") {
      depth = max(0.2, min(relief_of(d[1], d[3]), plate_t - min_groove_floor));
      translate([0, 0, plate_t - depth]) linear_extrude(100)
        intersection() { stroke2d(d[4], relief_w, d[0]); plate2d(); }
    }
  }
  if (knob) translate([knob_x, 0, 0]) {
    cylinder(d = knob_d + 8, h = 2);
    cylinder(d = knob_d, h = knob_h);
  }
}

if (mode == "cutter" || mode == "both") cutter();
if (mode == "stamp") stamp();
if (mode == "both") translate([stamp_dx, 0, 0]) stamp();
`;

  CC.model = { SCHEMA, defaults, resolve, build, toSCAD };
})(typeof window !== 'undefined' ? window : globalThis);
