"""Clean the compiled crash and black-spot records and place them on the road network.

Usage: python scripts/prepare_crashes.py
Reads  data/raw/crashes_reported.csv and data/raw/blackspots_reported.csv
Writes data/crashes.csv and data/blackspots.csv

Points in the raw files were placed by hand from each report's wording, so
they can sit a few hundred metres off the carriageway. When a report names a
road that exists in OpenStreetMap, the point is moved to the closest spot on
that road, but only if it is within 1.5 km; otherwise it is left where it was.
Where the report names a junction or landmark that is mapped in OpenStreetMap,
that feature's position (ANCHORS) is used as the starting point instead.
"""
import csv
import json
import math
import re
from pathlib import Path

from shapely.geometry import Point, shape
from shapely.ops import nearest_points, unary_union

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SNAP_LIMIT_M = 1500

# Reported road name -> (name shown on the site, OSM road to snap to or None).
ROADS = {
    "Islamabad Expressway": ("Islamabad Expressway", "Islamabad Expressway"),
    "Islamabad Expressway / Murree Road": ("Islamabad Expressway", "Islamabad Expressway"),
    "Islamabad Expressway area": ("Islamabad Expressway", None),
    "Kashmir Highway / Islamabad Expressway": ("Islamabad Expressway", None),
    "Srinagar Highway": ("Srinagar Highway", "Srinagar Highway"),
    "Kashmir Highway / Srinagar Highway": ("Srinagar Highway", "Srinagar Highway"),
    "Margalla Road": ("Margalla Road", "Khayaban-e-Iqbal"),
    "Jinnah Avenue": ("Jinnah Avenue", "Jinnah Avenue"),
    "Jinnah Avenue (Metro corridor)": ("Jinnah Avenue", "Jinnah Avenue"),
    "Jinnah Avenue / 7th Avenue": ("Jinnah Avenue", None),
    "IJP Road": ("IJP Road", "IJP Road"),
    "GT Road": ("GT Road", "Grand Trunk Road"),
    "Peshawar Road (GT Road N-5)": ("GT Road", "Grand Trunk Road"),
    "Peshawar Road": ("Peshawar Road", None),
    "Murree Road": ("Murree Road", "Murree Road"),
    "Park Road": ("Park Road", "Park Road"),
    "Constitution Avenue": ("Constitution Avenue", "Constitution Avenue"),
    "Kirpa Road": ("Kirpa Road", "Kirpa Road"),
    "Shahdara Road": ("Shahdara Road", None),
    "Shakarparian Road": ("Shakarparian Road", None),
    "9th Avenue": ("9th Avenue", "Agha Shahi (9th) Avenue"),
    "Club Road": ("Club Road", "Club Road"),
    "Lehtrar Road (inferred)": ("Lehtrar Road", "Lehtrar Road"),
    "Red Zone (Marriott to Secretariat Chowk)": ("Constitution Avenue", None),
}

# Crash id -> position of the named junction or landmark in OpenStreetMap
# (looked up with the Overpass API, December 2026), and its OSM name.
ANCHORS = {
    "INC004": (33.6493, 72.9066, "Tarnol"),
    "INC006": (33.5212, 73.1582, "Giga Mall"),
    "INC018": (33.6531, 73.1091, "Sohan"),
    "INC020": (33.6293, 73.1136, "Khanna Pul"),
    "INC025": (33.6253, 72.9700, "Golra Mor"),
    "INC026": (33.6646, 73.0871, "Faizabad"),
    "INC027": (33.5115, 73.1810, "T-Chowk Flyover"),
    "INC030": (33.7225, 73.0826, "China Chowk Underpass"),
    "INC033": (33.6319, 72.9386, "26 Number Chungi"),
    "INC034": (33.6359, 73.0323, "Mandi Morr"),
    "INC035": (33.6253, 72.9700, "Golra Mor"),
    "INC037": (33.7294, 73.0933, "D-Chowk"),
    "INC045": (33.6647, 73.1525, "Chatha Bakhtawar"),
    "INC046": (33.6319, 72.9386, "26 Number Chungi"),
    "INC048": (33.6359, 73.0323, "Mandi Morr"),
    "INC049": (33.6847, 73.0469, "Peshawar Morr"),
    "INC051": (33.6685, 72.8694, "Sangjani Toll Plaza"),
    "INC053": (33.7215, 73.0780, "Metro Bus Terminal Shaheed-E-Millat"),
    "INC056": (33.7247, 73.0844, "Parade Ground Station"),
    "INC059": (33.7224, 73.1006, "Radio Pakistan"),
    "INC060": (33.7393, 73.0557, "Daman-e-Koh"),
    "INC063": (33.6056, 73.1312, "Koral Chowk"),
}
# Junctions of two mapped roads, worked out from the road lines themselves.
CROSSINGS = {"INC001": ("Khayaban-e-Iqbal", "Faisal Avenue", "Margalla Road and Faisal Avenue junction")}

# Free-text crash descriptions grouped into a short list, checked in order.
COLLISIONS = [
    ("Pedestrian struck", r"pedestrian|students struck|struck man"),
    ("Head-on", r"head-on|crossed median"),
    ("Rear-end", r"rear-end"),
    ("Ran off road or hit object", r"overturn|ran off|fell into|fixed object|hit pole|sidewalk|lost control"),
    ("Vehicle hit motorcycle", r"motorcycl|scooter"),
    ("Multi-vehicle", r"multi-vehicle"),
    ("Two-vehicle collision", r"struck|collision|collided|crashed into|side impact"),
]

VEHICLES = [
    ("motorcycle", r"motorcycle|scooter|motorcyclist"), ("car", r"\bcar\b|mehran|corolla|civic|bmw|aqua|khyber"),
    ("SUV", r"suv|land cruiser|hilux|revo"), ("truck", r"truck|dumper|trailer|tractor|crane"),
    ("bus", r"\bbus\b|metro"), ("van", r"van|wagon|coaster|hiace|carry|pickup|rickshaw"),
]


def metres_per_degree(lat):
    return 111_320 * math.cos(math.radians(lat)), 110_540


def distance_m(a, b):
    kx, ky = metres_per_degree((a.y + b.y) / 2)
    return math.hypot((a.x - b.x) * kx, (a.y - b.y) * ky)


roads_by_name = {}
for f in json.loads((DATA / "roads.geojson").read_text(encoding="utf8"))["features"]:
    p = f["properties"]
    if p["name"] and not p["is_link"]:
        roads_by_name.setdefault(p["name"], []).append(shape(f["geometry"]))
roads_by_name = {k: unary_union(v) for k, v in roads_by_name.items()}


def snap(lon, lat, osm_name):
    here = Point(lon, lat)
    if not osm_name:
        return here, None
    on_road = nearest_points(roads_by_name[osm_name], here)[0]
    d = distance_m(here, on_road)
    return (on_road, round(d)) if d <= SNAP_LIMIT_M else (here, None)


def category(text, table):
    for label, pattern in table:
        if re.search(pattern, text or "", re.I):
            return label
    return None


rows = []
with open(DATA / "raw" / "crashes_reported.csv", encoding="utf8", newline="") as fh:
    for r in csv.DictReader(fh):
        shown, osm = ROADS.get(r["road"], (None, None))
        if r["road"] and r["road"] not in ROADS and "sector road" not in r["road"]:
            raise SystemExit(f"{r['id']}: no mapping for road {r['road']!r}")
        lon, lat, placement = float(r["lon"]), float(r["lat"]), "Placed from the report's wording"
        if r["id"] in ANCHORS:
            lat, lon, osm_name = ANCHORS[r["id"]]
            placement = f"OpenStreetMap feature '{osm_name}'"
        if r["id"] in CROSSINGS:
            a, b, label = CROSSINGS[r["id"]]
            hit = roads_by_name[a].intersection(roads_by_name[b])
            hit = hit if hit.geom_type == "Point" else min(hit.geoms, key=lambda g: distance_m(g, Point(lon, lat)))
            lon, lat, placement, osm = hit.x, hit.y, f"OpenStreetMap junction of {label}", None
        where, moved = Point(lon, lat), None
        if r["geocode_precision"] in ("intersection", "road-section"):
            where, moved = snap(lon, lat, osm)
            if moved is not None:
                placement += f", moved {moved} m onto {shown}"
        vehicles = sorted({label for label, pattern in VEHICLES if re.search(pattern, r["vehicles"], re.I)})
        rows.append({
            "id": r["id"], "date": r["date"], "location_text": r["location_text"], "road": shown or "",
            "landmark": r["landmark"], "lat": round(where.y, 6), "lon": round(where.x, 6),
            "lat_reported": r["lat"], "lon_reported": r["lon"], "snapped_m": "" if moved is None else moved, "placement": placement,
            "geocode_precision": r["geocode_precision"], "fatalities": r["fatalities"], "injuries": r["injuries"],
            "severity": r["severity"], "vehicles": "; ".join(vehicles),
            "collision_type": category(r["collision_type"], COLLISIONS) or ("" if not r["collision_type"] else "Other"),
            "collision_detail": r["collision_type"], "source_name": r["source_name"], "source_url": r["source_url"],
            "headline": r["headline"],
        })

with open(DATA / "crashes.csv", "w", encoding="utf8", newline="") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0]))
    w.writeheader()
    w.writerows(rows)

spots = []
with open(DATA / "raw" / "blackspots_reported.csv", encoding="utf8", newline="") as fh:
    for r in csv.DictReader(fh):
        spots.append({k: r[k] for k in ("id", "name", "road", "lat", "lon", "reason", "source_name", "source_url", "source_date")})
with open(DATA / "blackspots.csv", "w", encoding="utf8", newline="") as fh:
    w = csv.DictWriter(fh, fieldnames=list(spots[0]))
    w.writeheader()
    w.writerows(spots)

snapped = [r for r in rows if r["snapped_m"] != ""]
print(f"{len(rows)} crashes, {len(snapped)} moved onto their named road "
      f"(median {sorted(r['snapped_m'] for r in snapped)[len(snapped) // 2]} m); {len(spots)} black spots")
