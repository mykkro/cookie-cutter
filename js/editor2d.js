/*
 * editor2d.js - 2D canvas editor: shows the design, selection, drawing tools.
 * Design coordinates are y-up; the canvas is y-down.
 */
(function (G) {
  'use strict';
  const CC = (G.CC = G.CC || {});
  const P = CC.P;

  const COLORS = { outline: '#1f6feb', detail: '#d9480f', off: '#9aa5b1', sel: '#f2b705', draw: '#2f9e44' };

  class Editor2D {
    /**
     * host callbacks: getDesign(), getSelection() -> Set, setSelection(Set),
     * resolvedRole(id), mmPerUnit(), addPath(path), beginChange(), changed(), deleteSelected(), undo(), getRef()
     */
    constructor(canvas, host) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.host = host;
      this.tool = 'select';
      this.view = { k: 3, ox: 200, oy: 200 };
      this.showRef = true;
      this.drawing = null; // points being drawn
      this.hover = null;
      this.drag = null;
      this._bind();
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
      this.resize();
    }

    resize() {
      const r = this.cv.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(50, r.width), h = Math.max(50, r.height);
      const first = !this.W;
      this.W = w; this.H = h;
      this.cv.width = Math.round(w * dpr);
      this.cv.height = Math.round(h * dpr);
      this.cv.style.width = w + 'px';
      this.cv.style.height = h + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (first) this.fit();
      this.draw();
    }

    setTool(t) {
      this.tool = t;
      this.drawing = null;
      this.cv.style.cursor = t === 'select' ? 'default' : 'crosshair';
      this.draw();
    }

    toS(p) { return [this.view.ox + p[0] * this.view.k, this.view.oy - p[1] * this.view.k]; }
    toD(sx, sy) { return [(sx - this.view.ox) / this.view.k, (this.view.oy - sy) / this.view.k]; }

    fit() {
      const d = this.host.getDesign();
      const lists = d.paths.map((p) => p.pts);
      const ref = this.host.getRef();
      if (ref && this.showRef) lists.push([[0, 0], [ref.w, ref.h]]);
      const bb = P.bbox(lists) || { x0: -50, y0: -50, x1: 50, y1: 50, w: 100, h: 100 };
      const w = Math.max(bb.w, 1e-3), h = Math.max(bb.h, 1e-3);
      const k = Math.min(this.W / w, this.H / h) * 0.85;
      this.view.k = isFinite(k) && k > 0 ? k : 1;
      this.view.ox = this.W / 2 - ((bb.x0 + bb.x1) / 2) * this.view.k;
      this.view.oy = this.H / 2 + ((bb.y0 + bb.y1) / 2) * this.view.k;
      this.draw();
    }

    // ---------- drawing ----------
    draw() {
      const c = this.ctx, W = this.W, H = this.H;
      if (!W) return;
      c.clearRect(0, 0, W, H);
      c.fillStyle = '#fbfaf7';
      c.fillRect(0, 0, W, H);
      this._grid();
      const ref = this.host.getRef();
      if (ref && this.showRef && ref.img) {
        const a = this.toS([0, ref.h]);
        c.globalAlpha = 0.35;
        c.imageSmoothingEnabled = true;
        c.drawImage(ref.img, a[0], a[1], ref.w * this.view.k, ref.h * this.view.k);
        c.globalAlpha = 1;
      }
      const sel = this.host.getSelection();
      const d = this.host.getDesign();
      // selected underneath as halo
      for (const p of d.paths) if (sel.has(p.id)) this._path(p.pts, p.closed, COLORS.sel, 7, false);
      for (const p of d.paths) {
        const role = p.role === 'auto' ? this.host.resolvedRole(p.id) : p.role;
        const col = COLORS[role] || COLORS.outline;
        const hov = this.hover === p.id;
        const fill = role === 'detail' && p.closed && p.style === 'fill';
        this._path(p.pts, p.closed, col, hov ? 3 : 2, role === 'off', fill);
        if (!p.closed && p.pts.length) {
          for (const e of [p.pts[0], p.pts[p.pts.length - 1]]) {
            const s = this.toS(e);
            c.fillStyle = col;
            c.beginPath(); c.arc(s[0], s[1], 3, 0, Math.PI * 2); c.fill();
          }
        }
      }
      if (this.drawing && this.drawing.length) {
        const pts = this.drawing.concat(this.tool === 'poly' && this.mouse ? [this.mouse] : []);
        this._path(pts, false, COLORS.draw, 2, false);
        if (this.tool === 'poly') {
          const s = this.toS(this.drawing[0]);
          c.strokeStyle = COLORS.draw;
          c.beginPath(); c.arc(s[0], s[1], 6, 0, Math.PI * 2); c.stroke();
        }
      }
    }

    _grid() {
      const c = this.ctx;
      const mmPer = this.host.mmPerUnit();
      // grid every 10 mm of the final model
      let step = mmPer > 0 ? 10 / mmPer : 10;
      while (step * this.view.k < 12) step *= 5;
      while (step * this.view.k > 160) step /= 5;
      const a = this.toD(0, this.H), b = this.toD(this.W, 0);
      c.lineWidth = 1;
      for (let x = Math.floor(a[0] / step) * step; x <= b[0]; x += step) {
        const s = this.toS([x, 0])[0];
        c.strokeStyle = Math.abs(x) < step / 2 ? '#d5cfc4' : '#ece7de';
        c.beginPath(); c.moveTo(Math.round(s) + 0.5, 0); c.lineTo(Math.round(s) + 0.5, this.H); c.stroke();
      }
      for (let y = Math.floor(a[1] / step) * step; y <= b[1]; y += step) {
        const s = this.toS([0, y])[1];
        c.strokeStyle = Math.abs(y) < step / 2 ? '#d5cfc4' : '#ece7de';
        c.beginPath(); c.moveTo(0, Math.round(s) + 0.5); c.lineTo(this.W, Math.round(s) + 0.5); c.stroke();
      }
      if (mmPer > 0) {
        const mm = step * mmPer;
        c.fillStyle = '#8a8172';
        c.font = '11px system-ui, sans-serif';
        c.fillText('□ = ' + (mm >= 1 ? Math.round(mm) : mm.toFixed(1)) + ' mm', 8, this.H - 8);
      }
    }

    _path(pts, closed, color, width, dashed, fill) {
      if (pts.length < 2) return;
      const c = this.ctx;
      c.beginPath();
      const s0 = this.toS(pts[0]);
      c.moveTo(s0[0], s0[1]);
      for (let i = 1; i < pts.length; i++) { const s = this.toS(pts[i]); c.lineTo(s[0], s[1]); }
      if (closed) c.closePath();
      if (fill) { c.fillStyle = color + '55'; c.fill(); }
      c.strokeStyle = color;
      c.lineWidth = width;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.setLineDash(dashed ? [5, 4] : []);
      c.stroke();
      c.setLineDash([]);
    }

    // ---------- hit testing ----------
    hit(sx, sy) {
      const p = this.toD(sx, sy);
      const tol = 7 / this.view.k;
      let best = null, bd = tol;
      for (const q of this.host.getDesign().paths) {
        const n = q.pts.length;
        const m = q.closed ? n : n - 1;
        for (let i = 0; i < m; i++) {
          const d = P.segDist(p, q.pts[i], q.pts[(i + 1) % n]);
          if (d < bd) { bd = d; best = q.id; }
        }
      }
      return best;
    }

    // ---------- events ----------
    _bind() {
      const cv = this.cv;
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      cv.addEventListener('contextmenu', (e) => e.preventDefault());
      cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        const [sx, sy] = pos(e);
        const f = Math.exp(-e.deltaY * 0.0015);
        const before = this.toD(sx, sy);
        this.view.k *= f;
        this.view.ox = sx - before[0] * this.view.k;
        this.view.oy = sy + before[1] * this.view.k;
        this.draw();
      }, { passive: false });

      cv.addEventListener('pointerdown', (e) => {
        cv.focus();
        const [sx, sy] = pos(e);
        cv.setPointerCapture(e.pointerId);
        if (e.button === 1 || e.button === 2) { this.drag = { type: 'pan', sx, sy, ox: this.view.ox, oy: this.view.oy }; return; }
        if (this.tool === 'select') {
          const id = this.hit(sx, sy);
          const sel = new Set(this.host.getSelection());
          if (id !== null) {
            if (e.shiftKey) { sel.has(id) ? sel.delete(id) : sel.add(id); }
            else if (!sel.has(id)) { sel.clear(); sel.add(id); }
            this.host.setSelection(sel);
            this.drag = { type: 'move', start: this.toD(sx, sy), last: this.toD(sx, sy), began: false };
          } else {
            if (!e.shiftKey && sel.size) this.host.setSelection(new Set());
            this.drag = { type: 'pan', sx, sy, ox: this.view.ox, oy: this.view.oy };
          }
        } else if (this.tool === 'pen') {
          this.drawing = [this.toD(sx, sy)];
          this.drag = { type: 'pen' };
        } else if (this.tool === 'poly') {
          const p = this.toD(sx, sy);
          if (!this.drawing) this.drawing = [p];
          else {
            const f = this.toS(this.drawing[0]);
            if (this.drawing.length >= 3 && Math.hypot(f[0] - sx, f[1] - sy) < 8) { this.finishPoly(true); return; }
            const l = this.toS(this.drawing[this.drawing.length - 1]);
            if (Math.hypot(l[0] - sx, l[1] - sy) > 2) this.drawing.push(p);
          }
          this.draw();
        }
      });

      cv.addEventListener('pointermove', (e) => {
        const [sx, sy] = pos(e);
        this.mouse = this.toD(sx, sy);
        const d = this.drag;
        if (d && d.type === 'pan') {
          this.view.ox = d.ox + (sx - d.sx);
          this.view.oy = d.oy + (sy - d.sy);
          this.draw();
        } else if (d && d.type === 'move') {
          const p = this.toD(sx, sy);
          if (!d.began) {
            const s0 = this.toS(d.start);
            if (Math.hypot(s0[0] - sx, s0[1] - sy) < 3) return;
            this.host.beginChange();
            d.began = true;
          }
          const dx = p[0] - d.last[0], dy = p[1] - d.last[1];
          d.last = p;
          const sel = this.host.getSelection();
          for (const q of this.host.getDesign().paths) if (sel.has(q.id)) for (const v of q.pts) { v[0] += dx; v[1] += dy; }
          this.host.changed(true);
        } else if (d && d.type === 'pen') {
          const last = this.toS(this.drawing[this.drawing.length - 1]);
          if (Math.hypot(last[0] - sx, last[1] - sy) >= 2) { this.drawing.push(this.toD(sx, sy)); this.draw(); }
        } else if (this.tool === 'select') {
          const h = this.hit(sx, sy);
          if (h !== this.hover) { this.hover = h; this.cv.style.cursor = h !== null ? 'move' : 'default'; this.draw(); }
        } else if (this.tool === 'poly' && this.drawing) {
          this.draw();
        }
      });

      const end = () => {
        const d = this.drag;
        this.drag = null;
        if (d && d.type === 'move' && d.began) this.host.changed(false);
        if (d && d.type === 'pen') this.finishPen();
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('dblclick', () => { if (this.tool === 'poly' && this.drawing) this.finishPoly(false); });

      cv.tabIndex = 0;
      cv.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { this.drawing = null; this.draw(); }
        else if (e.key === 'Enter' && this.tool === 'poly' && this.drawing) this.finishPoly(false);
        else if ((e.key === 'Delete' || e.key === 'Backspace') && this.tool === 'select') { e.preventDefault(); this.host.deleteSelected(); }
      });
    }

    finishPen() {
      const pts = this.drawing;
      this.drawing = null;
      if (!pts || pts.length < 3) { this.draw(); return; }
      const k = this.view.k;
      const len = P.length(pts);
      const a = pts[0], b = pts[pts.length - 1];
      const closed = len > 40 / k && Math.hypot(a[0] - b[0], a[1] - b[1]) < 14 / k;
      let q = P.simplify(pts, 1.2 / k, false);
      if (closed) q = q.slice(0, -1);
      if (q.length >= 3) q = P.simplify(P.chaikin(q, closed, 2), 0.3 / k, closed);
      if (q.length < 2 || (closed && q.length < 3)) { this.draw(); return; }
      this.host.addPath(CC.makePath(q, closed));
    }

    finishPoly(closed) {
      let pts = this.drawing;
      this.drawing = null;
      if (!pts) return;
      // dblclick adds duplicate points
      pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) * this.view.k > 2);
      if (pts.length < 2 || (closed && pts.length < 3)) { this.draw(); return; }
      this.host.addPath(CC.makePath(pts, closed));
    }
  }

  CC.Editor2D = Editor2D;
})(typeof window !== 'undefined' ? window : globalThis);
