'use strict';
{
  // ---------- Constants ----------
  const ICONS = {
    wall: 'M3 5h18v14H3z M3 10h18 M3 14.5h18 M9 5v5 M15 5v5 M6 10v4.5 M12 10v4.5 M18 10v4.5 M9 14.5V19 M15 14.5V19',
    bridge: 'M2 8h20 M4 8v11 M20 8v11 M4 19c0-5 3.5-8 8-8s8 3 8 8',
    rooftop: 'M3 21V9l6-3v15 M9 21V3h8v18 M17 21v-9h4v9 M2 21h20',
    abandoned: 'M4 21V10l8-6 8 6v11z M9 21v-6h6v6 M9 9.5l2 1.5-1 2 2 1',
    tunnel: 'M3 20v-8a9 9 0 0 1 18 0v8 M7 20v-7a5 5 0 0 1 10 0v7 M2 20h20',
    alley: 'M4 3v18 M20 3v18 M4 4l5 5v8l-5 3 M20 4l-5 5v8l5 3',
    legal: 'M9 9h6v12H9z M10 9V6h4v3 M12 6V4 M17 3.5h.01 M19.5 5.5h.01 M17 7h.01',
    other: 'M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z M14.5 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
  };
  const icon = (k, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true"><path d="${ICONS[k] || ICONS.other}"/></svg>`;
  const TYPES = [
    { v: 'wall', label: 'Wall' }, { v: 'bridge', label: 'Bridge / Underpass' }, { v: 'rooftop', label: 'Rooftop' },
    { v: 'abandoned', label: 'Abandoned' }, { v: 'tunnel', label: 'Tunnel' }, { v: 'alley', label: 'Alley' },
    { v: 'legal', label: 'Legal Wall' }, { v: 'other', label: 'Other' },
  ];
  const RISKS = [
    { v: 'low', label: 'Low', color: '#22c55e' },
    { v: 'medium', label: 'Medium', color: '#f59e0b' },
    { v: 'high', label: 'High', color: '#ef4444' },
  ];
  const TIMES = [
    { v: 'anytime', label: 'Anytime' }, { v: 'morning', label: 'Morning' }, { v: 'afternoon', label: 'Afternoon' },
    { v: 'evening', label: 'Evening' }, { v: 'night', label: 'Late Night' },
  ];
  const byV = list => Object.fromEntries(list.map(x => [x.v, x]));
  const TYPE = byV(TYPES), RISK = byV(RISKS), TIME = byV(TIMES);
  const HOME = [32.0853, 34.7818];

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtCoord = (lat, lng) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const blob = id => '/_blob/' + encodeURIComponent(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* ignore */ } },
  };

  // ---------- State ----------
  const state = {
    spots: [], loaded: false,
    filters: { risk: new Set(), type: new Set(), q: '' },
    view: 'map', selectedId: null,
  };
  let db = null, assets = null, spotsCol = null;

  // Clean up a stored spot so the UI never trusts its shape.
  function normalize(id, d) {
    const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
    return {
      id, name: String(d.name || 'Untitled spot'), lat: num(d.lat), lng: num(d.lng),
      type: TYPE[d.type] ? d.type : 'other', risk: RISK[d.risk] ? d.risk : 'low',
      bestTime: TIME[d.bestTime] ? d.bestTime : 'anytime', timeNote: String(d.timeNote || ''), notes: String(d.notes || ''),
      photos: Array.isArray(d.photos) ? d.photos.filter(p => p && typeof p.id === 'string').map(p => ({ id: p.id, thumb: typeof p.thumb === 'string' ? p.thumb : p.id })) : [],
      createdAt: num(d.createdAt), updatedAt: num(d.updatedAt),
    };
  }

  // ---------- Toast / dialog ----------
  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  function confirmDialog(title, text, yes = 'Delete') {
    return new Promise(resolve => {
      $('dialogTitle').textContent = title;
      $('dialogText').textContent = text;
      $('dialogYes').textContent = yes;
      $('dialog').hidden = false;
      $('dialogYes').focus();
      const done = v => { $('dialog').hidden = true; $('dialogYes').onclick = $('dialogNo').onclick = null; resolve(v); };
      $('dialogYes').onclick = () => done(true);
      $('dialogNo').onclick = () => done(false);
    });
  }

  // ---------- Map ----------
  const map = L.map('map', { zoomControl: false, attributionControl: true, minZoom: 10, maxZoom: 19, worldCopyJump: false })
    .setView(HOME, 14);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('Map data © OpenStreetMap contributors, Overture Maps');

  const STYLES = [
    { name: 'Dark', bg: '#17171c', land: '#1a1d18', green: '#17261d', water: '#0e2433', waterLine: '#16384c',
      rail: '#4a4a55', label: '#8d8d99', labelStrong: '#d0d0d8',
      roads: ['', '#8a6a2c', '#6b6158', '#4c4c58', '#3e3e49', '#33333d', '#2b2b34', '#2a2a31'] },
    { name: 'Street', bg: '#ebe7df', land: '#e3e6d4', green: '#c9e2be', water: '#a6cde6', waterLine: '#8dbbd9',
      rail: '#a3a3a3', label: '#5b5b66', labelStrong: '#26262c',
      roads: ['', '#f3b85b', '#f7d488', '#ffffff', '#ffffff', '#ffffff', '#f8f6f2', '#d9d4ca'] },
  ];
  let styleIdx = Number(store.get('styleIdx')) || 0;
  if (!STYLES[styleIdx]) styleIdx = 0;
  const ROAD_MINZ = [0, 10, 10, 11, 12, 14, 15, 16];
  const ROAD_W = [0, 3.2, 2.8, 2.4, 2, 1.6, 1.2, 0.9];

  // Basemap data, decoded to normalised Web Mercator (0..1) for fast tile drawing.
  const BM = { feats: [], grid: null, ready: false, bounds: null };
  const mx = lng => (lng + 180) / 360;
  const my = lat => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const G = 96; // grid cells per side

  function decodeLine(arr, start, ox, oy, q) {
    const n = (arr.length - start) >> 1, out = new Float64Array(n * 2);
    let x = ox, y = oy;
    for (let i = 0; i < n; i++) {
      x += arr[start + 2 * i]; y += arr[start + 2 * i + 1];
      out[2 * i] = mx(x / q); out[2 * i + 1] = my(y / q);
    }
    return out;
  }
  function bboxOf(rings) {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const r of rings) for (let i = 0; i < r.length; i += 2) {
      if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i];
      if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1];
    }
    return [x0, y0, x1, y1];
  }
  // Kinds, in draw order: 0 land, 1 green, 2 water, 3 waterLine, 4 road, 5 rail
  function buildBasemap(d) {
    const [ox, oy] = d.origin, q = d.q, feats = [];
    const add = (k, r, rings, poly) => feats.push({ k, r, rings, poly, bb: bboxOf(rings) });
    for (const p of d.land) add(0, 0, p.map(r => decodeLine(r, 0, ox, oy, q)), true);
    for (const p of d.green) add(1, 0, p.map(r => decodeLine(r, 0, ox, oy, q)), true);
    for (const p of d.water) add(2, 0, p.map(r => decodeLine(r, 0, ox, oy, q)), true);
    for (const l of d.waterLines) add(3, 0, [decodeLine(l, 0, ox, oy, q)], false);
    for (const l of d.roads) add(4, l[0], [decodeLine(l, 1, ox, oy, q)], false);
    for (const l of d.rail) add(5, 0, [decodeLine(l, 0, ox, oy, q)], false);
    const [X0, Y0, X1, Y1] = d.bbox;
    const gx0 = mx(X0), gx1 = mx(X1), gy0 = my(Y1), gy1 = my(Y0);
    const grid = Array.from({ length: G * G }, () => []);
    const cell = (v, a, b) => Math.max(0, Math.min(G - 1, Math.floor((v - a) / (b - a) * G)));
    feats.forEach((f, i) => {
      const cx0 = cell(f.bb[0], gx0, gx1), cx1 = cell(f.bb[2], gx0, gx1);
      const cy0 = cell(f.bb[1], gy0, gy1), cy1 = cell(f.bb[3], gy0, gy1);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) grid[cy * G + cx].push(i);
    });
    Object.assign(BM, { feats, grid, ready: true, g: [gx0, gy0, gx1, gy1], cell, stamp: new Uint32Array(feats.length), tick: 0,
      bounds: L.latLngBounds([Y0, X0], [Y1, X1]) });
    BM.labels = d.labels.map(([rank, x, y, en, he]) => ({ rank, lat: (y + oy) / q, lng: (x + ox) / q, en, he }));
  }

  const Basemap = L.GridLayer.extend({
    createTile(coords) {
      const tile = document.createElement('canvas');
      const dpr = Math.min(window.devicePixelRatio || 1, 2), size = this.getTileSize();
      tile.width = size.x * dpr; tile.height = size.y * dpr;
      if (BM.ready) drawTile(tile.getContext('2d'), coords, size.x, dpr);
      return tile;
    },
  });
  function drawTile(ctx, c, ts, dpr) {
    const st = STYLES[styleIdx], z = c.z, S = ts * Math.pow(2, z);
    const tx0 = c.x * ts / S, ty0 = c.y * ts / S, tx1 = (c.x + 1) * ts / S, ty1 = (c.y + 1) * ts / S;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = st.bg; ctx.fillRect(0, 0, ts, ts);
    const [gx0, gy0, gx1, gy1] = BM.g;
    if (tx1 < gx0 || tx0 > gx1 || ty1 < gy0 || ty0 > gy1) return;
    const pad = 4 / S; // a few px so line caps across tile edges are drawn
    const cx0 = BM.cell(tx0 - pad, gx0, gx1), cx1 = BM.cell(tx1 + pad, gx0, gx1);
    const cy0 = BM.cell(ty0 - pad, gy0, gy1), cy1 = BM.cell(ty1 + pad, gy0, gy1);
    const tick = ++BM.tick, list = [];
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      for (const i of BM.grid[cy * G + cx]) {
        if (BM.stamp[i] === tick) continue;
        BM.stamp[i] = tick;
        const f = BM.feats[i];
        if (f.k === 4 && z < ROAD_MINZ[f.r]) continue;
        if (f.k === 3 && z < 13) continue;
        if (f.k === 5 && z < 12) continue;
        const b = f.bb;
        if (b[2] < tx0 - pad || b[0] > tx1 + pad || b[3] < ty0 - pad || b[1] > ty1 + pad) continue;
        if (f.poly && (b[2] - b[0]) * S < 1.5 && (b[3] - b[1]) * S < 1.5) continue;
        list.push(f);
      }
    }
    list.sort((a, b) => a.k - b.k || b.r - a.r);
    const ox = c.x * ts, oy = c.y * ts;
    const path = f => {
      ctx.beginPath();
      for (const r of f.rings) {
        for (let i = 0; i < r.length; i += 2) {
          const x = r[i] * S - ox, y = r[i + 1] * S - oy;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        if (f.poly) ctx.closePath();
      }
    };
    const zf = Math.max(0.55, Math.pow(1.38, z - 15));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const f of list) {
      path(f);
      if (f.k === 0) { ctx.fillStyle = st.land; ctx.fill('evenodd'); }
      else if (f.k === 1) { ctx.fillStyle = st.green; ctx.fill('evenodd'); }
      else if (f.k === 2) { ctx.fillStyle = st.water; ctx.fill('evenodd'); }
      else if (f.k === 3) { ctx.strokeStyle = st.waterLine; ctx.lineWidth = 1.2 * zf; ctx.stroke(); }
      else if (f.k === 4) {
        ctx.strokeStyle = st.roads[f.r]; ctx.lineWidth = Math.max(0.7, ROAD_W[f.r] * zf);
        ctx.setLineDash(f.r === 7 && z >= 17 ? [2 * zf, 2 * zf] : []);
        ctx.stroke();
      } else if (f.k === 5) {
        ctx.setLineDash([4, 3]); ctx.strokeStyle = st.rail; ctx.lineWidth = 1.4; ctx.stroke();
      }
    }
    ctx.setLineDash([]);
  }
  const basemap = new Basemap({ tileSize: 256, maxZoom: 19, keepBuffer: 3, updateWhenZooming: false }).addTo(map);

  // Neighbourhood labels
  const labelLayer = L.layerGroup().addTo(map);
  const LABEL_MINZ = [11, 13, 14, 16];
  function renderLabels() {
    labelLayer.clearLayers();
    if (!BM.labels) return;
    const z = map.getZoom(), b = map.getBounds().pad(0.2), placed = [];
    const cand = BM.labels.filter(l => z >= LABEL_MINZ[l.rank] && b.contains([l.lat, l.lng])).sort((a, c) => a.rank - c.rank);
    for (const l of cand) {
      // Skip labels that would collide with one already placed.
      const pt = map.latLngToContainerPoint([l.lat, l.lng]);
      const w = l.en.length * (l.rank ? 7 : 9) + 12, h = l.rank ? 18 : 22;
      const box = [pt.x - w / 2, pt.y - h / 2, pt.x + w / 2, pt.y + h / 2];
      if (placed.some(q => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue;
      placed.push(box);
      L.marker([l.lat, l.lng], {
        interactive: false, keyboard: false, zIndexOffset: -1000,
        icon: L.divIcon({ className: `map-label l${l.rank}`, html: `<span>${esc(l.en)}</span>`, iconSize: [0, 0] }),
      }).addTo(labelLayer);
    }
  }
  map.on('zoomend moveend', () => { renderLabels(); checkCoverage(); });
  function checkCoverage() {
    $('coverage').hidden = !BM.bounds || BM.bounds.intersects(map.getBounds()) || !$('noMatch').hidden;
  }
  function applyStyle() {
    const st = STYLES[styleIdx];
    const root = document.documentElement.style;
    root.setProperty('--map-bg', st.bg); root.setProperty('--label', st.label); root.setProperty('--label-strong', st.labelStrong);
    $('layerLabel').textContent = st.name;
    basemap.redraw();
  }
  applyStyle();
  $('layerBtn').addEventListener('click', () => {
    styleIdx = (styleIdx + 1) % STYLES.length;
    store.set('styleIdx', styleIdx);
    applyStyle();
  });
  $('homeBtn').addEventListener('click', () => map.flyTo(HOME, 14, { duration: 0.7 }));

  async function loadBasemap() {
    try {
      const res = await fetch('basemap.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let text;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader(), chunks = [];
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value); got += value.length;
          $('loadingText').textContent = `Loading map… ${(got / 1048576).toFixed(1)} MB`;
        }
        text = new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
      } else text = await res.text();
      $('loadingText').textContent = 'Drawing streets…';
      await new Promise(r => setTimeout(r, 30));
      buildBasemap(JSON.parse(text));
      basemap.redraw(); renderLabels();
    } catch (e) {
      BM.failed = true;
      toast('Could not load the street map', 4000);
    } finally {
      updateLoading();
    }
  }

  // ---------- Pins ----------
  function pinIcon(risk, type, extraClass = '') {
    const color = risk ? (RISK[risk] || RISK.low).color : '#d4ff3a';
    const inner = type ? icon(type, 'pin-ico') : '<svg viewBox="0 0 24 24" class="pin-ico"><path d="M12 6v12M6 12h12"/></svg>';
    return L.divIcon({
      className: '', iconSize: [38, 48], iconAnchor: [19, 46],
      html: `<div class="pin ${extraClass}"><svg viewBox="0 0 38 48"><path d="M19 46C19 46 3 29.5 3 18.5A16 16 0 0 1 35 18.5C35 29.5 19 46 19 46Z" fill="${color}"/></svg>${inner}</div>`,
    });
  }
  const markerLayer = L.layerGroup().addTo(map);

  // ---------- Filtering & rendering ----------
  function matches(s) {
    const f = state.filters;
    if (f.risk.size && !f.risk.has(s.risk)) return false;
    if (f.type.size && !f.type.has(s.type)) return false;
    if (f.q) {
      const hay = `${s.name} ${s.notes} ${s.timeNote}`.toLowerCase();
      if (!f.q.split(/\s+/).every(w => hay.includes(w))) return false;
    }
    return true;
  }
  const visibleSpots = () => state.spots.filter(matches);

  function render() {
    const vis = visibleSpots();
    markerLayer.clearLayers();
    for (const s of vis) {
      const m = L.marker([s.lat, s.lng], { icon: pinIcon(s.risk, s.type, s.id === state.selectedId ? 'selected' : ''), title: s.name, riseOnHover: true });
      m.on('click', () => openSheet(s.id));
      m.addTo(markerLayer);
    }
    $('emptyHint').hidden = !state.loaded || state.spots.length > 0;
    $('noMatch').hidden = !(state.spots.length > 0 && vis.length === 0);
    const fc = state.filters.risk.size + state.filters.type.size;
    $('filterCount').hidden = !fc; $('filterCount').textContent = fc;
    renderList(vis);
    checkCoverage();
  }

  function renderList(vis) {
    const list = $('list'), empty = $('listEmpty');
    if (!vis.length) {
      list.innerHTML = '';
      empty.hidden = !state.loaded;
      empty.innerHTML = state.spots.length
        ? '<strong>No matches</strong>Try clearing filters or search.'
        : '<strong>No spots yet</strong>Switch to Map and press and hold to drop your first pin.';
      return;
    }
    empty.hidden = true;
    list.innerHTML = vis.map(s => {
      const t = TYPE[s.type], r = RISK[s.risk], tm = TIME[s.bestTime];
      const thumb = s.photos[0] ? `<img src="${blob(s.photos[0].thumb)}" alt="" loading="lazy">` : icon(s.type);
      return `<button class="card" data-id="${esc(s.id)}">
        <div class="card-thumb">${thumb}</div>
        <div class="card-main">
          <div class="card-name" dir="auto">${esc(s.name)}</div>
          <div class="card-meta">
            <span class="badge risk-${r.v}"><span class="swatch"></span>${r.label}</span>
            <span class="badge">${icon(s.type)}${t.label}</span>
          </div>
          <div class="card-time" dir="auto">${tm.label}${s.timeNote ? ' · ' + esc(s.timeNote) : ''}${s.photos.length ? ` · ${s.photos.length} photo${s.photos.length > 1 ? 's' : ''}` : ''}</div>
        </div>
        <div class="card-bar" style="background:${r.color}"></div>
      </button>`;
    }).join('');
  }
  $('list').addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (card) openSheet(card.dataset.id);
  });
  addEventListener('claude:export', e => e.detail.setRows('#list', state.spots.map(s => ({
    Name: s.name, Type: TYPE[s.type].label, Risk: RISK[s.risk].label, 'Best time': TIME[s.bestTime].label + (s.timeNote ? ' · ' + s.timeNote : ''),
    Notes: s.notes, Coordinates: fmtCoord(s.lat, s.lng), Photos: String(s.photos.length),
  }))));

  // Filters
  $('riskFilters').innerHTML = RISKS.map(r => `<button class="chip" data-k="risk" data-v="${r.v}"><span class="swatch" style="background:${r.color}"></span>${r.label}</button>`).join('');
  $('typeFilters').innerHTML = TYPES.map(t => `<button class="chip" data-k="type" data-v="${t.v}">${icon(t.v)}${t.label}</button>`).join('');
  $('filterPanel').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const set = state.filters[chip.dataset.k];
    set.has(chip.dataset.v) ? set.delete(chip.dataset.v) : set.add(chip.dataset.v);
    chip.classList.toggle('on', set.has(chip.dataset.v));
    render();
  });
  $('clearFilters').addEventListener('click', () => {
    state.filters.risk.clear(); state.filters.type.clear(); state.filters.q = ''; $('search').value = '';
    document.querySelectorAll('#filterPanel .chip.on').forEach(c => c.classList.remove('on'));
    render();
  });
  $('filterBtn').addEventListener('click', () => {
    const open = $('filterPanel').hidden;
    $('filterPanel').hidden = !open;
    $('filterBtn').setAttribute('aria-expanded', open);
    document.querySelector('.topbar').classList.toggle('panel-open', open);
  });
  $('search').addEventListener('input', e => { state.filters.q = e.target.value.trim().toLowerCase(); render(); });
  $('search').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

  function setView(v) {
    state.view = v;
    $('mapView').hidden = v !== 'map';
    $('listView').hidden = v !== 'list';
    $('viewMap').classList.toggle('active', v === 'map');
    $('viewList').classList.toggle('active', v === 'list');
    $('viewMap').setAttribute('aria-selected', v === 'map');
    $('viewList').setAttribute('aria-selected', v === 'list');
    if (v === 'map') setTimeout(() => map.invalidateSize(), 0);
  }
  $('viewMap').addEventListener('click', () => setView('map'));
  $('viewList').addEventListener('click', () => setView('list'));

  // ---------- Pasted locations ----------
  function parseLocation(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    const pats = [
      /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
      /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
      /[?&](?:q|query|ll|destination|center|daddr)=(?:loc:)?(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(?:\+)?(-?\d+(?:\.\d+)?)/i,
      /(-?\d{1,2}\.\d+)\s*[,\s]\s*(-?\d{1,3}\.\d+)/,
    ];
    for (const p of pats) {
      const m = t.match(p);
      if (m) {
        const lat = Number(m[1]), lng = Number(m[2]);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lat, lng];
      }
    }
    return null;
  }

  // ---------- Placement mode (draggable pin) ----------
  let placing = null;
  function placePin(latlng, title = 'Drag the pin to the exact spot') {
    if (placing) endPlacing(null);
    closeSheet();
    setView('map');
    return new Promise(resolve => {
      const marker = L.marker(latlng, { draggable: true, icon: pinIcon(null, null, 'pin-draft'), zIndexOffset: 1000, autoPan: true }).addTo(map);
      placing = { marker, resolve };
      document.body.classList.add('placing');
      $('placeTitle').textContent = title;
      $('pasteBox').hidden = true; $('pasteInput').value = '';
      $('placeBar').hidden = false;
      const pt = map.latLngToContainerPoint(latlng), size = map.getSize();
      if (pt.x < 40 || pt.y < 80 || pt.x > size.x - 40 || pt.y > size.y - 200) map.panTo(latlng);
    });
  }
  function endPlacing(result) {
    if (!placing) return;
    const { marker, resolve } = placing;
    map.removeLayer(marker);
    placing = null;
    document.body.classList.remove('placing');
    $('placeBar').hidden = true;
    resolve(result);
  }
  $('placeCancel').addEventListener('click', () => endPlacing(null));
  $('placeOk').addEventListener('click', () => {
    const ll = placing.marker.getLatLng();
    endPlacing([ll.lat, ll.lng]);
  });
  $('placePaste').addEventListener('click', () => {
    $('pasteBox').hidden = !$('pasteBox').hidden;
    if (!$('pasteBox').hidden) $('pasteInput').focus();
  });
  function goPasted() {
    const ll = parseLocation($('pasteInput').value);
    if (!ll) {
      toast(/goo\.gl|maps\.app/.test($('pasteInput').value)
        ? 'Short links can’t be read. Copy the coordinates from Google Maps instead.'
        : 'Couldn’t find coordinates in that text', 3500);
      return;
    }
    if (placing) placing.marker.setLatLng(ll);
    map.setView(ll, Math.max(map.getZoom(), 17));
    $('pasteBox').hidden = true;
    $('pasteInput').blur();
  }
  $('pasteGo').addEventListener('click', goPasted);
  $('pasteInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); goPasted(); } });

  async function startNewSpot(latlng) {
    if (!canWrite()) return;
    const ll = await placePin(latlng);
    if (ll) openForm(null, ll);
  }
  $('addBtn').addEventListener('click', () => {
    const c = map.getCenter();
    startNewSpot([c.lat, c.lng]);
  });

  // Long-press drops a pin (touch + mouse); right-click too.
  {
    const el = $('map');
    let timer = null, start = null;
    const clear = () => { clearTimeout(timer); timer = null; };
    el.addEventListener('pointerdown', e => {
      if (placing || !e.isPrimary || e.button > 0) return;
      if (e.target.closest('.leaflet-marker-icon:not(.map-label), .leaflet-control')) return;
      start = { x: e.clientX, y: e.clientY };
      clear();
      timer = setTimeout(() => {
        timer = null;
        if (placing) return;
        if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) { /* ignore */ }
        const ll = map.mouseEventToLatLng({ clientX: start.x, clientY: start.y });
        startNewSpot([ll.lat, ll.lng]);
      }, 550);
    });
    el.addEventListener('pointermove', e => {
      if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) clear();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => el.addEventListener(t, clear));
    map.on('zoomstart movestart', clear);
    el.addEventListener('touchstart', e => { if (e.touches.length > 1) clear(); }, { passive: true });
    map.on('contextmenu', e => {
      clear();
      if (!placing) startNewSpot([e.latlng.lat, e.latlng.lng]);
    });
  }

  // ---------- Bottom sheet ----------
  function openSheet(id) {
    const s = state.spots.find(x => x.id === id);
    if (!s) return;
    const prev = state.selectedId;
    state.selectedId = id;
    if (prev !== id) render();
    const t = TYPE[s.type], r = RISK[s.risk], tm = TIME[s.bestTime];
    const gallery = s.photos.length
      ? `<div class="gallery">${s.photos.map((p, i) => `<button data-photo="${i}" aria-label="Open photo ${i + 1}"><img src="${blob(p.thumb)}" alt="" loading="lazy"></button>`).join('')}</div>`
      : `<div class="no-photo">No photos yet</div>`;
    $('sheetBody').innerHTML = `
      ${gallery}
      <h2 class="d-title" dir="auto">${esc(s.name)}</h2>
      <div class="badges">
        <span class="badge risk-${r.v}"><span class="swatch"></span>${r.label} risk</span>
        <span class="badge">${icon(s.type)}${t.label}</span>
        <span class="badge">${tm.label}</span>
      </div>
      ${s.timeNote ? `<div class="d-section"><div class="d-label">Best time</div><div dir="auto">${tm.label} · ${esc(s.timeNote)}</div></div>` : ''}
      ${s.notes ? `<div class="d-section"><div class="d-label">Notes</div><div class="d-notes" dir="auto">${esc(s.notes)}</div></div>` : ''}
      <div class="d-section"><div class="d-label">Coordinates</div><div class="d-coords">${fmtCoord(s.lat, s.lng)}</div></div>
      <div class="d-actions">
        <a class="btn primary" href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}" target="_blank" rel="noopener">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 11 18-8-8 18-2-8-8-2Z"/></svg>Navigate</a>
        <button class="btn ghost" data-act="edit"${canWrite(true) ? '' : ' disabled'}>Edit</button>
        <button class="btn danger" data-act="delete"${canWrite(true) ? '' : ' disabled'}>Delete</button>
      </div>`;
    $('sheetBody').scrollTop = 0;
    $('sheet').classList.add('open');
    $('sheet').setAttribute('aria-hidden', 'false');
    $('sheetBackdrop').hidden = false;
    requestAnimationFrame(() => $('sheetBackdrop').classList.add('show'));
    if (state.view === 'map') {
      const pt = map.latLngToContainerPoint([s.lat, s.lng]);
      const top = window.innerHeight * 0.4;
      if (pt.y > top - 40 || pt.y < 90) map.panBy([0, pt.y - top * 0.6], { duration: 0.35 });
    }
  }
  function closeSheet() {
    if (!$('sheet').classList.contains('open')) return;
    $('sheet').classList.remove('open');
    $('sheet').setAttribute('aria-hidden', 'true');
    $('sheetBackdrop').classList.remove('show');
    setTimeout(() => { if (!$('sheet').classList.contains('open')) $('sheetBackdrop').hidden = true; }, 250);
    if (state.selectedId) { state.selectedId = null; render(); }
  }
  $('sheetBackdrop').addEventListener('click', closeSheet);
  $('sheetBody').addEventListener('click', async e => {
    const s = state.spots.find(x => x.id === state.selectedId);
    if (!s) return;
    const ph = e.target.closest('[data-photo]');
    if (ph) return openViewer(s.photos, Number(ph.dataset.photo));
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'edit') openForm(s);
    if (act.dataset.act === 'delete') {
      if (!await confirmDialog(`Delete “${s.name}”?`, 'This removes the spot and its photos for good.')) return;
      try {
        await spotsCol.doc(s.id).delete();
        state.spots = state.spots.filter(x => x.id !== s.id);
        closeSheet(); render(); toast('Spot deleted');
        deleteAssets(s.photos);
      } catch (err) { toast(errMsg(err)); }
    }
  });
  // Swipe down to dismiss.
  {
    const sheet = $('sheet');
    let y0 = null, dy = 0;
    const down = e => {
      if (e.currentTarget === $('sheetBody') && $('sheetBody').scrollTop > 0) return;
      if (e.target.closest('.gallery, a, button')) return;
      y0 = e.clientY; dy = 0; sheet.classList.add('dragging');
    };
    const move = e => {
      if (y0 === null) return;
      dy = Math.max(0, e.clientY - y0);
      sheet.style.transform = `translateY(${dy}px)`;
    };
    const up = () => {
      if (y0 === null) return;
      y0 = null; sheet.classList.remove('dragging'); sheet.style.transform = '';
      if (dy > 90) closeSheet();
    };
    [$('sheetHandle'), $('sheetBody')].forEach(el => el.addEventListener('pointerdown', down));
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }

  // ---------- Photo viewer ----------
  let viewerPhotos = [];
  function openViewer(photos, index) {
    viewerPhotos = photos;
    const track = $('viewerTrack');
    track.innerHTML = photos.map(p => `<div class="viewer-slide"><img src="${blob(p.id)}" alt=""></div>`).join('');
    $('viewer').hidden = false;
    track.onscroll = updateViewerCount;
    requestAnimationFrame(() => { track.scrollLeft = index * track.clientWidth; updateViewerCount(); });
  }
  function updateViewerCount() {
    const track = $('viewerTrack');
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    $('viewerCount').textContent = viewerPhotos.length > 1 ? `${i + 1} / ${viewerPhotos.length}` : '';
  }
  $('viewerTrack').addEventListener('click', e => {
    const slide = e.target.closest('.viewer-slide');
    if (!slide) return;
    if (e.target.tagName !== 'IMG') { if (!slide.classList.contains('zoomed')) closeViewer(); return; }
    const zoomed = slide.classList.toggle('zoomed');
    $('viewerTrack').style.overflowX = zoomed ? 'hidden' : '';
    if (zoomed) {
      const img = e.target, rect = img.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width, fy = (e.clientY - rect.top) / rect.height;
      requestAnimationFrame(() => {
        slide.scrollLeft = img.offsetWidth * fx - slide.clientWidth / 2;
        slide.scrollTop = img.offsetHeight * fy - slide.clientHeight / 2;
      });
    }
  });
  function closeViewer() { $('viewer').hidden = true; $('viewerTrack').innerHTML = ''; $('viewerTrack').style.overflowX = ''; }
  $('viewerClose').addEventListener('click', closeViewer);
  addEventListener('keydown', e => {
    if ($('viewer').hidden || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const t = $('viewerTrack');
    t.scrollTo({ left: t.scrollLeft + (e.key === 'ArrowRight' ? 1 : -1) * t.clientWidth, behavior: 'smooth' });
  });

  // ---------- Images ----------
  async function loadImage(file) {
    if ('createImageBitmap' in window) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { /* fall through */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This photo format isn’t supported')); };
      img.src = url;
    });
  }
  function toJpeg(img, maxDim, quality) {
    const w = img.width, h = img.height, scale = Math.min(1, maxDim / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not process photo'))), 'image/jpeg', quality));
  }
  async function uploadPhoto(file) {
    const img = await loadImage(file);
    const [full, thumb] = await Promise.all([toJpeg(img, 1920, 0.82), toJpeg(img, 480, 0.75)]);
    if (img.close) img.close();
    const a = await assets.upload(full, { type: 'image/jpeg' });
    const b = await assets.upload(thumb, { type: 'image/jpeg' });
    return { id: a.id, thumb: b.id };
  }
  function deleteAssets(photos) {
    if (!assets) return;
    for (const p of photos) for (const id of new Set([p.id, p.thumb])) assets.delete(id).catch(() => {});
  }
  function errMsg(err) {
    const code = err && err.code;
    if (code === 'quota_exceeded' || code === 'quota_or_state') return 'Storage is full. Delete some spots or photos first.';
    if (code === 'too_large') return 'That photo is too large';
    if (code === 'rate_limited' || code === 'resource_exhausted') return 'Too many changes at once. Try again in a moment.';
    if (code === 'invalid_argument' || code === 'not_granted' || code === 'revoked') return 'You can’t save changes in this view';
    return (err && err.message) || 'Something went wrong';
  }

  // ---------- Add / edit form ----------
  const form = { open: false, spot: null, lat: 0, lng: 0, type: 'wall', risk: 'low', time: 'anytime', newFiles: [], removed: new Set() };
  const chipsHtml = (list, cur, withIcon) => list.map(x => `<button type="button" class="chip${x.v === cur ? ' on' : ''}" data-v="${x.v}">${withIcon ? icon(x.v) : ''}${x.label}</button>`).join('');
  function renderFormChoices() {
    $('fType').innerHTML = chipsHtml(TYPES, form.type, true);
    $('fTime').innerHTML = chipsHtml(TIMES, form.time, false);
    $('fRisk').innerHTML = RISKS.map(r => `<button type="button" data-v="${r.v}" class="${r.v === form.risk ? 'on' : ''}"><span class="swatch" style="background:${r.color}"></span>${r.label}</button>`).join('');
  }
  const X_ICON = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  function renderFormPhotos() {
    const grid = $('fPhotos'), add = $('photoAdd');
    grid.querySelectorAll('.ph').forEach(n => n.remove());
    const frag = document.createDocumentFragment();
    const existing = (form.spot ? form.spot.photos : []).filter(p => !form.removed.has(p.id));
    existing.forEach(p => {
      const d = document.createElement('div');
      d.className = 'ph';
      d.innerHTML = `<img src="${blob(p.thumb)}" alt=""><button type="button" class="rm" data-rm-old="${esc(p.id)}" aria-label="Remove photo">${X_ICON}</button>`;
      frag.appendChild(d);
    });
    form.newFiles.forEach((f, i) => {
      const d = document.createElement('div');
      d.className = 'ph new';
      d.innerHTML = `<img src="${f.preview}" alt=""><button type="button" class="rm" data-rm-new="${i}" aria-label="Remove photo">${X_ICON}</button>`;
      frag.appendChild(d);
    });
    grid.insertBefore(frag, add);
    add.hidden = !assets;
    $('photoNotice').hidden = !!assets;
  }
  function setCoords(lat, lng) { form.lat = lat; form.lng = lng; $('fCoords').textContent = fmtCoord(lat, lng); }

  function openForm(spot, latlng, draft) {
    form.newFiles.forEach(f => URL.revokeObjectURL(f.preview));
    Object.assign(form, {
      open: true, spot, type: spot ? spot.type : 'wall', risk: spot ? spot.risk : 'low', time: spot ? spot.bestTime : 'anytime',
      newFiles: [], removed: new Set(),
    });
    setCoords(spot ? spot.lat : latlng[0], spot ? spot.lng : latlng[1]);
    $('formTitle').textContent = spot ? 'Edit spot' : 'New spot';
    $('fName').value = spot ? spot.name : '';
    $('fTimeNote').value = spot ? spot.timeNote : '';
    $('fNotes').value = spot ? spot.notes : '';
    if (draft) {
      Object.assign(form, { type: draft.type, risk: draft.risk, time: draft.time, removed: new Set(draft.removed || []) });
      setCoords(draft.lat, draft.lng);
      $('fName').value = draft.name; $('fTimeNote').value = draft.timeNote; $('fNotes').value = draft.notes;
    }
    renderFormChoices(); renderFormPhotos();
    closeSheet();
    $('formWrap').hidden = false;
    $('spotForm').querySelector('.form-body').scrollTop = 0;
  }
  function closeForm() {
    form.open = false;
    $('formWrap').hidden = true;
    form.newFiles.forEach(f => URL.revokeObjectURL(f.preview));
    form.newFiles = [];
  }
  $('formCancel').addEventListener('click', () => {
    const editing = form.spot;
    closeForm();
    if (editing) openSheet(editing.id);
  });
  $('fType').addEventListener('click', e => { const c = e.target.closest('[data-v]'); if (c) { form.type = c.dataset.v; renderFormChoices(); } });
  $('fTime').addEventListener('click', e => { const c = e.target.closest('[data-v]'); if (c) { form.time = c.dataset.v; renderFormChoices(); } });
  $('fRisk').addEventListener('click', e => { const c = e.target.closest('[data-v]'); if (c) { form.risk = c.dataset.v; renderFormChoices(); } });
  $('fFile').addEventListener('change', e => {
    for (const file of e.target.files) form.newFiles.push({ file, preview: URL.createObjectURL(file) });
    e.target.value = '';
    renderFormPhotos();
  });
  $('fPhotos').addEventListener('click', e => {
    const oldBtn = e.target.closest('[data-rm-old]'), newBtn = e.target.closest('[data-rm-new]');
    if (oldBtn) { form.removed.add(oldBtn.dataset.rmOld); renderFormPhotos(); }
    if (newBtn) {
      const [f] = form.newFiles.splice(Number(newBtn.dataset.rmNew), 1);
      if (f) URL.revokeObjectURL(f.preview);
      renderFormPhotos();
    }
  });
  $('fMovePin').addEventListener('click', async () => {
    $('formWrap').hidden = true;
    map.setView([form.lat, form.lng], Math.max(map.getZoom(), 17), { animate: false });
    const ll = await placePin([form.lat, form.lng], 'Drag the pin, then confirm');
    if (ll) setCoords(ll[0], ll[1]);
    $('formWrap').hidden = false;
  });

  let saving = false;
  $('spotForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (saving || !spotsCol) return;
    saving = true;
    const saveBtn = $('formSave');
    saveBtn.disabled = true; saveBtn.innerHTML = '<span class="spinner"></span>';
    const isNew = !form.spot;
    const uploaded = [];
    try {
      const failed = [];
      for (const f of form.newFiles) {
        try { uploaded.push(await uploadPhoto(f.file)); } catch (err) { failed.push(err); }
      }
      const kept = (form.spot ? form.spot.photos : []).filter(p => !form.removed.has(p.id));
      const removed = (form.spot ? form.spot.photos : []).filter(p => form.removed.has(p.id));
      const now = Date.now();
      const body = {
        name: $('fName').value.trim().slice(0, 120) || 'Untitled spot',
        lat: form.lat, lng: form.lng, type: form.type, risk: form.risk, bestTime: form.time,
        timeNote: $('fTimeNote').value.trim().slice(0, 80), notes: $('fNotes').value.slice(0, 5000),
        photos: kept.concat(uploaded), createdAt: form.spot ? form.spot.createdAt : now, updatedAt: now,
      };
      const ref = isNew ? spotsCol.doc() : spotsCol.doc(form.spot.id);
      await ref.set(body);
      const saved = normalize(ref.id, body);
      const i = state.spots.findIndex(x => x.id === saved.id);
      if (i >= 0) state.spots[i] = saved; else state.spots.unshift(saved);
      closeForm();
      render();
      deleteAssets(removed);
      if (state.view === 'map' && isNew) map.panTo([saved.lat, saved.lng]);
      openSheet(saved.id);
      toast(failed.length ? `Saved, but ${failed.length} photo${failed.length > 1 ? 's' : ''} failed: ${errMsg(failed[0])}` : isNew ? 'Spot saved' : 'Changes saved', failed.length ? 4500 : 2600);
    } catch (err) {
      deleteAssets(uploaded); // the spot wasn't saved, so don't leave orphaned photos
      toast(errMsg(err), 4000);
    } finally {
      saving = false; saveBtn.disabled = false; saveBtn.textContent = 'Save';
    }
  });

  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('dialog').hidden) $('dialogNo').click();
    else if (!$('viewer').hidden) closeViewer();
    else if (placing) endPlacing(null);
    else if (form.open) $('formCancel').click();
    else closeSheet();
  });

  // ---------- Storage ----------
  let writable = true;
  function canWrite(silent) {
    if (db && writable) return true;
    if (!silent) toast(db ? 'You can’t make changes in this view' : 'Saving isn’t available yet. Check that you’re signed in to Claude.', 3500);
    return false;
  }
  let firstFit = true, loadTimer = null;
  function updateLoading() {
    const mapBusy = !BM.ready && !BM.failed;
    $('loading').hidden = !mapBusy && state.loaded;
    if (!mapBusy && !state.loaded) $('loadingText').textContent = 'Loading your spots…';
  }
  async function connect() {
    db = await claude.use('db').catch(() => null);
    assets = await claude.use('assets').catch(() => null);
    if (!db) {
      state.loaded = true; updateLoading(); render();
      toast('Sign in to Claude to save and see your spots', 5000);
      return;
    }
    spotsCol = db.collection('spots');
    loadTimer = setTimeout(() => toast('Your spots are taking a while to load…', 4000), 10000);
    spotsCol.onSnapshot(snap => {
      if (!snap.metadata.fromCache) clearTimeout(loadTimer);
      state.spots = snap.docs.filter(d => d.exists).map(d => normalize(d.id, d.data()))
        .sort((a, b) => b.createdAt - a.createdAt);
      const wasLoaded = state.loaded;
      state.loaded = true;
      render(); updateLoading();
      if (state.selectedId && !state.spots.some(s => s.id === state.selectedId)) closeSheet();
      if (firstFit && state.spots.length && !snap.metadata.fromCache) {
        firstFit = false;
        if (!wasLoaded || !placing) {
          const b = L.latLngBounds(state.spots.map(s => [s.lat, s.lng]));
          map.fitBounds(b.pad(0.3), { maxZoom: 16, animate: false });
        }
      }
    }, err => {
      clearTimeout(loadTimer);
      state.loaded = true; render(); updateLoading();
      if (err.code === 'invalid_argument' || err.code === 'revoked') writable = false;
      toast('Couldn’t load your spots: ' + errMsg(err), 5000);
    });
  }

  // ---------- Keep an unsaved form across page updates ----------
  const hot = window.claude && window.claude.hot;
  if (hot) hot.snapshot(() => ({
    draft: form.open ? {
      spotId: form.spot ? form.spot.id : null, lat: form.lat, lng: form.lng, type: form.type, risk: form.risk, time: form.time,
      removed: [...form.removed], name: $('fName').value, timeNote: $('fTimeNote').value, notes: $('fNotes').value,
    } : null,
    view: state.view,
  }));
  function restore(data) {
    if (!data) return;
    if (data.view === 'list') setView('list');
    const d = data.draft;
    if (!d) return;
    const tryOpen = () => {
      const spot = d.spotId ? state.spots.find(s => s.id === d.spotId) : null;
      if (d.spotId && !spot) return false;
      openForm(spot, [d.lat, d.lng], d);
      return true;
    };
    if (!tryOpen()) {
      const iv = setInterval(() => { if (state.loaded && (tryOpen() || true)) clearInterval(iv); }, 300);
    }
  }

  // ---------- Boot ----------
  render();
  loadBasemap();
  if (window.claude && claude.use) connect();
  else { state.loaded = true; updateLoading(); render(); }
  if (hot && hot.ready) hot.ready(restore); else restore(hot && hot.data);
}
