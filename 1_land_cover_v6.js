// =========================================================================
// UCLA LAND COVER v6 — PUBLIC DATA ONLY
// Same rules as v5 with one addition: a roof must also be taller than ROOF_MIN_H,
// so sloppy footprints don't turn ground into roof. Inputs are all public now:
//   Imagery    USDA NAIP (public, already in GEE)
//   Height     DSM - DEM built from USGS 2023-24 LiDAR (public domain, downloaded from NOAA)
//   Buildings  Google + Microsoft open building footprints, combined by VIDA (already in GEE)
//              Credit in your app: Google Open Buildings, Microsoft, VIDA (CC BY 4.0 / ODbL)
//
// SHAPES YOU CAN DRAW (names must match exactly; all are optional)
//   campusArea   campus boundary. If missing, the old v5 'geometry' is used
//   housingArea  bigger boundary with off-campus housing. If missing, a box is used
//   turfAreas    around each synthetic turf field
//   waterAreas   around each pool, pond or large fountain
//   soilAreas    around natural ground (grass fields, dirt, Sage Hill): anything in it that
//                would be hardscape becomes bare soil. Green, trees and roofs stay as they are
//   notRoof      around anything wrongly shown as roof
//   addRoof      around real roofs that were missed
//   lawnFix, hardFix   same as in v5
//
// Classes: 0 Ground hardscape | 1 Grass | 2 Tree | 3 Bare soil / lawn gap
//          4 Synthetic turf | 5 Roof | 6 Water (pools, ponds)
// =========================================================================

// ================= CHANGE THIS TO SWITCH AREAS =================
var STUDY_AREA = 'campus';      // 'campus'  or  'housing' (campus + off-campus housing)
// ================================================================

var AUTO_ROOF        = true;    // true = find roofs that have no building outline
var AUTO_TURF        = false;   // false = only the turf you draw. true = also search for look-alikes
var SHOW_COMPARISONS = false;   // true = add the extra NDVI / smoothing layers
var RUN_SENSITIVITY  = false;   // true = area stats for all 9 settings (slower)

function toGeom(x) { return ee.FeatureCollection(x).geometry(0.1); }   // 0.1 m margin lets overlapping shapes merge
// Keeps every drawn shape separate, so overlapping shapes add together instead of cancelling out
function toShapes(x) {
  if (x instanceof ee.Geometry) {
    return ee.FeatureCollection(ee.Algorithms.If(
      ee.Geometry(x).type().equals('MultiPolygon'),
      ee.FeatureCollection(ee.Geometry(x).coordinates().map(function (c) {
        return ee.Feature(ee.Geometry.Polygon(c));
      })),
      ee.FeatureCollection([ee.Feature(x)])));
  }
  return ee.FeatureCollection(x);
}

var campusBox  = ee.Geometry.Rectangle([-118.4540, 34.0625, -118.4385, 34.0785], null, false);
var housingBox = ee.Geometry.Rectangle([-118.4560, 34.0600, -118.4367, 34.0800], null, false);
var aoi, areaSource;
if (STUDY_AREA === 'campus') {
  if (typeof campusArea !== 'undefined')    { aoi = toGeom(campusArea); areaSource = 'your campusArea drawing'; }
  else if (typeof geometry !== 'undefined') { aoi = toGeom(geometry);   areaSource = 'your v5 geometry drawing'; }
  else                                      { aoi = campusBox;          areaSource = 'a rough box (draw campusArea to replace it)'; }
} else if (STUDY_AREA === 'housing') {
  if (typeof housingArea !== 'undefined')   { aoi = toGeom(housingArea); areaSource = 'your housingArea drawing'; }
  else                                      { aoi = housingBox;          areaSource = 'the campus + Westwood box'; }
} else {
  throw new Error("STUDY_AREA must be 'campus' or 'housing'");
}
print('STUDY AREA: ' + STUDY_AREA + ', using ' + areaSource);
Map.centerObject(aoi, STUDY_AREA === 'campus' ? 16 : 15);
Map.setOptions('SATELLITE');

// Configuration used for the final summary + exports
var FINAL_THR    = 0.10;
var FINAL_SMOOTH = 1;

// v6: height above ground (m), built from the USGS 2023-24 LiDAR
var HEIGHT_ASSET = 'projects/sapient-flare-468003-d4/assets/height_m_noaa';

// v6: open building footprints
var BLDG_ASSET = 'projects/sat-io/open-datasets/VIDA_COMBINED/USA';
// A broken outline can cover the whole campus and make everything count as "inside a building",
// so drop any outline larger than MAX_BLDG_M2 (bigger than any real UCLA building).
var MAX_BLDG_M2 = 100000;
var bldgAll = ee.FeatureCollection(BLDG_ASSET).filterBounds(aoi)
  .map(function(f) { return f.set('m2', f.geometry().area(1)); });
var bldgFC = bldgAll.filter(ee.Filter.lt('m2', MAX_BLDG_M2));

// Your roof corrections
var notRoofMask = (typeof notRoof !== 'undefined')
  ? ee.Image(0).byte().paint(toShapes(notRoof), 1) : ee.Image(0).byte();
var addRoofMask = (typeof addRoof !== 'undefined')
  ? ee.Image(0).byte().paint(toShapes(addRoof), 1) : ee.Image(0).byte();
var bldg = ee.Image(0).byte().paint(bldgFC, 1)    // 1 = inside a building
  .where(notRoofMask.eq(1), 0)
  .where(addRoofMask.eq(1), 1);

// -------------------------------------------------------------------------
// 1. NAIP — single most-recent year, fixed native projection
// -------------------------------------------------------------------------
var naipAll = ee.ImageCollection('USDA/NAIP/DOQQ').filterBounds(aoi);
var latestYear = ee.Date(naipAll.aggregate_max('system:time_start')).get('year');
var naipCol = naipAll.filter(ee.Filter.calendarRange(latestYear, latestYear, 'year'));

var proj = naipCol.first().select('R').projection();   // native UTM, ~0.6 m
print('NAIP year used:', latestYear);
print('Native pixel size (m):', proj.nominalScale());

var naip = naipCol.mosaic().clip(aoi).toFloat();

Map.addLayer(naip, {bands: ['R', 'G', 'B'], min: 0, max: 255}, 'NAIP true color');
Map.addLayer(naip, {bands: ['N', 'R', 'G'], min: 0, max: 255}, 'NAIP false color (veg = red)', false);

// -------------------------------------------------------------------------
// 2. FEATURES
// -------------------------------------------------------------------------
var ndvi    = naip.normalizedDifference(['N', 'R']).rename('NDVI');
var redness = naip.normalizedDifference(['R', 'B']).rename('redness');  // soil/brick/tile > gray pavement
var nirSd   = naip.select('N').reduceNeighborhood({
  reducer: ee.Reducer.stdDev(),
  kernel: ee.Kernel.square(2)          // 5x5 px (~3 m) — rough canopy vs smooth lawn
}).rename('nirSd');

// v5: LiDAR height above ground (m). Bilinear so the 1 m grid blends smoothly onto NAIP's 0.6 m grid.
var heightRaw = ee.Image(HEIGHT_ASSET).select(0).rename('height').resample('bilinear');
var hasH = heightRaw.mask().gt(0).unmask(0);   // 1 where LiDAR covers, 0 outside
var h    = heightRaw.unmask(0);

// v6: input checks. Read these in the Console before trusting the map.
function check(label, obj) {
  obj.evaluate(function(v, err) { print('CHECK ' + label + ': ' + (err ? 'ERROR ' + err : JSON.stringify(v))); });
}
check('study area, sq km', ee.Number(aoi.area(1)).divide(1e6));
check('buildings found (should not be 0)', bldgFC.size());
check('broken outlines removed', bldgAll.size().subtract(bldgFC.size()));
check('share of area inside building outlines (should be roughly 0.2 to 0.5, never near 1)',
  bldg.rename('inside').reduceRegion({reducer: ee.Reducer.mean(), geometry: aoi, scale: 2, maxPixels: 1e9}));
check('share of area with LiDAR (should be about 1)',
  hasH.rename('covered').reduceRegion({reducer: ee.Reducer.mean(), geometry: aoi, scale: 5, maxPixels: 1e9}));
check('height in m (max should be under about 120)',
  heightRaw.reduceRegion({reducer: ee.Reducer.minMax(), geometry: aoi, scale: 2, maxPixels: 1e9}));

// Hidden layers so the Inspector shows these values when you click
Map.addLayer(ndvi,    {min: -0.2, max: 0.6}, 'zz NDVI', false);
Map.addLayer(nirSd,   {min: 0, max: 40},     'zz NIR texture (tree vs grass)', false);
Map.addLayer(redness, {min: -0.1, max: 0.3}, 'zz Redness (soil)', false);
Map.addLayer(heightRaw.clip(aoi), {min: 0, max: 30, palette: ['000000', 'ffff00', 'ff0000']},
  'zz LiDAR height (m, 2023)', false);   // v5
Map.addLayer(bldgFC.style({color: 'ffffff', fillColor: '00000000', width: 1}),
  {}, 'zz Building footprints (Google/Microsoft)', false);   // v5

// -------------------------------------------------------------------------
// 3. TUNABLE PARAMETERS + MANUAL POLYGONS
// -------------------------------------------------------------------------
var TREE_SD          = 2.0;   // NIR std-dev above this = tree canopy
var SOIL_REDNESS     = 0.08; // (R-B)/(R+B) above this = soil-colored
var CONTEXT_RADIUS_M = 5;    // neighborhood used to decide "surrounded by vegetation"
var VEG_CONTEXT      = 0.5;  // fraction of vegetation in that neighborhood
var MAX_GAP_PX       = 30;   // non-veg patches this small inside lawns (~11 m²) = lawn gaps

// v5: height thresholds (m)
var ROOF_H  = 2.5;   // non-veg taller than this but OUTSIDE footprints = likely shaded canopy
var ROOF_MIN_H = 2.0; // v6: inside a footprint but shorter than this = not a roof
var TREE_H  = 3.0;   // veg taller than this = tree, regardless of texture
var GRASS_H = 1.0;   // veg shorter than this = grass, regardless of texture
                     // between GRASS_H and TREE_H (shrubs/young trees): NIR texture decides

// --- Synthetic turf: learn signature from turfAreas, auto-detect matches ---
var TURF_Z      = 2.5;   // how close a pixel must be to the sample (lower = stricter)
var MIN_TURF_PX = 800;   // matching patch must be at least ~290 m²

var turfMask = ee.Image(0).byte();

if (typeof turfAreas === 'undefined') {
  print('NOTE: no turfAreas drawn, so synthetic turf will be 0.');
} else if (!AUTO_TURF) {
  turfMask = ee.Image(0).byte().paint(toShapes(turfAreas), 1);
} else {
  var turfGeom  = toGeom(turfAreas);
  var turfBands = ['R', 'G', 'B', 'N', 'NDVI'];
  var turfStack = naip.select(['R', 'G', 'B', 'N']).addBands(ndvi);

  var turfStats = turfStack.reduceRegion({
    reducer: ee.Reducer.mean().combine(ee.Reducer.stdDev(), null, true),
    geometry: turfGeom,
    crs: proj,
    maxPixels: 1e9
  });
  print('Turf signature (from your polygon):', turfStats);

  var zMax = ee.Image.cat(turfBands.map(function(b) {
    var mean = ee.Number(turfStats.get(b + '_mean'));
    var sd   = ee.Number(turfStats.get(b + '_stdDev')).max(0.001);
    return turfStack.select(b).subtract(mean).divide(sd).abs();
  })).reduce(ee.Reducer.max());

  var turfLike  = zMax.lte(TURF_Z);
  var turfPatch = turfLike.selfMask().connectedPixelCount(1024, true).unmask(0);
  var autoTurf  = turfLike.and(turfPatch.gte(MIN_TURF_PX));

  turfMask = autoTurf.or(ee.Image(0).byte().paint(ee.FeatureCollection(turfGeom), 1)).reproject(proj).clip(aoi);

  Map.addLayer(autoTurf.selfMask().reproject(proj).clip(aoi), {palette: ['00ffff']},
    'AUTO TURF (review)', false);
}

// --- Water: only what you draw ---
var waterMask = (typeof waterAreas !== 'undefined')
  ? ee.Image(0).byte().paint(toShapes(waterAreas), 1) : ee.Image(0).byte();
if (typeof waterAreas === 'undefined') { print('NOTE: no waterAreas drawn, so water will be 0.'); }

// --- Natural ground: dry or worn areas inside these are soil, not pavement ---
var soilMask = (typeof soilAreas !== 'undefined')
  ? ee.Image(0).byte().paint(toShapes(soilAreas), 1) : ee.Image(0).byte();

if (typeof soilAreas !== 'undefined') {
  print('soilAreas shapes found:', toShapes(soilAreas).size());
} else { print('NOTE: no soilAreas found. Check the layer name.'); }

// --- Manual review polygons ---
// lawnFix -> inside these, use NDVI 0.10 (uncertain pixels become vegetation)
// hardFix -> inside these, use NDVI 0.18 (uncertain pixels stay hardscape)
var lawnFixMask = (typeof lawnFix !== 'undefined')
  ? ee.Image(0).byte().paint(toShapes(lawnFix), 1)
  : ee.Image(0).byte();
var hardFixMask = (typeof hardFix !== 'undefined')
  ? ee.Image(0).byte().paint(toShapes(hardFix), 1)
  : ee.Image(0).byte();

// --- Roofs with no outline: tall, not green, flat on top, solid and building-sized ---
// Thin strips (leaning building edges) and ragged patches (shaded trees) are left out.
var autoRoof = ee.Image(0).byte();
if (AUTO_ROOF) {
  var isVeg    = ndvi.gt(FINAL_THR);
  var vegNear  = isVeg.reduceNeighborhood({reducer: ee.Reducer.mean(), kernel: ee.Kernel.circle(CONTEXT_RADIUS_M, 'meters')});
  var bumpy    = h.reduceNeighborhood({reducer: ee.Reducer.stdDev(), kernel: ee.Kernel.circle(1, 'meters')});
  var missed   = isVeg.not().and(hasH).and(h.gt(ROOF_H)).and(bldg.eq(0))
    .and(turfMask.eq(0)).and(waterMask.eq(0)).and(notRoofMask.eq(0));
  var flatTop  = missed.and(bumpy.lt(1)).and(vegNear.lte(0.3));
  var solid    = flatTop.focalMin({radius: 2, kernelType: 'circle', units: 'meters'})
    .focalMax({radius: 2.5, kernelType: 'circle', units: 'meters'}).and(missed);
  var bigEnough = solid.selfMask().connectedPixelCount(140, true).gte(140).unmask(0);   // ~50 sq m
  autoRoof = solid.and(bigEnough);
  bldg = bldg.or(autoRoof);
}

// -------------------------------------------------------------------------
// 4. RULE-BASED CLASSIFIER
// -------------------------------------------------------------------------
function classify(ndviThr, smoothPx) {
  // Threshold varies by location: manual polygons override the global value
  var thrImg = ee.Image.constant(ndviThr)
    .where(lawnFixMask.eq(1), 0.10)
    .where(hardFixMask.eq(1), 0.18);
  var veg = ndvi.gt(thrImg);
  var nonveg = veg.not();

  var vegFrac = veg.reduceNeighborhood({
    reducer: ee.Reducer.mean(),
    kernel: ee.Kernel.circle(CONTEXT_RADIUS_M, 'meters')
  });

  var patchSize = nonveg.selfMask()
    .connectedPixelCount(MAX_GAP_PX + 1, true).unmask(0);
  var smallPatch = nonveg.and(patchSize.lte(MAX_GAP_PX));
  var soilColor = redness.gt(SOIL_REDNESS);

  // Bare soil / gaps inside lawns -> excluded from hardscape
  var lawnGap = nonveg.and(vegFrac.gt(VEG_CONTEXT)).and(soilColor.or(smallPatch));

  // v5: tree vs grass — height decides where it's clear, texture decides in between,
  //     and outside LiDAR coverage the v4 texture rule is used unchanged
  var rough = nirSd.gt(TREE_SD);
  var isTree = hasH.and(h.gt(TREE_H))
    .or(hasH.and(h.gte(GRASS_H)).and(h.lte(TREE_H)).and(rough))
    .or(hasH.not().and(rough));
  var tree  = veg.and(isTree);
  var grass = veg.and(isTree.not());

  // v5: roofs — non-vegetated AND inside a mapped building footprint.
  //     Applied AFTER lawnGap so red tile roofs are no longer called bare soil.
  var roof = nonveg.and(bldg.eq(1))
    .and(h.gte(ROOF_MIN_H).or(hasH.not()).or(addRoofMask.eq(1)));   // v6: height check, skipped inside addRoof

  // v5: tall + non-green but NOT a building = shaded/dense canopy when surrounded
  //     by vegetation; otherwise left as ground hardscape (e.g., covered walkways)
  var darkCanopy = nonveg.and(hasH).and(h.gt(ROOF_H)).and(bldg.eq(0))
    .and(vegFrac.gt(0.3));

  var cls = ee.Image(0)                              // 0 Ground hardscape
    .where(grass, 1)                                 // 1 Grass
    .where(tree, 2)                                  // 2 Tree
    .where(darkCanopy, 2)                            // 2 Tree (shaded canopy, v5)
    .where(lawnGap, 3)                               // 3 Bare soil / lawn gap
    .where(roof, 5)                                  // 5 Roof (v5)
    .where(turfMask.eq(1), 4)                        // 4 Synthetic turf
    .where(waterMask.eq(1), 6)                       // 6 Water
    .rename('class');
  cls = cls.where(cls.eq(0).and(soilMask.eq(1)), 3);  // natural ground is never hardscape

  if (smoothPx > 0) {
    cls = cls.focal_mode({radius: smoothPx, units: 'pixels'});
  }
  return cls.reproject(proj).clip(aoi);
}

// -------------------------------------------------------------------------
// 5. MAP LAYERS FOR COMPARISON
// -------------------------------------------------------------------------
var THRESHOLDS = [0.18, 0.15, 0.10];
var SMOOTHING  = [0, 1, 1.5];        // pixels (x ~0.6 m)
var CURRENT_SMOOTH = 1.5;

// v5: added Roof (purple)
var PALETTE = ['e74c3c', '8bc34a', '1e8449', 'c8a165', '00bcd4', '7d3c98', '1a5fb4'];
var CLASS_NAMES = ['Ground hardscape', 'Grass', 'Tree canopy', 'Bare soil / lawn gap',
                   'Synthetic turf', 'Roof', 'Water'];
var vis = {min: 0, max: 6, palette: PALETTE};

// Final classification (shown on top)
Map.addLayer(classify(FINAL_THR, FINAL_SMOOTH), vis,
  'FINAL: NDVI > ' + FINAL_THR + ' | smooth ' + FINAL_SMOOTH + 'px', true, 0.6);

if (SHOW_COMPARISONS) {
THRESHOLDS.forEach(function(t) {
  Map.addLayer(classify(t, CURRENT_SMOOTH), vis,
    'NDVI > ' + t + ' | smooth ' + CURRENT_SMOOTH + 'px', false, 0.6);
});

SMOOTHING.forEach(function(s) {
  Map.addLayer(classify(FINAL_THR, s), vis,
    'NDVI > ' + FINAL_THR + ' | smooth ' + s + 'px', false, 0.6);
});

var h18 = classify(0.18, CURRENT_SMOOTH).eq(0);
var h10 = classify(0.10, CURRENT_SMOOTH).eq(0);
Map.addLayer(h18.and(h10.not()).selfMask(), {palette: ['ffff00']},
  'YELLOW: hardscape @0.18 but not @0.10 (unreviewed)', false);

Map.addLayer(classify(FINAL_THR, 0).neq(classify(FINAL_THR, CURRENT_SMOOTH)).selfMask(),
  {palette: ['ff00ff']}, 'MAGENTA: changed by smoothing (0 vs 1.5 px)', false);
}

// Roof review: where the outlines and the LiDAR disagree (patches over ~50 sq m)
function bigPatches(img) {
  var m = img.selfMask();
  return m.updateMask(m.connectedPixelCount(140, true).gte(140)).reproject(proj).clip(aoi);
}
var notGreen = ndvi.lte(FINAL_THR).and(turfMask.eq(0)).and(waterMask.eq(0));
Map.addLayer(bigPatches(notGreen.and(bldg.eq(0)).and(hasH).and(h.gt(ROOF_H))), {palette: ['ff00ff']},
  'REVIEW pink: tall, still not a roof', false);
Map.addLayer(bigPatches(notGreen.and(bldg.eq(1)).and(hasH).and(h.lt(ROOF_MIN_H))), {palette: ['ffff00']},
  'REVIEW yellow: outline but low (not a building?)', false);
Map.addLayer(autoRoof.selfMask().reproject(proj).clip(aoi), {palette: ['00e5ff']},
  'REVIEW cyan: roofs added automatically', false);
Map.addLayer(ee.Image().byte().paint(ee.FeatureCollection(aoi), 1, 2), {palette: ['ffffff']}, 'Study area outline');

// Legend
var legend = ui.Panel({style: {position: 'bottom-left', padding: '6px 10px'}});
legend.add(ui.Label('Land cover', {fontWeight: 'bold'}));
CLASS_NAMES.forEach(function(n, i) {
  legend.add(ui.Panel([
    ui.Label('', {backgroundColor: '#' + PALETTE[i], padding: '8px', margin: '0 6px 4px 0'}),
    ui.Label(n, {margin: '0 0 4px 0'})
  ], ui.Panel.Layout.Flow('horizontal')));
});
Map.add(legend);

// -------------------------------------------------------------------------
// 6. AREA STATS FOR EVERY CONFIGURATION
// -------------------------------------------------------------------------
function areaFeature(t, s) {
  var cls = classify(t, s);
  var stats = ee.Image.pixelArea().addBands(cls).reduceRegion({
    reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'class'}),
    geometry: aoi,
    crs: proj,
    maxPixels: 1e10,
    tileScale: 4          // v6: bigger area, so use smaller chunks to avoid memory errors
  });
  var groups = ee.List(stats.get('groups'));
  var keys = groups.map(function(g) {
    return ee.Number(ee.Dictionary(g).get('class')).int().format();
  });
  var vals = groups.map(function(g) { return ee.Dictionary(g).get('sum'); });
  var d = ee.Dictionary.fromLists(keys, vals);
  var total = ee.Number(vals.reduce(ee.Reducer.sum()));
  var hard = ee.Number(d.get('0', 0));
  var roof = ee.Number(d.get('5', 0));        // v5

  return ee.Feature(null, {
    config: t + ' | ' + s + 'px',
    ndvi_thr: t,
    smooth_px: s,
    hardscape_m2: hard,
    hardscape_pct: hard.divide(total).multiply(100),
    roof_m2: roof,                                              // v5
    impervious_pct: hard.add(roof).divide(total).multiply(100), // v5: ground hardscape + roofs
    grass_m2: ee.Number(d.get('1', 0)),
    tree_m2: ee.Number(d.get('2', 0)),
    soil_gap_m2: ee.Number(d.get('3', 0)),
    turf_m2: ee.Number(d.get('4', 0)),
    water_m2: ee.Number(d.get('6', 0)),
    total_m2: total
  });
}

var rows = [];
if (RUN_SENSITIVITY) {
  THRESHOLDS.forEach(function(t) {
    SMOOTHING.forEach(function(s) { rows.push(areaFeature(t, s)); });
  });
} else {
  rows.push(areaFeature(FINAL_THR, FINAL_SMOOTH));
}
var table = ee.FeatureCollection(rows);

function fmt(m2, total) {
  return (m2 / 1e6).toFixed(3) + ' sq km (' + Math.round(m2).toLocaleString() +
         ' m²)  ' + ((m2 / total) * 100).toFixed(1) + '%';
}

table.evaluate(function(fc, err) {
  if (err) { print('Area stats error:', err); return; }
  var feats = fc.features.map(function(f) { return f.properties; });

  var p = feats.filter(function(x) {
    return x.ndvi_thr === FINAL_THR && x.smooth_px === FINAL_SMOOTH;
  })[0];

  if (p) {
    var veg = p.grass_m2 + p.tree_m2;
    print('=== UCLA LAND COVER SUMMARY v6, ' + STUDY_AREA.toUpperCase() + ' (NDVI > ' + FINAL_THR +
          ', smoothing ' + FINAL_SMOOTH + ' px, with manual fixes + LiDAR) ===');
    print('Ground hardscape:       ' + fmt(p.hardscape_m2, p.total_m2));
    print('Roofs:                  ' + fmt(p.roof_m2, p.total_m2));
    print('TOTAL IMPERVIOUS:       ' + fmt(p.hardscape_m2 + p.roof_m2, p.total_m2));
    print('Grass / Low Vegetation: ' + fmt(p.grass_m2, p.total_m2));
    print('Tree Canopy:            ' + fmt(p.tree_m2, p.total_m2));
    print('Bare Soil / Lawn Gaps:  ' + fmt(p.soil_gap_m2, p.total_m2));
    print('Synthetic Turf:         ' + fmt(p.turf_m2, p.total_m2));
    print('Water:                  ' + fmt(p.water_m2, p.total_m2));
    print('Total Vegetation:       ' + fmt(veg, p.total_m2));
    print('Total AOI:              ' + (p.total_m2 / 1e6).toFixed(3) + ' sq km');

    // Land cover composition donut (pop-out arrow -> save as PNG)
    print(ui.Chart([
      ['Class', 'Area (m²)'],
      ['Roof', p.roof_m2], ['Ground hardscape', p.hardscape_m2],
      ['Synthetic turf', p.turf_m2], ['Bare soil / lawn gap', p.soil_gap_m2],
      ['Grass', p.grass_m2], ['Tree canopy', p.tree_m2], ['Water', p.water_m2]
    ], 'PieChart', {
      title: 'UCLA land cover composition', pieHole: 0.45,
      colors: ['#7d3c98', '#e74c3c', '#00bcd4', '#c8a165', '#8bc34a', '#1e8449', '#1a5fb4']
    }));
  }

  if (!RUN_SENSITIVITY) { return; }
  print('=== SENSITIVITY: IMPERVIOUS (hardscape + roof) BY NDVI THRESHOLD | SMOOTHING ===');
  feats.forEach(function(x) {
    print('NDVI ' + x.config + ':  ' + x.impervious_pct.toFixed(1) + '%  (ground hardscape ' +
          x.hardscape_pct.toFixed(1) + '%)');
  });
});

if (RUN_SENSITIVITY) {
print(ui.Chart.feature.byFeature(table, 'config', ['hardscape_pct', 'impervious_pct'])
  .setChartType('ColumnChart')
  .setOptions({
    title: 'Ground hardscape vs total impervious, by NDVI threshold | smoothing',
    hAxis: {title: 'NDVI threshold | smoothing', slantedText: true, slantedTextAngle: 45},
    vAxis: {title: '% of AOI'}
  }));

Export.table.toDrive({
  collection: table,
  description: 'UCLA_hardscape_sensitivity_v6_' + STUDY_AREA,
  fileFormat: 'CSV'
});
}

// -------------------------------------------------------------------------
// 7. EXPORTS
// -------------------------------------------------------------------------
var FINAL = classify(FINAL_THR, FINAL_SMOOTH);

Export.image.toDrive({
  image: FINAL.toByte(),
  description: 'UCLA_landcover_class_v6_' + STUDY_AREA,
  region: aoi, crs: 'EPSG:26911', scale: 0.6, maxPixels: 1e10
});

var hardVec = FINAL.eq(0).or(FINAL.eq(5)).selfMask().reduceToVectors({
  geometry: aoi,
  crs: proj,
  geometryType: 'polygon',
  eightConnected: false,
  labelProperty: 'impervious',
  maxPixels: 1e10
});
Export.table.toDrive({
  collection: hardVec,
  description: 'UCLA_impervious_polygons_v6_' + STUDY_AREA,
  fileFormat: 'SHP'
});

// v6: new asset name so v5 stays as it is
Export.image.toAsset({
  image: FINAL.toByte(),
  description: 'UCLA_landcover_v6_' + STUDY_AREA + '_asset',
  assetId: 'UCLA_landcover_v6_' + STUDY_AREA,
  pyramidingPolicy: {'.default': 'mode'},   // classes are categories, so never average them
  region: aoi, crs: 'EPSG:26911', scale: 0.6, maxPixels: 1e10
});
