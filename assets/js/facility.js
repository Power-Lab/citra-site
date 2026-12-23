/* Facility detail page.
   Headline feature: a live coal-price / grid-tariff / solar-capex SENSITIVITY model that
   recomputes the levelized cost of each decarbonization pathway and flags the cheapest one.
   The cost model is intentionally simple and parametric — illustrative of how GARUDA's
   capacity-expansion outputs would drive the page, not a substitute for them. */
(function () {
  var params = new URLSearchParams(location.search);
  var fac = window.getFac(params.get('id'));

  var t = window.tr;

  var res = window.placeholderResults(fac);
  var det = (window.SITE_DETAILS || {})[fac.id];
  function mw(v) { return v ? Math.round(v).toLocaleString() + ' MW' : '—'; }
  var esc = window.esc;

  /* Earthwise status -> op / con / plan, or 'off' for cancelled, shelved, retired, closed, unknown */
  var BUCKET = { 'Operating': 'op', 'Construction': 'con', 'Pre-Construction': 'plan', 'Announced': 'plan' };
  function bucket(st) { return BUCKET[st] || 'off'; }
  function statusLabel(st) { return t('st_' + String(st).replace(/[^A-Za-z]/g, '')) || st; }
  function pill(st) { return '<span class="st st-' + bucket(st) + '">' + esc(statusLabel(st)) + '</span>'; }
  var OWNERSHIP = { POE: 'own_poe', SOE: 'own_soe', Mixed: 'own_mixed', Public: 'own_public' };

  /* non-coal plants with a public source (data/park_power.csv). The key fact summarises them;
     without any, it falls back to Earthwise's one-line summary. */
  var PP = (window.PARK_POWER || {})[fac.id] || [];
  function ppFact() {
    if (!PP.length) return esc((det && det.otherPower) || '—');
    var techs = [];
    PP.forEach(function (p) { var k = t('pp_' + p.tech); if (techs.indexOf(k) < 0) techs.push(k); });
    return esc(techs.join(', ')) + '<br><a href="#ppCard">' + t('pp_see') + ' →</a>';
  }

  /* open land within 10 km of the site and the solar it could hold (window.SOLAR_LAND,
     scripts/build_solar_js.py); GARUDA itself does not apply this limit */
  var LAND = (window.SOLAR_LAND || {})[fac.id];
  function roomText() {  /* two significant figures: the land figure is no better than that */
    var mw = LAND.room;
    return mw >= 1000 ? (mw / 1000).toFixed(1) + ' GW' : (mw >= 100 ? Math.round(mw / 10) * 10 : Math.round(mw)) + ' MW';
  }
  /* share of the park's modelled electricity demand that solar on all of that land would generate */
  function landShare() { return LAND.twh > 0 && LAND.cf ? LAND.room * LAND.cf * 8760 / (LAND.twh * 1e6) : null; }
  /* how many times the open land a solar build needs; 0 when it fits (within 5%) */
  function landTimes(mw) { return LAND && mw > LAND.room * 1.05 ? (LAND.room >= 10 ? mw / LAND.room : Infinity) : 0; }
  function timesText(x, key) {
    return x === Infinity ? t(key + '_none') : t(key).replace('{n}', x >= 10 ? Math.round(x) : x.toFixed(1));
  }
  function landFact() {
    var s = landShare();
    return (LAND.room < 10 ? t('k_land_none') : t('k_land_room').replace('{v}', roomText())) +
      (s != null && LAND.room >= 10 ? ' <span class="mut">· ' + (s >= 1 ? t('k_land_all') : t('k_land_share').replace('{p}', Math.round(s * 100))) + '</span>' : '') +
      '<br><a href="#landCard">' + t('k_land_see') + ' →</a>';
  }

  /* header + site profile (real data) */
  var showAllUnits = false;
  function renderProfile() {
    document.getElementById('facName').textContent = fac.name;
    document.title = fac.short + ' · CITRA';
    document.getElementById('facMeta').textContent = [fac.prov, fac.regency, window.sectorName(fac.sector),
      t(fac.kind === 'park' ? 'kind_park' : 'kind_plant')].filter(Boolean).join(' · ');
    document.getElementById('facStats').innerHTML = [
      [mw(fac.op), t('pop_op')], [mw(fac.con), t('pop_con')], [mw(fac.plan), t('pop_plan')],
      [esc(fac.owner), t('pop_owner') + ' · ' + esc(fac.ownerCountry)]
    ].map(function (s) { return '<div class="stat"><b>' + s[0] + '</b><small>' + s[1] + '</small></div>'; }).join('');
    if (!det) return;

    /* key facts */
    var place = [det.village, det.district, fac.regency, fac.prov].filter(Boolean).join(', ');
    document.getElementById('locCaption').textContent = place + ' · ' + fac.lat.toFixed(3) + ', ' + fac.lng.toFixed(3) +
      ' (' + t(fac.loc === 'exact' ? 'k_exact' : 'k_approx') + ')';
    var top = det.owners[0], more = det.owners.length - 1;
    var owners = top
      ? window.ownerLink(top) + ' <span class="mut">· ' + esc(top.country || '—') + ' · ' + Math.round(top.share) + '%</span>' +
        (more > 0 ? ' <span class="mut">+ ' + more + ' ' + t('k_more') + '</span>' : '')
      : '—';
    var facts = [
      ['k_island', esc(det.island || '—') + (det.smallIsland ? ' · ' + t('k_small') : '')],
      ['k_commod', esc(fac.commodities.join(', '))],
      ['k_ownership', det.ownership.map(function (o) { return t(OWNERSHIP[o]) || esc(o); }).join(', ') + (det.jv ? ' · ' + t('k_jv') : '')],
      ['k_owners', owners + '<br><a href="ownership.html?id=' + encodeURIComponent(fac.id) + '">' + t('k_owndetail') + ' →</a>'],
      ['k_fin', (det.finance.length
        ? det.finance.length + ' ' + t('own_loans') + ' · $' +
          Math.round(det.finance.reduce(function (s, f) { return s + (f.usd || 0); }, 0)).toLocaleString() + 'm'
        : t('fin_none_short')) +
        '<br><a href="financing.html?id=' + encodeURIComponent(fac.id) + '">' + t('k_findetail') + ' →</a>'],
      ['k_other', ppFact()],
      LAND ? ['k_land', landFact()] : null,
      SUB ? ['k_substation', subText()] : null,
      SUB && (SUB.ruptl.length || SUB.ruptlNoInfo) ? ['k_ruptl', ruptlText()] : null,
      ['k_aka', det.aliases.length ? esc(det.aliases.slice(0, 6).join(' · ')) + (det.aliases.length > 6 ? ' …' : '') : '—']
    ];
    /* label over value, two to a row; the long list of other names takes a whole row */
    document.getElementById('facFacts').innerHTML = facts.filter(Boolean).map(function (f) {
      return '<div class="fact' + (f[0] === 'k_aka' ? ' wide' : '') + '"><dt>' + t(f[0]) + '</dt><dd>' + f[1] + '</dd></div>';
    }).join('');

    /* units, grouped by plant; live units first */
    var units = det.units.slice().sort(function (a, b) {
      return (bucket(a.status) === 'off') - (bucket(b.status) === 'off');
    });
    var LIMIT = 12, shown = showAllUnits ? units : units.slice(0, LIMIT), lastPlant = null;
    document.getElementById('unitBody').innerHTML = shown.map(function (u) {
      var head = u.plant !== lastPlant ? '<tr class="grp"><td colspan="6">' + esc(u.plant) + '</td></tr>' : '';
      lastPlant = u.plant;
      return head + '<tr' + (bucket(u.status) === 'off' ? ' class="off"' : '') + '>' +
        '<td>' + esc(u.phase || '—') + (u.fuel ? ' <span class="mut">· ' + esc(u.fuel) + '</span>' : '') + '</td>' +
        '<td style="text-align:right;font-weight:600">' + Math.round(u.mw).toLocaleString() + '</td>' +
        '<td>' + pill(u.status) + '</td>' +
        '<td style="text-align:right">' + (u.start || '—') + '</td>' +
        '<td>' + esc(u.owner || '—') + '</td>' +
        '<td>' + esc(u.project || '—') + '</td></tr>';
    }).join('');
    var more = document.getElementById('unitMore');
    more.style.display = units.length > LIMIT ? '' : 'none';
    more.textContent = showAllUnits ? t('show_less') : t('show_all') + ' (' + units.length + ')';

    /* other (non-coal) power plants, each with its source */
    document.getElementById('ppCard').style.display = PP.length ? '' : 'none';
    var nMod = PP.filter(function (p) { return p.modeled; }).length;
    document.getElementById('ppBody').innerHTML = PP.map(function (p) {
      var unit = /^solar/.test(p.tech) && p.tech !== 'solar_wind' ? ' MWp' : ' MW';
      var cap = p.mw ? Number(p.mw).toLocaleString() + unit + (p.mwh ? ' · ' + esc(p.mwh) + ' MWh' : '') : '—';
      return '<tr><td>' + esc(p.project) + (p.modeled && nMod < PP.length ? ' *' : '') +
        (p.note ? '<br><span class="mut">' + esc(p.note) + '</span>' : '') + '</td>' +
        '<td>' + t('pp_' + p.tech) + '</td><td style="text-align:right;white-space:nowrap">' + cap + '</td>' +
        '<td>' + t('pp_st_' + p.status) + '</td><td style="text-align:right">' + esc(p.year || '—') + '</td>' +
        '<td><a href="' + esc(p.source_url) + '" target="_blank" rel="noopener">' + esc(p.source_name) + '</a></td></tr>';
    }).join('');
    document.getElementById('ppNote').textContent =
      t(!nMod ? 'pp_note_none' : nMod === PP.length ? 'pp_note_all' : 'pp_note_some');

    /* linked industrial projects */
    document.getElementById('projCard').style.display = det.projects.length ? '' : 'none';
    document.getElementById('projBody').innerHTML = det.projects.map(function (p) {
      return '<tr><td>' + esc(p.name) + (p.phase ? ' <span class="mut">· ' + esc(p.phase) + '</span>' : '') + '</td>' +
        '<td>' + esc(p.product || '—') + '</td><td style="text-align:right">' + esc(p.capacity || '—') + '</td>' +
        '<td>' + esc(p.status || '—') + '</td><td style="text-align:right">' + esc(p.start || '—') + '</td></tr>';
    }).join('');

    /* sources */
    document.getElementById('facSources').innerHTML = t('fac_srcs') + ' ' + fac.ew.length + ' Earthwise ' + t('records') +
      (det.sources.length ? ' · GEM Wiki: ' + det.sources.map(function (u, i) {
        return '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + (i + 1) + '</a>';
      }).join(', ') : '') +
      (SUB ? ' · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' : '');
  }
  /* nearest PLN substation and PLN's own plan for the site (scripts/build_substations.py) */
  var SUB = window.SUBSTATIONS && window.SUBSTATIONS.sites[fac.id];
  function subText() {
    var where = SUB.km < 1 ? t('sub_onsite')
      : t(SUB.sea ? 'sub_sea' : 'sub_km').replace('{km}', SUB.km < 10 ? SUB.km.toFixed(1) : Math.round(SUB.km));
    var rate = window.SUBSTATIONS.costPerKm;
    return esc(SUB.name || '—') + ' <span class="mut">· ' + SUB.kv + ' kV</span><br>' + where +
      (SUB.costM != null && SUB.km >= 1 ? '<br><span class="mut">' + t('sub_cost')
        .replace('{c}', SUB.costM < 10 ? SUB.costM.toFixed(1) : Math.round(SUB.costM)).replace('{r}', rate) + ' ' + t('sub_caveat') + '</span>' : '');
  }
  function ruptlText() {
    if (!SUB.ruptl.length) return '<span class="mut">' + t('ruptl_noinfo') + '</span>';
    /* a named substation reads in any language; otherwise the plan's short English summary */
    return SUB.ruptl.map(function (r) {
      if (!r.substation) return esc(r.plan || '—');
      return esc(r.substation) + ' <span class="mut">' + [r.voltage_kv && !/kV/.test(r.substation) ? r.voltage_kv + ' kV' : '',
        r.line_km ? t('ruptl_km').replace('{km}', r.line_km) : '', r.cod_year ? 'COD ' + r.cod_year : ''].filter(Boolean).join(' · ') + '</span>';
    }).join('<br>');
  }

  /* locator map: the site and its neighbours, with an inset of Indonesia for context */
  function drawLocator() {
    var W = 360, H = 210, el = document.getElementById('locMap');
    var svg = d3.select(el).append('svg').attr('viewBox', '0 0 ' + W + ' ' + H).attr('width', '100%').style('display', 'block');
    d3.json(window.BASEMAP_URL).then(function (topo) {
      var land = topojson.feature(topo, topo.objects.idn);
      var dLat = 2.0, dLng = dLat * W / H;
      var view = { type: 'MultiPoint', coordinates: [[fac.lng - dLng, fac.lat - dLat], [fac.lng + dLng, fac.lat + dLat]] };
      var proj = d3.geoMercator().fitSize([W, H], view), path = d3.geoPath(proj);
      svg.append('g').selectAll('path').data(land.features).join('path')
        .attr('d', path).attr('fill', '#dfe7ea').attr('stroke', '#fff').attr('stroke-width', 0.8);

      var near = window.FAC.filter(function (f) {
        return f.id !== fac.id && Math.abs(f.lat - fac.lat) < dLat && Math.abs(f.lng - fac.lng) < dLng;
      });
      svg.append('g').selectAll('a').data(near).join('a')
        .attr('href', function (f) { return 'facility.html?id=' + encodeURIComponent(f.id); })
        .append('circle')
        .attr('cx', function (f) { return proj([f.lng, f.lat])[0]; })
        .attr('cy', function (f) { return proj([f.lng, f.lat])[1]; })
        .attr('r', 3.5).attr('fill', '#8a9197').attr('stroke', '#fff').attr('stroke-width', 1)
        .append('title').text(function (f) { return f.name; });

      var p = proj([fac.lng, fac.lat]), col = window.sectorColor(fac.sector);
      /* nearest PLN substation, when it falls inside the view */
      if (SUB && SUB.km >= 1 && Math.abs(SUB.lat - fac.lat) < dLat && Math.abs(SUB.lng - fac.lng) < dLng) {
        var q = proj([SUB.lng, SUB.lat]);
        svg.append('line').attr('x1', p[0]).attr('y1', p[1]).attr('x2', q[0]).attr('y2', q[1])
          .attr('stroke', '#2a78d6').attr('stroke-width', 1.5).attr('stroke-dasharray', '4 3');
        svg.append('rect').attr('x', q[0] - 4.5).attr('y', q[1] - 4.5).attr('width', 9).attr('height', 9)
          .attr('fill', '#2a78d6').attr('stroke', '#fff').attr('stroke-width', 1.5)
          .append('title').text((SUB.name || '') + ' · ' + SUB.kv + ' kV');
      }
      if (fac.loc !== 'exact') {
        svg.append('circle').attr('cx', p[0]).attr('cy', p[1]).attr('r', 20)
          .attr('fill', 'none').attr('stroke', col).attr('stroke-dasharray', '3 3').attr('opacity', 0.7);
      }
      svg.append('circle').attr('cx', p[0]).attr('cy', p[1]).attr('r', 13).attr('fill', col).attr('opacity', 0.18);
      svg.append('circle').attr('cx', p[0]).attr('cy', p[1]).attr('r', 6.5)
        .attr('fill', col).attr('stroke', '#fff').attr('stroke-width', 2)
        .append('title').text(fac.name);

      /* inset: all of Indonesia, with the zoomed area outlined */
      var iw = 96, ih = 40, ix = W - iw - 6, iy = H - ih - 6;
      var inset = svg.append('g').attr('transform', 'translate(' + ix + ',' + iy + ')');
      inset.append('rect').attr('width', iw).attr('height', ih).attr('rx', 3)
        .attr('fill', '#fff').attr('stroke', 'var(--line)').attr('opacity', 0.95);
      var iproj = d3.geoMercator().fitExtent([[3, 3], [iw - 3, ih - 3]], land);
      inset.append('path').attr('d', d3.geoPath(iproj)(land)).attr('fill', '#c3ccd1');
      var a = iproj([fac.lng - dLng, fac.lat + dLat]), b = iproj([fac.lng + dLng, fac.lat - dLat]);
      inset.append('rect').attr('x', a[0]).attr('y', a[1])
        .attr('width', Math.max(3, b[0] - a[0])).attr('height', Math.max(3, b[1] - a[1]))
        .attr('fill', 'none').attr('stroke', col).attr('stroke-width', 1.2);
    }).catch(function () {
      el.innerHTML = '<div class="sub" style="padding:40px 10px;text-align:center">Map unavailable offline.</div>';
    });
  }
  drawLocator();

  document.getElementById('unitMore').addEventListener('click', function () {
    showAllUnits = !showAllUnits; renderProfile();
  });

  /* capacity by start year, stacked by status (live units only) */
  var tlChart;
  function buildTimeline() {
    if (!det) return;
    var live = det.units.filter(function (u) { return bucket(u.status) !== 'off'; });
    var years = live.map(function (u) { return u.start; }).filter(Boolean);
    if (!years.length) {  /* no start years recorded: a line instead of an empty chart */
      document.getElementById('tlBox').style.display = 'none';
      document.getElementById('tlNone').style.display = '';
      document.getElementById('tlNone').textContent = t('tl_none');
      return;
    }
    var lo = Math.min.apply(null, years), hi = Math.max.apply(null, years), labels = [];
    for (var y = lo; y <= hi; y++) labels.push(String(y));
    var unknown = live.some(function (u) { return !u.start; });
    if (unknown) labels.push('?');
    function series(b) {
      var out = labels.map(function () { return 0; });
      live.forEach(function (u) {
        if (bucket(u.status) !== b) return;
        out[u.start ? u.start - lo : labels.length - 1] += u.mw;
      });
      return out;
    }
    var spec = [['op', 'pop_op', '#2a78d6'], ['con', 'pop_con', '#86b6ef'], ['plan', 'pop_plan', '#c3ccd1']];
    tlChart = new Chart(document.getElementById('tlChart'), {
      type: 'bar',
      data: { labels: labels, datasets: spec.map(function (s) {
        return { label: t(s[1]), key: s[1], data: series(s[0]), backgroundColor: s[2], borderRadius: 3, borderColor: '#fff', borderWidth: 1 };
      }).filter(function (d) { return d.data.some(Boolean); }) },
      options: { responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } },
          tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + Math.round(c.raw).toLocaleString() + ' MW'; } } } },
        scales: { x: { stacked: true, grid: { display: false }, ticks: { font: { size: 10 } } },
          y: { stacked: true, ticks: { font: { size: 11 }, callback: function (v) { return v.toLocaleString(); } },
            title: { display: true, text: 'MW' } } } }
    });
  }

  /* Pathway colours: neutral grey for the coal baseline, then aqua / blue / orange from the
     validated chart palette (on-site renewables, grid, hybrid). */
  var PATH_COLOR = { bau: '#5b6670', solar: '#1baf7a', grid: '#2a78d6', hybrid: '#eb6834' };

  var COST_KEYS = ['cost_pv', 'cost_batt', 'cost_conn', 'cost_bulk', 'cost_om'];
  var mixChart, costChart;

  /* GARUDA 2035 results (window.GARUDA, scripts/build_results.py). For a site that is a model
     node, each pathway starts from its no-CO2-cap run (BAU = base, on-site = captive, grid = grid,
     hybrid = gridcaptive) and the sliders move that cost to first order: coal burned x coal price,
     grid imports x tariff. The coal slider follows the runs at each coal price. The capex slider
     scales solar + battery investment with the build held fixed, unless a pathway has runs at other
     capex levels (path.capex, solved at the baseline coal price), which it then follows.
     Other sites keep the illustrative parametric model below. */
  var G = window.GARUDA, site = G && G.sites[fac.id];
  var RUN = { bau: 'base', solar: 'captive', grid: 'grid', hybrid: 'gridcaptive' };
  var wired = !!(site && site.path && Object.keys(RUN).every(function (k) { return site.path[RUN[k]]; }));
  var prices = wired ? G.islands[site.island].prices : null;
  /* the clean pathways under the 35% park-CO2 cut (path.cap: the same runs with the island's park
     CO2 capped at 65% of business as usual and electric boilers allowed); BAU stays uncapped */
  var capAvail = wired && ['captive', 'grid', 'gridcaptive'].every(function (k) { return site.path[k].cap; });
  /* GARUDA prices captive coal per MMBtu; the slider is per tonne at 4,200 kcal/kg (GAR). */
  var MMBTU_PER_T = 16.67, BASELINE_T = 70;
  function setRange(id, min, max, step, v) {
    var el = document.getElementById(id);
    el.min = min; el.max = max; el.step = step; el.value = v;
  }
  if (wired) {
    setRange('slCoal', 30, 130, 1, Math.round(prices.coal * MMBTU_PER_T));
    /* the tariff range is the runs': $45, $59 and $71/MWh */
    setRange('slTariff', 45, 71, 1, prices.tariff);
    setRange('slSolar', 0.4, 1.6, 0.05, 1);
  }

  /* ---- sensitivity state ---- */
  var state = { cp: Number(document.getElementById('slCoal').value), gt: Number(document.getElementById('slTariff').value),
    sx: Number(document.getElementById('slSolar').value), cap: false };

  /* A pathway at coal price cp ($/t): linear between GARUDA runs at different coal prices (the
     anchors), and from the nearest anchor to first order outside them. Returns the run figures and
     the coal price ($/t) they were solved at. */
  var FIELDS = ['cost', 'mwh', 'co2', 'coal', 'coalHeat', 'imp', 're', 'carbon', 'solarMW', 'batMW', 'firmMW', 'served', 'g'];

  /* One coal-price run at grid tariff gt ($/MWh): linear between the same run at the tariffs
     GARUDA solved (anchor.tariffs, for the pathways that import), held at the nearest one outside
     them. g is the tariff the figures were solved at. */
  function lerp(p0, p1, f) {
    var r = { mix: {} }, m0 = p0.mix || {}, m1 = p1.mix || {};
    FIELDS.forEach(function (k) { r[k] = (p0[k] || 0) + f * ((p1[k] || 0) - (p0[k] || 0)); });
    Object.keys(m0).concat(Object.keys(m1)).forEach(function (k) {
      r.mix[k] = (m0[k] || 0) + f * ((m1[k] || 0) - (m0[k] || 0));
    });
    return r;
  }
  function atTariff(a, gt) {
    var base = Object.assign({}, a, { g: a.g || prices.tariff });
    if (!a.tariffs || !a.tariffs.length) return base;
    var pts = a.tariffs.concat([base]).sort(function (u, v) { return u.g - v.g; });
    var x = Math.min(pts[pts.length - 1].g, Math.max(pts[0].g, gt)), i = 0;
    while (i < pts.length - 2 && x > pts[i + 1].g) i++;
    return Object.assign(lerp(pts[i], pts[i + 1], (x - pts[i].g) / (pts[i + 1].g - pts[i].g)), { t: a.t });
  }

  function atCoal(p, cp, gt) {
    var a = (p.anchors || []).map(function (x) { return atTariff(x, gt); });
    if (a.length < 2) return { r: a[0] || p, t: prices.coal * MMBTU_PER_T };
    if (cp <= a[0].t) return { r: a[0], t: a[0].t };
    if (cp >= a[a.length - 1].t) return { r: a[a.length - 1], t: a[a.length - 1].t };
    for (var i = 0; cp > a[i + 1].t; i++) {}
    return { r: lerp(a[i], a[i + 1], (cp - a[i].t) / (a[i + 1].t - a[i].t)), t: cp };
  }

  /* cost not moved by a slider: what's left of a run's cost after coal, the carbon cost on it, grid
     power (at the tariff the run was solved at) and new build */
  function restOf(r, t) {
    return r.cost - r.coal * t / MMBTU_PER_T - r.imp * (r.g || prices.tariff) - r.re - (r.carbon || 0);
  }

  /* A pathway at coal price cp and capex multiplier sx: the coal-price point plus the change GARUDA
     makes between 100% capex and sx at the baseline coal price. */
  var CAPEX_FIELDS = FIELDS.filter(function (k) { return k !== 'cost'; });
  function atPoint(p, cp, sx, gt) {
    var at = atCoal(p, cp, gt), rest = restOf(at.r, at.t);
    if (!p.capex || !p.capex.length) return { r: at.r, t: at.t, rest: rest, reScale: sx };
    var b = p.anchors.reduce(function (x, y) {
      return Math.abs(y.t - BASELINE_T) < Math.abs(x.t - BASELINE_T) ? y : x;
    });
    var pts = p.capex.concat([Object.assign({}, b, { x: 1 })]).sort(function (u, v) { return u.x - v.x; });
    var lo = pts[0], hi = pts[pts.length - 1], x = Math.min(hi.x, Math.max(lo.x, sx)), i = 0;
    while (i < pts.length - 2 && x > pts[i + 1].x) i++;
    var f = (x - pts[i].x) / (pts[i + 1].x - pts[i].x), c = { mix: {} };
    FIELDS.forEach(function (k) { c[k] = pts[i][k] + f * (pts[i + 1][k] - pts[i][k]); });
    var r = { cost: at.r.cost, mix: {} }, mixTotal = 0;
    CAPEX_FIELDS.forEach(function (k) { r[k] = Math.max(0, at.r[k] + c[k] - b[k]); });
    r.coalHeat = Math.min(r.coalHeat, r.coal);
    var m0 = pts[i].mix || {}, m1 = pts[i + 1].mix || {}, mb = b.mix || {}, ma = at.r.mix || {};
    Object.keys(ma).concat(Object.keys(m0), Object.keys(m1), Object.keys(mb)).forEach(function (k) {
      if (k in r.mix) return;
      r.mix[k] = Math.max(0, (ma[k] || 0) + (m0[k] || 0) + f * ((m1[k] || 0) - (m0[k] || 0)) - (mb[k] || 0));
      mixTotal += r.mix[k];
    });
    Object.keys(r.mix).forEach(function (k) { r.mix[k] = mixTotal ? r.mix[k] / mixTotal : 0; });
    return { r: r, t: at.t, rest: rest + restOf(c, b.t) - restOf(b, b.t), reScale: sx / x };
  }

  function garudaPaths(state) {
    var base = atPoint(site.path.base, state.cp, state.sx, state.gt).r, baseInt = base.co2 / base.mwh;
    return ['bau', 'solar', 'grid', 'hybrid'].map(function (k) {
      var src = site.path[RUN[k]];
      var at = atPoint(state.cap && k !== 'bau' ? src.cap : src, state.cp, state.sx, state.gt), p = at.r;
      /* cost parts, US$/yr: coal burned for process heat and electricity together with the carbon
         cost on it, grid purchases, new solar + storage investment, and the rest (O&M, existing plant,
         start-ups), which the sliders leave unchanged */
      var parts = { coal: p.coal * state.cp / MMBTU_PER_T + (p.carbon || 0),
        grid: p.imp * state.gt, re: p.re * at.reScale, other: at.rest };
      var cost = parts.coal + parts.grid + parts.re + parts.other;
      return { key: k, name: t('path_' + k), short: t(k === 'bau' || k === 'grid' ? 'path_' + k + '_s' : 'path_' + k),
        val: cost / p.mwh, em: Math.round((1 - p.co2 / p.mwh / baseInt) * 100), color: PATH_COLOR[k],
        parts: parts, mwh: p.mwh, mix: p.mix || {}, solarMW: p.solarMW, batMW: p.batMW, firmMW: p.firmMW };
    });
  }

  /* Pathway levelized cost of electricity ($/MWh) given coal price (cp, $/t),
     grid tariff (gt, $/MWh) and solar+storage capex multiplier (sx). */
  function lcoe(state) {
    if (wired) return garudaPaths(state);
    var bau   = 30 + 0.55 * state.cp;          /* coal fuel scales with price */
    var solar = (78 * state.sx) + 6;           /* capex-driven, coal-price insensitive */
    var grid  = 18 + 0.85 * state.gt;          /* tariff + transmission charge */
    var hybrid = 0.45 * solar + 0.40 * grid + 0.15 * bau;
    return [
      { key:'bau',    name: t('path_bau'),    short: t('path_bau_s'),  val: bau,    em: 0,  color: PATH_COLOR.bau },
      { key:'solar',  name: t('path_solar'),  short: t('path_solar'),  val: solar,  em: 45, color: PATH_COLOR.solar },
      { key:'grid',   name: t('path_grid'),   short: t('path_grid_s'), val: grid,   em: 55, color: PATH_COLOR.grid },
      { key:'hybrid', name: t('path_hybrid'), short: t('path_hybrid'), val: hybrid, em: 68, color: PATH_COLOR.hybrid }
    ];
  }

  /* what GARUDA built for an on-site pathway at this coal price */
  function buildText(r) {
    var re = Math.round(r.solarMW + r.firmMW), b = Math.round(r.batMW);
    if (!re && !b) return t('path_build_none');
    return t('path_build').replace('{r}', re.toLocaleString()) + (b ? t('path_build_stor').replace('{b}', b.toLocaleString()) : '');
  }

  function emText(em) { return (em > 0 ? '−' + em : em < 0 ? '+' + (-em) : '±0') + '% CO₂'; }
  function money(v) { return '$' + v.toFixed(wired ? 1 : 0); }

  /* A pathway beats business as usual only by more than TIE of its cost: between the coal-price
     runs the figures are interpolated, and smaller gaps are within that error (at $31/t a straight
     line from the $30 run, where nothing is built, to the $70 run gives cents of saving). */
  var TIE = 0.01;
  function bestAlt(rows) { return rows.slice(1).reduce(function (a, b) { return b.val < a.val ? b : a; }); }
  function beatsCoal(rows) { var alt = bestAlt(rows); return alt.val < rows[0].val * (1 - TIE) ? alt : null; }
  /* the pathway to mark cheapest: one that beats BAU by more than TIE, else BAU when it is lowest,
     else none (a tie) */
  function cheapestOf(rows) {
    var alt = beatsCoal(rows);
    if (alt) return alt;
    return bestAlt(rows).val >= rows[0].val ? rows[0] : null;
  }

  /* first coal price above the current one at which some pathway undercuts BAU (wired sites) */
  function coalCrossover() {
    for (var x = state.cp + 1; x <= 300; x++) {
      var alt = beatsCoal(lcoe({ cp: x, gt: state.gt, sx: state.sx, cap: state.cap }));
      if (alt) return { x: x, path: alt };
    }
    return null;
  }

  /* share of park electricity from one source; 're' is solar, wind and geothermal together */
  var RE = ['solar', 'wind', 'geo', 'hydro'];
  function share(mix, key) {
    return key === 're' ? RE.reduce(function (sum, k) { return sum + (mix[k] || 0); }, 0) : mix[key] || 0;
  }

  /* GARUDA often gives several pathways the same result: grid connection buys no grid power at the
     tariff and so matches business as usual, hybrid buys almost none and matches on-site renewables,
     and at low coal prices nothing is built at all. Pathways whose cost is within TIE of each other
     and whose CO2 cut is within CO2_SAME points are shown as one outcome: one row, one bar per chart.
     Rows keep the pathways' order (business as usual first) so they don't jump while dragging. */
  var CO2_SAME = 5;
  function outcomes(rows) {
    var groups = [];
    rows.slice().sort(function (a, b) { return a.val - b.val; }).forEach(function (r) {
      var g = groups.filter(function (g) { return r.val <= g.min * (1 + TIE) && Math.abs(r.em - g.members[0].em) <= CO2_SAME; })[0];
      if (g) g.members.push(r); else groups.push({ min: r.val, members: [r] });
    });
    groups.forEach(function (g) {
      var keys = g.members.map(function (m) { return m.key; }), vals = g.members.map(function (m) { return m.val; }),
        ems = g.members.map(function (m) { return m.em; });
      g.has = function (k) { return keys.indexOf(k) >= 0; };
      g.rep = g.has('bau') ? g.members.filter(function (m) { return m.key === 'bau'; })[0] : g.members[0];
      g.max = Math.max.apply(null, vals);
      g.emLo = Math.min.apply(null, ems); g.emHi = Math.max.apply(null, ems);
      g.order = Math.min.apply(null, g.members.map(function (m) { return rows.indexOf(m); }));
      g.members.sort(function (a, b) { return rows.indexOf(a) - rows.indexOf(b); });
      /* on-site renewables never buys grid power, so a group with it is "add renewables"; hybrid on
         its own is "add renewables and buy grid power" once it takes 1% or more from the grid */
      var hyb = g.members.filter(function (m) { return m.key === 'hybrid'; })[0];
      g.kind = g.has('bau') ? 'coal'
        : keys.every(function (k) { return k === 'grid'; }) ? 'grid'
          : g.has('solar') || !hyb || share(hyb.mix, 'grid') < 0.01 ? 're' : 'regrid';
      /* where the inputs include plants already at the site (renewables in business as usual),
         the coal outcome is named for its pathway rather than for coal */
      g.title = t(g.kind === 'coal' && PP.some(function (p) { return p.modeled; }) ? 'path_bau' : 'out_' + g.kind);
      /* colour by what happens, not by whichever pathway is cheapest within the outcome */
      g.color = { coal: PATH_COLOR.bau, re: PATH_COLOR.solar, grid: PATH_COLOR.grid, regrid: PATH_COLOR.hybrid }[g.kind];
      g.names = g.members.map(function (m) { return m.name; }).join(', ');
    });
    /* two outcomes of the same kind (under the cut, say) are told apart by their pathways */
    groups.forEach(function (g) {
      if (groups.some(function (h) { return h !== g && h.kind === g.kind; })) { g.title = g.names; g.named = true; }
    });
    return groups.sort(function (a, b) { return a.order - b.order; });
  }

  function emRange(g) {
    if (g.emLo === g.emHi) return emText(g.emLo);
    return g.emLo > 0 ? '−' + g.emLo + '–' + g.emHi + '% CO₂' : emText(g.emLo).replace(' CO₂', '') + ' to ' + emText(g.emHi);
  }
  /* how far an outcome's cost has moved from the page's default settings */
  function deltaText(d) {
    var v = Math.abs(d) < 0.05 ? '±$0.0' : (d > 0 ? '+' : '−') + '$' + Math.abs(d).toFixed(1);
    return '<b style="color:' + (d > 0.05 ? '#c75c45' : d < -0.05 ? '#1b8f66' : 'inherit') + '">' + v + '/MWh</b> ' + t('vs_default');
  }
  function moneyRange(g) {
    var lo = money(g.min), hi = money(g.max);
    return (lo === hi ? lo : lo + '–' + hi.slice(1)) + '/MWh';
  }

  /* the sentence above the outcomes: how many different results the pathways come to, which is
     cheapest against staying on coal, why pathways coincide, and where clean options pull ahead */
  /* why pathways share an outcome row (the rows themselves show which is cheapest and by how much) */
  function summary(groups, rows) {
    var coal = groups.filter(function (g) { return g.has('bau'); })[0], s = [];
    if (groups.length === 1) s.push(t('sum_one'));
    else if (coal.has('grid')) s.push(t('sum_gridcoal').replace('{grid}', t('path_grid_s')));
    var re = groups.filter(function (g) { return g.has('solar') && g.has('hybrid'); })[0];
    var hy = rows.filter(function (r) { return r.key === 'hybrid'; })[0];
    if (re && re !== coal && share(hy.mix, 'grid') < 0.02) s.push(t('sum_hyb').replace('{h}', t('path_hybrid')).replace('{s}', t('path_solar')));
    if (!beatsCoal(rows)) {
      var cx = coalCrossover();
      if (tieAlt(rows)) s.push(t('sum_tie') + (cx ? t('lede_sp') + t('sum_tie_x').replace('{x}', cx.x) : ''));
      else if (cx) s.push(t('sum_x').replace('{x}', cx.x));
    }
    return s.join(t('lede_sp'));
  }

  /* the plain-language summary under the title: what the site is, how far it is from PLN's grid,
     and what GARUDA finds at the baseline coal price and tariff, without a cap and under the 35% cut.
     It stays fixed while the sliders move; the pathway section below follows them. */
  function power(mw) {
    return mw >= 1000 ? (mw / 1000).toFixed(1) + ' GW' : Math.round(mw).toLocaleString() + ' MW';
  }
  function pctText(x) { return x < 1 ? x.toFixed(1) : Math.round(x); }
  /* the clean outcome that costs less than business as usual by no more than TIE, if there is one */
  function tieAlt(rows) {
    var alt = bestAlt(rows);
    if (beatsCoal(rows) || alt.val >= rows[0].val) return null;
    var g = outcomes(rows).filter(function (x) { return x.has(alt.key); })[0];
    return g.has('bau') ? null : g;
  }
  /* a note after an outcome named in the summary whose solar needs more than the open land nearby */
  function landLede(g) {
    var m = g && g.kind !== 'coal' && g.kind !== 'grid' && g.members.filter(function (x) { return x.key === 'solar' || x.key === 'hybrid'; })[0];
    var n = m ? landTimes(m.solarMW) : 0;
    return n ? t('lede_sp') + timesText(n, 'lede_land').replace('{o}', g.title) : '';
  }
  function lede() {
    var el = document.getElementById('facLede');
    if (!wired) { el.style.display = 'none'; return; }
    var cp = Math.round(prices.coal * MMBTU_PER_T), gt = prices.tariff;
    /* sites still being built (no coal running yet) say what is under construction or planned */
    var key = fac.op ? 'lede_site' : fac.con ? 'lede_site_con' : 'lede_site_plan';
    var s = t(key).replace('{name}', esc(fac.short)).replace('{sector}', esc(window.sectorName(fac.sector)))
      .replace('{prov}', esc(fac.prov)).replace('{op}', power(fac.op)).replace('{con}', power(fac.con))
      .replace('{plan}', power(fac.plan)) + (fac.op && fac.con ? t('lede_con').replace('{con}', power(fac.con)) : '') + t('lede_dot');
    if (SUB) {
      s += t('lede_sp') + (SUB.km < 1 ? t('lede_sub_onsite') : t(SUB.sea ? 'lede_sub_sea' : 'lede_sub_km')
        .replace('{km}', SUB.km < 10 ? SUB.km.toFixed(1) : Math.round(SUB.km))).replace('{kv}', SUB.kv);
    }
    var at = { cp: cp, gt: gt, sx: 1, cap: false }, rows = lcoe(at), bau = rows[0];
    var alt = beatsCoal(rows);
    s += t('lede_sp') + t('lede_at').replace('{p}', cp).replace('{g}', gt);
    if (alt) {
      var g = outcomes(rows).filter(function (x) { return x.has(alt.key); })[0];
      s += t('lede_win').replace('{o}', g.title).replace('{pct}', pctText((1 - alt.val / bau.val) * 100)).replace('{em}', Math.max(0, alt.em));
    } else {
      var x = null;
      for (var c = cp + 1; c <= 300 && !x; c++) if (beatsCoal(lcoe({ cp: c, gt: gt, sx: 1, cap: false }))) x = c;
      /* a pathway cheaper by less than TIE is a tie, not a win for business as usual */
      var tie = tieAlt(rows);
      if (tie) s += t('lede_tie').replace('{o}', tie.title) + (x ? t('lede_tie_x').replace('{x}', x) : '') + t('lede_dot');
      else s += x ? t('lede_coal_until').replace('{x}', x) : t('lede_coal');
    }
    s += landLede(alt ? outcomes(rows).filter(function (x) { return x.has(alt.key); })[0] : tieAlt(rows));
    if (capAvail) {
      var cut = lcoe({ cp: cp, gt: gt, sx: 1, cap: true }), best = bestAlt(cut), d = best.val - cut[0].val;
      var gc = outcomes(cut).filter(function (x) { return x.has(best.key); })[0];
      s += t('lede_sp') + (d > 0 ? t('lede_cut_more') : t('lede_cut_less')).replace('{d}', Math.abs(d).toFixed(1))
        .replace('{pct}', pctText(Math.abs(d) / cut[0].val * 100)).replace('{o}', gc.title) + landLede(gc);
    }
    el.innerHTML = s;
    el.style.display = '';
  }

  /* one line under the cost chart: what drives the cheapest outcome's cost against staying on coal */
  function costTake(groups, cheapest) {
    var el = document.getElementById('costTake'), coal = groups.filter(function (g) { return g.has('bau'); })[0];
    var b = coal.rep, per = function (r, k) { return r.parts[k] / r.mwh; };
    var share = Math.round(per(b, 'coal') / b.val * 100);
    var s = t('take_coal').replace('{v}', b.val.toFixed(1)).replace('{p}', share);
    var other = groups.filter(function (g) { return g !== coal; }).sort(function (a, c) { return a.min - c.min; })[0];
    if (other) {
      var r = other.rep, dc = per(b, 'coal') - per(r, 'coal'), dr = per(r, 're') - per(b, 're'), dg = per(r, 'grid') - per(b, 'grid');
      s += t('lede_sp') + t('take_alt').replace('{o}', other.title).replace('{dc}', dc.toFixed(1)).replace('{dr}', dr.toFixed(1)) +
        (dg >= 0.5 ? t('take_grid').replace('{dg}', dg.toFixed(1)) : '') + t('lede_dot');
    } else {
      s += t('lede_sp') + t('take_one');
    }
    el.innerHTML = s;
    el.style.display = '';
  }

  /* land for solar: the open land, what it could supply, and what the on-site pathway builds at these settings */
  function landCard(rows) {
    document.getElementById('landCard').style.display = LAND ? '' : 'none';
    if (!LAND) return;
    var r = rows.filter(function (x) { return x.key === 'solar'; })[0], s = landShare(), over = landTimes(r.solarMW);
    var tiles = [
      [LAND.open.toFixed(LAND.open < 100 ? 1 : 0) + ' km²', t('land_open') + (LAND.room >= 10 ? ' · ' + t('land_room').replace('{v}', roomText()) : '')],
      s == null ? null : [s >= 1 ? '100%+' : Math.round(s * 100) + '%', t('land_share')],
      LAND.cf ? [power(r.solarMW), t(state.cap ? 'land_build_cap' : 'land_build'), over] : null
    ].filter(Boolean);
    document.getElementById('landStats').innerHTML = tiles.map(function (x) {
      return '<div class="stat"><b' + (x[2] ? ' style="color:#c75c45"' : '') + '>' + x[0] + '</b><small>' + x[1] + '</small></div>';
    }).join('');
    document.getElementById('landTake').innerHTML = over ? timesText(over, 'land_take_over')
      : !LAND.cf ? t('land_take_nosolar') : r.solarMW >= 1 ? t('land_take_fits') : t('land_take_nobuild');
  }

  /* the slider settings the page opens at; moving any of them shows each outcome's change from these */
  var DEFAULTS = wired ? { cp: Math.round(prices.coal * MMBTU_PER_T), gt: prices.tariff, sx: 1 } : null;
  function moved() { return wired && (state.cp !== DEFAULTS.cp || state.gt !== DEFAULTS.gt || state.sx !== DEFAULTS.sx); }

  /* sensitivity chart (GARUDA sites): each pathway's cost against staying on coal (y = 0) across the
     coal-price range, at the current tariff, capex and CO2 setting, with the chosen coal price marked.
     Plotting the difference keeps gaps of a few dollars visible; costs themselves span $30-130/MWh. */
  var CP_PTS = [];
  for (var cpx = 30; cpx <= 130; cpx += 5) CP_PTS.push(cpx);
  var SENS_KEYS = ['bau', 'solar', 'grid', 'hybrid'];
  function sensData() {
    var out = { bau: [], solar: [], grid: [], hybrid: [] };
    CP_PTS.forEach(function (x) {
      var rows = lcoe({ cp: x, gt: state.gt, sx: state.sx, cap: state.cap });
      rows.forEach(function (r) { out[r.key].push({ x: x, y: Number((r.val - rows[0].val).toFixed(2)) }); });
    });
    return out;
  }
  var cpMarker = { id: 'cpMarker', afterDatasetsDraw: function (c) {
    var a = c.chartArea, x = c.scales.x.getPixelForValue(state.cp), g = c.ctx, right = x > a.right - 60;
    g.save(); g.strokeStyle = '#202b33'; g.lineWidth = 1; g.setLineDash([4, 4]);
    g.beginPath(); g.moveTo(x, a.top); g.lineTo(x, a.bottom); g.stroke();
    g.setLineDash([]); g.fillStyle = '#202b33'; g.font = '600 11px Inter, sans-serif'; g.textAlign = right ? 'right' : 'left';
    g.fillText('$' + state.cp + '/t', x + (right ? -5 : 5), a.top + 12); g.restore();
  } };
  function sensUpdate() {
    if (!chart || !wired) return;
    var cv = sensData();
    chart.data.datasets.forEach(function (d) { d.data = cv[d.key]; d.label = t(d.key === 'bau' || d.key === 'grid' ? 'path_' + d.key + '_s' : 'path_' + d.key); });
    chart.options.scales.x.title.text = t('sens_x');
    chart.options.scales.y.title.text = t('sens_y');
    /* the axis fits the current lines, always showing zero and at least +/- $2 */
    var ys = [].concat.apply([], SENS_KEYS.map(function (k) { return cv[k].map(function (p) { return p.y; }); }));
    var lo = Math.min(-2, Math.min.apply(null, ys)), hi = Math.max(2, Math.max.apply(null, ys)), pad = (hi - lo) * 0.1;
    chart.options.scales.y.min = Math.floor(lo - pad); chart.options.scales.y.max = Math.ceil(hi + pad);
    chart.update('none');
  }

  var chart;
  function recompute() {
    var rows = lcoe(state);
    var cheapest = wired ? cheapestOf(rows) : rows.reduce(function (a, b) { return b.val < a.val ? b : a; });
    var max = Math.max.apply(null, rows.map(function (r) { return r.val; }));

    if (wired) {
      var groups = outcomes(rows);
      var def = moved() ? lcoe({ cp: DEFAULTS.cp, gt: DEFAULTS.gt, sx: DEFAULTS.sx, cap: state.cap }) : null;
      document.getElementById('slReset').style.display = def ? '' : 'none';
      document.getElementById('pathlist').innerHTML =
        (function (x) { return x ? '<div class="insight" style="margin:4px 0 12px">' + x + '</div>' : ''; })(summary(groups, rows)) +
        groups.map(function (g) {
          var win = cheapest && g.has(cheapest.key) ? ' win' : '';
          var builds = g.kind !== 'coal' && (g.has('solar') || g.has('hybrid'));
          var r = builds ? g.members.filter(function (m) { return m.key === 'solar' || m.key === 'hybrid'; })[0] : null;
          return '<div class="pth' + win + '">' +
            '<div class="top"><b>' + g.title + (win ? ' <span class="rec">· ' + t('path_cheapest') + '</span>' : '') + '</b>' +
            '<span style="color:#6b6a78">' + moneyRange(g) + ' · ' + emRange(g) + '</span></div>' +
            (g.named && !def ? '' : '<div class="sub" style="font-size:11.5px;margin:-2px 0 4px">' + (g.named ? '' : g.names) +
              (def ? (g.named ? '' : ' · ') + deltaText(g.rep.val - def.filter(function (r) { return r.key === g.rep.key; })[0].val) : '') + '</div>') +
            '<div class="track"><div class="bar" style="width:' + Math.round(g.rep.val / max * 100) + '%;background:' + g.color + '"></div></div>' +
            (r ? '<div class="sub" style="font-size:11.5px;margin-top:3px">' + buildText(r) +
              (landTimes(r.solarMW) ? '<span class="landwarn">' + timesText(landTimes(r.solarMW), 'land_over') + '</span>' : '') + '</div>' : '') +
          '</div>';
        }).join('');
      /* the summary above the outcomes replaces the note under the sliders */
      document.getElementById('insight').style.display = 'none';
      document.getElementById('slCoalNote').innerHTML = t('sl_coal_note');
      document.getElementById('slSolarNote').textContent = t('sl_solar_note').replace('{s}', G.capex.solar)
        .replace('{bp}', G.capex.batPower).replace('{be}', G.capex.batEnergy).replace('{w}', G.capex.wacc);
      var shorts = groups.map(function (g) {
        return g.named ? g.members.map(function (m) { return m.short; }).join(' · ') : g.kind === 'regrid' ? t('out_regrid_s') : g.title;
      });
      sensUpdate();
      if (mixChart) {
        mixChart.data.labels = shorts;
        mixChart.data.datasets.forEach(function (d) { d.data = groups.map(function (g) { return Math.round(share(g.rep.mix, d.key) * 100); }); });
        mixChart.update();
      }
      costTake(groups, cheapest);
      landCard(rows);
      if (costChart) {
        costChart.data.labels = shorts;
        costChart.data.datasets.forEach(function (d) { d.data = groups.map(function (g) { return Number((g.rep.parts[d.key] / g.rep.mwh).toFixed(1)); }); });
        costChart.update();
      }
      return;
    }

    /* pathway bars */
    document.getElementById('pathlist').innerHTML = rows.map(function (r) {
      var win = cheapest && r.key === cheapest.key ? ' win' : '';
      return '<div class="pth' + win + '">' +
        '<div class="top"><b>' + r.name + (win ? ' <span class="rec">· ' + t(wired ? 'path_cheapest' : 'recommended') + '</span>' : '') + '</b>' +
        '<span style="color:#6b6a78">' + money(r.val) + '/MWh · ' + emText(r.em) + '</span></div>' +
        '<div class="track"><div class="bar" style="width:' + Math.round(r.val / max * 100) + '%;background:' + r.color + '"></div></div>' +
      '</div>';
    }).join('');

    /* insight: coal-price crossover vs the cheapest clean option */
    var cleanMin = Math.min(rows[1].val, rows[2].val, rows[3].val);
    var crossover = Math.round((cleanMin - 30) / 0.55);
    var ins = document.getElementById('insight');
    if (state.cp >= crossover) {
      ins.innerHTML = t('ins_now').replace('{p}', state.cp);
    } else {
      ins.innerHTML = t('ins_later').replace('{x}', crossover).replace('{p}', state.cp);
    }

    /* chart */
    if (chart) {
      chart.data.datasets[0].data = rows.map(function (r) { return Number(r.val.toFixed(0)); });
      chart.data.datasets[0].backgroundColor = rows.map(function (r) { return cheapest && r.key === cheapest.key ? r.color : r.color + '59'; });
      chart.update();
    }
  }

  /* ---- sliders ---- */
  function bind(id, key, fmt) {
    var el = document.getElementById(id), out = document.getElementById(id + 'Out');
    function sync() { state[key] = Number(el.value); out.textContent = fmt(el.value); recompute(); }
    el.addEventListener('input', sync);
    out.textContent = fmt(el.value);
  }
  bind('slCoal', 'cp', function (v) { return '$' + v + '/t'; });
  bind('slTariff', 'gt', function (v) { return '$' + v + '/MWh'; });
  bind('slSolar', 'sx', function (v) { return Math.round(v * 100) + '%'; });
  document.getElementById('slReset').addEventListener('click', function () {
    [['slCoal', DEFAULTS.cp], ['slTariff', DEFAULTS.gt], ['slSolar', DEFAULTS.sx]].forEach(function (x) {
      var el = document.getElementById(x[0]); el.value = x[1]; el.dispatchEvent(new Event('input'));
    });
  });

  /* park CO2 switch: no cap / 35% cut */
  if (capAvail) {
    document.getElementById('capBox').style.display = '';
    [['capOff', false], ['capOn', true]].forEach(function (b) {
      document.getElementById(b[0]).addEventListener('click', function () {
        state.cap = b[1];
        ['capOff', 'capOn'].forEach(function (id) {
          var on = (id === 'capOn') === state.cap, el = document.getElementById(id);
          el.classList.toggle('on', on); el.setAttribute('aria-pressed', on);
        });
        sourceNotes();
        recompute();
      });
    });
  }

  /* notes that change with whether this site's pathways come from GARUDA */
  function sourceNotes() {
    /* the illustrative-figures warning shows only where the pathways are not from GARUDA */
    var illus = document.getElementById('facIllus');
    illus.style.display = wired ? 'none' : '';
    illus.textContent = t('fac_illus');
    /* site-specific assumptions the results depend on */
    var CAVEAT = { kipi: 'cav_kipi' }, cav = document.getElementById('facCaveat'), ck = wired && CAVEAT[fac.id];
    cav.style.display = ck ? '' : 'none';
    if (ck) cav.textContent = t(ck);
    /* co-located sites that share a model node show that node's combined result */
    var shared = wired && site.shared ? site.shared.map(function (id) {
      var f = window.FAC.find(function (x) { return x.id === id; });
      return f ? f.short : id;
    }).join(', ') : '';
    document.getElementById('facPathp').textContent = t(wired ? (state.cap ? 'fac_pathp_cap' : 'fac_pathp_res') : 'fac_pathp') +
      (shared ? t('path_shared').replace('{site}', shared) : '');
    document.getElementById('facMix').textContent = t(wired ? 'fac_mix_res' : 'fac_mix');
    document.getElementById('facSens').textContent = t(wired ? 'fac_sens_res' : 'fac_sens');
    document.getElementById('facSensp').textContent = t(wired ? 'fac_sensp_res' : 'fac_sensp');
    document.getElementById('facCost').textContent = t(wired ? 'fac_cost_res' : 'fac_cost');
    document.getElementById('facPayer').textContent = t(wired ? 'fac_payer_res' : 'fac_payer');
    document.getElementById('mixNote').textContent = wired ? t(state.cap ? 'mix_note_cap' : 'mix_note_res')
      : t('mix_note').replace('{c}', res.coal).replace('{e}', res.ei);
  }

  window.onLangChange = function () { /* re-render labels on language switch */
    renderProfile();
    lede();
    if (document.getElementById('tlNone').style.display !== 'none') document.getElementById('tlNone').textContent = t('tl_none');
    sourceNotes();
    if (tlChart) {
      tlChart.data.datasets.forEach(function (d) { d.label = t(d.key); });
      tlChart.update();
    }
    /* GARUDA sites: the chart labels are the outcomes, set by recompute() */
    var shorts = lcoe(state).map(function (r) { return r.short; });
    if (mixChart && wired) {
      mixChart.data.datasets.forEach(function (d) { d.label = t('src_' + d.key); });
    } else if (mixChart) { mixChart.data.labels = [t('mix_coal'), t('mix_other'), t('mix_clean')]; mixChart.update(); }
    if (costChart && wired) {
      costChart.data.datasets.forEach(function (d) { d.label = t('part_' + d.key); });
    } else if (costChart) { costChart.data.labels = COST_KEYS.map(t); costChart.update(); }
    if (chart && !wired) { chart.data.labels = shorts; chart.update(); }
    recompute();
  };

  /* ---- charts (init after libs ready) ---- */
  window.addEventListener('load', function () {
    buildTimeline();
    var rows = lcoe(state), shorts = rows.map(function (r) { return r.short; });
    var legend = { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 }, padding: 8 } };
    if (wired) {
      /* 2035 electricity supply by pathway (shares of park electricity demand) */
      document.getElementById('mixBox').style.height = '220px';
      var SRC = [['coal', PATH_COLOR.bau], ['grid', PATH_COLOR.grid], ['re', PATH_COLOR.solar]];
      mixChart = new Chart(document.getElementById('mixChart'), {
        type: 'bar',
        data: { labels: shorts, datasets: SRC.map(function (s) {
          return { key: s[0], label: t('src_' + s[0]), backgroundColor: s[1], borderColor: '#fff', borderWidth: 1,
            data: rows.map(function (r) { return Math.round(share(r.mix, s[0]) * 100); }) };
        }) },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          plugins: { legend: legend, tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + c.raw + '%'; } } } },
          scales: { x: { stacked: true, max: 100, ticks: { font: { size: 10 }, callback: function (v) { return v + '%'; } } },
            y: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 } } } } }
      });
    } else {
    /* energy mix */
    var other = Math.max(0, 100 - res.coal - res.clean);
    mixChart = new Chart(document.getElementById('mixChart'), {
      type: 'doughnut',
      data: { labels: [t('mix_coal'), t('mix_other'), t('mix_clean')],
        datasets: [{ data: [res.coal, other, res.clean], backgroundColor: [PATH_COLOR.bau, '#b7c1c5', PATH_COLOR.solar], borderWidth: 2, borderColor: '#fff' }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '60%',
        plugins: { legend: { position: 'right', labels: { boxWidth: 10, font: { size: 11 }, padding: 8 } } } }
    });
    }

    /* sensitivity chart. For GARUDA sites the axis is fixed over the sliders' whole range, so the
       bars move against a steady scale while dragging. */
    var yRange = {};
    if (wired) {
      var lo = Infinity, hi = 0;
      [['slCoal', 'cp'], ['slTariff', 'gt'], ['slSolar', 'sx']].reduce(function (sts, s) {
        var el = document.getElementById(s[0]), out = [];
        sts.forEach(function (st) { [el.min, el.max].forEach(function (v) { var n = Object.assign({}, st); n[s[1]] = Number(v); out.push(n); }); });
        return out;
      }, capAvail ? [{ cap: false }, { cap: true }] : [{}]).forEach(function (st) {
        lcoe(st).forEach(function (r) { lo = Math.min(lo, r.val); hi = Math.max(hi, r.val); });
      });
      yRange = { min: Math.max(0, Math.floor(lo * 0.8 / 10) * 10), max: Math.ceil(hi / 10) * 10 };
    }
    if (wired) {
      var cv = sensData();
      chart = new Chart(document.getElementById('sensChart'), {
        type: 'line',
        data: { datasets: SENS_KEYS.map(function (k) {
          /* grid and hybrid dashed, so where a pathway gives the same result as another both stay visible */
          return { key: k, label: t(k === 'bau' || k === 'grid' ? 'path_' + k + '_s' : 'path_' + k), data: cv[k],
            borderColor: PATH_COLOR[k], backgroundColor: PATH_COLOR[k], borderWidth: k === 'bau' ? 1.5 : 2.2, pointRadius: 0, tension: 0,
            borderDash: k === 'grid' || k === 'hybrid' ? [7, 5] : [] };
        }) },
        options: { responsive: true, maintainAspectRatio: false, animation: false,
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: legend, tooltip: { callbacks: {
            title: function (it) { return '$' + it[0].parsed.x + '/t'; },
            label: function (c) { var v = c.parsed.y; return c.dataset.label + ': ' + (Math.abs(v) < 0.05 ? '±$0.0' : (v > 0 ? '+$' : '−$') + Math.abs(v).toFixed(1)) + '/MWh'; } } } },
          scales: { x: { type: 'linear', min: 30, max: 130, title: { display: true, text: t('sens_x') },
              ticks: { stepSize: 10, font: { size: 11 }, callback: function (v) { return '$' + v; } } },
            y: { title: { display: true, text: t('sens_y') }, ticks: { font: { size: 11 }, callback: function (v) { return (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v); } },
              grid: { color: function (c) { return c.tick.value === 0 ? '#5b6670' : 'rgba(0,0,0,0.06)'; } } } } },
        plugins: [cpMarker]
      });
      sensUpdate();
    } else
    chart = new Chart(document.getElementById('sensChart'), {
      type: 'bar',
      data: { labels: rows.map(function (r) { return r.short; }),
        datasets: [{ label: 'LCOE ($/MWh)', data: rows.map(function (r) { return Number(r.val.toFixed(wired ? 1 : 0)); }), borderRadius: 3,
          backgroundColor: rows.map(function (r) { return r.color; }) }] },
      options: { responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: Object.assign({ title: { display: true, text: '$/MWh' }, ticks: { font: { size: 11 } } }, yRange), x: { ticks: { font: { size: 11 } } } } }
    });

    /* hybrid cost breakdown, scaled by facility transition cost.
       Grid connection (facility interconnection) is kept separate from bulk/shared
       transmission upgrades, since they map to different payers. */
    if (wired) {
      /* cost per MWh by pathway, split into what the sliders move */
      var PARTS = [['coal', PATH_COLOR.bau], ['other', '#b7c1c5'], ['grid', PATH_COLOR.grid], ['re', '#f2b31d']];
      costChart = new Chart(document.getElementById('costChart'), {
        type: 'bar',
        data: { labels: shorts, datasets: PARTS.map(function (s) {
          return { key: s[0], label: t('part_' + s[0]), backgroundColor: s[1], borderColor: '#fff', borderWidth: 1,
            data: rows.map(function (r) { return Number((r.parts[s[0]] / r.mwh).toFixed(1)); }) };
        }) },
        options: { responsive: true, maintainAspectRatio: false,
          plugins: { legend: legend, tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': $' + c.raw + '/MWh'; } } } },
          scales: { x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 } } },
            y: { stacked: true, title: { display: true, text: '$/MWh' }, ticks: { font: { size: 11 } } } } }
      });
      recompute();
      return;
    }
    var c = res.cost;
    costChart = new Chart(document.getElementById('costChart'), {
      type: 'bar',
      data: { labels: COST_KEYS.map(t),
        datasets: [{ data: [c*0.30, c*0.20, c*0.16, c*0.22, c*0.12].map(function (x) { return Number(x.toFixed(1)); }),
          backgroundColor: [PATH_COLOR.solar, '#5dcaa5', PATH_COLOR.grid, '#184f95', '#9aa3a9'], borderRadius: 3 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: { y: { ticks: { font: { size: 11 }, callback: function (v) { return '$' + v + 'B'; } } }, x: { ticks: { font: { size: 10 } } } } }
    });

    recompute();
  });

  renderProfile();
  sourceNotes();
  recompute();
  lede();
})();
