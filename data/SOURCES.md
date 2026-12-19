# Data sources

| Layer | File | Source | Records |
|---|---|---|---|
| Territory boundary | `ict_boundary.geojson` | OpenStreetMap relation 358002 | 1 |
| CDA zones | `cda_zones.geojson` | OpenStreetMap relations 16347296 to 16347300 | 5 |
| Roads | `roads.geojson` | OpenStreetMap, motorway to tertiary, including links | 3,805 |
| Safety infrastructure | `safety_infrastructure.geojson` | OpenStreetMap signals, crossings, footbridges, cameras, calming, lamps, stops and roundabouts | 740 |
| Emergency facilities | `emergency_facilities.geojson` | OpenStreetMap hospitals, police and fire stations | 120 |
| Places | `places.geojson` | OpenStreetMap place names, used for search and labels | 146 |
| Crashes | `crashes.csv` | News reports, listed per row with a link | 63 |
| Black spots | `blackspots.csv` | Places named as dangerous by police, the CDA or the press | 17 |
| Yearly totals | `raw/pbs_traffic_accidents_islamabad.csv` | Pakistan Bureau of Statistics, through Open Data Pakistan | 8 years |

OpenStreetMap data © OpenStreetMap contributors, available under the Open Database Licence.

## Crashes

Each row in `raw/crashes_reported.csv` is one crash taken from one news report. It records the date, the place as written, the number killed and injured, the vehicles and the type of collision. `scripts/prepare_crashes.py` turns these rows into `crashes.csv`.

**Outlets:**
- Dawn: 30
- Express Tribune: 7
- The News: 4
- UrduPoint: 4
- The Nation: 3
- Two each: Geo News, Dunya News, INP, Daily Ausaf, 24 News HD
- One each: ARY News, ProPakistani, Minute Mirror, Pakistan Observer

**How each crash was placed:**
1. When a report names a junction, flyover, chowk or landmark that is mapped in OpenStreetMap, the crash starts at that feature.
2. When it names two crossing roads, the crash starts at their intersection.
3. The point is then moved onto the named road if that road is within 1.5 km. Typical move: 127 m.
4. When the report names only a sector or an area, the point stays at the centre of that area and is marked `sector` precision.

The `placement` column records which of these steps was used for each crash. The `lat_reported` and `lon_reported` columns keep the first estimate.

**Precision:**
- 27 crashes are placed at a junction.
- 23 are on a stretch of road.
- 13 are only as precise as a sector or an area.

## What is missing

The Islamabad Traffic Police, ICT Police, the capital's emergency service and the motorway police do not publish crash records with locations. Many crashes never reach the news. Those that do tend to be serious, urban and on main roads. The mapped crashes are therefore a sample biased towards fatal crashes on well-known roads. They are not a census. `raw/datasets_review.md` lists every public dataset that was checked.
