/*
 * app.js - UI glue: state, parameter form, path list, import/export, persistence.
 */
(function () {
  'use strict';
  const CC = window.CC;
  const { t } = CC.i18n;
  const $ = (s) => document.querySelector(s);
  const STORE_KEY = 'ccs.state.v1';

  const state = {
    design: { paths: [] },
    params: CC.model.defaults(),
    selection: new Set(),
    ref: null,          // { dataURL, w, h, img }
    name: 'design',
    built: null,
    roles: new Map(),   // id -> resolved role
    undo: [],
  };

  // ---------- helpers ----------
  function download(data, filename, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function fmt(v, d) { return (+v).toFixed(d === undefined ? 1 : d); }
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'i18n') { e.dataset.i18n = v; e.textContent = t(v); }
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids) if (k !== null && k !== undefined) e.append(k);
    return e;
  }
  const readFile = (file, as) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    as === 'text' ? r.readAsText(file) : r.readAsDataURL(file);
  });
  const loadImage = (src) => new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('image'));
    i.src = src;
  });

  // ---------- undo ----------
  function snapshot() { return JSON.stringify(state.design); }
  function beginChange() {
    state.undo.push(snapshot());
    if (state.undo.length > 60) state.undo.shift();
    $('#undoBtn').disabled = false;
  }
  function undo() {
    const s = state.undo.pop();
    if (!s) return;
    state.design = JSON.parse(s);
    const ids = new Set(state.design.paths.map((p) => p.id));
    state.selection = new Set([...state.selection].filter((id) => ids.has(id)));
    $('#undoBtn').disabled = !state.undo.length;
    designChanged();
  }

  // ---------- design mutations ----------
  function setDesign(paths, opts) {
    beginChange();
    state.design = { paths };
    for (const p of paths) CC.bumpPathId(p.id);
    state.selection = new Set();
    if (opts && 'ref' in opts) state.ref = opts.ref;
    if (opts && opts.name) state.name = opts.name;
    syncPresetSel();
    designChanged(true);
    editor.fit();
  }
  function syncPresetSel() {
    const sel = document.querySelector('#presetSel');
    if (sel) sel.value = CC.presets[state.name] ? state.name : '';
  }
  function designChanged(refit) {
    renderPathList();
    renderProps();
    editor.draw();
    scheduleBuild(refit);
    persist();
  }
  function selectedPaths() { return state.design.paths.filter((p) => state.selection.has(p.id)); }
  function deleteSelected() {
    if (!state.selection.size) return;
    beginChange();
    state.design.paths = state.design.paths.filter((p) => !state.selection.has(p.id));
    state.selection.clear();
    designChanged();
  }
  function isolateSelected() {
    const sel = selectedPaths();
    if (!sel.length) return;
    const containers = sel.filter((p) => p.closed && p.pts.length >= 3);
    beginChange();
    state.design.paths = state.design.paths.filter(
      (p) => state.selection.has(p.id) || containers.some((c) => p.pts.length && CC.P.inside(p.pts[Math.floor(p.pts.length / 2)], c.pts))
    );
    designChanged(true);
    editor.fit();
  }

  // ---------- parameter form ----------
  const GROUPS = ['general', 'cutter', 'stamp'];
  function buildParamForm() {
    const form = $('#params');
    form.innerHTML = '';
    for (const g of GROUPS) {
      const fs = el('fieldset', { class: 'pgroup', 'data-group': g }, el('legend', { i18n: 'grp.' + g }));
      for (const s of CC.model.SCHEMA.filter((x) => x.group === g)) fs.append(paramField(s));
      form.append(fs);
    }
    syncParamForm();
  }
  function paramField(s) {
    const id = 'p_' + s.key;
    const onChange = (v) => {
      state.params[s.key] = v;
      syncParamForm();
      scheduleBuild(s.key === 'mode' || s.key === 'size');
      persist();
    };
    if (s.type === 'bool') {
      const cb = el('input', { type: 'checkbox', id });
      cb.addEventListener('change', () => onChange(cb.checked));
      return el('label', { class: 'check', 'data-key': s.key }, cb, el('span', { i18n: 'p.' + s.key }));
    }
    if (s.type === 'select') {
      const sel = el('select', { id });
      for (const o of s.options) sel.append(el('option', { value: o, i18n: s.key + '.' + o }));
      sel.addEventListener('change', () => onChange(sel.value));
      return el('label', { class: 'field sel', 'data-key': s.key }, el('span', { i18n: 'p.' + s.key }), sel);
    }
    const range = el('input', { type: 'range', min: s.min, max: s.max, step: s.step });
    const num = el('input', { type: 'number', id, min: s.min, max: s.max, step: s.step });
    range.addEventListener('input', () => { num.value = range.value; onChange(+range.value); });
    num.addEventListener('change', () => {
      let v = parseFloat(String(num.value).replace(',', '.'));
      if (!isFinite(v)) v = s.def;
      v = Math.max(s.min, Math.min(s.max, v));
      num.value = v; range.value = v;
      onChange(v);
    });
    return el('label', { class: 'field pnum', 'data-key': s.key },
      el('span', null, el('span', { i18n: 'p.' + s.key }), el('span', { class: 'unit' }, ' ' + (s.unit || ''))),
      range, num);
  }
  function syncParamForm() {
    const p = state.params;
    for (const s of CC.model.SCHEMA) {
      const box = document.querySelector(`[data-key="${s.key}"]`);
      if (!box) continue;
      if (s.type === 'bool') box.querySelector('input').checked = !!p[s.key];
      else if (s.type === 'select') box.querySelector('select').value = p[s.key];
      else box.querySelectorAll('input').forEach((i) => { if (document.activeElement !== i) i.value = p[s.key]; });
      box.hidden = s.when ? !s.when(p) : false;
    }
    const show = { general: true, cutter: p.mode !== 'stamp', stamp: p.mode !== 'cutter' };
    document.querySelectorAll('.pgroup').forEach((f) => { f.hidden = !show[f.dataset.group]; });
  }

  // ---------- path list & properties ----------
  const ROLE_COL = { outline: '#1f6feb', detail: '#d9480f', off: '#9aa5b1' };
  function resolvedRole(id) { return state.roles.get(id) || 'off'; }
  function renderPathList() {
    const ul = $('#pathList');
    ul.innerHTML = '';
    state.design.paths.forEach((p, i) => {
      const role = p.role === 'auto' ? resolvedRole(p.id) : p.role;
      const li = el('li', { class: state.selection.has(p.id) ? 'sel' : '' },
        el('span', { class: 'sw', style: 'background:' + (ROLE_COL[role] || '#999') }),
        el('span', null, '#' + (i + 1) + ' ' + t(p.closed ? 'path.closed' : 'path.open')),
        el('span', { class: 'meta' }, t('roleShort.' + p.role) + (p.role === 'auto' ? ' → ' + t('roleShort.' + role) : '') + ' · ' + p.pts.length + ' ' + t('path.pts')));
      li.addEventListener('click', (e) => {
        const sel = e.shiftKey || e.ctrlKey ? new Set(state.selection) : new Set();
        if ((e.shiftKey || e.ctrlKey) && sel.has(p.id)) sel.delete(p.id); else sel.add(p.id);
        setSelection(sel);
      });
      ul.append(li);
    });
  }
  function setSelection(sel) {
    state.selection = sel;
    renderPathList();
    renderProps();
    editor.draw();
  }
  function renderProps() {
    const box = $('#pathProps');
    box.innerHTML = '';
    if (!state.design.paths.length) { box.append(el('p', { class: 'empty', i18n: 'paths.empty' })); return; }
    const sel = selectedPaths();
    if (!sel.length) { box.append(el('p', { class: 'empty', i18n: 'sel.none' })); return; }
    const first = sel[0];
    const apply = (fn) => { beginChange(); sel.forEach(fn); designChanged(); };
    if (sel.length > 1) box.append(el('p', { class: 'empty' }, sel.length + ' ' + t('sel.multi')));

    const roleSel = el('select', null, ...['auto', 'outline', 'detail', 'off'].map((r) => el('option', { value: r, i18n: 'role.' + r })));
    roleSel.value = sel.every((p) => p.role === first.role) ? first.role : '';
    roleSel.addEventListener('change', () => apply((p) => { p.role = roleSel.value; }));
    box.append(el('label', { class: 'field sel' }, el('span', { i18n: 'role' }), roleSel));

    const styleSel = el('select', null, ...['line', 'fill', 'groove'].map((r) => el('option', { value: r, i18n: 'style.' + r })));
    styleSel.value = sel.every((p) => (p.style || 'line') === (first.style || 'line')) ? first.style || 'line' : '';
    styleSel.addEventListener('change', () => apply((p) => { p.style = styleSel.value; }));
    box.append(el('label', { class: 'field sel' }, el('span', { i18n: 'style' }), styleSel));

    if (sel.length === 1) {
      if (first.pts.length >= 3) {
        const cb = el('input', { type: 'checkbox' });
        cb.checked = !!first.closed;
        cb.addEventListener('change', () => apply((p) => { p.closed = cb.checked; }));
        box.append(el('label', { class: 'check' }, cb, el('span', { i18n: 'closed' })));
      }
      const h = el('input', { type: 'number', min: 0.2, max: 100, step: 0.5, placeholder: '—' });
      h.value = first.height === null || first.height === undefined ? '' : first.height;
      h.addEventListener('change', () => {
        const v = parseFloat(String(h.value).replace(',', '.'));
        apply((p) => { p.height = isFinite(v) && v > 0 ? v : null; });
      });
      box.append(el('label', { class: 'field num' }, el('span', { i18n: 'heightOverride' }), h, el('span', { class: 'unit' }, 'mm')));
    }
    box.append(el('div', { class: 'actions' },
      el('button', { class: 'danger', i18n: 'deletePath', onclick: deleteSelected }),
      el('button', { i18n: 'isolate', 'data-i18n-title': 'isolate.title', title: t('isolate.title'), onclick: isolateSelected })));
  }

  // ---------- build ----------
  let buildTimer = null;
  function scheduleBuild(refit) {
    clearTimeout(buildTimer);
    buildTimer = setTimeout(() => rebuild(refit), 90);
  }
  function rebuild(refit) {
    const t0 = performance.now();
    let tris = null, built = null, error = null;
    try {
      built = CC.model.build(state.design, state.params);
      if (built) tris = CC.mesh.buildMesh(built.parts);
    } catch (e) {
      console.error(e);
      error = e;
    }
    state.built = built;
    state.tris = tris;
    state.roles = new Map();
    if (built) {
      for (const o of built.res.outlines) state.roles.set(o.id, 'outline');
      for (const d of built.res.details) state.roles.set(d.id, 'detail');
    }
    viewer.setMesh(tris && tris.length ? tris : null, refit);
    const ms = performance.now() - t0;
    // stats + warnings
    const warn = $('#warnings');
    warn.innerHTML = '';
    const warnings = built ? built.warnings.slice() : ['empty'];
    let statText = '';
    if (tris && tris.length) {
      const b = CC.mesh.meshBounds(tris);
      const sx = b.x1 - b.x0, sy = b.y1 - b.y0, sz = b.z1 - b.z0;
      if (sx > 256 || sy > 256) warnings.push('bed');
      statText = `${t('stats.size')}: ${fmt(sx)} × ${fmt(sy)} × ${fmt(sz)} mm · ${t('stats.tris')}: ${tris.length / 9} · ${t('stats.time')} ${Math.round(ms)} ms`;
    }
    if (error) warn.append(el('p', null, String(error.message || error)));
    for (const w of warnings) warn.append(el('p', null, t('warn.' + w)));
    $('#stats').textContent = statText;
    $('#stlBtn').disabled = !(tris && tris.length);
    $('#scadBtn').disabled = !built;
    renderPathList();
    editor.draw();
  }

  // ---------- import ----------
  function traceOptions() {
    return {
      mode: $('#trMode').value,
      threshold: +$('#trThreshold').value,
      gap: +$('#trGap').value,
      simplify: +$('#trSimplify').value,
      levels: +$('#trLevels').value,
      smooth: $('#trSmooth').checked,
      invert: $('#trInvert').checked,
      resolution: +$('#trRes').value,
    };
  }
  async function traceRef() {
    if (!state.ref || !state.ref.img) { alert(t('trace.noImage')); return; }
    const o = traceOptions();
    const img = state.ref.img;
    const k = Math.min(1, o.resolution / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(8, Math.round(img.naturalWidth * k)), h = Math.max(8, Math.round(img.naturalHeight * k));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    document.body.classList.add('busy');
    await new Promise((r) => setTimeout(r, 20));
    try {
      const res = CC.trace.traceImage(ctx.getImageData(0, 0, w, h), o);
      state.ref.w = w; state.ref.h = h;
      setDesign(res.paths, { name: state.name });
    } catch (e) {
      console.error(e);
      alert(t('err.import') + e.message);
    } finally {
      document.body.classList.remove('busy');
    }
  }
  async function importImage(file) {
    try {
      const url = await readFile(file);
      const img = await loadImage(url);
      state.ref = { dataURL: url, img, w: img.naturalWidth, h: img.naturalHeight };
      state.name = file.name.replace(/\.[^.]+$/, '');
      $('#traceBox').open = true;
      await traceRef();
    } catch (e) {
      alert(t('err.import') + (e.message || e));
    }
  }
  async function importSvgFile(file) {
    try {
      const text = await readFile(file, 'text');
      setDesign(CC.importSVG(text), { ref: null, name: file.name.replace(/\.[^.]+$/, '') });
    } catch (e) {
      alert(t('err.import') + (e.message || e));
    }
  }

  // ---------- persistence ----------
  function projectData(withRef) {
    return {
      app: 'cookie-cutter-studio',
      version: 1,
      name: state.name,
      params: state.params,
      design: state.design,
      ref: withRef && state.ref ? { dataURL: state.ref.dataURL, w: state.ref.w, h: state.ref.h } : null,
    };
  }
  let persistTimer = null;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      try {
        let data = projectData(true);
        let s = JSON.stringify(data);
        if (s.length > 3e6) s = JSON.stringify(Object.assign(data, { ref: null }));
        localStorage.setItem(STORE_KEY, s);
      } catch (e) { /* quota exceeded: ignore */ }
    }, 300);
  }
  async function loadProject(data, pushUndo) {
    if (!data || data.app !== 'cookie-cutter-studio' || !data.design || !Array.isArray(data.design.paths)) throw new Error(t('err.project'));
    state.params = Object.assign(CC.model.defaults(), data.params || {});
    state.name = data.name || 'design';
    state.ref = null;
    if (data.ref && data.ref.dataURL) {
      try { state.ref = Object.assign({}, data.ref, { img: await loadImage(data.ref.dataURL) }); } catch (e) { state.ref = null; }
    }
    syncParamForm();
    if (pushUndo) beginChange();
    state.design = { paths: data.design.paths };
    for (const p of state.design.paths) CC.bumpPathId(p.id);
    state.selection = new Set();
    syncPresetSel();
    designChanged(true);
    editor.fit();
  }

  // ---------- language ----------
  function setLang(l) {
    CC.i18n.setLang(l);
    localStorage.setItem('ccs.lang', CC.i18n.lang);
    document.querySelectorAll('.lang button').forEach((b) => b.classList.toggle('on', b.dataset.lang === CC.i18n.lang));
    fillPresetSelect();
    updateHint();
    renderPathList();
    renderProps();
    if (state.built !== undefined) rebuild(false);
  }
  function fillPresetSelect() {
    const sel = $('#presetSel');
    const v = sel.value;
    sel.innerHTML = '';
    sel.append(el('option', { value: '', disabled: true }, '— ' + t('preset') + ' —'));
    for (const k of Object.keys(CC.presets)) sel.append(el('option', { value: k }, t('preset.' + k)));
    sel.value = v || (CC.presets[state.name] ? state.name : '');
  }
  function updateHint() { $('#hint').textContent = t('hint.' + editor.tool); }

  // ---------- wiring ----------
  const editor = new CC.Editor2D($('#c2d'), {
    getDesign: () => state.design,
    getSelection: () => state.selection,
    setSelection,
    resolvedRole,
    mmPerUnit: () => (state.built ? state.built.res.scale : 0),
    addPath: (p) => { beginChange(); state.design.paths.push(p); state.selection = new Set([p.id]); designChanged(); },
    beginChange,
    changed: (live) => { editor.draw(); if (!live) designChanged(); else scheduleBuild(false); },
    deleteSelected,
    getRef: () => state.ref,
  });
  const viewer = new CC.Viewer3D($('#v3d'));

  function wire() {
    document.querySelectorAll('.lang button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
    $('#undoBtn').addEventListener('click', undo);
    $('#presetSel').addEventListener('change', () => {
      const k = $('#presetSel').value;
      if (!CC.presets[k]) return;
      setDesign(CC.presets[k]().paths, { ref: null, name: k });
    });
    $('#svgBtn').addEventListener('click', () => $('#svgFile').click());
    $('#imgBtn').addEventListener('click', () => $('#imgFile').click());
    $('#svgFile').addEventListener('change', (e) => { if (e.target.files[0]) importSvgFile(e.target.files[0]); e.target.value = ''; });
    $('#imgFile').addEventListener('change', (e) => { if (e.target.files[0]) importImage(e.target.files[0]); e.target.value = ''; });
    $('#trApply').addEventListener('click', traceRef);
    document.querySelectorAll('#traceBox input[type=range]').forEach((r) => {
      const out = r.nextElementSibling;
      const upd = () => { out.textContent = r.value; };
      r.addEventListener('input', upd);
      upd();
    });
    $('#clearBtn').addEventListener('click', () => {
      if (state.design.paths.length && !confirm(t('confirm.clear'))) return;
      setDesign([], { ref: null, name: 'design' });
    });
    document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x === b));
      editor.setTool(b.dataset.tool);
      updateHint();
    }));
    $('#fitBtn').addEventListener('click', () => editor.fit());
    $('#refChk').addEventListener('change', (e) => { editor.showRef = e.target.checked; editor.draw(); });
    $('#resetViewBtn').addEventListener('click', () => viewer.fit());

    $('#stlBtn').addEventListener('click', () => {
      if (!state.tris) return;
      download(new Blob([CC.mesh.toSTL(state.tris, state.name)], { type: 'model/stl' }), `${state.name}-${state.params.mode}.stl`);
    });
    $('#scadBtn').addEventListener('click', () => {
      const s = CC.model.toSCAD(state.design, state.params, { name: state.name });
      if (s) download(s, `${state.name}-${state.params.mode}.scad`, 'text/plain');
    });
    $('#saveBtn').addEventListener('click', () => download(JSON.stringify(projectData(true)), `${state.name}.cookie.json`, 'application/json'));
    $('#openBtn').addEventListener('click', () => $('#projFile').click());
    $('#projFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try { await loadProject(JSON.parse(await readFile(f, 'text')), true); } catch (err) { alert(t('err.project') + ' ' + (err.message || '')); }
    });

    // drag & drop files onto the window
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer.files[0];
      if (!f) return;
      if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') importSvgFile(f);
      else if (f.type.startsWith('image/')) importImage(f);
      else if (/\.json$/i.test(f.name)) readFile(f, 'text').then((s) => loadProject(JSON.parse(s), true)).catch(() => alert(t('err.project')));
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      else if (e.key === 'Delete' && e.target === document.body) deleteSelected();
    });
  }

  async function init() {
    buildParamForm();
    wire();
    setLang(CC.i18n.detectLang());
    $('#undoBtn').disabled = true;
    let loaded = false;
    try {
      const s = localStorage.getItem(STORE_KEY);
      if (s) { await loadProject(JSON.parse(s), false); loaded = true; }
    } catch (e) { /* ignore broken storage */ }
    // URL overrides: ?preset=hedgehog&mode=both&lang=cs
    const q = new URLSearchParams(location.search);
    const qp = q.get('preset');
    if (qp && CC.presets[qp]) {
      state.design = { paths: CC.presets[qp]().paths };
      state.name = qp;
      state.ref = null;
      $('#presetSel').value = qp;
      loaded = true;
    }
    if (q.get('mode') && ['cutter', 'stamp', 'both'].includes(q.get('mode'))) state.params.mode = q.get('mode');
    if (qp || q.get('mode')) { syncParamForm(); designChanged(true); editor.fit(); }
    if (!loaded || !state.design.paths.length) {
      state.design = { paths: CC.presets.star().paths };
      state.name = 'star';
      $('#presetSel').value = 'star';
      designChanged(true);
      editor.fit();
    }
    state.undo = [];
    $('#undoBtn').disabled = true;
  }
  init();
})();
