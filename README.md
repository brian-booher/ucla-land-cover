# UCLA Land Cover Explorer

An interactive map of what UCLA land cover composition, built in Google Earth Engine with public data.

**[Open the app](https://sapient-flare-468003-d4.projects.earthengine.app/view/ucla-land-cover-explorer-brian-booher)**

The map sorts campus into seven land cover types: roof, ground hardscape, tree canopy, grass, bare soil, synthetic turf and water. The app allows you to:

1. Click a building to see the land cover within 100 feet of it
2. Draw your own area and get its land cover composition
3. See grids of campus and their hardscape vs vegetation rates
4. See areas with limited shade (areas more than 30 feet from any tree)

## Results

Roof and pavement cover an estimated **57.8% ± 2.9%** of campus.

| Accuracy check (290 random points) | Result |
| --- | --- |
| All seven classes | 84.9% ± 4.1% |
| Roof or pavement vs. everything else | 94.5% ± 2.9% |
| Kappa | 0.73 |

| Class | Mapped area | Adjusted area | User's accuracy | Producer's accuracy |
| --- | --- | --- | --- | --- |
| Roof | 29.0% | 33.9% ± 3.0 | 98.5% | 84.4% |
| Ground hardscape | 29.4% | 24.0% ± 3.5 | 75.0% | 91.9% |
| Tree canopy | 28.3% | 29.7% ± 3.0 | 89.7% | 85.5% |
| Grass | 8.5% | 7.3% ± 2.1 | 61.1% | 71.4% |
| Synthetic turf | 2.8% | 2.8% | 100% | 100% |
| Bare soil | 1.7% | 2.2% ± 1.5 | 35.9% | 29.0% |
| Water | 0.2% | 0.2% | 100% | 100% |

Ranges are 95% confidence intervals. Turf and water were outlined by hand and checked with only 14 and 10 points.

## How it works

1. **Height.** USGS LiDAR points were turned into ground and surface elevation in ArcGIS Pro. Subtracting them gives the height of everything above ground.
2. **Classification.** A set of rules sorts each 0.6 m pixel using greenness (NDVI), height, texture and building outlines.
3. **Manual corrections.** Turf, water, missed roofs and some natural ground were outlined by hand.
4. **Accuracy check.** 300 random points were labeled from the 2022 photo without seeing the map's answer. Ten were too unclear to label.

## Files

| File | What it does |
| --- | --- |
| `1_land_cover_v6.js` | Makes the land cover map |
| `2_accuracy_assessment.js` | Picks random points, collects labels and calculates accuracy |
| `3_app_prep.js` | Saves the grid and shade gaps so the app loads quickly |
| `4_explorer_app.js` | The public app |
| `accuracy_points.csv` | The 290 labeled points |

The scripts run in the [Earth Engine Code Editor](https://code.earthengine.google.com). The app script runs as is, because its map files are public. The land cover script also needs the LiDAR height layer and the hand-drawn shapes, which are not included here.

## Limitations

- The NAIP imagery used is from 2022, and the background image from Google Earth is more recent, so newer construction or changes on campus    after 2022 could be missed.
- Bare soil is unreliable, and it is often really grass or trees.
- Errors are most common along building and tree edges.
- Shade gaps only consider trees. Some are roads or sports courts where trees can't go.
- This study uses NAIP as a relative index rather than being calibrated to a surface reflectance, so an accuracy assessment was used to verify land cover.


## Data

- Aerial photos: USDA NAIP, flown May 11, 2022, from Google Earth Engine
- Height: USGS LiDAR of Los Angeles County, 2023–24, downloaded from [NOAA](https://coast.noaa.gov/dataviewer/)
- Building outlines: Google Open Buildings and Microsoft, [combined by VIDA](https://gee-community-catalog.org/projects/global_buildings/) (CC BY 4.0 and ODbL)

## About

Made by Brian Booher. This is not an official UCLA map.

**AI usage:** Code was written with AI assistance. I chose the data, corrected the map by hand, labeled the accuracy points, and reviewed the results.
