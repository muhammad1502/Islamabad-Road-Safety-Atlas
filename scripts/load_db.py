"""Create the schema and load every layer into the database in DATABASE_URL.

Usage: python scripts/load_db.py
Same result as running db/01_schema.sql in pgAdmin and importing the files in
data/, then db/02_analysis.sql. Safe to run again: it starts from empty tables.
"""
import csv
import json
import sys
from datetime import date
from pathlib import Path

from dotenv import load_dotenv
from geoalchemy2.shape import from_shape
from shapely.geometry import MultiPolygon, Point, shape
from sqlalchemy import text

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from app import models as m  # noqa: E402
from app.db import Session, engine  # noqa: E402


def features(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf8"))["features"]


def multi(geom):
    return geom if geom.geom_type == "MultiPolygon" else MultiPolygon([geom])


def blank_to_none(value):
    value = (value or "").strip()
    return value or None


def int_or_none(value):
    value = (value or "").strip()
    return int(value) if value.isdigit() else None


def parse_date(value):
    value = value.strip()
    if len(value) == 7:
        return date.fromisoformat(value + "-01"), "month"
    return date.fromisoformat(value), "day"


def run_sql(path):
    # Straight to the driver with no parameters, so a "%" in an SQL comment is not read as a placeholder.
    with engine.begin() as conn:
        conn.connection.cursor().execute((ROOT / path).read_text(encoding="utf8"))
    print(f"ran {path}")


run_sql("db/01_schema.sql")

with Session.begin() as s:
    for f in features("ict_boundary.geojson"):
        s.add(m.StudyArea(name=f["properties"]["name"], osm_id=f["properties"]["osm_id"], geom=from_shape(multi(shape(f["geometry"])), 4326)))
    for f in features("cda_zones.geojson"):
        s.add(m.Zone(name=f["properties"]["name"], osm_id=f["properties"]["osm_id"], geom=from_shape(multi(shape(f["geometry"])), 4326)))
    for f in features("roads.geojson"):
        s.add(m.Road(**f["properties"], geom=from_shape(shape(f["geometry"]), 4326)))
    for f in features("safety_infrastructure.geojson"):
        s.add(m.SafetyInfrastructure(**f["properties"], geom=from_shape(shape(f["geometry"]), 4326)))
    for f in features("emergency_facilities.geojson"):
        s.add(m.EmergencyFacility(**f["properties"], geom=from_shape(shape(f["geometry"]), 4326)))
    for f in features("places.geojson"):
        s.add(m.Place(**f["properties"], geom=from_shape(shape(f["geometry"]), 4326)))

    with open(ROOT / "data" / "crashes.csv", encoding="utf8", newline="") as fh:
        for row in csv.DictReader(fh):
            occurred_on, precision = parse_date(row["date"])
            s.add(m.Crash(
                occurred_on=occurred_on, date_precision=precision,
                location_text=row["location_text"].strip(), road_name=blank_to_none(row["road"]),
                landmark=blank_to_none(row["landmark"]),
                fatalities=int_or_none(row["fatalities"]), injuries=int_or_none(row["injuries"]),
                severity=row["severity"].strip(), vehicles=blank_to_none(row["vehicles"]),
                collision_type=blank_to_none(row["collision_type"]),
                geocode_precision=row["geocode_precision"].strip(), placement=row["placement"].strip(),
                collision_detail=blank_to_none(row["collision_detail"]),
                source_name=row["source_name"].strip(), source_url=row["source_url"].strip(),
                headline=blank_to_none(row["headline"]),
                geom=from_shape(Point(float(row["lon"]), float(row["lat"])), 4326),
            ))

    with open(ROOT / "data" / "raw" / "pbs_traffic_accidents_islamabad.csv", encoding="utf-8-sig", newline="") as fh:
        for row in csv.reader(fh):
            if not row or not row[0][:4].isdigit():
                continue  # header row
            year, total, fatal, nonfatal, killed, injured, vehicles = (v.strip() for v in row[:7])
            s.add(m.AnnualStatistic(
                fiscal_year=year, accidents=int(total), fatal_accidents=int(fatal), nonfatal_accidents=int(nonfatal),
                killed=int(killed), injured=int(injured), vehicles_involved=int_or_none(vehicles),
                source="Pakistan Bureau of Statistics, via Open Data Pakistan",
            ))

    with open(ROOT / "data" / "blackspots.csv", encoding="utf8", newline="") as fh:
        for row in csv.DictReader(fh):
            s.add(m.Blackspot(
                name=row["name"].strip(), road_name=blank_to_none(row["road"]), reason=blank_to_none(row["reason"]),
                source_name=row["source_name"].strip(), source_url=row["source_url"].strip(),
                source_date=blank_to_none(row["source_date"]),
                geom=from_shape(Point(float(row["lon"]), float(row["lat"])), 4326),
            ))

run_sql("db/02_analysis.sql")
with engine.begin() as conn:
    segments = conn.execute(text("SELECT build_road_segments(250)")).scalar()
    conn.exec_driver_sql("REFRESH MATERIALIZED VIEW segment_risk; REFRESH MATERIALIZED VIEW hotspot_grid; ANALYZE;")
    outside = conn.execute(text(
        "SELECT count(*) FROM crashes c WHERE NOT EXISTS (SELECT 1 FROM study_area a WHERE ST_Intersects(a.geom, c.geom))"
    )).scalar()
    counts = conn.execute(text("""
        SELECT (SELECT count(*) FROM roads), (SELECT count(*) FROM crashes), (SELECT count(*) FROM blackspots),
               (SELECT count(*) FROM safety_infrastructure), (SELECT count(*) FROM emergency_facilities),
               (SELECT count(*) FROM hotspot_grid), (SELECT count(*) FROM hotspot_grid WHERE gi_z >= 1.96)
    """)).one()

print(f"{segments} road segments")
print("roads {} | crashes {} | blackspots {} | infrastructure {} | facilities {} | hexagons {} ({} hot at 95%)".format(*counts))
if outside:
    sys.exit(f"{outside} crash points fall outside Islamabad Capital Territory: check their coordinates.")
