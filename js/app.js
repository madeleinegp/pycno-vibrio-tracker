// Sunflower sea star and Vibrio pectenicida tracker.
// All data comes from the JSON files in data/, which my scheduled GitHub Action rebuilds from the shared Google Sheet.
// Coordinates in those files are already rounded to about 1 km.

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAY = 864e5, T = d => Date.parse(d + 'T00:00:00Z');
const iso = t => new Date(t).toISOString().slice(0, 10);
const fmtD = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtN = c => Math.round(c).toLocaleString('en-US');
const mon = t => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;   // Monday that starts the week

let D, SITE, BY, W0, NW, TEMP = {};
const wkT = i => W0 + i * 7 * DAY, wkOf = t => Math.floor((t - W0) / (7 * DAY));

async function load() {
  const get = f => fetch('data/' + f, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const [sites, samples, temps, meta] = await Promise.all([get('sites.json'), get('samples.json'), get('temperature.json'), get('meta.json')]);
  D = { sites: sites || [], samples: samples || [], meta: meta || {} };
  prep(temps);
}

/* ---------- data prep: every sample is kept; weeks are summarised, never overwritten ---------- */
function prep(temps) {
  SITE = Object.fromEntries(D.sites.map(s => [s.id, s]));
  const seen = new Set();
  D.samples = D.samples.filter(x => SITE[x.s] && !seen.has(x.id) && seen.add(x.id));   // a sample ID entered twice counts once
  const times = D.samples.map(x => T(x.d));
  const minT = times.length ? Math.min(...times) : mon(Date.now()), maxT = times.length ? Math.max(...times) : minT;
  W0 = mon(minT); NW = Math.floor((mon(maxT) - W0) / (7 * DAY)) + 1;
  BY = { P: {}, V: {} };
  D.samples.forEach(x => { x.w = wkOf(T(x.d)); (BY[x.t][x.s] ||= []).push(x); });
  for (const t of 'PV') for (const k in BY[t]) BY[t][k].sort((a, b) => a.d < b.d ? -1 : 1);
  // temperature.json: { weeks: ["2026-01-05", ...], sites: { HF: [12.1, null, ...] } }, one value per week
  if (temps && temps.weeks) for (const id in temps.sites) {
    TEMP[id] = {};
    temps.weeks.forEach((wk, i) => { const v = temps.sites[id][i]; if (v != null) TEMP[id][wkOf(T(wk))] = v; });
  }
}

/* Summarise all of one site's samples from one week: "detected in X of Y samples" plus the highest value. */
function summarise(list) {
  if (!list.length) return null;
  const done = list.filter(x => x.r === 'det' || x.r === 'nd'), det = done.filter(x => x.r === 'det'), cs = det.map(x => x.c).filter(Boolean);
  const r = det.length ? 'det' : done.length ? 'nd' : list.some(x => x.r === 'inc') ? 'inc' : 'pend';
  return { r, n: done.length, k: det.length, c: cs.length ? Math.max(...cs) : 0, d: list[list.length - 1].d, w: list[0].w };
}
function statusAt(id, t, w, mode) {
  const a = BY[t][id]; if (!a) return null;
  if (mode === 'week') return summarise(a.filter(x => x.w === w));
  const upto = a.filter(x => x.w <= w); if (!upto.length) return null;
  const lastW = upto[upto.length - 1].w, s = summarise(upto.filter(x => x.w === lastW));
  s.visits = new Set(upto.map(x => x.w)).size; s.everDet = upto.some(x => x.r === 'det'); s.detVisits = new Set(upto.filter(x => x.r === 'det').map(x => x.w)).size;
  if (s.r === 'nd' && s.everDet) s.r = 'prev';
  return s;
}
const bin = c => c < 1e4 ? 1 : c < 1e5 ? 2 : c < 1e6 ? 3 : 4;
const BINS = ['', 'under 10,000', '10,000 to 100,000', '100,000 to 1 million', 'over 1 million'];
const NAME = { P: 'Sunflower sea star eDNA', V: 'Vibrio pectenicida' };
const RES = { det: 'Detected', nd: 'Not detected', pend: 'Result pending', inc: 'Inconclusive', prev: 'Not detected (detected on an earlier visit)' };
function describe(x) {
  if (!x) return 'Not sampled';
  let h = RES[x.r];
  if (x.n > 1) h += ` in ${x.k} of ${x.n} samples`;
  if (x.c) h += x.k > 1 ? `; highest ${fmtN(x.c)} copies/L` : `; ${fmtN(x.c)} copies/L`;
  return h;
}

/* ---------- state ---------- */
const VIEWS = ['home', 'pycnopodia', 'vibrio', 'sites', 'methods', 'partners'];
const S = { view: 'home', week: 0, region: 'ca', site: null, grid: 'v', sst: false, mode: { home: 'latest', vibrio: 'week', pycnopodia: 'latest' }, playing: null };
const REG = {
  ca: { label: 'All of California', box: [-125, -117, 32.5, 42] },
  north: { label: 'Northern California', box: [-125.2, -121.4, 37.6, 42.1] },
  central: { label: 'Central California', box: [-123.4, -119.4, 34.3, 37.9] },
  south: { label: 'Southern California', box: [-121.2, -116.8, 32.4, 34.75] }
};
const inBox = (s, b) => s.lon >= b[0] && s.lon <= b[1] && s.lat >= b[2] && s.lat <= b[3];

/* ---------- symbols: shape = what was tested (star = sea star, circle = Vibrio), fill = result ---------- */
function star(R) {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? R * 0.45 : R, a = -Math.PI / 2 + i * Math.PI / 5;
    d += (i ? 'L' : 'M') + (r * Math.cos(a)).toFixed(2) + ',' + (r * Math.sin(a)).toFixed(2);
  }
  return d + 'Z';
}
function sym(t, r, size = 6, c = 0) {
  const col = t === 'P' ? 'var(--pycno)' : 'var(--vibrio)';
  const shape = extra => t === 'P' ? `<path d="${star(size + 2)}" ${extra}/>` : `<circle r="${size}" ${extra}/>`;
  if (r === 'det') return shape(`fill="${t === 'V' && c ? `var(--v${bin(c)})` : col}" stroke="${t === 'V' && c ? 'var(--v4)' : '#fff'}" stroke-width="1.2"`);
  if (r === 'nd') return shape(`fill="#fff" stroke="${col}" stroke-width="2"`);
  if (r === 'prev') return shape(`fill="#fff" stroke="${col}" stroke-width="2"`) + `<circle r="2" fill="${col}"/>`;
  if (r === 'pend' || r === 'inc') return shape(`fill="#fff" stroke="#666" stroke-width="1.5" stroke-dasharray="2.5 2"`);
  return `<circle r="2.4" fill="#777" stroke="#fff" stroke-width="1"/>`;
}
const icon = (t, r, c) => `<span class="ic"><svg viewBox="-10 -10 20 20" aria-hidden="true">${sym(t, r, 6, c)}</svg></span>`;

/* ---------- map (Leaflet) ---------- */
let map, layer, sstLayer, sstKey;

/* Sea surface temperature layer. NASA GIBS serves daily MUR SST as ordinary map tiles, so it lines up with
   the coast at any zoom. I turn each tile's colours back into degrees and repaint them on a fixed 8 to 22 °C
   scale, so weeks can be compared by eye and the temperature can be read under the mouse. */
const SST = {
  tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GHRSST_L4_MUR_Sea_Surface_Temperature/default/',
  colormap: 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/GHRSST_Sea_Surface_Temperature.xml',
  stops: [[8, '#27357a'], [10.5, '#2b6cb0'], [12.5, '#3fa7b5'], [14.5, '#a8d8a8'], [16, '#f4e9a0'], [18, '#f3a64f'], [20, '#d9533b'], [22, '#8e1b3a']],
  lag: 3   // days MUR runs behind
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function sstColor(v) {
  const s = SST.stops, c = Math.max(s[0][0], Math.min(s[s.length - 1][0], v));
  let i = 1; while (s[i][0] < c) i++;
  const f = (c - s[i - 1][0]) / (s[i][0] - s[i - 1][0]), p = hex(s[i - 1][1]), q = hex(s[i][1]);
  return p.map((x, k) => Math.round(x + (q[k] - x) * f));
}
let scaleLoad;
function sstScale() {   // GIBS colour -> °C, read once from the layer's published colour map
  return scaleLoad ||= fetch(SST.colormap).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); }).then(x => {
    const m = new Map();
    new DOMParser().parseFromString(x, 'application/xml').querySelectorAll('ColorMapEntry[sourceValue]').forEach(e => {
      const [lo, hi] = e.getAttribute('sourceValue').replace(/[\[\]()]/g, '').split(',').map(Number);
      const v = Number.isFinite(lo) ? (Number.isFinite(hi) ? (lo + hi) / 2 : lo) : hi;
      const [r, g, b] = e.getAttribute('rgb').split(',').map(Number);
      m.set(r << 16 | g << 8 | b, v);
    });
    return m;
  }).catch(err => { scaleLoad = null; throw err; });
}
function sstTiles(day) {
  const Layer = L.GridLayer.extend({
    createTile(c, done) {
      const tile = document.createElement('canvas'); tile.width = tile.height = 256;
      const img = new Image(); img.crossOrigin = 'anonymous';
      const fail = () => { sstFailed(day); done(null, tile); };
      img.onload = () => sstScale().then(scale => {
        const g = tile.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, 256, 256), px = d.data, temps = new Float32Array(65536).fill(NaN);
        for (let i = 0; i < 65536; i++) {
          if (!px[4 * i + 3]) continue;
          const v = scale.get(px[4 * i] << 16 | px[4 * i + 1] << 8 | px[4 * i + 2]);
          if (v === undefined) { px[4 * i + 3] = 0; continue; }
          temps[i] = v; px.set(sstColor(v), 4 * i);
        }
        g.putImageData(d, 0, 0); tile.temps = temps; done(null, tile);
      }).catch(fail);
      img.onerror = fail;
      img.src = `${SST.tiles}${day}/GoogleMapsCompatible_Level7/${c.z}/${c.y}/${c.x}.png`;
      return tile;
    }
  });
  const layer = new Layer({ maxNativeZoom: 7, maxZoom: 13, opacity: 0.82, zIndex: 2, bounds: [[27, -135], [46, -114]], attribution: 'SST: NASA JPL MUR via NASA GIBS' });
  layer.day = day;
  return layer;
}
function sstDay() {
  const t = Math.min(wkT(S.week) + 2 * DAY, Date.now() - SST.lag * DAY);
  return iso(t);
}
function sstFailed(day) {
  const n = $('#sstNote'); if (n && S.sst && day === sstDay()) n.innerHTML = 'Sea surface temperature could not be loaded for this week. Try again in a minute.';
}
function drawSST() {
  if (!map) return;
  const note = $('#sstNote');
  if (!S.sst) { if (sstLayer) { map.removeLayer(sstLayer); sstLayer = null; } if (note) note.hidden = true; return; }
  const day = sstDay();
  if (sstLayer && sstLayer.day === day) return;
  const old = sstLayer, next = sstTiles(day);
  sstLayer = next;
  // keep last week's picture up until the new one has arrived, so playing through weeks doesn't flash
  next.once('load', () => { if (old && map) map.removeLayer(old); });
  next.addTo(map);
  if (note) {
    const span = SST.stops[SST.stops.length - 1][0] - SST.stops[0][0];
    const grad = SST.stops.map(([v, c]) => `${c} ${((v - SST.stops[0][0]) / span * 100).toFixed(1)}%`).join(',');
    note.hidden = false;
    note.innerHTML = `<b>Sea surface temperature, ${fmtD(T(day))}</b><br><span class="sstbar" style="background:linear-gradient(to right,${grad})"></span><span class="sstends"><span>8 °C or colder</span><span>15 °C</span><span>22 °C or warmer</span></span><span class="sstread" id="sstRead">Point at the water to read the temperature.</span>`;
  }
}
function readSST(e) {
  const out = $('#sstRead'); if (!out || !sstLayer || sstLayer._tileZoom === undefined) return;
  const z = sstLayer._tileZoom, p = map.project(e.latlng, z), c = p.divideBy(256).floor();
  const t = sstLayer._tiles[`${c.x}:${c.y}:${z}`], temps = t && t.el.temps;
  const v = temps ? temps[Math.floor(p.y - c.y * 256) * 256 + Math.floor(p.x - c.x * 256)] : NaN;
  out.textContent = Number.isNaN(v) ? 'Point at the water to read the temperature.' : `At the pointer: ${v.toFixed(1)} °C`;
}

function mountMap() {
  if (map) { map.remove(); map = null; }
  const el = $('#map'); if (!el || !window.L) return;
  // whole zoom steps keep the tiles free of hairline seams; small screens need the in-between steps to fit the coast
  map = L.map(el, { scrollWheelZoom: false, zoomSnap: el.clientHeight >= 560 ? 1 : 0.25 });
  // Esri's ocean basemap: free with attribution, no API key, and it shows the coastline and bathymetry.
  const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_';
  L.tileLayer(esri + 'Base/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 13, attribution: 'Tiles &copy; Esri, GEBCO, NOAA, National Geographic, DeLorme, HERE, Geonames.org, and other contributors'
  }).addTo(map);
  L.tileLayer(esri + 'Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 13 }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('mousemove click', readSST);
  sstLayer = null;
  fitRegion();
}
function fitRegion() {
  if (!map) return;
  const b = REG[S.region].box;
  map.fitBounds([[b[2], b[0]], [b[3], b[1]]], { padding: [4, 4] });
}
function drawMap(targets, mode) {
  if (!map) return;
  layer.clearLayers();
  const z = { det: 4, prev: 3, pend: 2, inc: 2, nd: 1 };
  for (const s of D.sites) {
    // The map only shows detections. Every other result is in the table under the map.
    const st = targets.filter(t => BY[t][s.id]).map(t => [t, statusAt(s.id, t, S.week, mode)]).filter(([, a]) => a && a.r === 'det');
    if (!st.length) continue;
    const both = st.length > 1;
    st.forEach(([t, a], i) => {
      const r = a ? a.r : 'none', one = targets.length === 1, size = t === 'V' && r === 'det' && one ? 4 + bin(a.c) * 1.7 : t === 'P' ? 9 : 7, box = 2 * (size + 8);
      const dx = both ? (i ? 6 : -6) : 0;
      const html = `<svg width="${box}" height="${box}" viewBox="${-box / 2} ${-box / 2} ${box} ${box}" aria-hidden="true">${s.id === S.site ? `<circle r="${size + 5}" fill="none" stroke="#000" stroke-width="2"/>` : ''}${sym(t, r, size, one && a ? a.c : 0)}</svg>`;
      const m = L.marker([s.lat, s.lon], {
        icon: L.divIcon({ className: 'mk-icon', html, iconSize: [box, box], iconAnchor: [box / 2 - dx, box / 2] }),
        zIndexOffset: ((z[r] || 0) + (s.id === S.site ? 10 : 0)) * 100, keyboard: true, title: s.name, alt: s.name
      });
      m.bindTooltip(`<b>${esc(s.name)}</b><br>${NAME[t]}<br>${describe(a)}${a ? '<br>Sampled ' + fmtD(T(a.d)) : ''}`, { direction: 'top', offset: [0, -size - 2] });
      m.on('click keypress', () => { S.site = s.id; refresh(); });
      layer.addLayer(m);
    });
  }
}
function keyList(targets) {
  let h = '';
  if (targets.length > 1) h += `<li>${icon('P', 'det')}Sea star eDNA detected</li><li>${icon('V', 'det')}<i>Vibrio pectenicida</i> detected</li>`;
  else if (targets[0] === 'V') h += [1, 2, 3, 4].map(b => `<li><span class="ic"><svg viewBox="-12 -12 24 24" aria-hidden="true">${sym('V', 'det', 4 + b * 1.7, 10 ** (b + 3.5))}</svg></span>${BINS[b]} copies/L</li>`).join('');
  else h += `<li>${icon('P', 'det')}Detected</li>`;
  return `<ul class="key">${h}<li>Only detections are mapped. Sites where nothing was found are listed in the table below.</li></ul>`;
}

/* ---------- display options ---------- */
function options(v) {
  return `<form class="opts" onsubmit="return false">
    <div><label class="h" for="region">Area</label><select id="region">${Object.entries(REG).map(([k, o]) => `<option value="${k}"${k === S.region ? ' selected' : ''}>${o.label}</option>`).join('')}</select></div>
    ${v === 'home' ? '' : `<fieldset><legend>Show on map</legend><label class="r"><input type="radio" name="mode" value="week"${S.mode[v] === 'week' ? ' checked' : ''}> Selected week only</label><label class="r"><input type="radio" name="mode" value="latest"${S.mode[v] === 'latest' ? ' checked' : ''}> Most recent result at each site</label></fieldset>`}
    <fieldset><legend>Layers</legend><label class="r"><input type="checkbox" id="sstToggle"${S.sst ? ' checked' : ''}> Sea surface temperature</label></fieldset>
    <div class="week"><label class="h" for="slider">Week</label>
      <div class="row"><output id="wkLabel" for="slider"></output><button type="button" class="btn" id="prev">&laquo; Earlier</button><button type="button" class="btn" id="next">Later &raquo;</button><button type="button" class="btn" id="play">Play</button><button type="button" class="btn" id="latest">Latest</button></div>
      <input type="range" id="slider" min="0" max="${NW - 1}" step="1" value="${S.week}">
      <div class="ends"><span>${fmtD(wkT(0))}</span><span id="wkSub"></span><span>${fmtD(wkT(NW - 1))}</span></div></div>
  </form>`;
}

/* ---------- site-by-week history grid (results or temperature) ---------- */
function range(t) { const ws = D.samples.filter(x => x.t === t).map(x => x.w); return ws.length ? [Math.min(...ws), Math.max(...ws)] : null; }
function drawGrid(t) {
  const rg = range(t); if (!rg) return '';
  const R = REG[S.region], rows = D.sites.filter(s => BY[t][s.id] && inBox(s, R.box)).sort((a, b) => b.lat - a.lat), [w0, w1] = rg, temp = S.grid === 't';
  const lx = 200, ty = 30, n = w1 - w0 + 1, cw = Math.max(18, Math.min(38, Math.floor((880 - lx) / n))), ch = 19, W = lx + n * cw + 6, H = ty + rows.length * ch + 6;
  let h = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${temp ? 'Sea surface temperature' : 'Results'} for each site, north to south, by week.">`, lastM = -1;
  for (let i = 0; i < n; i++) { const d = new Date(wkT(w0 + i)); if (d.getUTCMonth() !== lastM) { lastM = d.getUTCMonth(); h += `<text x="${lx + i * cw}" y="13" font-size="12" fill="#55646e">${d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</text><line x1="${lx + i * cw - 1}" x2="${lx + i * cw - 1}" y1="18" y2="${H}" stroke="#d5dde2"/>`; } }
  rows.forEach((s, r) => {
    const y = ty + r * ch;
    if (r % 2) h += `<rect x="0" y="${y - 1}" width="${W}" height="${ch}" fill="#f4f7f8"/>`;
    h += `<text class="mk" data-site="${s.id}" x="${lx - 9}" y="${y + 13}" text-anchor="end" font-size="12.5" font-weight="${s.id === S.site ? 'bold' : 'normal'}" fill="#1d2b33">${esc(s.name.length > 28 ? s.name.slice(0, 27) + '…' : s.name)}</text>`;
    for (let i = 0; i < n; i++) {
      const x = lx + i * cw, w = w0 + i;
      if (temp) { const v = TEMP[s.id] && TEMP[s.id][w]; if (v != null) h += `<rect class="mk" data-site="${s.id}" data-w="${w}" data-temp="${v}" x="${x}" y="${y}" width="${cw - 2}" height="${ch - 2}" rx="2" fill="rgb(${sstColor(v)})"/>`; continue; }
      const a = statusAt(s.id, t, w, 'week');
      if (!a) { h += `<circle cx="${x + cw / 2 - 1}" cy="${y + 8.5}" r="1" fill="#c3ccd2"/>`; continue; }
      const det = a.r === 'det', inset = det ? 0 : .75, fill = t === 'V' ? `var(--v${bin(a.c)})` : 'var(--pycno)', line = t === 'V' ? 'var(--vibrio)' : 'var(--pycno)';
      h += `<rect class="mk" data-site="${s.id}" data-w="${w}" data-t="${t}" x="${x + inset}" y="${y + inset}" width="${cw - 2 - 2 * inset}" height="${ch - 2 - 2 * inset}" rx="2" ${det ? `fill="${fill}"` : a.r === 'nd' ? `fill="#fff" stroke="${line}" stroke-width="1.5"` : 'fill="#fff" stroke="#666" stroke-dasharray="2 2"'}/>`;
      const cnt = BY[t][s.id].filter(x => x.w === w).length;
      if (cnt > 1) h += `<text x="${x + cw / 2 - 1}" y="${y + 12.5}" text-anchor="middle" font-size="10" fill="${det && (t === 'P' || bin(a.c) > 2) ? '#fff' : '#1d2b33'}" pointer-events="none">${cnt}</text>`;
    }
  });
  if (S.week >= w0 && S.week <= w1) h += `<rect x="${lx + (S.week - w0) * cw - 1.5}" y="${ty - 4}" width="${cw + 1}" height="${rows.length * ch + 6}" rx="3" fill="none" stroke="#10222e" stroke-width="1.5" pointer-events="none"/>`;
  return h + '</svg>';
}
function gridKey(t) {
  const sw = (bg, border) => `<span class="sw" style="background:${bg}${border ? `;border:1.5px solid ${border}` : ''}"></span>`;
  if (S.grid === 't') return `<ul class="key">${[10, 12, 14, 16, 18, 20].map(v => `<li>${sw(`rgb(${sstColor(v)})`)}${v} °C</li>`).join('')}</ul>`;
  const found = t === 'V' ? [1, 2, 3, 4].map(b => `<li>${sw(`var(--v${b})`)}${BINS[b]} copies/L</li>`).join('') : `<li>${sw('var(--pycno)')}detected</li>`;
  return `<ul class="key">${found}<li>${sw('#fff', `var(--${t === 'V' ? 'vibrio' : 'pycno'})`)}sampled, not detected</li><li>A number in a square is how many samples were taken that week.</li></ul>`;
}

/* ---------- site detail ---------- */
function sitePanel(targets) {
  const s = SITE[S.site];
  if (!s) {
    const found = D.sites.filter(s => inBox(s, REG[S.region].box)).sort((a, b) => b.lat - a.lat)
      .flatMap(s => targets.filter(t => BY[t][s.id]).map(t => [s, t, statusAt(s.id, t, S.week, S.mode[S.view])]))
      .filter(([, , a]) => a && a.r === 'det');
    return `<h3>Detections on the map</h3><p class="small">Select a site here, on the map, or in the table to see all of its results.</p>` +
      (found.length ? `<ul class="found">${found.map(([s, t, a]) => `<li data-site="${s.id}" tabindex="0">${icon(t, 'det', a.c)}<span><b>${esc(s.name)}</b><small>${t === 'P' ? 'Sea star eDNA' : 'Vibrio'}, ${fmtD(T(a.d))}</small></span></li>`).join('')}</ul>` : `<p class="small">Nothing was detected in this selection.</p>`);
  }
  let h = `<h3>${esc(s.name)}</h3><p class="small">${esc(s.region)}${s.group ? '. Sampled by ' + esc(s.group) : ''}.</p>`;
  for (const t of targets) {
    if (!BY[t][s.id]) continue; const a = statusAt(s.id, t, S.week, 'latest');
    h += `<p>${icon(t, a ? a.r : 'none', a && a.c)} <b>${t === 'V' ? '<i>Vibrio pectenicida</i>' : NAME[t]}:</b> ${a ? describe(a) + `, ${fmtD(T(a.d))}.` + (a.visits > 1 ? ` Detected in ${a.detVisits} of ${a.visits} sampling weeks to date.` : '') : 'not sampled as of this week.'}</p>`;
  }
  if (BY.V[s.id] && targets.includes('V')) h += vibrioCharts(s);
  if (BY.P[s.id] && targets.includes('P')) h += `<table><caption>All sea star eDNA samples at this site</caption><thead><tr><th>Date</th><th>Result</th></tr></thead><tbody>${BY.P[s.id].map(x => `<tr><td class="num">${fmtD(T(x.d))}</td><td>${icon('P', x.r)} ${RES[x.r]}${x.rn ? ` (${x.rp} of ${x.rn} replicates)` : ''}</td></tr>`).join('')}</tbody></table>`;
  return h;
}
function vibrioCharts(s) {
  const a = BY.V[s.id], [w0, w1] = range('V'), W = 560, L = 84, Rm = 12, pw = W - L - Rm, X = w => L + (w - w0 + .5) / (w1 - w0 + 1) * pw;
  const months = y => { let o = '', m = -1; for (let w = w0; w <= w1; w++) { const d = new Date(wkT(w)); if (d.getUTCMonth() !== m) { m = d.getUTCMonth(); o += `<text x="${X(w) - 7}" y="${y}" font-size="12" fill="#555">${d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</text>`; } } return o; };
  const cur = H => S.week >= w0 && S.week <= w1 ? `<line x1="${X(S.week)}" x2="${X(S.week)}" y1="4" y2="${H}" stroke="#000" stroke-dasharray="3 2"/>` : '';
  const H1 = 196, top = 10, bot = 140, Y = c => bot - (Math.log10(Math.max(c, 1e3)) - 3) / 4 * (bot - top), ndY = 164;
  let c1 = `<svg viewBox="0 0 ${W} ${H1}" role="img" aria-label="Vibrio concentration at ${esc(s.name)}, every sample">`;
  [[1e3, '1,000'], [1e4, '10,000'], [1e5, '100,000'], [1e6, '1 million'], [1e7, '10 million']].forEach(([v, l]) => c1 += `<line x1="${L}" x2="${W - Rm}" y1="${Y(v)}" y2="${Y(v)}" stroke="#ddd"/><text x="${L - 7}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="#555">${l}</text>`);
  c1 += `<line x1="${L}" x2="${W - Rm}" y1="${ndY}" y2="${ndY}" stroke="#bbb"/><text x="${L - 7}" y="${ndY + 4}" text-anchor="end" font-size="12" fill="#555">Not detected</text><line x1="${L}" x2="${L}" y1="${top}" y2="${ndY}" stroke="#888"/>` + cur(H1 - 22);
  a.forEach(x => { if ((x.r === 'det' && x.c) || x.r === 'nd') c1 += `<g class="mk" data-sample="${esc(x.id)}" transform="translate(${(X(x.w) + (T(x.d) - wkT(x.w)) / DAY - 3).toFixed(1)},${(x.r === 'det' ? Y(x.c) : ndY).toFixed(1)})">${sym('V', x.r, 4.5, x.c)}<circle r="9" fill="transparent"/></g>`; });
  c1 += months(H1 - 4) + '</svg>';
  const tv = TEMP[s.id]; let c2 = '';
  const pts = tv ? Object.keys(tv).map(Number).filter(w => w >= w0 && w <= w1).sort((p, q) => p - q) : [];
  if (pts.length) {
    const vals = pts.map(w => tv[w]), H2 = 132, lo = Math.floor(Math.min(...vals) - .5), hi = Math.ceil(Math.max(...vals) + .5), Y2 = v => 100 - (v - lo) / (hi - lo) * 88;
    c2 = `<h4>Sea surface temperature near this site (°C)</h4><svg viewBox="0 0 ${W} ${H2}" role="img" aria-label="Weekly sea surface temperature near ${esc(s.name)}">`;
    for (let v = lo; v <= hi; v += Math.max(1, Math.round((hi - lo) / 4))) c2 += `<line x1="${L}" x2="${W - Rm}" y1="${Y2(v)}" y2="${Y2(v)}" stroke="#ddd"/><text x="${L - 7}" y="${Y2(v) + 4}" text-anchor="end" font-size="12" fill="#555">${v}</text>`;
    c2 += `<line x1="${L}" x2="${L}" y1="8" y2="104" stroke="#888"/>` + cur(H2 - 22) + `<polyline fill="none" stroke="#2b6cb0" stroke-width="2" stroke-linejoin="round" points="${pts.map(w => X(w).toFixed(1) + ',' + Y2(tv[w]).toFixed(1)).join(' ')}"/>`;
    pts.forEach(w => c2 += `<g class="mk" data-temp="${tv[w]}" data-w="${w}"><circle cx="${X(w)}" cy="${Y2(tv[w])}" r="${w === S.week ? 4 : 0}" fill="#0c2d44" stroke="#fff" stroke-width="1.5"/><rect x="${X(w) - pw / (w1 - w0 + 1) / 2}" y="0" width="${pw / (w1 - w0 + 1)}" height="104" fill="transparent"/></g>`);
    c2 += months(H2 - 4) + `</svg><p class="small">Source: NASA JPL MUR sea surface temperature, via NOAA CoastWatch. Weekly mean of the nearest ocean grid cell.</p>`;
  }
  return `<h4><i>Vibrio pectenicida</i> in each water sample (gene copies per litre)</h4>${c1}<p class="small">Each point is one sample. The scale is logarithmic: each line is ten times the line below it.</p>${c2}`;
}

/* ---------- tables ---------- */
function resultTable(targets, mode) {
  const R = REG[S.region], rows = [], two = targets.length > 1, v = targets.includes('V');
  for (const s of D.sites.filter(s => inBox(s, R.box)).sort((a, b) => b.lat - a.lat)) for (const t of targets) {
    if (!BY[t][s.id]) continue; const a = statusAt(s.id, t, S.week, mode); if (!a) continue;
    rows.push(`<tr class="pick${s.id === S.site ? ' sel' : ''}" data-site="${s.id}"><td>${esc(s.name)}</td>${two ? `<td>${t === 'P' ? 'Sea star eDNA' : 'Vibrio'}</td>` : ''}<td class="num">${fmtD(T(a.d))}</td><td>${icon(t, a.r, a.c)} ${RES[a.r]}</td><td class="num">${a.n > 0 ? a.k + ' of ' + a.n : ''}</td>${v ? `<td class="num">${a.c ? fmtN(a.c) : ''}</td>` : ''}<td>${esc(s.group)}</td></tr>`);
  }
  if (!rows.length) return `<p class="small">No samples ${mode === 'week' ? 'were collected in this week' : 'have been reported yet'} for this area.</p>`;
  return `<div class="scroll"><table><caption>${mode === 'week' ? 'Samples collected in the week of ' + fmtD(wkT(S.week)) : 'Most recent result at each site, as of the week of ' + fmtD(wkT(S.week))}</caption><thead><tr><th>Site (north to south)</th>${two ? '<th>Test</th>' : ''}<th>Sampled</th><th>Result</th><th>Samples positive</th>${v ? '<th>Highest Vibrio, copies/L</th>' : ''}<th>Sampled by</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function tally(t, mode) {
  const R = REG[S.region]; let n = 0, det = 0;
  for (const s of D.sites) { if (!inBox(s, R.box) || !BY[t][s.id]) continue; const a = statusAt(s.id, t, S.week, mode); if (a && (a.r === 'det' || a.r === 'nd' || a.r === 'prev')) { n++; if (a.r === 'det') det++; } }
  return { n, det };
}

/* ---------- pages ---------- */
const TARGETS = { home: ['P', 'V'], vibrio: ['V'], pycnopodia: ['P'] };
function mapFigure(v, caption) { return `<figure><div class="map" id="map" role="region" aria-label="Map of sampling sites. The same results are listed in the table on this page."></div><p class="sstnote" id="sstNote" hidden></p>${keyList(TARGETS[v])}<figcaption>${caption}</figcaption></figure>`; }
function homeView() {
  return `<div class="intro"><h2>Tracking sunflower sea stars and the bacterium behind sea star wasting disease</h2>
  <p>Sunflower sea stars (<i>Pycnopodia helianthoides</i>) were once common on the California coast. Beginning in 2013, sea star wasting disease killed most of them, and the species is now listed as critically endangered. In 2025, researchers identified a strain of the bacterium <i>Vibrio pectenicida</i> as a cause of the disease.</p>
  <p>This site brings together water sampling by research groups across California. Each sample is tested for environmental DNA (eDNA): genetic traces that organisms leave behind in seawater. We test for two things, <a href="#pycnopodia">sunflower sea star DNA</a> and <a href="#vibrio"><i>Vibrio pectenicida</i> DNA</a>, and report the results here alongside sea surface temperature.</p></div>
  <h3>Current results</h3>
  <div id="status"></div>
  ${options('home')}
  <div class="cols"><div>${mapFigure('home', 'Most recent result at each site. Stars are sunflower sea star eDNA detections; circles are <i>Vibrio pectenicida</i> detections.')}</div><div id="panel" class="panel"></div></div>
  <div class="notice"><b>Reading these results.</b> A detection of <i>Vibrio pectenicida</i> in seawater does not mean sea stars at that site are diseased. A result of "not detected" does not prove that sea stars or the bacterium are absent. See <a href="#methods">Methods</a> before drawing conclusions from these data.</div>
  <div id="table"></div>`;
}
function speciesView(v) {
  const P = v === 'pycnopodia', t = P ? 'P' : 'V', none = !range(t);
  return `<div class="intro"><h2>${P ? 'Sunflower sea star eDNA' : '<i>Vibrio pectenicida</i>'}</h2>
  ${P ? `<p>Sea stars shed cells and DNA into the surrounding water. When a water sample contains sunflower sea star DNA, it suggests that one or more stars were nearby recently. Because the animals are now so rare, eDNA can find them in places where divers and tidepool surveys have not.</p><p>Most sites have been sampled once so far. Sites that are sampled again keep their full history: the map shows sites where sea star DNA was found, and the chart and table below it show every result, including earlier visits.</p>`
      : `<p><i>Vibrio pectenicida</i> is a marine bacterium. A strain of it was identified in 2025 as a cause of sea star wasting disease. Partner groups collect seawater at fixed sites, many of them every week, and measure how much <i>V. pectenicida</i> DNA each sample contains.</p><p>Use the week control to move through time. Larger, darker circles mean more <i>V. pectenicida</i> DNA in the water that week.</p>`}</div>
  ${none && !P ? `<div class="notice">No <i>Vibrio pectenicida</i> results have been published yet. They will appear here automatically once partner labs add them.</div>` : ''}
  ${options(v)}
  <p id="status" class="lede"></p>
  <div class="cols"><div>${mapFigure(v, P ? 'Sites where sunflower sea star eDNA was detected.' : 'Sites where <i>Vibrio pectenicida</i> was detected. Circle size and shade show the highest concentration that week, in gene copies per litre.')}</div><div id="panel" class="panel"></div></div>
  ${none ? '' : `<h3>All sites through time</h3><p>Each row is a site, ordered north to south. Each square is one week. Select a square to jump to that site and week.</p><form class="opts" onsubmit="return false"><fieldset><legend>Show</legend><label class="r"><input type="radio" name="grid" value="v"${S.grid === 'v' ? ' checked' : ''}> ${P ? 'Sea star eDNA results' : '<i>Vibrio pectenicida</i> (copies/L)'}</label><label class="r"><input type="radio" name="grid" value="t"${S.grid === 't' ? ' checked' : ''}> Sea surface temperature</label></fieldset></form><div class="scroll card" id="grid"></div><div id="gridkey"></div>`}
  <div id="table"></div>`;
}
function sitesView() {
  const last = NW - 1;
  const cell = (s, t) => { if (!BY[t][s.id]) return '<td class="small">Not sampled for this</td>'; const a = statusAt(s.id, t, last, 'latest'); return `<td>${icon(t, a.r, 0)} ${RES[a.r]}<br><span class="small">${fmtD(T(a.d))}; ${BY[t][s.id].length} sample${BY[t][s.id].length > 1 ? 's' : ''} over ${a.visits} week${a.visits > 1 ? 's' : ''}</span></td>`; };
  return `<h2>Study sites</h2><p>${D.sites.length} sites in California are part of the network. Sites are listed north to south within each region. Locations are approximate.</p>` +
    ['Northern California', 'Central California', 'Southern California'].map(r => { const rows = D.sites.filter(s => s.region === r).sort((a, b) => b.lat - a.lat); return rows.length ? `<h3>${r} (${rows.length} sites)</h3><div class="scroll"><table><thead><tr><th>Site</th><th>Sunflower sea star eDNA</th><th><i>Vibrio pectenicida</i></th><th>Sampled by</th></tr></thead><tbody>${rows.map(s => `<tr><td>${esc(s.name)}</td>${cell(s, 'P')}${cell(s, 'V')}<td>${esc(s.group)}</td></tr>`).join('')}</tbody></table></div>` : ''; }).join('');
}
function methodsView() {
  return `<h2>Methods</h2>
  <h3>Water sampling and eDNA</h3><p>Field teams collect seawater at each site and pass it through a fine filter. DNA is extracted from the filter and tested with quantitative PCR (qPCR) assays that are specific to sunflower sea stars or to <i>Vibrio pectenicida</i>.</p>
  <h3>How results are reported</h3><ul class="plain"><li><b>Detected:</b> target DNA was found in at least one sample from that site and week.</li><li><b>Not detected:</b> samples were tested and no target DNA was found.</li><li><b>Inconclusive:</b> the lab could not call the result either way.</li><li><b>Result pending:</b> a sample has been collected and is awaiting laboratory analysis.</li></ul>
  <p><i>Vibrio pectenicida</i> results are also given as gene copies per litre of seawater. This is a measure of how much bacterial DNA was in the sample. It is not a count of living bacteria and it is not a measure of disease in sea stars.</p>
  <h3>Sites sampled more than once</h3><p>Every sample is kept. When a site has more than one sample in a week, that week is reported as "detected in X of Y samples", and the concentration shown is the highest of that week's samples. Individual samples are plotted on each site's chart. When a site is visited again in a later week, earlier results remain in its history.</p>
  <h3>Comparing results between groups</h3><p>Samples are processed by several laboratories. Until those laboratories complete a side-by-side comparison of their methods, concentrations from different groups should be compared with caution. Detected and not detected results are more directly comparable.</p>
  <h3>Sea surface temperature</h3><p>The map layer shows the daily Multi-scale Ultra-high Resolution (MUR) analysis for the middle of the selected week, served by NASA's Global Imagery Browse Services. The temperatures in the site charts come from the Multi-scale Ultra-high Resolution (MUR) sea surface temperature analysis from the same analysis, produced by NASA's Jet Propulsion Laboratory and obtained through NOAA CoastWatch. For each site we take the nearest ocean grid cell (about 1 km) and average it by week. Satellite products measure the sea surface and are less reliable very close to shore; temperatures on the sea floor, where sea stars live, can differ.</p>
  <h3>Limitations</h3><ul class="plain"><li>"Not detected" does not mean absent. A single water sample can miss DNA that is present at low levels.</li><li>eDNA cannot tell how many sea stars are present, how large they are, or whether they are healthy.</li><li><i>Vibrio pectenicida</i> in seawater does not by itself indicate a disease outbreak.</li></ul>
  <h3>Site locations</h3><p>Because the sunflower sea star is critically endangered, sites are mapped to about the nearest kilometre and exact coordinates are not published.</p>
  <h3>Data and updates</h3><p>Partner groups enter results in a shared spreadsheet. This site reads the spreadsheet every hour, checks new entries for errors, and then publishes the ones marked as ready. You can <a href="data/samples.csv" download>download all published results</a> (CSV).</p>`;
}
function partnersView() {
  return `<h2>Partners</h2><p>This project is a collaboration among the following institutions.</p><div class="logos">${CONFIG.PARTNERS.map(p => {
    const inner = p.logo ? `<img src="${esc(p.logo)}" alt="${esc(p.name)}">` : `<span>${esc(p.name)}</span>`;
    return `<div${p.logo ? ' class="has-logo"' : ''}>${p.url ? `<a href="${esc(p.url)}">${inner}</a>` : inner}</div>`;
  }).join('')}</div>`;
}

/* ---------- render ---------- */
function build() {
  stop();
  document.querySelectorAll('nav.menu a').forEach(a => a.getAttribute('href') === '#' + S.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  const m = $('#main'), v = S.view;
  if (map) { map.remove(); map = null; }
  if (!TARGETS[v]) { m.innerHTML = v === 'sites' ? sitesView() : v === 'methods' ? methodsView() : partnersView(); return; }
  m.innerHTML = v === 'home' ? homeView() : speciesView(v);
  if (S.site && !TARGETS[v].some(t => BY[t][S.site])) S.site = null;
  mountMap();
  $('#slider').addEventListener('input', e => { S.week = +e.target.value; refresh(); });
  $('#prev').onclick = () => setWeek(S.week - 1); $('#next').onclick = () => setWeek(S.week + 1); $('#latest').onclick = () => setWeek(NW - 1);
  $('#play').onclick = () => S.playing ? stop() : play();
  $('#sstToggle').onchange = e => { S.sst = e.target.checked; drawSST(); };
  $('#region').onchange = e => { S.region = e.target.value; if (S.site && !inBox(SITE[S.site], REG[S.region].box)) S.site = null; fitRegion(); refresh(); };
  m.querySelectorAll('[name=mode]').forEach(b => b.onchange = () => { S.mode[v] = b.value; refresh(); });
  m.querySelectorAll('[name=grid]').forEach(b => b.onchange = () => { S.grid = b.value; refresh(); });
  refresh();
}
function refresh() {
  const v = S.view, tg = TARGETS[v], mode = S.mode[v], wk = fmtD(wkT(S.week));
  $('#slider').value = S.week; $('#slider').setAttribute('aria-valuetext', 'Week of ' + wk); $('#wkLabel').textContent = 'Week of ' + wk;
  const n = D.samples.filter(x => tg.includes(x.t) && x.w === S.week).length;
  $('#wkSub').textContent = n + (n === 1 ? ' sample' : ' samples') + ' this week';
  const area = REG[S.region].label.replace('All of ', ''), when = mode === 'week' ? `In the week of ${wk}` : `As of the week of ${wk}`, P = tally('P', mode), V = tally('V', mode);
  const line = (a, what) => a.n ? `${what} was detected at <b>${a.det} of ${a.n}</b> sites tested` : `no samples were tested for ${what}`;
  const stat = (a, t, what) => `<div class="stat ${t}">${a.n ? `<b>${a.det}<small> of ${a.n} sites</small></b><span>with ${what} detected</span>` : `<b class="none">No results yet</b><span>for ${what}</span>`}</div>`;
  $('#status').innerHTML = v === 'home' ? `<div class="stats">${stat(P, 'p', 'sunflower sea star eDNA')}${stat(V, 'v', '<i>Vibrio pectenicida</i>')}</div><p class="small">${when}, counting the most recent sample at each ${area} site.</p>`
    : `${when} in ${area}, ${line(v === 'vibrio' ? V : P, v === 'vibrio' ? '<i>Vibrio pectenicida</i>' : 'sunflower sea star eDNA')}.`;
  drawMap(tg, mode);
  drawSST();
  $('#panel').innerHTML = sitePanel(tg);
  if ($('#grid')) { const t = tg[0]; $('#grid').innerHTML = drawGrid(t); $('#gridkey').innerHTML = gridKey(t); }
  $('#table').innerHTML = resultTable(tg, mode);
}
function setWeek(w) { S.week = Math.max(0, Math.min(NW - 1, w)); refresh(); }
function play() {
  const ws = D.samples.filter(x => TARGETS[S.view].includes(x.t)).map(x => x.w); if (!ws.length) return;
  const a = Math.min(...ws), b = Math.max(...ws);
  if (S.week >= b || S.week < a) S.week = a; else S.week++;
  refresh(); $('#play').textContent = 'Pause';
  S.playing = setInterval(() => { if (S.week >= b) return stop(); S.week++; refresh(); }, 800);
}
function stop() { clearInterval(S.playing); S.playing = null; const p = $('#play'); if (p) p.textContent = 'Play'; }

/* ---------- interaction (charts, grid and tables; the map handles its own) ---------- */
const tip = $('#tip');
document.addEventListener('click', e => {
  const el = e.target.closest('[data-site]'); if (!el || !TARGETS[S.view]) return;
  S.site = el.dataset.site; if (el.dataset.w) S.week = +el.dataset.w; refresh();
});
document.addEventListener('mousemove', e => {
  const el = e.target.closest('.mk'); if (!el) { tip.hidden = true; return; }
  const d = el.dataset; let h;
  if (d.sample) { const x = D.samples.find(y => y.id === d.sample); h = `${fmtD(T(x.d))}<br>${RES[x.r]}${x.c ? ', ' + fmtN(x.c) + ' copies/L' : ''}${x.lab ? '<br>' + esc(x.lab) : ''}`; }
  else if (d.temp) h = `${d.site ? '<b>' + esc(SITE[d.site].name) + '</b><br>' : ''}${d.temp} °C, week of ${fmtD(wkT(+d.w))}`;
  else if (d.w) h = `<b>${esc(SITE[d.site].name)}</b><br>Week of ${fmtD(wkT(+d.w))}<br>${describe(statusAt(d.site, d.t, +d.w, 'week'))}`;
  else h = `<b>${esc(SITE[d.site].name)}</b>`;
  tip.innerHTML = h; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.min(e.clientX + 14, innerWidth - r.width - 8) + 'px';
  tip.style.top = (e.clientY + 16 + r.height > innerHeight ? e.clientY - r.height - 10 : e.clientY + 16) + 'px';
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('li[data-site]')) e.target.click(); });
function route() { const h = location.hash.slice(1); S.view = VIEWS.includes(h) ? h : 'home'; build(); scrollTo(0, 0); }
addEventListener('hashchange', route);

function chrome() {
  if (CONFIG.HEADER_PHOTO) { const b = $('#banner'); b.classList.add('photo'); b.style.backgroundImage = `url("${CONFIG.HEADER_PHOTO}")`; }
  if (CONFIG.HEADER_PHOTO_CREDIT) { $('#photoCredit').textContent = CONFIG.HEADER_PHOTO_CREDIT; $('#photoCredit').hidden = false; }
  const up = D.meta.updated ? `Results last updated ${new Date(D.meta.updated).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Los_Angeles' })} Pacific time.` : '';
  $('#updated').innerHTML = up + (CONFIG.CONTACT_EMAIL ? ` Contact: <a href="mailto:${esc(CONFIG.CONTACT_EMAIL)}">${esc(CONFIG.CONTACT_EMAIL)}</a>` : '');
}

load().then(() => { S.week = NW - 1; chrome(); route(); });
