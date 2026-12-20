# Islamabad Road Safety Atlas

A Web GIS of road crashes, high-risk road sections and traffic safety infrastructure in Islamabad Capital Territory. The data lives in PostgreSQL with PostGIS. A Flask and GeoAlchemy2 REST API serves it, and a MapLibre GL JS map displays it.

**Live site:** https://islamabad-road-safety-atlas.vercel.app

Web GIS Application final project, COMSATS University Islamabad, by Muhammad Abdullah Hameed (FA23-BRG-040), Aaima Ansar (FA23-BRG-005) and Jarar Haider (FA23-BRG-061).

## What it does

- **Accident hotspot mapping.** Hot spots are found with Getis-Ord Gi* on a 750 m hexagon grid, at 90, 95 and 99% confidence. A crash density heat layer is also available.
- **High-risk road segments.** Every main road is cut into pieces of about 250 m. Each crash counts towards its nearest piece, weighted by severity: fatal 10, injury 3, other 1. The pieces are then ranked.
- **Spatial filtering.** Filter by year, severity, road, crash type, vehicle, CDA zone, free text or the current map view. The map, the charts and the ranking use the same filters.
- **Spatial query tools:**
  - Within a distance: ST_DWithin and ST_Distance.
  - Inside a drawn polygon: ST_Intersects.
  - By CDA zone: ST_Intersects.
  - Along a road corridor: ST_Buffer and ST_Intersects.
  - Pedestrian crossing gaps: ST_Distance with a KNN `<->` lookup.
- **Map functions:**
  - Zoom, pan and layer control.
  - Popups and a details panel.
  - Search across roads, zones, places, facilities and crashes.
  - Streets or satellite basemap, light and dark themes.

## Stack

| Part | Choice |
|---|---|
| Database | PostgreSQL 18, PostGIS 3.6 (Neon in production) |
| Backend | Flask 3.1, SQLAlchemy 2.1, GeoAlchemy2 0.21 |
| Frontend | HTML, CSS and JavaScript modules, MapLibre GL JS 5 |
| Basemaps | OpenFreeMap vector tiles, Esri World Imagery |
| Hosting | Vercel (static files plus one Python function) |

## Project layout

```
api/index.py              Vercel entry point for the Flask API
app/                      Flask app: models (GeoAlchemy2), API routes, DB session
db/01_schema.sql          Tables, constraints and spatial indexes
db/02_analysis.sql        Road segmentation, segment_risk and hotspot_grid views
db/03_spatial_queries.sql The spatial queries written out with explanations
data/                     GeoJSON and CSV layers loaded into the database
data/raw/                 Source crash list, black spots, PBS totals, data review
scripts/                  Fetch OSM, build layers, place crashes, load the database
public/                   The website
public/presentation/      The project presentation (PowerPoint)
docs/                     The project report (Word and PDF)
docs/database/            Every table exported to Excel (one sheet each) and CSV
```

## Run it locally

You need Python 3.12 or later, and PostgreSQL with PostGIS.

```bash
python -m venv .venv
.venv/Scripts/activate            # Windows; use source .venv/bin/activate elsewhere
pip install -r requirements.txt

createdb islamabad_road_safety
psql -d islamabad_road_safety -c "CREATE EXTENSION postgis"
cp .env.example .env              # then set DATABASE_URL

python scripts/load_db.py         # schema, data, segments, views (a few minutes)
python run.py                     # http://localhost:5000
```

To rebuild the data from scratch:

```bash
python scripts/fetch_osm.py raw_osm
python scripts/build_osm.py raw_osm
python scripts/prepare_crashes.py
python scripts/load_db.py
```

To refresh the Excel and CSV export in docs/database (needs `pip install openpyxl`):

```bash
python scripts/export_tables.py
```

## API

Every map layer is GeoJSON. Values sent by the browser reach PostGIS only as bound parameters.

| Endpoint | What it returns |
|---|---|
| `GET /api/crashes` | Crashes. Filters: `from`, `to`, `severity`, `road`, `collision`, `vehicle`, `zone`, `q`, `bbox` |
| `GET /api/crashes/{id}` | One crash, with the distance to the nearest hospital, crossing and signal |
| `GET /api/nearby?lat=&lng=&radius=` | Everything within a radius (ST_DWithin) |
| `POST /api/within` | Everything inside a polygon sent as `{"geometry": …}` (ST_Intersects) |
| `GET /api/corridor?name=&width=` | Crashes inside a buffer around a named road (ST_Buffer) |
| `GET /api/gaps?min_distance=` | Pedestrian crashes far from a crossing or footbridge (ST_Distance) |
| `GET /api/segments`, `/api/segments/top` | Road pieces with risk scores |
| `GET /api/hotspots` | Gi* hexagons |
| `GET /api/infrastructure`, `/api/facilities`, `/api/blackspots`, `/api/zones` | Other layers |
| `GET /api/summary`, `/api/annual`, `/api/search`, `/api/health`, `/api/tables` | Charts, totals, search and status |

## The data, and its limits

No public, geocoded crash register exists for Islamabad. The 63 crashes here come from named news reports between 2020 and 2026. Each one is placed on its named road and keeps the original wording, the source link and a note of how it was placed. Police-registered totals from the Pakistan Bureau of Statistics (about 190 to 260 accidents a year) are included to show how small the mapped sample is.

So the hot spots and the risk ranking show where serious crashes were *reported*. They are not a measured crash rate. The schema and the API would take an official register without changes. See [data/SOURCES.md](data/SOURCES.md) and [data/raw/datasets_review.md](data/raw/datasets_review.md).

## Licences

- Road network, infrastructure, zones and places: © OpenStreetMap contributors, ODbL.
- Basemap tiles: OpenFreeMap and OpenMapTiles. Satellite imagery: Esri.
- MapLibre GL JS: BSD-3-Clause.
- Inter typeface: SIL Open Font License.
