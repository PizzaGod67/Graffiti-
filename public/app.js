'use strict';
(() => {
  // ---------- Constants ----------
  const TYPES = [
    { v: 'wall', label: 'Wall', emo: '🧱' },
    { v: 'bridge', label: 'Bridge / Underpass', emo: '🌉' },
    { v: 'rooftop', label: 'Rooftop', emo: '🏙️' },
    { v: 'abandoned', label: 'Abandoned', emo: '🏚️' },
    { v: 'tunnel', label: 'Tunnel', emo: '🚇' },
    { v: 'alley', label: 'Alley', emo: '🏘️' },
    { v: 'legal', label: 'Legal Wall', emo: '🎨' },
    { v: 'other', label: 'Other', emo: '📍' },
  ];
  const RISKS = [
    { v: 'low', label: 'Low', color: '#22c55e' },
    { v: 'medium', label: 'Medium', color: '#f59e0b' },
    { v: 'high', label: 'High', color: '#ef4444' },
  ];
  const TIMES = [
    { v: 'anytime', label: 'Anytime', emo: '🕒' },
    { v: 'morning', label: 'Morning', emo: '🌅' },
    { v: 'afternoon', label: 'Afternoon', emo: '☀️' },
    { v: 'evening', label: 'Evening', emo: '🌆' },
    { v: 'night', label: 'Late Night', emo: '🌙' },
  ];
  const byV = list => Object.fromEntries(list.map(x => [x.v, x]));
  const TYPE = byV(TYPES), RISK = byV(RISKS), TIME = byV(TIMES);
  const DEFAULT_CENTER = [32.0853, 34.7818];

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtCoord = (lat, lng) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  // ---------- State ----------
  const state = {
    spots: [],
    filters: { risk: new Set(), type: new Set(), q: '' },
    view: 'map',
    selectedId: null,
    meLatLng: null,
  };

  // ---------- API ----------
  async function api(method, url, body) {
    const opts = { method, headers: {} };
    if (body instanceof FormData) opts.body = body;
    else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const res = await fetch(url, opts);
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg, ms = 2400) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- Map ----------
  const map = L.map('map', { zoomControl: false, attributionControl: true, tap: false, worldCopyJump: true })
    .setView(DEFAULT_CENTER, 14);
  map.attributionControl.setPrefix(false);
  const LAYERS = [
    { name: 'Dark', layer: L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 20, subdomains: 'abcd', attribution: '&copy; OpenStreetMap &copy; CARTO' }) },
    { name: 'Street', layer: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, subdomains: 'abc', attribution: '&copy; OpenStreetMap contributors' }) },
    { name: 'Satellite', layer: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Imagery &copy; Esri' }) },
  ];
  let layerIdx = Number(localStorage.getItem('layerIdx')) || 0;
  if (!LAYERS[layerIdx]) layerIdx = 0;
  LAYERS[layerIdx].layer.addTo(map);
  $('layerLabel').textContent = LAYERS[layerIdx].name;
  $('layerBtn').addEventListener('click', () => {
    map.removeLayer(LAYERS[layerIdx].layer);
    layerIdx = (layerIdx + 1) % LAYERS.length;
    LAYERS[layerIdx].layer.addTo(map);
    $('layerLabel').textContent = LAYERS[layerIdx].name;
    localStorage.setItem('layerIdx', layerIdx);
  });

  function pinIcon(risk, type, extraClass = '') {
    const color = risk ? (RISK[risk] || RISK.low).color : '#d4ff3a';
    const emo = type ? (TYPE[type] || TYPE.other).emo : '＋';
    return L.divIcon({
      className: '',
      iconSize: [38, 48], iconAnchor: [19, 46],
      html: `<div class="pin ${extraClass}"><svg viewBox="0 0 38 48"><path d="M19 46C19 46 3 29.5 3 18.5A16 16 0 0 1 35 18.5C35 29.5 19 46 19 46Z" fill="${color}"/></svg><span class="pin-emo">${emo}</span></div>`,
    });
  }

  const markerLayer = L.layerGroup().addTo(map);
  const markers = new Map();
  let meMarker = null;

  // ---------- Filtering ----------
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
  const filterActive = () => state.filters.risk.size + state.filters.type.size > 0 || !!state.filters.q;

  function render() {
    const vis = visibleSpots();
    // Markers
    markerLayer.clearLayers(); markers.clear();
    for (const s of vis) {
      const m = L.marker([s.lat, s.lng], { icon: pinIcon(s.risk, s.type, s.id === state.selectedId ? 'selected' : ''), keyboard: true, title: s.name, riseOnHover: true });
      m.on('click', () => openSheet(s.id));
      m.addTo(markerLayer);
      markers.set(s.id, m);
    }
    $('emptyHint').hidden = state.spots.length > 0;
    $('noMatch').hidden = !(state.spots.length > 0 && vis.length === 0);
    const fc = state.filters.risk.size + state.filters.type.size;
    $('filterCount').hidden = !fc; $('filterCount').textContent = fc;
    renderList(vis);
  }

  function renderList(vis) {
    const list = $('list'), empty = $('listEmpty');
    if (!vis.length) {
      list.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = state.spots.length
        ? '<strong>No matches</strong>Try clearing filters or search.'
        : '<strong>No spots yet</strong>Switch to Map and press and hold to drop your first pin.';
      return;
    }
    empty.hidden = true;
    list.innerHTML = vis.map(s => {
      const t = TYPE[s.type] || TYPE.other, r = RISK[s.risk] || RISK.low, tm = TIME[s.bestTime] || TIME.anytime;
      const thumb = s.photos[0] ? `<img src="${esc(s.photos[0].thumb)}" alt="" loading="lazy">` : t.emo;
      return `<button class="card" data-id="${esc(s.id)}">
        <div class="card-thumb">${thumb}</div>
        <div class="card-main">
          <div class="card-name">${esc(s.name)}</div>
          <div class="card-meta">
            <span class="badge risk-${r.v}"><span class="swatch"></span>${r.label}</span>
            <span class="badge">${t.emo} ${esc(t.label)}</span>
          </div>
          <div class="card-time">${tm.emo} ${tm.label}${s.timeNote ? ' · ' + esc(s.timeNote) : ''}${s.photos.length > 1 ? ` · ${s.photos.length} photos` : ''}</div>
        </div>
        <div class="card-bar" style="background:${r.color}"></div>
      </button>`;
    }).join('');
  }
  $('list').addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (card) openSheet(card.dataset.id);
  });

  // Filter UI
  function buildFilterChips() {
    $('riskFilters').innerHTML = RISKS.map(r => `<button class="chip" data-k="risk" data-v="${r.v}"><span class="swatch" style="background:${r.color}"></span>${r.label}</button>`).join('');
    $('typeFilters').innerHTML = TYPES.map(t => `<button class="chip" data-k="type" data-v="${t.v}"><span class="emo">${t.emo}</span>${t.label}</button>`).join('');
  }
  buildFilterChips();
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

  // View toggle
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

  // ---------- Geolocation ----------
  function getPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Location is not available on this device'));
      navigator.geolocation.getCurrentPosition(
        p => resolve([p.coords.latitude, p.coords.longitude]),
        err => reject(new Error(err.code === 1 ? 'Location permission denied' : 'Could not get your location')),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 });
    });
  }
  function showMe(latlng) {
    state.meLatLng = latlng;
    if (!meMarker) meMarker = L.marker(latlng, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: -100 }).addTo(map);
    else meMarker.setLatLng(latlng);
  }
  $('locateBtn').addEventListener('click', async () => {
    const btn = $('locateBtn');
    btn.classList.add('locating');
    try {
      const ll = await getPosition();
      showMe(ll);
      map.flyTo(ll, Math.max(map.getZoom(), 17), { duration: .8 });
    } catch (e) { toast(e.message); }
    finally { btn.classList.remove('locating'); }
  });

  // ---------- Placement mode (draggable pin) ----------
  let placing = null; // { marker, resolve }
  function placePin(latlng, title = 'Drag the pin to the exact spot') {
    if (placing) cancelPlacing();
    closeSheet();
    setView('map');
    return new Promise(resolve => {
      const marker = L.marker(latlng, { draggable: true, icon: pinIcon(null, null, 'pin-draft'), zIndexOffset: 1000, autoPan: true }).addTo(map);
      placing = { marker, resolve };
      document.body.classList.add('placing');
      $('placeTitle').textContent = title;
      $('placeBar').hidden = false;
      const pt = map.latLngToContainerPoint(latlng), size = map.getSize();
      if (pt.x < 40 || pt.y < 80 || pt.x > size.x - 40 || pt.y > size.y - 180) map.panTo(latlng);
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
  const cancelPlacing = () => endPlacing(null);
  $('placeCancel').addEventListener('click', cancelPlacing);
  $('placeOk').addEventListener('click', () => {
    const ll = placing.marker.getLatLng();
    endPlacing([ll.lat, ll.lng]);
  });
  $('placeGps').addEventListener('click', async () => {
    const btn = $('placeGps');
    btn.disabled = true;
    try {
      const ll = await getPosition();
      showMe(ll);
      if (placing) { placing.marker.setLatLng(ll); map.flyTo(ll, Math.max(map.getZoom(), 18), { duration: .6 }); }
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; }
  });

  async function startNewSpot(latlng) {
    const ll = await placePin(latlng);
    if (ll) openForm(null, ll);
  }
  $('addBtn').addEventListener('click', () => {
    const c = map.getCenter();
    startNewSpot([c.lat, c.lng]);
  });

  // Long-press on the map drops a pin (touch + mouse). Right-click works on desktop too.
  (function longPress() {
    const el = $('map');
    let timer = null, start = null;
    const clear = () => { clearTimeout(timer); timer = null; };
    el.addEventListener('pointerdown', e => {
      if (placing || !e.isPrimary || e.button > 0) return;
      if (e.target.closest('.leaflet-marker-icon, .leaflet-control')) return;
      start = { x: e.clientX, y: e.clientY };
      clear();
      timer = setTimeout(() => {
        timer = null;
        if (placing) return;
        if (navigator.vibrate) navigator.vibrate(15);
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
    // Right-click on desktop; Android also fires this on long-press. Whichever comes first wins.
    map.on('contextmenu', e => {
      clear();
      if (!placing) startNewSpot([e.latlng.lat, e.latlng.lng]);
    });
  })();

  // ---------- Bottom sheet ----------
  function openSheet(id) {
    const s = state.spots.find(x => x.id === id);
    if (!s) return;
    const prev = state.selectedId;
    state.selectedId = id;
    if (prev !== id) render();
    const t = TYPE[s.type] || TYPE.other, r = RISK[s.risk] || RISK.low, tm = TIME[s.bestTime] || TIME.anytime;
    const gallery = s.photos.length
      ? `<div class="gallery">${s.photos.map((p, i) => `<button data-photo="${i}" aria-label="Open photo ${i + 1}"><img src="${esc(p.thumb)}" alt="" loading="lazy"></button>`).join('')}</div>`
      : `<div class="no-photo">No photos yet</div>`;
    $('sheetBody').innerHTML = `
      ${gallery}
      <h2 class="d-title">${esc(s.name)}</h2>
      <div class="badges">
        <span class="badge risk-${r.v}"><span class="swatch"></span>${r.label} risk</span>
        <span class="badge">${t.emo} ${esc(t.label)}</span>
        <span class="badge">${tm.emo} ${tm.label}</span>
      </div>
      ${s.timeNote ? `<div class="d-section"><div class="d-label">Best time</div><div>${tm.label} · ${esc(s.timeNote)}</div></div>` : ''}
      ${s.notes ? `<div class="d-section"><div class="d-label">Notes</div><div class="d-notes">${esc(s.notes)}</div></div>` : ''}
      <div class="d-section"><div class="d-label">Coordinates</div><div class="d-coords">${fmtCoord(s.lat, s.lng)}</div></div>
      <div class="d-actions">
        <a class="btn primary" href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}" target="_blank" rel="noopener">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 11 18-8-8 18-2-8-8-2Z"/></svg>Navigate</a>
        <button class="btn ghost" data-act="edit">Edit</button>
        <button class="btn danger" data-act="delete">Delete</button>
      </div>`;
    $('sheetBody').scrollTop = 0;
    $('sheet').classList.add('open');
    $('sheet').setAttribute('aria-hidden', 'false');
    $('sheetBackdrop').hidden = false;
    requestAnimationFrame(() => $('sheetBackdrop').classList.add('show'));
    if (state.view === 'map') {
      // Keep the pin visible above the sheet.
      const pt = map.latLngToContainerPoint([s.lat, s.lng]);
      const sheetTop = window.innerHeight * 0.45;
      if (pt.y > sheetTop - 40) map.panBy([0, pt.y - sheetTop * 0.55], { duration: .35 });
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
    if (act.dataset.act === 'edit') { openForm(s); }
    if (act.dataset.act === 'delete') {
      if (!confirm(`Delete "${s.name}"? This also removes its photos.`)) return;
      try {
        await api('DELETE', `/api/spots/${encodeURIComponent(s.id)}`);
        state.spots = state.spots.filter(x => x.id !== s.id);
        closeSheet(); render(); toast('Spot deleted');
      } catch (err) { toast(err.message); }
    }
  });
  // Swipe down on the handle (or the top of the sheet body) to dismiss.
  (function sheetDrag() {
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
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  })();

  // ---------- Photo viewer ----------
  function openViewer(photos, index) {
    const track = $('viewerTrack');
    track.innerHTML = photos.map(p => `<div class="viewer-slide"><img src="${esc(p.url)}" alt=""></div>`).join('');
    $('viewer').hidden = false;
    const update = () => {
      const i = Math.round(track.scrollLeft / track.clientWidth);
      $('viewerCount').textContent = photos.length > 1 ? `${i + 1} / ${photos.length}` : '';
    };
    track.onscroll = update;
    requestAnimationFrame(() => { track.scrollLeft = index * track.clientWidth; update(); });
  }
  $('viewerTrack').addEventListener('click', e => {
    const slide = e.target.closest('.viewer-slide');
    if (!slide) return;
    if (e.target.tagName !== 'IMG') { if (!slide.classList.contains('zoomed')) closeViewer(); return; }
    const zoomed = slide.classList.toggle('zoomed');
    $('viewerTrack').style.overflowX = zoomed ? 'hidden' : '';
    if (zoomed) {
      // Zoom towards the tapped point.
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

  // ---------- Image compression ----------
  async function loadImage(file) {
    if ('createImageBitmap' in window) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { /* fall through */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Unsupported image')); };
      img.src = url;
    });
  }
  function toBlob(img, maxDim, quality) {
    const w = img.width, h = img.height, scale = Math.min(1, maxDim / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('Compression failed')), 'image/jpeg', quality));
  }
  async function compress(file) {
    try {
      const img = await loadImage(file);
      const [full, thumb] = await Promise.all([toBlob(img, 1920, 0.82), toBlob(img, 480, 0.75)]);
      if (img.close) img.close();
      return { full, thumb };
    } catch (_) {
      return { full: file, thumb: null }; // e.g. HEIC on browsers that can't decode it: upload as-is
    }
  }

  // ---------- Add / edit form ----------
  const form = { spot: null, lat: 0, lng: 0, type: 'wall', risk: 'low', time: 'anytime', newFiles: [], removed: new Set() };

  function chipsHtml(list, cur) {
    return list.map(x => `<button type="button" class="chip${x.v === cur ? ' on' : ''}" data-v="${x.v}"><span class="emo">${x.emo}</span>${x.label}</button>`).join('');
  }
  function renderFormChoices() {
    $('fType').innerHTML = chipsHtml(TYPES, form.type);
    $('fTime').innerHTML = chipsHtml(TIMES, form.time);
    $('fRisk').innerHTML = RISKS.map(r => `<button type="button" data-v="${r.v}" class="${r.v === form.risk ? 'on' : ''}"><span class="swatch" style="background:${r.color}"></span>${r.label}</button>`).join('');
  }
  function renderFormPhotos() {
    const grid = $('fPhotos'), add = $('photoAdd');
    grid.querySelectorAll('.ph').forEach(n => n.remove());
    const existing = (form.spot ? form.spot.photos : []).filter(p => !form.removed.has(p.id));
    const frag = document.createDocumentFragment();
    existing.forEach(p => {
      const d = document.createElement('div');
      d.className = 'ph';
      d.innerHTML = `<img src="${esc(p.thumb)}" alt=""><button type="button" class="rm" data-rm-old="${esc(p.id)}" aria-label="Remove photo"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
      frag.appendChild(d);
    });
    form.newFiles.forEach((f, i) => {
      const d = document.createElement('div');
      d.className = 'ph new';
      d.innerHTML = `<img src="${f.preview}" alt=""><button type="button" class="rm" data-rm-new="${i}" aria-label="Remove photo"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
      frag.appendChild(d);
    });
    grid.insertBefore(frag, add);
  }
  function setCoords(lat, lng) { form.lat = lat; form.lng = lng; $('fCoords').textContent = fmtCoord(lat, lng); }

  function openForm(spot, latlng) {
    form.newFiles.forEach(f => URL.revokeObjectURL(f.preview));
    Object.assign(form, {
      spot, type: spot ? spot.type : 'wall', risk: spot ? spot.risk : 'low', time: spot ? spot.bestTime : 'anytime',
      newFiles: [], removed: new Set(),
    });
    setCoords(spot ? spot.lat : latlng[0], spot ? spot.lng : latlng[1]);
    $('formTitle').textContent = spot ? 'Edit spot' : 'New spot';
    $('fName').value = spot ? spot.name : '';
    $('fTimeNote').value = spot ? spot.timeNote : '';
    $('fNotes').value = spot ? spot.notes : '';
    renderFormChoices(); renderFormPhotos();
    closeSheet();
    $('formWrap').hidden = false;
    $('spotForm').querySelector('.form-body').scrollTop = 0;
    if (!spot) setTimeout(() => $('fName').focus({ preventScroll: true }), 300);
  }
  function closeForm() {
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
    for (const file of e.target.files) {
      if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) continue;
      form.newFiles.push({ file, preview: URL.createObjectURL(file) });
    }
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
    if (saving) return;
    saving = true;
    const saveBtn = $('formSave');
    saveBtn.disabled = true; saveBtn.innerHTML = '<span class="spinner"></span>';
    const payload = {
      name: $('fName').value.trim() || 'Untitled spot', lat: form.lat, lng: form.lng,
      type: form.type, risk: form.risk, bestTime: form.time, timeNote: $('fTimeNote').value.trim(), notes: $('fNotes').value,
    };
    let saved = null;
    try {
      saved = form.spot
        ? await api('PUT', `/api/spots/${encodeURIComponent(form.spot.id)}`, payload)
        : await api('POST', '/api/spots', payload);
      for (const id of form.removed) await api('DELETE', `/api/photos/${encodeURIComponent(id)}`);
      if (form.newFiles.length) {
        saveBtn.innerHTML = '<span class="spinner"></span>';
        const fd = new FormData();
        const blobs = await Promise.all(form.newFiles.map(f => compress(f.file)));
        // Only send thumbs when every photo has one, so the indexes stay paired.
        const allThumbs = blobs.every(b => b.thumb);
        blobs.forEach((b, i) => {
          fd.append('photos', b.full, b.full.name || `photo-${i}.jpg`);
          if (allThumbs) fd.append('thumbs', b.thumb, `thumb-${i}.jpg`);
        });
        saved = await api('POST', `/api/spots/${encodeURIComponent(saved.id)}/photos`, fd);
      } else if (form.removed.size) {
        saved = await api('GET', `/api/spots/${encodeURIComponent(saved.id)}`);
      }
      const i = state.spots.findIndex(x => x.id === saved.id);
      if (i >= 0) state.spots[i] = saved; else state.spots.unshift(saved);
      const isNew = !form.spot;
      closeForm();
      render();
      if (state.view === 'map' && isNew) map.panTo([saved.lat, saved.lng]);
      openSheet(saved.id);
      toast(isNew ? 'Spot saved' : 'Changes saved');
    } catch (err) {
      // If the spot was created but photos failed, keep what we have so nothing is lost.
      if (saved && !state.spots.some(x => x.id === saved.id)) { state.spots.unshift(saved); form.spot = saved; render(); }
      toast(err.message || 'Could not save', 3500);
    } finally {
      saving = false; saveBtn.disabled = false; saveBtn.textContent = 'Save';
    }
  });

  // Hardware back / Escape closes overlays.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('viewer').hidden) closeViewer();
    else if (placing) cancelPlacing();
    else if (!$('formWrap').hidden) $('formCancel').click();
    else closeSheet();
  });

  // ---------- Boot ----------
  async function load() {
    try {
      state.spots = await api('GET', '/api/spots');
      render();
      if (state.spots.length) {
        const b = L.latLngBounds(state.spots.map(s => [s.lat, s.lng]));
        map.fitBounds(b.pad(0.3), { maxZoom: 16, animate: false });
      }
    } catch (e) {
      render();
      toast('Could not load spots — check your connection', 4000);
    }
  }
  load();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
})();
