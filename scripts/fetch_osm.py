"""Download the OpenStreetMap layers for Islamabad Capital Territory from Overpass.

Usage: python scripts/fetch_osm.py <raw-folder>
Then:  python scripts/build_osm.py <raw-folder>

OpenStreetMap changes daily, so counts from a fresh download will differ a little
from the ones in data/.
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
ICT = "rel(358002);map_to_area->.ict;"
QUERIES = {
    "boundary.json": "[out:json][timeout:120];rel(358002);out geom;",
    "zones.json": "[out:json][timeout:120];rel(id:16347296,16347297,16347298,16347299,16347300);out geom;",
    "roads.json": f"""[out:json][timeout:300];{ICT}
        way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](area.ict);out geom tags;""",
    "infra.json": f"""[out:json][timeout:300];{ICT}
        (node["highway"~"^(traffic_signals|crossing|speed_camera|street_lamp|bus_stop|mini_roundabout)$"](area.ict);
         node["traffic_calming"](area.ict);
         way["highway"~"^(footway|steps)$"]["bridge"](area.ict);
         way["junction"="roundabout"](area.ict);
         nwr["amenity"~"^(hospital|police|fire_station)$"](area.ict););out center tags;""",
    "places.json": f"""[out:json][timeout:120];{ICT}
        node["place"~"^(city|town|suburb|quarter|neighbourhood|village)$"](area.ict);out;""",
}


def fetch(query):
    for url in MIRRORS:
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": query}).encode(),
                                         headers={"User-Agent": "islamabad-road-safety-atlas/1.0"})
            data = urllib.request.urlopen(req, timeout=300).read()
            json.loads(data)
            return data
        except Exception as err:  # a busy mirror answers 429/504; try the next one
            print(f"  {url} failed: {err}")
            time.sleep(5)
    sys.exit("Every Overpass mirror failed. Try again later.")


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name, query in QUERIES.items():
        print(name)
        (out / name).write_bytes(fetch(query))
