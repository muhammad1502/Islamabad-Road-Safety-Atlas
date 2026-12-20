# Database export

Every table and analysis view in the PostGIS database, exported for readers who do not run PostgreSQL.

- `Islamabad-Road-Safety-Atlas-Database.xlsx`: one sheet per table, plus an About sheet with each table's source and row count.
- `csv/`: the same tables as CSV files (UTF-8).

Coordinates are WGS 84 (EPSG:4326). Point tables have `longitude` and `latitude` columns. Lines and polygons are in `geometry_wkt` as WKT text.

| File | Rows | What it holds |
|---|---:|---|
| crashes | 63 | Reported crashes, with the link to each news report |
| blackspots | 17 | Places named as dangerous by the police, the CDA or the press |
| annual_statistics | 8 | Police-registered accidents per fiscal year (PBS) |
| roads | 3,805 | Main road network (OpenStreetMap) |
| road_segments | 7,845 | Roads cut into pieces of about 250 m |
| segment_risk | 7,845 | Risk score and level of every segment |
| hotspot_grid | 745 | Getis-Ord Gi* z-score of every 750 m hexagon |
| safety_infrastructure | 740 | Signals, crossings, footbridges and other features |
| emergency_facilities | 120 | Hospitals, police and fire stations |
| zones | 5 | CDA planning zones |
| study_area | 1 | Islamabad Capital Territory boundary |
| places | 146 | Place names used by the search |

## Opening the files

- **Excel:** open the workbook directly. CSV files open in Excel too; they are saved with a byte-order mark so Urdu and other non-ASCII names show correctly.
- **QGIS:** Layer > Add Layer > Add Delimited Text Layer. For point tables pick `longitude` as X and `latitude` as Y; for the others choose "Well known text (WKT)" and the `geometry_wkt` field. Set the CRS to EPSG:4326.

## Updating

The export is made from the live database by `scripts/export_tables.py`, so it always matches it:

```bash
pip install openpyxl
python scripts/export_tables.py
```
