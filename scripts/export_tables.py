"""Export every table and analysis view in DATABASE_URL to Excel and CSV.

Usage: python scripts/export_tables.py   (needs openpyxl: pip install openpyxl)
Writes docs/database/Islamabad-Road-Safety-Atlas-Database.xlsx, one sheet per
table, and docs/database/csv/<table>.csv. Points get longitude and latitude
columns; lines and polygons are written as WKT in EPSG:4326.
"""
import csv
import sys
from pathlib import Path

from dotenv import load_dotenv
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy import text

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from app.db import engine  # noqa: E402

OUT = ROOT / "docs" / "database"
EXCEL_CELL_LIMIT = 32767

TABLES = [
    ("crashes", "Reported road crashes, one row per news report", "News reports 2020 to 2026, source link in source_url"),
    ("blackspots", "Places named as dangerous", "Police, CDA and press statements, source link in source_url"),
    ("annual_statistics", "Police-registered accidents per fiscal year", "Pakistan Bureau of Statistics, through Open Data Pakistan"),
    ("roads", "Main road network", "OpenStreetMap (ODbL)"),
    ("road_segments", "Roads cut into pieces of about 250 m", "Derived in PostGIS by build_road_segments(250)"),
    ("segment_risk", "Analysis view: risk score of every segment", "Derived in PostGIS, db/02_analysis.sql"),
    ("hotspot_grid", "Analysis view: Getis-Ord Gi* on 750 m hexagons", "Derived in PostGIS, db/02_analysis.sql"),
    ("safety_infrastructure", "Signals, crossings, footbridges and other features", "OpenStreetMap (ODbL)"),
    ("emergency_facilities", "Hospitals, police and fire stations", "OpenStreetMap (ODbL)"),
    ("zones", "CDA planning zones", "OpenStreetMap (ODbL)"),
    ("study_area", "Islamabad Capital Territory boundary", "OpenStreetMap relation 358002 (ODbL)"),
    ("places", "Place names used by the search", "OpenStreetMap (ODbL)"),
]


def read(conn, table):
    geom_type = conn.execute(
        text("SELECT type FROM geometry_columns WHERE f_table_name = :t"), {"t": table}
    ).scalar()
    cols = [c for c in conn.execute(text(f"SELECT * FROM {table} LIMIT 0")).keys() if c != "geom"]
    select = [f'"{c}"' for c in cols]
    if geom_type == "POINT":
        select += ["round(ST_X(geom)::numeric, 6) AS longitude", "round(ST_Y(geom)::numeric, 6) AS latitude"]
    elif geom_type:
        select.append("ST_AsText(geom) AS geometry_wkt")
    order = "fiscal_year" if table == "annual_statistics" else "id"
    result = conn.execute(text(f"SELECT {', '.join(select)} FROM {table} ORDER BY {order}"))
    return list(result.keys()), [list(r) for r in result]


def main():
    (OUT / "csv").mkdir(parents=True, exist_ok=True)
    book = Workbook()
    about = book.active
    about.title = "About"
    about.append(["Islamabad Road Safety Atlas: database export"])
    about.append(["Every table and analysis view in the PostGIS database. Coordinates are WGS 84 (EPSG:4326)."])
    about.append([])
    about.append(["Sheet", "Contents", "Source", "Rows"])
    head = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor="1B1931")

    with engine.connect() as conn:
        for table, contents, source in TABLES:
            cols, rows = read(conn, table)
            with open(OUT / "csv" / f"{table}.csv", "w", newline="", encoding="utf-8-sig") as f:
                writer = csv.writer(f)
                writer.writerow(cols)
                writer.writerows(rows)

            sheet = book.create_sheet(table)
            sheet.append(cols)
            for row in rows:
                # Excel caps a cell at 32,767 characters; the full shape stays in the CSV.
                sheet.append([
                    "(too long for Excel: see the CSV file)" if isinstance(v, str) and len(v) > EXCEL_CELL_LIMIT else v
                    for v in row
                ])
            for cell in sheet[1]:
                cell.font, cell.fill = head, fill
            sheet.freeze_panes = "A2"
            for i, name in enumerate(cols, start=1):
                width = max([len(str(name))] + [len(str(r[i - 1] or "")) for r in rows[:200]])
                sheet.column_dimensions[sheet.cell(1, i).column_letter].width = min(max(width + 2, 8), 60)
            about.append([table, contents, source, len(rows)])
            print(f"{table:24} {len(rows):6} rows")

    about["A1"].font = Font(bold=True, size=14)
    for cell in about[4]:
        cell.font, cell.fill = head, fill
    for col, width in zip("ABCD", (24, 52, 58, 8)):
        about.column_dimensions[col].width = width
    for row in about.iter_rows(min_row=5):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
    book.save(OUT / "Islamabad-Road-Safety-Atlas-Database.xlsx")
    print("written", OUT)


if __name__ == "__main__":
    main()
