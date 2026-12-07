/* Béja road resilience: a client-side road-closure simulator over the notebook's road graph. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const fmt = (x, d = 0) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const title = s => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
  const C = { ink: '#15231c', ink2: '#48584f', ink3: '#6f7d74', road: '#97a39b', wheat: '#e2b53a', cut: '#c1121f', paper: '#f6f8f4', river: '#1a72a8' };

  const state = { closedE: new Set(), closedN: new Set(), selected: null, scenario: null };
  let G, roads, zones, hub, base, cur, map, roadLayers, townLayers, routeLine, routeCase, closedNodeMarkers;

  // ---------------------------------------------------------------- graph
  function buildGraph(net) {
    const n = net.nodes.length, m = net.edges.length;
    const deg = new Int32Array(n + 1);
    for (const [u, v] of net.edges) { deg[u + 1]++; deg[v + 1]++; }
    for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
    const adjN = new Int32Array(2 * m), adjE = new Int32Array(2 * m), fill = deg.slice(0, n);
    const len = new Float64Array(m), eu = new Int32Array(m), ev = new Int32Array(m);
    net.edges.forEach(([u, v, l], e) => {
      len[e] = l; eu[e] = u; ev[e] = v;
      adjN[fill[u]] = v; adjE[fill[u]++] = e;
      adjN[fill[v]] = u; adjE[fill[v]++] = e;
    });
    return { n, m, off: deg, adjN, adjE, len, eu, ev, nodes: net.nodes };
  }

  // Dijkstra from one source with a binary heap; closed edges/nodes are skipped.
  function dijkstra(src) {
    const { n, off, adjN, adjE, len } = G;
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
    if (state.closedN.has(src)) return { dist, prev };
    const hN = new Int32Array(G.m * 2 + 8), hD = new Float64Array(G.m * 2 + 8);
    let size = 0;
    const push = (v, d) => {
      let i = size++;
      while (i > 0) { const p = (i - 1) >> 1; if (hD[p] <= d) break; hN[i] = hN[p]; hD[i] = hD[p]; i = p; }
      hN[i] = v; hD[i] = d;
    };
    const pop = () => {
      const top = hN[0], lastN = hN[--size], lastD = hD[size];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= size) break;
        if (c + 1 < size && hD[c + 1] < hD[c]) c++;
        if (hD[c] >= lastD) break;
        hN[i] = hN[c]; hD[i] = hD[c]; i = c;
      }
      hN[i] = lastN; hD[i] = lastD;
      return top;
    };
    dist[src] = 0; push(src, 0);
    while (size) {
      const d0 = hD[0], u = pop();
      if (d0 > dist[u]) continue;
      for (let k = off[u]; k < off[u + 1]; k++) {
        const e = adjE[k]; if (state.closedE.has(e)) continue;
        const v = adjN[k]; if (state.closedN.has(v)) continue;
        const nd = d0 + len[e];
        if (nd < dist[v]) { dist[v] = nd; prev[v] = e; push(v, nd); }
      }
    }
    return { dist, prev };
  }

  // Connected town pairs with union-find over open edges.
  function townPairs() {
    const par = new Int32Array(G.n); for (let i = 0; i < G.n; i++) par[i] = i;
    const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    for (let e = 0; e < G.m; e++) {
      if (state.closedE.has(e)) continue;
      const u = G.eu[e], v = G.ev[e];
      if (state.closedN.has(u) || state.closedN.has(v)) continue;
      const a = find(u), b = find(v); if (a !== b) par[a] = b;
    }
    const cnt = new Map();
    for (const z of zones) { if (state.closedN.has(z.node)) continue; const r = find(z.node); cnt.set(r, (cnt.get(r) || 0) + 1); }
    let p = 0; for (const c of cnt.values()) p += c * (c - 1) / 2;
    return p;
  }

  function evaluate() {
    const { dist, prev } = dijkstra(hub.node);
    const km = zones.map(z => z === hub ? 0 : (state.closedN.has(z.node) ? Infinity : (dist[z.node] + z.access_m + hub.access_m) / 1000));
    return { dist, prev, km, pairs: townPairs() };
  }

  // ---------------------------------------------------------------- map
  function roadStyle(e) {
    if (state.closedE.has(e)) return { color: C.cut, weight: 5, opacity: 1, dashArray: null };
    if (roads.lost_pairs[e] > 0) return { color: C.cut, weight: 2.2, opacity: .95, dashArray: '5 4' };
    const k = roads.cls[e];
    if (k === 1) return { color: C.ink, weight: 3, opacity: 1, dashArray: null };
    if (k === 2) return { color: C.ink2, weight: 1.9, opacity: .95, dashArray: null };
    if (k === 3) return { color: C.ink3, weight: 1.3, opacity: .9, dashArray: null };
    return { color: C.road, weight: .7, opacity: .75, dashArray: null };
  }
  const CLS = ['', 'National road', 'Regional road', 'Local road', 'Track'];
  const roadLabel = e => roads.name[e] ? `${roads.name[e]} (${CLS[roads.cls[e]].toLowerCase()})` : CLS[roads.cls[e]];

  function townStyle(i) {
    const z = zones[i], b = base.km[i], c = cur.km[i];
    const r = z === hub ? 9 : 3.2 + Math.sqrt(z.area_ha) * .42;
    let fill = C.ink, stroke = C.paper, w = 1.5;
    if (z === hub) { fill = C.wheat; stroke = C.ink; w = 3; }
    else if (isFinite(b) && !isFinite(c)) { fill = C.cut; stroke = C.paper; w = 2; }
    else if (isFinite(b) && c - b > 0.05) { fill = C.wheat; stroke = C.ink; w = 1.5; }
    if (state.selected === i) { stroke = C.river; w = 4; }
    return { radius: r, color: stroke, weight: w, fillColor: fill, fillOpacity: 1, opacity: 1 };
  }

  function initMap(delegations, zonePolys) {
    map = L.map('map', { zoomControl: true, preferCanvas: true, minZoom: 8, maxZoom: 16, zoomSnap: 0.25 });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png', {
      attribution: 'Roads and boundaries: course dataset (Béja, EPSG:32632) · Basemap © OpenStreetMap, © CARTO',
      subdomains: 'abcd', maxZoom: 19, opacity: .55
    }).addTo(map);

    const dl = L.geoJSON(delegations, { style: { color: C.ink2, weight: 1.2, opacity: .55, fill: false, dashArray: '2 4' }, interactive: false }).addTo(map);
    delegations.features.forEach(f => {
      const c = L.geoJSON(f).getBounds().getCenter();
      L.tooltip({ permanent: true, direction: 'center', className: 'deleg-label', interactive: false })
        .setLatLng(c).setContent(title(f.properties.delegation)).addTo(map);
    });
    map.fitBounds(dl.getBounds(), { padding: [12, 12] });

    L.geoJSON(zonePolys, { style: { color: C.ink, weight: .5, fillColor: C.ink, fillOpacity: .18 }, interactive: false }).addTo(map);

    const renderer = L.canvas({ tolerance: 6, padding: .3 });
    roadLayers = new Array(G.m);
    const order = [...Array(G.m).keys()].sort((a, b) => (roads.cls[b] - roads.cls[a]) || (roads.lost_pairs[a] - roads.lost_pairs[b]));   // main roads and weak points on top
    for (const e of order) {
      const c = roads.coords[e], ll = [];
      for (let k = 0; k < c.length; k += 2) ll.push([c[k + 1], c[k]]);
      const pl = L.polyline(ll, { renderer, ...roadStyle(e), lineCap: 'round' });
      pl.on('click', ev => { L.DomEvent.stopPropagation(ev); toggleRoad(e); });
      pl.on('mouseover', ev => {
        const lost = roads.lost_pairs[e], len = G.len[e];
        const txt = state.closedE.has(e) ? `${roadLabel(e)} · closed · click to reopen`
          : lost > 0 ? `${roadLabel(e)} · single point of failure: closing it cuts off ${roads.zones_cut[e]} town${roads.zones_cut[e] > 1 ? 's' : ''}`
          : `${roadLabel(e)} · ${fmt(len)} m · click to close`;
        pl.bindTooltip(txt, { className: 'tip', sticky: true, direction: 'top' }).openTooltip(ev.latlng);
        pl.setStyle({ weight: Math.max(roadStyle(e).weight, 2) + 2 });
      });
      pl.on('mouseout', () => { pl.closeTooltip(); pl.setStyle(roadStyle(e)); });
      pl.addTo(map);
      roadLayers[e] = pl;
    }

    routeCase = L.polyline([], { color: C.ink, weight: 8, opacity: .9, interactive: false }).addTo(map);
    routeLine = L.polyline([], { color: C.wheat, weight: 4.5, opacity: 1, interactive: false }).addTo(map);
    closedNodeMarkers = L.layerGroup().addTo(map);

    townLayers = zones.map((z, i) => {
      const ll = [G.nodes[z.node][1], G.nodes[z.node][0]];
      const mk = L.circleMarker(z.lonlat || ll, { ...townStyle(i), pane: 'markerPane' });
      mk.on('click', ev => { L.DomEvent.stopPropagation(ev); selectTown(i, false); });
      mk.bindTooltip(() => z === hub ? 'Béja city · the hub' : `Town ${z.id} · ${title(z.delegation)}`, { className: 'tip', direction: 'top', offset: [0, -6] });
      mk.addTo(map);
      return mk;
    });
    L.tooltip({ permanent: true, direction: 'right', offset: [12, 0], className: 'hub-label', interactive: false })
      .setLatLng(townLayers[zones.indexOf(hub)].getLatLng()).setContent('Béja').addTo(map);

    map.on('click', () => { if (state.selected !== null) { state.selected = null; render(); } });
  }

  // ---------------------------------------------------------------- interaction
  function toggleRoad(e) {
    state.scenario = null;
    state.closedE.has(e) ? state.closedE.delete(e) : state.closedE.add(e);
    update([e]);
  }

  function setScenario(name) {
    const prev = new Set([...state.closedE]);
    state.closedE.clear(); state.closedN.clear(); state.scenario = name;
    const S = window.__scen, k = Math.round(G.m * 0.02);
    if (name === 'critical') state.closedE.add(S.critical_eids[0]);
    if (name === 'junction') state.closedN.add(S.worst_junction);
    if (name === 'targeted') [...Array(G.m).keys()].sort((a, b) => roads.bc[b] - roads.bc[a]).slice(0, k).forEach(e => state.closedE.add(e));
    if (name === 'random') {
      let s = 7; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
      const ids = [...Array(G.m).keys()];
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      ids.slice(0, k).forEach(e => state.closedE.add(e));
    }
    update([...prev, ...state.closedE]);
    if (name === 'critical' || name === 'junction') {
      const n = name === 'junction' ? S.worst_junction : G.eu[S.critical_eids[0]];
      map.flyTo([G.nodes[n][1], G.nodes[n][0]], 12.5, { duration: .8 });
    } else map.flyToBounds(L.featureGroup(townLayers).getBounds(), { padding: [20, 20], duration: .8 });
  }

  function update(touched) {
    cur = evaluate();
    for (const e of touched) roadLayers[e] && roadLayers[e].setStyle(roadStyle(e));
    closedNodeMarkers.clearLayers();
    if (state.closedE.size <= 25) for (const e of state.closedE) {     // a short closed section is easy to miss: ring its midpoint
      const c = roads.coords[e], k = Math.floor(c.length / 4) * 2;
      L.circleMarker([c[k + 1], c[k]], { radius: 8, color: C.cut, weight: 2.5, fill: false, interactive: false }).addTo(closedNodeMarkers);
    }
    for (const n of state.closedN) {
      L.circleMarker([G.nodes[n][1], G.nodes[n][0]], { radius: 9, color: C.cut, weight: 3, fillColor: C.paper, fillOpacity: 1, interactive: false }).addTo(closedNodeMarkers);
      for (let k = G.off[n]; k < G.off[n + 1]; k++) roadLayers[G.adjE[k]].setStyle({ color: C.cut, weight: 5, dashArray: null, opacity: 1 });
    }
    render();
  }

  function selectTown(i, fly) {
    state.selected = i; render();
    const sec = $('#town'), panel = $('#panel');
    const r = sec.getBoundingClientRect(), pr = panel.getBoundingClientRect();
    if (r.top < pr.top || r.top > pr.bottom - 80)
      panel.scrollTo({ top: panel.scrollTop + r.top - pr.top - 12, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (fly) map.flyTo(townLayers[i].getLatLng(), Math.max(map.getZoom(), 11.5), { duration: .7 });
  }

  // ---------------------------------------------------------------- render
  function render() {
    townLayers.forEach((mk, i) => mk.setStyle(townStyle(i)));
    const reachable0 = zones.map((z, i) => isFinite(base.km[i]));
    const cut = zones.filter((z, i) => reachable0[i] && !isFinite(cur.km[i]));
    let extra = 0; zones.forEach((z, i) => { if (reachable0[i] && isFinite(cur.km[i])) extra += cur.km[i] - base.km[i]; });
    const nClosed = state.closedE.size + state.closedN.size;

    $('#m-cut').textContent = fmt(cut.length);
    $('#m-cut').classList.toggle('alert', cut.length > 0);
    const pp = cur.pairs / base.pairs * 100;
    $('#m-pairs').textContent = (pp > 99.95 ? '100' : fmt(pp, 1)) + '%';
    $('#m-pairs').classList.toggle('alert', pp < 99.95);
    $('#m-extra').textContent = fmt(extra);
    $('#m-closed').textContent = fmt(state.closedE.size) + (state.closedN.size ? ` + ${state.closedN.size} junction` : '');
    $('#reset').disabled = nClosed === 0;
    document.querySelectorAll('[data-scenario]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scenario === state.scenario)));

    const line = $('#status-line');
    if (!nClosed) { line.textContent = 'Network intact. Every connected town can reach Béja.'; line.classList.remove('bad'); }
    else if (cut.length) { line.textContent = `${cut.length} town${cut.length > 1 ? 's have' : ' has'} no road left to Béja.`; line.classList.add('bad'); }
    else if (extra > 0.05) { line.textContent = 'Every town still reaches Béja, some by a longer road.'; line.classList.remove('bad'); }
    else { line.textContent = 'No town is affected: traffic has an equally short way round.'; line.classList.remove('bad'); }

    // affected list
    const rows = zones.map((z, i) => ({ z, i, b: base.km[i], c: cur.km[i] }))
      .filter(r => isFinite(r.b) && (!isFinite(r.c) || r.c - r.b > 0.05))
      .sort((a, b) => (isFinite(a.c) - isFinite(b.c)) || ((b.c - b.b) - (a.c - a.b)) || (b.z.area_ha - a.z.area_ha));
    const list = $('#af-list'); list.innerHTML = '';
    $('#af-empty').hidden = rows.length > 0;
    $('#af-h').textContent = rows.length ? `Towns affected (${rows.length})` : 'Towns affected';
    rows.slice(0, 60).forEach(r => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<span class="af-name">Town ${r.z.id}</span><span class="af-del">${title(r.z.delegation)}</span>` +
        (isFinite(r.c) ? `<span class="af-val longer">+${fmt(r.c - r.b, 1)} km</span>` : `<span class="af-val cut">Cut off</span>`);
      b.addEventListener('click', () => selectTown(r.i, true));
      li.appendChild(b); list.appendChild(li);
    });

    renderTown();
  }

  function routeTo(i) {
    const pts = []; let v = zones[i].node, guard = 0;
    while (v !== hub.node && cur.prev[v] >= 0 && guard++ < 1e5) {
      const e = cur.prev[v], c = roads.coords[e], seg = [];
      for (let k = 0; k < c.length; k += 2) seg.push([c[k + 1], c[k]]);
      const nv = G.nodes[v], d0 = (seg[0][1] - nv[0]) ** 2 + (seg[0][0] - nv[1]) ** 2, d1 = (seg[seg.length - 1][1] - nv[0]) ** 2 + (seg[seg.length - 1][0] - nv[1]) ** 2;
      if (d1 < d0) seg.reverse();                     // orient the section so it starts at v (we walk town → hub)
      pts.push(...seg);
      v = G.eu[e] === v ? G.ev[e] : G.eu[e];
    }
    return pts;
  }

  function renderTown() {
    const sec = $('#town'), i = state.selected;
    if (i === null) { sec.hidden = true; routeLine.setLatLngs([]); routeCase.setLatLngs([]); return; }
    const z = zones[i], b = base.km[i], c = cur.km[i];
    sec.hidden = false;
    $('#town-h').textContent = z === hub ? 'The hub' : 'Selected town';
    let rows = `<dt>Area</dt><dd>${fmt(z.area_ha, 1)} ha</dd><dt>Distance to the nearest road</dt><dd>${fmt(z.access_m)} m</dd>`;
    let note = '';
    if (z === hub) note = 'Béja city is the largest urban zone and the destination for every route.';
    else if (!isFinite(b)) note = 'This town sits on a road fragment that the mapped network never joins to the rest, so even with every road open it has no route to Béja. In the notebook this is flagged as a likely digitising gap.';
    else {
      rows += `<dt>By road to Béja now</dt><dd>${isFinite(c) ? fmt(c, 1) + ' km' : 'no route'}</dd><dt>With every road open</dt><dd>${fmt(b, 1)} km</dd>`;
      note = !isFinite(c) ? 'Every route from this town to Béja crosses a closed road.' :
        c - b > 0.05 ? `<span class="route-swatch"></span>The detour adds ${fmt(c - b, 1)} km.` : '<span class="route-swatch"></span>Shortest route shown on the map.';
    }
    $('#town-body').innerHTML = `<div class="town-head"><span class="town-name">${z === hub ? 'Béja city' : 'Town ' + z.id}</span><span class="town-del">${title(z.delegation)}</span></div><dl>${rows}</dl><p class="note">${note}</p>`;
    const pts = isFinite(c) && z !== hub ? routeTo(i) : [];
    routeLine.setLatLngs(pts); routeCase.setLatLngs(pts);
  }

  // ---------------------------------------------------------------- findings
  const tipEl = document.createElement('div'); tipEl.className = 'chart-tip'; tipEl.hidden = true; document.body.appendChild(tipEl);
  function tip(el, text) {
    el.addEventListener('mousemove', ev => { tipEl.hidden = false; tipEl.textContent = text; tipEl.style.left = ev.clientX + 12 + 'px'; tipEl.style.top = ev.clientY - 30 + 'px'; });
    el.addEventListener('mouseleave', () => { tipEl.hidden = true; });
  }
  const svgNS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(svgNS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent && parent.appendChild(n); return n; };

  function barChart(items, { max, unit = '', digits = 2, highlight }) {
    const W = 640, rowH = 34, left = 230, H = items.length * rowH + 8;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
    const x = v => left + (W - left - 70) * v / max;
    items.forEach((it, k) => {
      const y = k * rowH + 6;
      el('text', { x: 0, y: y + 17, class: 'lbl' }, svg).textContent = it.label;
      el('rect', { x: left, y: y + 4, width: W - left - 70, height: 18, fill: '#e9ede7', rx: 3 }, svg);
      const r = el('rect', { x: left, y: y + 4, width: Math.max(2, x(it.value) - left), height: 18, rx: 3, fill: it.label === highlight ? C.river : C.ink3 }, svg);
      el('text', { x: x(it.value) + 8, y: y + 18, class: 'lbl' }, svg).textContent = fmt(it.value, digits) + unit;
      const hit = el('rect', { x: 0, y, width: W, height: rowH, fill: 'transparent' }, svg);
      tip(hit, `${it.label}: ${fmt(it.value, digits)}${unit}`); void r;
    });
    return svg;
  }

  function robustnessChart(R) {
    const W = 640, H = 300, m = { l: 46, r: 120, t: 14, b: 40 };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Share of town pairs still connected as road sections are removed' });
    const x = p => m.l + (W - m.l - m.r) * p / 10, y = f => m.t + (H - m.t - m.b) * (1 - f);
    const g = el('g', { class: 'grid' }, svg);
    [0, .25, .5, .75, 1].forEach(f => { el('line', { x1: m.l, x2: W - m.r, y1: y(f), y2: y(f) }, g); el('text', { x: m.l - 8, y: y(f) + 4, 'text-anchor': 'end' }, svg).textContent = f * 100 + '%'; });
    [0, 2, 4, 6, 8, 10].forEach(p => { el('text', { x: x(p), y: H - m.b + 18, 'text-anchor': 'middle' }, svg).textContent = p + '%'; });
    el('text', { x: m.l + (W - m.l - m.r) / 2, y: H - 4, 'text-anchor': 'middle' }, svg).textContent = 'Road sections removed';
    const band = R.pct.map((p, i) => `${x(p)},${y(R.random_max[i])}`).join(' ') + ' ' + R.pct.map((p, i) => `${x(p)},${y(R.random_min[i])}`).reverse().join(' ');
    el('polygon', { points: band, fill: C.river, opacity: .16 }, svg);
    el('polyline', { points: R.pct.map((p, i) => `${x(p)},${y(R.random_mean[i])}`).join(' '), fill: 'none', stroke: C.river, 'stroke-width': 2 }, svg);
    el('polyline', { points: R.pct.map((p, i) => `${x(p)},${y(R.targeted[i])}`).join(' '), fill: 'none', stroke: C.cut, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }, svg);
    const last = R.pct.length - 1;
    el('text', { x: x(10) + 8, y: y(R.random_mean[last]) + 4, class: 'lbl' }, svg).textContent = 'Random failures';
    el('text', { x: x(10) + 8, y: y(R.targeted[last]) + 4, class: 'lbl' }, svg).textContent = 'Busiest first';
    // crosshair
    const ch = el('line', { y1: m.t, y2: H - m.b, stroke: C.ink, 'stroke-width': 1, opacity: 0 }, svg);
    const d1 = el('circle', { r: 4.5, fill: C.cut, stroke: C.paper, 'stroke-width': 2, opacity: 0 }, svg);
    const d2 = el('circle', { r: 4.5, fill: C.river, stroke: C.paper, 'stroke-width': 2, opacity: 0 }, svg);
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg);
    hit.addEventListener('mousemove', ev => {
      const bb = svg.getBoundingClientRect(), px = (ev.clientX - bb.left) * W / bb.width;
      const i = Math.max(0, Math.min(last, Math.round((px - m.l) / (W - m.l - m.r) * last)));
      ch.setAttribute('x1', x(R.pct[i])); ch.setAttribute('x2', x(R.pct[i])); ch.setAttribute('opacity', .5);
      d1.setAttribute('cx', x(R.pct[i])); d1.setAttribute('cy', y(R.targeted[i])); d1.setAttribute('opacity', 1);
      d2.setAttribute('cx', x(R.pct[i])); d2.setAttribute('cy', y(R.random_mean[i])); d2.setAttribute('opacity', 1);
      tipEl.hidden = false; tipEl.style.left = ev.clientX + 14 + 'px'; tipEl.style.top = ev.clientY - 36 + 'px';
      tipEl.textContent = `${fmt(R.pct[i], 1)}% removed · busiest first ${fmt(R.targeted[i] * 100)}% · random ${fmt(R.random_mean[i] * 100)}% of pairs linked`;
    });
    hit.addEventListener('mouseleave', () => { tipEl.hidden = true; [ch, d1, d2].forEach(n => n.setAttribute('opacity', 0)); });
    return svg;
  }

  function dotStrip(rows, key, { unit, digits = 0, label }) {
    const W = 300, rowH = 26, left = 112, H = rows.length * rowH + 30;
    const max = Math.max(...rows.map(r => r[key])) * 1.1;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label });
    const x = v => left + (W - left - 16) * v / max;
    rows.forEach((r, k) => {
      const y = k * rowH + 14;
      el('text', { x: 0, y: y + 4, class: 'lbl' }, svg).textContent = title(r.delegation);
      el('line', { x1: left, x2: W - 16, y1: y, y2: y, stroke: '#cdd5ce' }, svg);
      el('line', { x1: left, x2: x(r[key]), y1: y, y2: y, stroke: C.river, 'stroke-width': 2 }, svg);
      el('circle', { cx: x(r[key]), cy: y, r: 5, fill: C.river, stroke: C.paper, 'stroke-width': 2 }, svg);
      tip(el('rect', { x: 0, y: y - rowH / 2, width: W, height: rowH, fill: 'transparent' }, svg), `${title(r.delegation)}: ${fmt(r[key], digits)} ${unit}`);
    });
    el('text', { x: left, y: H - 4 }, svg).textContent = label;
    return svg;
  }

  function renderFindings(F) {
    const body = $('#f-body'); body.innerHTML = '';
    const sec = (num, h, html, bonus) => {
      const s = document.createElement('section'); s.className = 'f-sec';
      s.innerHTML = `<div class="f-num">${num}</div><div>${bonus ? '<p class="bonus">Beyond the brief</p>' : ''}<h2>${h}</h2>${html}</div>`;
      body.appendChild(s); return s.lastElementChild;
    };
    const key = pairs => `<dl class="f-key">${pairs.map(([v, l]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
    const fig = (svg, cap, host, extra) => { const f = document.createElement('figure'); f.className = 'chart' + (extra ? ' ' + extra : ''); f.style.margin = '8px 0 4px'; f.appendChild(svg); if (cap) { const c = document.createElement('figcaption'); c.textContent = cap; f.appendChild(c); } host.appendChild(f); };
    const n = F.counts, B = F.bridges, M = F.motifs, Gc = F.gcn, R = F.robustness;

    sec('S1', 'One tangled layer becomes a routable network',
      key([[fmt(n.sections), 'road sections after noding'], [fmt(n.components), 'separate pieces'], [`${n.zones_on_main}/${n.zones}`, 'towns on the main piece']]) +
      `<p>The ${fmt(n.source_lines)} source lines were split at every mapped crossing, and each town centre was attached to the nearest road <em>line</em> (median ${fmt(n.median_access_m)} m away). The main piece holds ${fmt(n.main_nodes)} of ${fmt(n.nodes)} junctions.</p><p>Two towns, 10 in Nefza and 63 in Testour, land on fragments that never join the main network. Town 10 sits 100 m from town 11, so this is a gap in the drawing, not a real isolation.</p>`);

    const tj = F.top_junctions.map(j => `<tr><td>${j.rank}</td><td>${title(j.delegation)}</td><td>${fmt(j.betweenness, 3)}</td><td>${j.degree}</td><td>${fmt(j.zone_dist_km, 1)} km</td></tr>`).join('');
    sec('S2', 'The busiest junctions sit on the Béja to Testour corridor',
      `<table class="f-table"><thead><tr><th>Rank</th><th>Delegation</th><th>Betweenness</th><th>Roads</th><th>Nearest town</th></tr></thead><tbody>${tj}</tbody></table>` +
      `<p>Louvain finds ${F.louvain.communities} road communities (modularity ${fmt(F.louvain.Q, 3)}), computed without treating length as tie strength. Removing any of the five top junctions cuts off no town: central is not the same as critical, because traffic has a way round.</p>`);

    const s3 = sec('S3', 'Shared neighbours predict road links that distance cannot',
      `<p>Towns are linked when the mapped road trip is at most 6 km (${F.urban_graph.links} links, ${F.urban_graph.isolated} towns with none). Twenty links were hidden and each was paired with a non-link of the same straight-line length, so proximity alone cannot win.</p>`);
    fig(barChart(F.link_eval.map(r => ({ label: r.score.replace(' (−distance)', ''), value: r.ROC_AUC })), { max: 1, digits: 2, highlight: 'Adamic–Adar' }), 'ROC AUC on 20 hidden links against distance-matched negatives. 0.5 is chance.', s3);
    const sc = F.shortcuts.slice(0, 5).map(s => `<tr><td>${s.zone_a} to ${s.zone_b}</td><td>${fmt(s.straight_km, 1)}</td><td>${fmt(s.road_km, 1)}</td><td>${fmt(s.detour_ratio, 1)}×</td></tr>`).join('');
    s3.insertAdjacentHTML('beforeend', `<p>With 20 test links the three scores are statistically tied. The longest detours below are hypotheses for planners to check, never proposed roads; the 7.5× case more likely marks a mapping gap.</p><table class="f-table"><thead><tr><th>Towns</th><th>Straight km</th><th>Road km</th><th>Detour</th></tr></thead><tbody>${sc}</tbody></table>`);

    sec('S4', 'Six times more triangles than chance, mostly because of geography',
      key([[fmt(M.triangles), 'triangles observed'], [`${fmt(M.null_triangles, 1)} ± ${fmt(M.null_sd, 1)}`, 'in 25 rewired graphs'], [fmt(M.transitivity, 2), 'transitivity (null ' + fmt(M.null_transitivity, 2) + ')']]) +
      `<p>Degree-preserving rewiring keeps every town's number of links but throws away space. Close towns share neighbours, so a distance-threshold graph clusters by construction. Town ${M.anomaly_zone} in Amdoun is the odd one: three neighbours, none linked to each other, a crossroads town joining separate branches.</p>`);

    sec('S5', 'Only one link in twenty crosses a delegation border',
      `<p>Short random walks almost never leave their delegation. Town ${F.connector.zone} in ${title(F.connector.delegation)} is the exception: all ${F.connector.cross} of its neighbours lie across the border and ${fmt(F.connector.walk_cross_share * 100)}% of its walk steps leave home, which makes it the clearest inter-delegation connector. These are simple counts, not trained embeddings.</p>`);

    sec('S6', '36 road sections hold towns to the network',
      key([[fmt(B.total), 'bridges in the road graph'], [fmt(B.town_separating), 'that separate a town'], [fmt(B.worst_pairs), 'town pairs lost to the worst one']]) +
      `<p>Most bridges only lead to dead-end tracks. Closing the worst one, a 171 m section in Nefza, cuts off towns ${B.worst_zones.join(', ')}. After the worst junction failure, the share of towns in the largest piece drops from ${fmt(B.S1_urban[0] * 100, 1)}% to ${fmt(B.S1_urban[1] * 100, 1)}%, while the road-node measure barely moves (${fmt(B.S1_road[0] * 100, 1)}% to ${fmt(B.S1_road[1] * 100, 1)}%). A network can look intact while specific towns lose all access. You can replay both in the simulator.</p>`);

    const s7 = sec('S7', 'A graph network does not beat a one-number baseline',
      `<p>Neighbour averaging smooths the road-access signal (one-hop ρ = ${fmt(Gc.rho1, 2)}). For road distance to Béja, I held out every one of the ${Gc.splits} possible sets of three delegations. The GCN beats the MLP in ${fmt(Gc.gcn_wins * 100)}% of them, but a median circuity factor times straight-line distance beats both.</p>`);
    fig(barChart([{ label: 'Circuity baseline', value: Gc.circuity }, { label: 'GCN', value: Gc.gcn }, { label: 'MLP', value: Gc.mlp }], { max: Math.max(Gc.mlp, Gc.gcn) * 1.15, unit: ' km', digits: 1, highlight: 'Circuity baseline' }), `Median absolute error over ${Gc.splits} delegation hold-outs. Lower is better.`, s7);

    const s8 = sec('S8', 'Close to a road is not close to Béja',
      `<p>Membership and road access are kept as separate relation types. Across the 87 towns, distance <em>to</em> the nearest road and distance <em>by</em> road to Béja are unrelated (ρ = ${fmt(F.rho_to_by, 2)}).</p>`);
    const wrap = document.createElement('div'); wrap.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px'; s8.appendChild(wrap);
    const D = F.delegations;
    fig(dotStrip([...D].sort((a, b) => b.median_dist_TO_road_m - a.median_dist_TO_road_m), 'median_dist_TO_road_m', { unit: 'm', label: 'Median distance to road (m)' }), null, wrap);
    fig(dotStrip([...D].sort((a, b) => b.median_dist_BY_road_to_Beja_km - a.median_dist_BY_road_to_Beja_km), 'median_dist_BY_road_to_Beja_km', { unit: 'km', digits: 1, label: 'Median km by road to Béja' }), null, wrap);
    const dt = [...D].sort((a, b) => b.vulnerability_share - a.vulnerability_share).map(d => `<tr><td>${title(d.delegation)}</td><td>${d.urban_zones}</td><td>${d.zones_behind_a_critical_bridge}</td><td>${fmt(d.vulnerability_share * 100)}%</td></tr>`).join('');
    s8.insertAdjacentHTML('beforeend', `<p>Teboursouk has the longest access to a road and Goubellat the longest trip to the hub. Nefza is the most fragile large delegation.</p><table class="f-table"><thead><tr><th>Delegation</th><th>Towns</th><th>Behind a critical section</th><th>Share</th></tr></thead><tbody>${dt}</tbody></table>`);

    const s9 = sec('S9', 'Robust to accidents, fragile to targeted loss',
      `<p>Removing sections in order of betweenness, against ten random orders, with every one of the ${fmt(R.E)} sections. Losing just ${fmt(R.halving_sections)} of the busiest sections (${fmt(R.halving_sections / R.E * 100, 1)}%) halves the number of linked town pairs; random closures of the same size barely register.</p>`, true);
    fig(robustnessChart(R), 'Share of town pairs that can still reach each other. The blue band spans ten random failure orders.', s9);
    const best = F.planner.find(p => p.pairs_newly_connected === 0) || F.planner[0];
    s9.insertAdjacentHTML('beforeend', `<p>A second tool ranks each hypothetical link by the road kilometres it would save across all town pairs. The top reconnections all close 100 m to 1.5 km gaps around towns 10 and 63, which points to digitising fixes before any construction.</p>`);
    void best;

    const A = F.attributes;
    if (A) {
      const farD = [...A.deleg].sort((a, b) => b.classified_road_m - a.classified_road_m)[0];
      const s10 = sec('S10', 'The road classes were in the data all along',
        key([[fmt(A.auc, 2), 'AUC: betweenness finds national and regional roads'], [`${A.crit_cls['unclassified track'] || 0}/${B.town_separating}`, 'single points of failure that are tracks'], [`${A.far_1km}/${n.zones}`, 'towns over 1 km from a classified road']]) +
        `<p>The road file ships as <code>rte_be32.shp</code> with <code>RTE_BE32.DBF</code>. Windows ignores the difference in letter case; Linux and Colab do not, so the road names and classes silently vanish. Read directly, the table joins perfectly (row id and length match on every one of the ${fmt(n.source_lines)} lines) and reveals ${fmt(A.km.national)} km of national roads, ${fmt(A.km.regional)} km regional, ${fmt(A.km.local)} km local and ${fmt(A.km['unclassified track'])} km of unclassified tracks.</p>` +
        `<p>Betweenness, computed without ever seeing these classes, separates national and regional roads from the rest well. But every town-separating section is an unclassified track: the towns most at risk depend on roads that no maintenance list names. The median town is ${fmt(n.median_access_m)} m from some mapped line, yet in ${title(farD.delegation)} the median town is ${fmt(farD.classified_road_m / 1000, 1)} km from a classified road.</p>`, true);
      fig(dotStrip([...A.deleg].sort((a, b) => b.classified_road_m - a.classified_road_m), 'classified_road_m', { unit: 'm', label: 'Median distance to a classified road (m)' }), null, s10, 'strip');
    }

    sec('', 'Files and method',
      `<p>Data: the course's three shapefiles for Béja (ADM_BE32, rte_be32, zu_be32), assigned EPSG:32632 after a coordinate check. Analysis in Python with GeoPandas, NetworkX and PyTorch; the styled QGIS project was exported with qgis2web.</p>
       <div class="f-links"><a href="map/index.html">Open the qgis2web map</a><a href="https://github.com/daliaoun/Graph_Mining_Project-2026-2027/blob/main/BejaGraphMining.ipynb">Read the notebook</a><a href="downloads/beja_graph_mining.gpkg" download>Download the GeoPackage</a></div>`);
  }

  // ---------------------------------------------------------------- views
  function showView(v) {
    const f = v === 'findings';
    $('#findings').hidden = !f;
    document.querySelectorAll('[data-view]').forEach(a => { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    if (f) $('#findings').focus(); else map && map.invalidateSize();
  }
  window.addEventListener('hashchange', () => showView(location.hash === '#findings' ? 'findings' : 'simulator'));

  // ---------------------------------------------------------------- boot
  Promise.all(['network', 'roads', 'scenarios', 'findings'].map(f => fetch(`data/${f}.json`).then(r => r.json()))
    .concat(['delegations', 'urban_centres', 'urban_zones'].map(f => fetch(`data/${f}.geojson`).then(r => r.json()))))
    .then(([net, rd, scen, findings, deleg, centres, zpoly]) => {
      G = buildGraph(net); roads = rd; window.__scen = scen;
      const pos = new Map(centres.features.map(f => [f.properties.zone_id, [f.geometry.coordinates[1], f.geometry.coordinates[0]]]));
      zones = net.zones.map(z => ({ ...z, lonlat: pos.get(z.id) }));
      hub = zones.find(z => z.id === net.hub_zone);
      base = cur = evaluate();
      initMap(deleg, zpoly);
      render();
      renderFindings(findings);
      document.querySelectorAll('[data-scenario]').forEach(b => b.addEventListener('click', () => setScenario(b.dataset.scenario)));
      $('#reset').addEventListener('click', () => {
        const t = [...state.closedE]; for (const n of state.closedN) for (let k = G.off[n]; k < G.off[n + 1]; k++) t.push(G.adjE[k]);
        state.closedE.clear(); state.closedN.clear(); state.scenario = null; update(t);
      });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.selected !== null) { state.selected = null; render(); } });
      showView(location.hash === '#findings' ? 'findings' : 'simulator');
    })
    .catch(err => { $('#status-line').textContent = 'The road data did not load. Refresh the page; if it persists, the data files are missing from the deployment.'; console.error(err); });
})();
