// ================================================================================================================
// UCLA Land Cover Explorer — Public App
// Uses public data only. The height data behind the map was made separately from public USGS LiDAR
// (DEM and DSM), and this app does not load it.
//
// Beginners Guide to this app: 
// 1. Overview
// The app opens with an overview of the UCLA campus. The study area boundary was drawn by hand.
// Each land cover class has its own color, and a summary of the overall campus composition is provided.
// The map was made with a rule-based classification using aerial imagery and LiDAR height data,
// followed by manual corrections and an accuracy assessment using 290 random points (10 points were skipped
// due to lack of confidence).
// 
// 2. Explore Tool
// There are 4 tools: Click a building, Draw your own area, Greenest and Grayest Areas, and Shade Gaps.
//
// Tool 1: Click a building: Draws a 100-foot buffer around the building you click and summarizes the 
// land cover around it. The building itself is not counted.
//
// Tool 2: Draw your own area: Draw a polygon anywhere within the campus boundary and find the land cover composition.
//
// Tool 3: Greenest and grayest areas: Splits campus into a grid of squares and colors each one on a smooth scale. 
// The less roof and pavement a square has, the greener it is. The more it has, the grayer it is. 
// Clicking on a square shows the percentage that is roof and pavement (impervious surfaces).
//
// Tool 4: Shade gaps: Highlights in orange the larger areas of pavement on campus that are more than 30 feet
// from any tree. It only looks at trees, so shade from buildings is not counted.
//
// 3. Accuracy Results
// Details of the accuracy assessment and results are in this section, along with the year of the NAIP image the
// classification was based on. The satellite background may be from a different date, so some land cover may
// not match what you see.
//
// 4. Credits
// Data sources and dates, AI usage, authorship.
//
// Additional Note: The land cover map itself is made in a separate script (Land Cover UCLA v6).
// This app only reads the result. It does not classify anything.
// ================================================================================================================
//
//
//
// -------------------------------------------------------------------------
// Settings
//   Everything you might want to change is here: file names, distances, class names and colors.
//   Class numbers match the map: 0 hardscape, 1 grass, 2 tree, 3 soil, 4 turf, 5 roof, 6 water.
// -------------------------------------------------------------------------
var LC_ASSET   = 'projects/sapient-flare-468003-d4/assets/UCLA_landcover_v6_campus';
var GRID_ASSET = 'projects/sapient-flare-468003-d4/assets/UCLA_paved_grid_v6';   // made by 3_app_prep.js
var GAPS_ASSET = 'projects/sapient-flare-468003-d4/assets/UCLA_shade_gaps_v6';   // made by 3_app_prep.js
var BLDG_ASSET = 'projects/sat-io/open-datasets/VIDA_COMBINED/USA';
var CRS = 'EPSG:26911';
var PX_M2 = 0.36;             // one 0.6 m pixel
var MAX_BLDG_M2 = 100000;     // drop broken outlines
var AROUND_M = 30;            // how far around a building to look
var GRID_M = 100;             // size of each grid square (must match 3_app_prep.js)

var NAMES  = ['Ground hardscape', 'Grass', 'Tree canopy', 'Bare soil', 'Synthetic turf', 'Roof', 'Water'];
var COLORS = ['e74c3c', '8bc34a', '1e8449', 'c8a165', '00bcd4', '7d3c98', '1a5fb4'];
// Order the classes are listed in the panel, by class number
var ORDER  = [5, 0, 2, 1, 4, 3, 6];
// Mapped area of campus in m², from the final v6 run
var CAMPUS = [441431, 127692, 425974, 26224, 42606, 436623, 2988];

// Load the data
//   lc        = land cover map, one class number per 0.6 m pixel
//   buildings = outlines that touch campus
//               FOR each outline: measure its area, then DROP it if it is over 100,000 m²
//               (a broken outline can cover the whole campus)
var lc = ee.Image(LC_ASSET).select(0).rename('cls');
var campus = lc.geometry();
var buildings = ee.FeatureCollection(BLDG_ASSET).filterBounds(campus)
  .map(function(f) { return f.set('m2', f.geometry().area(1)); })
  .filter(ee.Filter.lt('m2', MAX_BLDG_M2));

// -------------------------------------------------------------------------
// Layout
//   MAKE a satellite map centered on campus
//   MAKE a 350-pixel side panel
//   PUT the panel on the left and the map on the right
// -------------------------------------------------------------------------
var map = ui.Map();
map.setOptions('SATELLITE');
map.setControlVisibility({all: false, zoomControl: true, mapTypeControl: true, scaleControl: true});
map.setCenter(-118.4450, 34.0710, 15);
var panel = ui.Panel({style: {width: '350px', padding: '12px'}});
ui.root.widgets().reset([panel, map]);

// Small helpers: text styles, commas in big numbers, and square meters to square feet
var SMALL = {fontSize: '12px', color: '555555', margin: '2px 8px'};
function text(s, style) { return ui.Label(s, style || {fontSize: '13px', margin: '4px 8px'}); }
function heading(s) { return ui.Label(s, {fontWeight: 'bold', fontSize: '15px', margin: '14px 8px 4px 8px'}); }
function commas(x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function sqft(m2) { return commas(m2 * 10.7639) + ' sq ft'; }

panel.add(ui.Label('UCLA Land Cover Explorer', {fontWeight: 'bold', fontSize: '20px', margin: '4px 8px'}));
panel.add(text('What is UCLA\'s campus made of? This map sorts every 2-foot square of campus into seven types, using 2022 aerial photos and laser height data, as well as manual correction.'));
panel.add(text('About 58% of campus is roof or pavement.', {fontWeight: 'bold', fontSize: '14px', margin: '6px 8px'}));

// --- Guide (hidden until the button is clicked) ---
//   WHEN the button is clicked: show the guide if it is hidden, or hide it if it is showing
var BOLD = {fontWeight: 'bold', fontSize: '13px', margin: '8px 8px 0 8px'};
var guide = ui.Panel({style: {shown: false, margin: '0 0 6px 0', border: '1px solid #dddddd', padding: '4px'}});
// EDIT THE GUIDE HERE. Each line is ['Title', 'Text']. Put a backslash before any apostrophe: don\'t
[
  ['Overview', 'The app opens with an overview of the UCLA campus. The study area boundary was drawn by hand. Each land cover class has its own color, and a summary of the overall campus composition is provided. The map was made with a rule-based classification using aerial imagery and LiDAR height data, followed by manual corrections and an accuracy assessment using 290 random points (10 points were skipped due to lack of confidence).'],
  ['Explore tool', 'There are 4 tools: Click a building, Draw your own area, Greenest and grayest areas, and Shade gaps.'],
  ['Tool 1: Click a building', 'Draws a buffer around the building and provides a summary of the land type around that building.'],
  ['Tool 2: Draw your own area', 'Draw a polygon anywhere within the campus boundary and find the land cover composition.'],
  ['Tool 3: Greenest and grayest areas', 'Creates square grids of campus, and uses a smooth bar, where the less pavement and roof there is, the greener the grid, and vice versa. Clicking on a grid shows the percentage of impervious surfaces.'],
  ['Tool 4: Shade gaps', 'Highlights in orange areas of pavement where there are few trees nearby to give shade, within the campus boundary.'],
  ['Accuracy results', 'Details of the accuracy assessment and results are in this section. The year of the NAIP image on which the classification was based is here (the satellite image may be from a different date, so there may be a mismatch for some land covers versus the visual).'],
  ['Credits', 'Data sources, AI summary, authorship.']
].forEach(function(g) { guide.add(text(g[0], BOLD)); guide.add(text(g[1], SMALL)); });
var guideButton = ui.Button({label: 'How to use this app', style: {stretch: 'horizontal'}, onClick: function() {
  var open = !guide.style().get('shown');
  guide.style().set('shown', open);
  guideButton.setLabel(open ? 'Hide guide' : 'How to use this app');
}});
panel.add(guideButton).add(guide);

// --- Class list with on/off boxes ---
//   FOR each class:
//       percent = class area / total campus area
//       ADD a color square and a checkbox with the name and percent
//       WHEN the box is clicked, redraw the map
panel.add(heading('Land cover'));
var total = CAMPUS.reduce(function(a, b) { return a + b; }, 0);
var boxes = [];
function swatch(color) {
  return ui.Label('', {backgroundColor: '#' + color, padding: '7px', margin: '5px 6px 0 8px', border: '1px solid #cccccc'});
}
ORDER.forEach(function(c) {
  boxes[c] = ui.Checkbox({label: NAMES[c] + '  ·  ' + (100 * CAMPUS[c] / total).toFixed(1) + '%', value: true,
    onChange: function() { drawClasses(); }, style: {fontSize: '13px', margin: '4px 0'}});
  panel.add(ui.Panel([swatch(COLORS[c]), boxes[c]], ui.Panel.Layout.flow('horizontal')));
});
var opacity = ui.Slider({min: 0, max: 1, value: 0.65, step: 0.05, style: {width: '180px'},
  onChange: function(v) { lcLayer.setOpacity(v); }});
panel.add(ui.Panel([text('Color strength'), opacity], ui.Panel.Layout.flow('horizontal')));

// The map has three layers. Each tool swaps what is in them instead of adding new ones.
// Slots: 0 = land cover, 1 = tool result, 2 = outline of the selected area
var EMPTY = ee.Image(0).selfMask();
var lcLayer     = ui.Map.Layer(EMPTY, {}, 'Land cover', true, 0.65);
var toolLayer   = ui.Map.Layer(EMPTY, {}, 'Tool result', true, 0.8);
var selectLayer = ui.Map.Layer(EMPTY, {}, 'Selected area');
map.layers().reset([lcLayer, toolLayer, selectLayer]);

// Redraw the land cover with only the checked classes
//   on = a 1 or 0 for each class (checked or not)
//   HIDE every pixel whose class is 0
function drawClasses() {
  var on = NAMES.map(function(_, c) { return boxes[c].getValue() ? 1 : 0; });
  var shown = lc.updateMask(lc.remap([0, 1, 2, 3, 4, 5, 6], on));
  lcLayer.setEeObject(shown);
  lcLayer.setVisParams({min: 0, max: 6, palette: COLORS});
}
drawClasses();

// -------------------------------------------------------------------------
// Tools
//   The dropdown picks a tool. Results go in the "out" panel under it.
// -------------------------------------------------------------------------
panel.add(heading('Explore'));
var T_CLICK = 'Click a building', T_DRAW = 'Draw your own area',
    T_GRID = 'Greenest and grayest areas', T_SHADE = 'Shade gaps';
var picker = ui.Select({items: [T_CLICK, T_DRAW, T_GRID, T_SHADE], value: T_CLICK,
  onChange: function(v) { startTool(v); }, style: {stretch: 'horizontal'}});
var out = ui.Panel();
panel.add(picker).add(out);

var job = 0;        // so a slow answer from an old click can't replace a newer one
var tool = T_CLICK;
var drawing = map.drawingTools();
drawing.setShown(false);
drawing.setLinked(false);

// Stop drawing and erase any shape that was drawn
function clearDrawing() {
  drawing.stop();
  while (drawing.layers().length() > 0) { drawing.layers().remove(drawing.layers().get(0)); }
}
// Draw a yellow outline around the area being counted
function outline(fc) {
  selectLayer.setEeObject(ee.FeatureCollection(fc).style({color: 'ffff00', fillColor: '00000000', width: 3}));
}
// Show a message, or an error, in the results panel
function say(s) { out.clear(); out.add(text(s)); }
function fail(err) { say('Something went wrong. Please try again. (' + err + ')'); }

// Switch tools
//   CLEAR everything the last tool left behind
//   SHOW the land cover only for the click and draw tools, so it doesn't cover the other two
//   START the tool that was picked
function startTool(v) {
  job++; tool = v;
  clearDrawing();
  toolLayer.setEeObject(EMPTY); toolLayer.setVisParams({});
  selectLayer.setEeObject(EMPTY);
  lcLayer.setShown(v === T_CLICK || v === T_DRAW);
  map.style().set('cursor', v === T_GRID || v === T_SHADE ? 'hand' : 'crosshair');
  if (v === T_CLICK) { say('Click any building to see what surrounds it.'); }
  if (v === T_DRAW)  { beginDraw(); }
  if (v === T_GRID)  { showGrid(); }
  if (v === T_SHADE) { showShade(); }
}

// Breakdown of any shape (used by both the click and draw tools)
//   COUNT the pixels of each class inside the shape
//   IF there are none: say the spot is outside campus and stop
//   FOR each class: percent = its pixels / all pixels, area = its pixels x 0.36 m²
//   roof or pavement = hardscape + roof.  plants = grass + trees
//   OUTLINE the shape and list the results
//   (IF the user clicked somewhere else while this was running, throw this answer away)
function breakdown(geom, title, note) {
  var mine = ++job;
  selectLayer.setEeObject(EMPTY);
  say('Adding it up...');
  lc.reduceRegion({reducer: ee.Reducer.frequencyHistogram(), geometry: geom, crs: CRS, scale: 0.6,
    maxPixels: 1e9}).evaluate(function(res, err) {
    if (mine !== job) return;
    if (err) { fail(err); return; }
    var h = (res && res.cls) || {}, sum = 0;
    NAMES.forEach(function(_, c) { sum += h[c] || 0; });
    if (!sum) { say('That spot is outside the mapped part of campus. Try another one.'); return; }
    outline([ee.Feature(geom)]);      // only outline spots that have results
    out.clear();
    out.add(text(title, {fontWeight: 'bold', fontSize: '14px', margin: '6px 8px'}));
    if (note) out.add(text(note, SMALL));
    out.add(text('Roof or pavement: ' + (100 * ((h[0] || 0) + (h[5] || 0)) / sum).toFixed(0) + '%' +
      '   ·   Plants: ' + (100 * ((h[1] || 0) + (h[2] || 0)) / sum).toFixed(0) + '%'));
    ORDER.forEach(function(c) {
      if (!h[c]) return;
      out.add(ui.Panel([swatch(COLORS[c]),
        text(NAMES[c] + ': ' + (100 * h[c] / sum).toFixed(1) + '%  (' + sqft(h[c] * PX_M2) + ')')],
        ui.Panel.Layout.flow('horizontal')));
    });
    out.add(text('Total: ' + sqft(sum * PX_M2) + '. Small areas are rough estimates.', SMALL));
    if (tool === T_DRAW) {
      out.add(ui.Button({label: 'Draw another area', onClick: function() { startTool(T_DRAW); }}));
    }
  });
}

// 1. Click a building
//   FIND the smallest building outline under the click
//   IF there is one:  ring = everything within 30 m of the building, minus the building
//   IF there isn't:   use a 30 m circle around the click
//   RUN the breakdown on that ring or circle
function clickBuilding(pt) {
  var mine = ++job;
  selectLayer.setEeObject(EMPTY);
  say('Looking for a building...');
  var hits = buildings.filterBounds(pt).sort('m2');
  hits.limit(1).evaluate(function(fc, err) {
    if (mine !== job) return;
    if (err) { fail(err); return; }
    if (fc && fc.features && fc.features.length) {
      var shape = ee.Feature(hits.first()).geometry();
      var ring = shape.buffer(AROUND_M, 1).difference(shape, 1);
      breakdown(ring, 'Within 100 feet of this building',
        'The building\'s outline covers about ' + sqft(fc.features[0].properties.m2) + '.');
    } else {
      var circle = pt.buffer(AROUND_M);
      breakdown(circle, 'Within 100 feet of this spot', 'There is no building outline here, so this uses the spot you clicked.');
    }
  });
}

// 2. Draw an area
//   LET the user draw a polygon
//   WHEN they finish: erase the drawing and run the breakdown on that shape
function beginDraw() {
  say('Click the map to place corners. Double-click to finish.');
  drawing.setShape('polygon');
  drawing.draw();
}
drawing.onDraw(function(geom) {
  if (tool !== T_DRAW) return;
  clearDrawing();
  breakdown(geom, 'Your area', 'Only the part inside campus is counted.');
});

// 3. Share of roof and pavement in each square
//   This was worked out ahead of time in 3_app_prep.js:
//       mark each pixel 1 if it is hardscape or roof, 0 if not
//       average those over every 100 m square  ->  0 = no pavement, 1 = all pavement
//   HERE: color the squares from green (0%) to tan (50%) to dark gray (100%)
//   WHEN a square is clicked: read its number and show it as a percent
var grid = ee.Image(GRID_ASSET).select(0).rename('paved');
var GRID_COLORS = ['1a7837', '8cc084', 'e6e2c8', '9a9a9a', '3a3a3a'];
// Legend: a title, a smooth color bar, and labels under it
function legendBar(colors, left, right) {
  var bar = ui.Thumbnail({
    image: ee.Image.pixelLonLat().select('longitude'),
    params: {bbox: [0, 0, 1, 0.1], dimensions: '280x16', format: 'png', min: 0, max: 1, palette: colors},
    style: {width: '280px', height: '16px', margin: '2px 8px', padding: '0'}
  });
  var labels = ui.Panel([
    ui.Label(left,  {fontSize: '12px', color: '555555', margin: '0', width: '93px', textAlign: 'left'}),
    ui.Label('50%', {fontSize: '12px', color: '555555', margin: '0', width: '94px', textAlign: 'center'}),
    ui.Label(right, {fontSize: '12px', color: '555555', margin: '0', width: '93px', textAlign: 'right'})
  ], ui.Panel.Layout.flow('horizontal'), {margin: '0 8px 4px 8px', padding: '0'});
  return ui.Panel([text('Roof and pavement', {fontWeight: 'bold', fontSize: '12px', margin: '6px 8px 0 8px'}), bar, labels]);
}
function gridIntro() {
  out.clear();
  out.add(text('Each square is about 330 feet wide. Darker gray means more roof and pavement. Greener means less.'));
  out.add(legendBar(GRID_COLORS, '0%', '100%'));
  out.add(text('Click a square to see its number. Squares along the edge only count the part inside campus.', SMALL));
}
function showGrid() {
  toolLayer.setEeObject(grid);
  toolLayer.setVisParams({min: 0, max: 1, palette: GRID_COLORS});
  gridIntro();
}
function clickGrid(pt) {
  var mine = ++job;
  grid.reduceRegion({reducer: ee.Reducer.first(), geometry: pt, crs: CRS, scale: GRID_M}).evaluate(function(res, err) {
    if (mine !== job) return;
    if (err) { fail(err); return; }
    gridIntro();
    out.add(res && res.paved !== null && res.paved !== undefined ?
      text('This square is ' + (100 * res.paved).toFixed(0) + '% roof and pavement.', {fontWeight: 'bold', fontSize: '14px'}) :
      text('That spot is outside the mapped part of campus.'));
  });
}

// 4. Pavement with no tree nearby
//   This was worked out ahead of time in 3_app_prep.js:
//       mark everything within 10 m of a tree
//       keep only hardscape that is NOT marked
//       drop any patch smaller than 500 m²
//   HERE: show what's left in orange
//         total area = number of 1 m pixels, turned into acres
//         share = total area / all hardscape on campus
var gaps = ee.Image(GAPS_ASSET).select(0).rename('gap').selfMask();
function showShade() {
  var mine = ++job;
  toolLayer.setEeObject(gaps);
  toolLayer.setVisParams({palette: ['ff7f00']});
  say('Orange areas are pavement more than 30 feet from any tree, in patches of about 5,400 square feet or more.');
  out.add(text('Some of these are roads, sports courts or fire lanes where trees can\'t go. Treat them as places to look, not a planting plan.', SMALL));
  var totalLabel = text('Adding it up...');
  out.add(totalLabel);
  gaps.reduceRegion({reducer: ee.Reducer.count(), geometry: campus, crs: CRS, scale: 1, maxPixels: 1e9})
    .evaluate(function(res, err) {
      if (mine !== job) return;
      totalLabel.setValue(err || !res ? 'The total could not be loaded.' :
        'Total: ' + (res.gap / 4046.86).toFixed(1) + ' acres, or ' +
        (100 * res.gap / CAMPUS[0]).toFixed(0) + '% of campus pavement.');
    });
}

// When the map is clicked, send the click to whichever tool is on
map.onClick(function(p) {
  var pt = ee.Geometry.Point([p.lon, p.lat]);
  if (tool === T_CLICK) clickBuilding(pt);
  if (tool === T_GRID) clickGrid(pt);
});
startTool(T_CLICK);

// -------------------------------------------------------------------------
// About
//   Fixed text. These numbers come from the accuracy assessment (290 points),
//   so update them if the map changes.
// -------------------------------------------------------------------------
panel.add(heading('How accurate is it?'));
panel.add(text('290 random points were checked by eye against the 2022 photo.'));
panel.add(text('•  All seven types: 85% correct (± 4)', SMALL));
panel.add(text('•  Roof or pavement vs. everything else: 94.5% correct (± 3)', SMALL));
panel.add(text('•  Roof and pavement after adjusting for errors: 58% of campus (± 3)', SMALL));
panel.add(text('Roofs and trees are the most reliable. Bare soil is the least reliable and is often really grass or trees.', SMALL));
panel.add(text('The map shows 2022, so newer construction is missing.', SMALL));

panel.add(heading('Data and credits'));
panel.add(text('Made by Brian Booher. This is not an official UCLA map.', SMALL));
panel.add(text('AI Usage: Code was written with AI assistance. I chose the data, corrected the map by hand, labeled the accuracy points, and reviewed the results.', SMALL));
panel.add(text('Aerial photos: USDA NAIP, flown May 11, 2022, from Google Earth Engine', SMALL));
panel.add(text('Height: USGS LiDAR of Los Angeles County, flown 2023–24, downloaded from NOAA', SMALL));
panel.add(text('Building outlines: Google Open Buildings and Microsoft, combined by VIDA (CC BY 4.0 and ODbL)', SMALL));
