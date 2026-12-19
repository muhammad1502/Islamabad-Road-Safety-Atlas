"""Turn the raw Overpass API downloads into the GeoJSON layers in data/.

Usage: python scripts/build_osm.py <folder with the Overpass JSON files>

The Overpass queries that produced the inputs are listed in data/SOURCES.md.
"""
import json
import sys
from pathlib import Path

from shapely.geometry import LineString, MultiPolygon, Point, mapping
from shapely.ops import polygonize, unary_union

RAW = Path(sys.argv[1])
OUT = Path(__file__).resolve().parent.parent / "data"
OUT.mkdir(exist_ok=True)


def load(name):
    return json.loads((RAW / name).read_text(encoding="utf8"))["elements"]


def name_of(tags):
    return tags.get("name:en") or tags.get("name") or None


def rounded(geom):
    # 6 decimals is about 0.1 m, more than OSM's own precision.
    def r(c):
        return [round(c[0], 6), round(c[1], 6)] if isinstance(c[0], float) else [r(x) for x in c]

    g = mapping(geom)
    return {"type": g["type"], "coordinates": r(json.loads(json.dumps(g["coordinates"])))}


def relation_polygon(rel):
    lines = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]]) for m in rel["members"] if m["type"] == "way" and m.get("role") in ("outer", "")]
    polys = list(polygonize(unary_union(lines)))
    merged = unary_union(polys)
    return merged if merged.geom_type == "MultiPolygon" else MultiPolygon([merged])


def write(name, features):
    (OUT / name).write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False), encoding="utf8")
    print(f"{name}: {len(features)} features")


def feature(geom, props):
    return {"type": "Feature", "geometry": rounded(geom), "properties": props}


boundary = load("boundary.json")[0]
write("ict_boundary.geojson", [feature(relation_polygon(boundary), {"name": "Islamabad Capital Territory", "osm_id": boundary["id"]})])

zones = sorted(load("zones.json"), key=lambda e: e["tags"].get("name:en", ""))
write("cda_zones.geojson", [feature(relation_polygon(z), {"name": z["tags"].get("name:en"), "osm_id": z["id"]}) for z in zones])

roads = []
for w in load("roads.json"):
    t = w["tags"]
    if len(w.get("geometry", [])) < 2:
        continue
    lanes = t.get("lanes", "")
    speed = t.get("maxspeed", "").split()[0] if t.get("maxspeed") else ""
    roads.append(feature(LineString([(p["lon"], p["lat"]) for p in w["geometry"]]), {
        "osm_id": w["id"],
        "name": name_of(t),
        "ref": t.get("ref"),
        "road_class": t["highway"].replace("_link", ""),
        "is_link": t["highway"].endswith("_link"),
        "oneway": t.get("oneway") == "yes",
        "lanes": int(lanes) if lanes.isdigit() else None,
        "maxspeed_kmh": int(speed) if speed.isdigit() else None,
        "lit": {"yes": True, "no": False}.get(t.get("lit")),
        "surface": t.get("surface"),
        "bridge": t.get("bridge") == "yes",
    }))
write("roads.geojson", roads)

infra, facilities = [], []
seen = set()
for e in load("infra.json"):
    t = e["tags"]
    lon, lat = (e["lon"], e["lat"]) if e["type"] == "node" else (e["center"]["lon"], e["center"]["lat"])
    amenity = t.get("amenity")
    if amenity in ("hospital", "police", "fire_station"):
        if not name_of(t):
            continue
        facilities.append(feature(Point(lon, lat), {
            "osm_id": e["id"], "osm_type": e["type"], "name": name_of(t),
            "kind": {"hospital": "Hospital", "police": "Police", "fire_station": "Fire station"}[amenity],
            "emergency": t.get("emergency") == "yes",
        }))
        continue
    hw = t.get("highway")
    if t.get("traffic_calming"):
        kind, detail = "Traffic calming", t["traffic_calming"].replace("_", " ")
    elif hw == "traffic_signals":
        kind, detail = "Traffic signal", None
    elif hw == "crossing" or t.get("footway") == "crossing":
        kind, detail = "Pedestrian crossing", t.get("crossing")
    elif hw in ("footway", "steps") and t.get("bridge"):
        kind, detail = "Footbridge", None
    elif hw == "speed_camera":
        kind, detail = "Speed camera", None
    elif hw == "street_lamp":
        kind, detail = "Street lamp", None
    elif hw == "bus_stop":
        kind, detail = "Bus stop", None
    elif hw == "mini_roundabout" or t.get("junction") == "roundabout":
        kind, detail = "Roundabout", None
    else:
        continue
    key = (kind, round(lon, 4), round(lat, 4))
    # Roundabouts are drawn as several ways; keep one point per junction.
    if kind == "Roundabout" and key in seen:
        continue
    seen.add(key)
    infra.append(feature(Point(lon, lat), {"osm_id": e["id"], "osm_type": e["type"], "kind": kind, "detail": detail, "name": name_of(t)}))
write("safety_infrastructure.geojson", infra)
write("emergency_facilities.geojson", facilities)

places = []
for e in load("places.json"):
    if e["type"] != "node" or not name_of(e["tags"]):
        continue
    places.append(feature(Point(e["lon"], e["lat"]), {"osm_id": e["id"], "name": name_of(e["tags"]), "place": e["tags"]["place"]}))
write("places.geojson", places)
