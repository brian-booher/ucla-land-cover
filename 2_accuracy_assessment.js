// =========================================================================
// LAND COVER v6 (CAMPUS) — ACCURACY ASSESSMENT (blind labeling tool)
//
// Run this AFTER UCLA_landcover_v6_campus shows up in your Assets.
//
//   1. It picks random points inside each mapped class.
//   2. It zooms to one point at a time on the 2022 NAIP photo, without telling you
//      what the map says, so your labels are independent.
//   3. You click what is really there (or "Unsure / skip").
//   4. At the end it prints accuracy and error-adjusted areas with 95% ranges.
//
// Rules:
//   - Label what the 2022 NAIP photo shows, even if the Google image looks different.
//   - Label the exact spot at the red circle, not the general area.
//   - Tree over pavement = Tree canopy.
//   - Parking structure, including the top deck = Roof.
//   - Raised patio, terrace, track or court = Ground hardscape.
//   - Sand or dirt trail = Bare soil.
//   - Progress prints every 20 points. Paste it into RESUME to continue later.
//   - If you change and re-export the map, start over: the points will be different.
// =========================================================================

var LC_ASSET = 'projects/sapient-flare-468003-d4/assets/UCLA_landcover_v6_campus';
var HEIGHT_ASSET = 'projects/sapient-flare-468003-d4/assets/height_m_noaa';
// Points per class: hardscape, grass, tree, soil, turf, roof, water. Turf and water get fewer
// because you drew them by hand and they are small.
var POINTS = [70, 40, 60, 40, 15, 65, 10];   // 300 total
var SEED = 42;           // keep the same so RESUME works

// Paste a saved progress list here to resume, e.g. [{i:0,ref:2},{i:1,ref:0}]
var RESUME = [];

var NAMES = ['Ground hardscape', 'Grass', 'Tree canopy', 'Bare soil / lawn gap',
             'Synthetic turf', 'Roof', 'Water'];
var COLORS = ['e74c3c', '8bc34a', '1e8449', 'c8a165', '00bcd4', '7d3c98', '1a5fb4'];

var lc  = ee.Image(LC_ASSET).select(0).rename('mapped');
var aoi = lc.geometry();

// Reference imagery: 2022 NAIP (same imagery the map was made from)
var naip = ee.ImageCollection('USDA/NAIP/DOQQ').filterBounds(aoi)
  .filter(ee.Filter.calendarRange(2022, 2022, 'year')).mosaic();

Map.setOptions('SATELLITE');
Map.addLayer(naip, {bands: ['R', 'G', 'B'], min: 0, max: 255}, 'NAIP 2022 true color');
Map.addLayer(naip, {bands: ['N', 'R', 'G'], min: 0, max: 255}, 'NAIP false color (veg = red)', false);
Map.addLayer(ee.Image(HEIGHT_ASSET).clip(aoi), {min: 0, max: 20, palette: ['000000', 'ffff00', 'ff0000']},
  'LiDAR height (helps tree vs grass)', false, 0.6);
var marker = ui.Map.Layer(ee.Geometry.Point([0, 0]), {color: 'ff0000'}, 'Point to label');
Map.layers().add(marker);

// -------------------------------------------------------------------------
// Stratified random sample
// -------------------------------------------------------------------------
var samples = lc.stratifiedSample({
  numPoints: 0, classBand: 'mapped', region: aoi,
  classValues: [0, 1, 2, 3, 4, 5, 6], classPoints: POINTS,
  scale: 0.6, projection: lc.projection(), seed: SEED, geometries: true
});

// Mapped area of each class (m²), used to weight the results
var pixelCounts = lc.reduceRegion({reducer: ee.Reducer.frequencyHistogram(), geometry: aoi,
  crs: lc.projection(), scale: 0.6, maxPixels: 1e10}).get('mapped');

// Seeded shuffle so classes are mixed (keeps you blind to the mapped class)
function rng(seed) {
  // Simple linear congruential generator (GEE's JavaScript has no Math.imul)
  var state = seed % 233280;
  return function() {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
}

// Area-weighted accuracy and error-adjusted areas (Olofsson et al. 2014).
// m[i][j] = points the map calls class i that are really class j. area = mapped m² per class.
function stats(m, area) {
  var K = m.length, tot = area.reduce(function(a, b) { return a + b; }, 0);
  var W = area.map(function(a) { return a / tot; });
  var n = m.map(function(r) { return r.reduce(function(a, b) { return a + b; }, 0); });
  var missing = [];
  n.forEach(function(x, i) { if (W[i] > 0 && x < 2) missing.push(i); });
  // Estimated share of the area where test(mapped, real) is true, with its standard error
  function share(test) {
    var est = 0, v = 0;
    for (var i = 0; i < K; i++) {
      if (n[i] < 2) continue;
      var hit = 0;
      for (var j = 0; j < K; j++) if (test(i, j)) hit += m[i][j];
      var q = hit / n[i];
      est += W[i] * q; v += W[i] * W[i] * q * (1 - q) / (n[i] - 1);
    }
    return {est: est, se: Math.sqrt(v)};
  }
  var imp = function(c) { return c === 0 || c === 5; };
  var cls = m.map(function(_, c) { return c; });
  var areaAdj = cls.map(function(c) { return share(function(i, j) { return j === c; }); });
  var N = n.reduce(function(a, b) { return a + b; }, 0), po = 0, pe = 0;
  cls.forEach(function(c) {
    var col = 0; for (var i = 0; i < K; i++) col += m[i][c];
    po += m[c][c] / N; pe += n[c] * col / (N * N);
  });
  return {
    W: W, missing: missing, area: areaAdj, kappa: (po - pe) / (1 - pe),
    overall: share(function(i, j) { return i === j; }),
    impAgree: share(function(i, j) { return imp(i) === imp(j); }),
    impTrue: share(function(i, j) { return imp(j); }),
    impMapped: W.reduce(function(a, w, i) { return a + (imp(i) ? w : 0); }, 0),
    users: cls.map(function(c) { return n[c] ? m[c][c] / n[c] : 0; }),
    producers: cls.map(function(c) {
      return (areaAdj[c].est && n[c]) ? W[c] * m[c][c] / n[c] / areaAdj[c].est : 0; })
  };
}

// -------------------------------------------------------------------------
// UI
// -------------------------------------------------------------------------
var panel = ui.Panel({style: {width: '300px', padding: '8px'}});
var title = ui.Label('Land cover accuracy check', {fontWeight: 'bold', fontSize: '16px'});
var progress = ui.Label('Loading points...');
var info = ui.Label('What is at the red point (2022 photo)?', {fontSize: '12px'});
panel.add(title).add(progress).add(info);
ui.root.insert(0, panel);

ee.Dictionary(pixelCounts).evaluate(function(px, pxErr) {
if (pxErr || !px) { progress.setValue('Error reading class areas: ' + pxErr); return; }
progress.setValue('Picking random points...');
samples.evaluate(function(fc, err) {
  if (err || !fc || !fc.features) { progress.setValue('Error loading points: ' + err); return; }
  var AREA = NAMES.map(function(n, c) { return (px[c] || 0) * 0.36; });   // 0.6 m x 0.6 m pixels
  var pts = fc.features.map(function(f) {
    return {lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
            mapped: f.properties.mapped, ref: null};
  });
  var rand = rng(SEED);
  for (var k = pts.length - 1; k > 0; k--) {          // Fisher–Yates shuffle
    var j = Math.floor(rand() * (k + 1)); var tmp = pts[k]; pts[k] = pts[j]; pts[j] = tmp;
  }
  RESUME.forEach(function(r) { if (pts[r.i]) pts[r.i].ref = r.ref; });

  var idx = 0;
  while (idx < pts.length && pts[idx].ref !== null) idx++;

  function show() {
    var done = pts.filter(function(p) { return p.ref !== null; }).length;
    if (idx >= pts.length) { finish(); return; }
    var p = pts[idx];
    var pt = ee.Geometry.Point([p.lon, p.lat]);
    marker.setEeObject(ee.FeatureCollection([ee.Feature(pt.buffer(0.8))])
      .style({color: 'ff0000', fillColor: '00000000', width: 2}));
    Map.setCenter(p.lon, p.lat, 20);
    progress.setValue('Point ' + (idx + 1) + ' of ' + pts.length + '  ·  labeled: ' + done);
  }

  function saveProgress() {
    var saved = [];
    pts.forEach(function(p, i) { if (p.ref !== null) saved.push({i: i, ref: p.ref}); });
    print('PROGRESS (' + saved.length + ' labeled) — copy into RESUME to continue later:',
          JSON.stringify(saved));
  }

  function label(ref) {
    if (idx >= pts.length) return;   // all points done
    pts[idx].ref = ref;
    idx++;
    var done = pts.filter(function(p) { return p.ref !== null; }).length;
    if (done % 20 === 0) saveProgress();
    show();
  }

  NAMES.forEach(function(n, c) {
    panel.add(ui.Button({label: n, style: {stretch: 'horizontal', color: '#' + COLORS[c]},
                         onClick: function() { label(c); }}));
  });
  panel.add(ui.Button({label: 'Unsure / skip', style: {stretch: 'horizontal'},
                       onClick: function() { label(-1); }}));
  panel.add(ui.Button({label: '← Back', style: {stretch: 'horizontal'},
                       onClick: function() { if (idx > 0) { idx--; pts[idx].ref = null; show(); } }}));
  panel.add(ui.Button({label: 'Finish now (show results)', style: {stretch: 'horizontal'},
                       onClick: function() { finish(); }}));

  function finish() {
    saveProgress();
    var used = pts.filter(function(p) { return p.ref !== null && p.ref >= 0; });
    if (used.length === 0) { print('No labeled points yet.'); return; }

    // rows = what the map says, columns = what is really there
    var m = NAMES.map(function() { return NAMES.map(function() { return 0; }); });
    used.forEach(function(p) { m[p.mapped][p.ref] += 1; });
    var R = stats(m, AREA);
    var pct = function(x) { return (100 * x).toFixed(1) + '%'; };
    var rng95 = function(o) { return pct(o.est) + ' ± ' + (196 * o.se).toFixed(1); };

    print('=== V6 CAMPUS ACCURACY ===');
    if (used.length < pts.length) {
      print('Labeled ' + used.length + ' of ' + pts.length + ' points (' +
        pts.filter(function(p) { return p.ref === -1; }).length + ' skipped).');
    }
    if (R.missing.length) {
      print('NOT READY: these classes need at least 2 labeled points: ' +
        R.missing.map(function(c) { return NAMES[c]; }).join(', ') + '. Ignore the results below until then.');
    }
    print('Overall accuracy (weighted by area): ' + rng95(R.overall));
    print('Impervious vs. pervious agreement (weighted by area): ' + rng95(R.impAgree));
    print('Kappa (from raw point counts): ' + R.kappa.toFixed(2));
    print('TOTAL IMPERVIOUS: map says ' + pct(R.impMapped) + ', error-adjusted ' + rng95(R.impTrue));

    print(ui.Chart([['Map says \\ Really is'].concat(NAMES)].concat(m.map(function(row, i) {
      return [NAMES[i]].concat(row); })), 'Table', {title: 'Confusion matrix (rows = map, columns = real)'}));

    print(ui.Chart([['Class', 'Map right when it says this (user\'s %)', 'Real class caught (producer\'s %)',
                     'Mapped area %', 'Adjusted area %', '± (95%)']].concat(NAMES.map(function(n, c) {
      var one = function(x) { return Math.round(1000 * x) / 10; };
      return [n, one(R.users[c]), one(R.producers[c]), one(R.W[c]), one(R.area[c].est), one(1.96 * R.area[c].se)];
    })), 'Table', {title: 'Accuracy and area by class'}));

    print(ui.Chart([['Class', 'Map is right (user\'s %)', 'Real class caught (producer\'s %)']].concat(
      NAMES.map(function(n, c) { return [n, Math.round(1000 * R.users[c]) / 10, Math.round(1000 * R.producers[c]) / 10]; })),
      'BarChart', {title: 'Land cover accuracy by class (' + used.length + ' points)',
        hAxis: {title: '%', minValue: 0, maxValue: 100}, colors: ['#08306b', '#6baed6']}));

    Export.table.toDrive({
      collection: ee.FeatureCollection(used.map(function(p) {
        return ee.Feature(ee.Geometry.Point([p.lon, p.lat]),
          {mapped: p.mapped, reference: p.ref,
           mapped_name: NAMES[p.mapped], reference_name: NAMES[p.ref]});
      })),
      description: 'UCLA_landcover_v6_campus_accuracy_points', fileFormat: 'CSV'
    });
    progress.setValue('Done — results in the Console. CSV export queued in Tasks.');
  }

  show();
});
});
