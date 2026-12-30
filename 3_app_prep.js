// =========================================================================
// PREP FOR THE LAND COVER EXPLORER APP — run once
// Saves the grid and the shade gaps as assets so the app loads them right away.
// Run both tasks in the Tasks tab. Run this again only if the land cover map changes.
// =========================================================================
var FOLDER = 'projects/sapient-flare-468003-d4/assets/';
var CRS = 'EPSG:26911';
var GRID_M = 100;        // size of each grid square
var SHADE_M = 10;        // pavement farther than this from any tree
var MIN_GAP_M2 = 500;    // smallest shade gap to keep

var lc = ee.Image(FOLDER + 'UCLA_landcover_v6_campus').select(0).rename('cls');
var campus = lc.geometry();

// Share of roof and pavement in each square
//   paved = 1 where the class is hardscape (0) or roof (5), and 0 everywhere else
//   grid  = the average of paved in every 100 m square, so 0.7 means 70% paved
var paved = lc.eq(0).or(lc.eq(5)).rename('paved');
var grid = paved.toFloat().setDefaultProjection(lc.projection())
  .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 65535})
  .reproject({crs: CRS, scale: GRID_M});

// Pavement with no tree nearby
//   lc1m     = the land cover map at 1 m, so 1 pixel = 1 square meter
//   nearTree = 1 anywhere within 10 m of a tree pixel (class 2)
//   bare     = hardscape that is not near a tree
//   gaps     = bare patches of at least 500 connected pixels (500 m²)
var lc1m = lc.reproject({crs: CRS, scale: 1});
var nearTree = lc1m.eq(2).unmask(0).focalMax({radius: SHADE_M, kernelType: 'circle', units: 'meters'});
var bare = lc1m.eq(0).and(nearTree.eq(0)).selfMask();
var gaps = bare.updateMask(bare.connectedPixelCount(1024, true).gte(MIN_GAP_M2)).rename('gap')
  .reproject({crs: CRS, scale: 1});

// Save both as assets. The grid holds percentages, so zoomed-out pixels are averaged.
// The gaps are yes/no, so zoomed-out pixels use the most common value.
Export.image.toAsset({
  image: grid, description: 'UCLA_paved_grid_v6', assetId: FOLDER + 'UCLA_paved_grid_v6',
  region: campus, crs: CRS, scale: GRID_M, maxPixels: 1e9
});
Export.image.toAsset({
  image: gaps.toByte(), description: 'UCLA_shade_gaps_v6', assetId: FOLDER + 'UCLA_shade_gaps_v6',
  region: campus, crs: CRS, scale: 1, maxPixels: 1e9, pyramidingPolicy: {'.default': 'mode'}
});
print('Go to the Tasks tab and run UCLA_paved_grid_v6 and UCLA_shade_gaps_v6.');
