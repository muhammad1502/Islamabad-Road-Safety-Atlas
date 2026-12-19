"""REST API. Every response is JSON; map layers are GeoJSON FeatureCollections.

All values from the browser go into queries as bound parameters through
SQLAlchemy, never pasted into SQL text.
"""
import json
from datetime import date

from flask import Blueprint, abort, jsonify, request
from geoalchemy2 import Geography
from sqlalchemy import and_, case, cast, desc, distinct, func, literal, or_, select, text
from sqlalchemy.orm import aliased

from . import models as m
from .db import Session

api = Blueprint("api", __name__)

SEVERITIES = ("Fatal", "Injury", "Unknown")
INFRA_KINDS = ("Traffic signal", "Pedestrian crossing", "Footbridge", "Speed camera", "Traffic calming",
               "Street lamp", "Bus stop", "Roundabout")
FACILITY_KINDS = ("Hospital", "Police", "Fire station")
RISK_LEVELS = ("Very high", "High", "Elevated", "Recorded", "None recorded")
SCORE = case((m.Crash.severity == "Fatal", 10), (m.Crash.severity == "Injury", 3), else_=1)


@api.after_request
def no_store(resp):
    # Always read fresh rows, so an edit in pgAdmin shows on the next request.
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ---- helpers --------------------------------------------------------------

def bad(message):
    abort(400, description=message)


def geog(col):
    return cast(col, Geography)


def point(lng, lat):
    return func.ST_SetSRID(func.ST_MakePoint(lng, lat), 4326)


def number(name, default=None, lo=None, hi=None, integer=False):
    raw = request.args.get(name)
    if raw in (None, ""):
        if default is None:
            bad(f"{name} is required.")
        return default
    try:
        value = int(raw) if integer else float(raw)
    except ValueError:
        bad(f"{name} must be a number.")
    if (lo is not None and value < lo) or (hi is not None and value > hi):
        bad(f"{name} must be between {lo} and {hi}.")
    return value


def text_arg(name, max_len=80):
    value = (request.args.get(name) or "").strip()
    if len(value) > max_len:
        bad(f"{name} is too long.")
    return value


def choice_list(name, allowed):
    raw = text_arg(name, 200)
    if not raw:
        return []
    values = [v.strip() for v in raw.split(",") if v.strip()]
    for v in values:
        if v not in allowed:
            bad(f"{name} must be one of: {', '.join(allowed)}.")
    return values


def lat_lng():
    return number("lat", lo=-90, hi=90), number("lng", lo=-180, hi=180)


def bbox_arg():
    raw = text_arg("bbox", 120)
    if not raw:
        return None
    try:
        w, s, e, n = (float(v) for v in raw.split(","))
    except ValueError:
        bad("bbox must be west,south,east,north.")
    if not (-180 <= w < e <= 180 and -90 <= s < n <= 90):
        bad("bbox must be west,south,east,north.")
    return func.ST_MakeEnvelope(w, s, e, n, 4326)


def like(value):
    # Escape LIKE wildcards so "%" typed in the search box matches literally.
    return "%" + value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def as_geojson(col, digits=6):
    return func.ST_AsGeoJSON(col, digits)


def collection(rows, extra=None):
    out = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "id": r.props.get("id"), "geometry": json.loads(r.geometry), "properties": r.props}
        for r in rows
    ]}
    if extra:
        out.update(extra)
    return out


def crash_props(extra=()):
    c = m.Crash
    return func.json_build_object(
        "id", c.id, "date", func.to_char(c.occurred_on, case((c.date_precision == "month", "YYYY-MM"), else_="YYYY-MM-DD")),
        "year", func.extract("year", c.occurred_on).cast(m.Integer), "severity", c.severity,
        "fatalities", c.fatalities, "injuries", c.injuries, "location", c.location_text, "road", c.road_name,
        "landmark", c.landmark, "vehicles", c.vehicles, "collision_type", c.collision_type,
        "geocode_precision", c.geocode_precision, "placement", c.placement, "collision_detail", c.collision_detail,
        "source_name", c.source_name, "source_url", c.source_url,
        "headline", c.headline, *extra,
    ).label("props")


def crash_filters():
    """Filters shared by the map, the charts and the lists, so they always agree."""
    c = m.Crash
    where = []
    year_from = number("from", 0, 1990, 2100, integer=True)
    year_to = number("to", 0, 1990, 2100, integer=True)
    if year_from:
        where.append(c.occurred_on >= date(year_from, 1, 1))
    if year_to:
        where.append(c.occurred_on <= date(year_to, 12, 31))
    severities = choice_list("severity", SEVERITIES)
    if severities:
        where.append(c.severity.in_(severities))
    road = text_arg("road")
    if road:
        where.append(c.road_name == road)
    collision = text_arg("collision")
    if collision:
        where.append(c.collision_type == collision)
    vehicle = text_arg("vehicle", 40)
    if vehicle:
        where.append(c.vehicles.ilike(like(vehicle)))
    q = text_arg("q")
    if q:
        pattern = like(q)
        where.append(or_(c.location_text.ilike(pattern), c.landmark.ilike(pattern), c.road_name.ilike(pattern),
                         c.headline.ilike(pattern)))
    zone = number("zone", 0, 0, 10_000, integer=True)
    if zone:
        # ST_Intersects: crashes that fall inside the chosen CDA zone.
        # An alias, so this subquery stays separate when the outer query also reads zones.
        zf = aliased(m.Zone)
        where.append(select(zf.id).where(zf.id == zone, func.ST_Intersects(zf.geom, c.geom)).exists())
    box = bbox_arg()
    if box is not None:
        where.append(func.ST_Intersects(c.geom, box))
    return where


# ---- health and summary ---------------------------------------------------

@api.get("/health")
def health():
    with Session() as s:
        row = s.execute(text("""
            SELECT split_part(version(), ' ', 2) AS postgresql, postgis_lib_version() AS postgis,
                   (SELECT count(*) FROM crashes)::int AS crashes,
                   (SELECT coalesce(sum(fatalities), 0) FROM crashes)::int AS fatalities,
                   (SELECT count(*) FROM road_segments)::int AS segments,
                   (SELECT count(*) FROM safety_infrastructure)::int AS infrastructure
        """)).mappings().one()
    return jsonify(ok=True, **row)


@api.get("/summary")
def summary():
    c = m.Crash
    where = crash_filters()
    with Session() as s:
        totals = s.execute(select(
            func.count(c.id).label("crashes"),
            func.count(c.id).filter(c.severity == "Fatal").label("fatal_crashes"),
            func.coalesce(func.sum(c.fatalities), 0).label("fatalities"),
            func.coalesce(func.sum(c.injuries), 0).label("injuries"),
            func.min(c.occurred_on).label("first"), func.max(c.occurred_on).label("last"),
        ).where(*where)).mappings().one()

        def grouped(col, limit=None):
            stmt = (select(col.label("key"), func.count(c.id).label("crashes"),
                           func.coalesce(func.sum(c.fatalities), 0).label("fatalities"))
                    .where(*where, col.is_not(None)).group_by(col).order_by(desc("crashes"), col))
            if limit:
                stmt = stmt.limit(limit)
            return [dict(r) for r in s.execute(stmt).mappings()]

        year = func.extract("year", c.occurred_on).cast(m.Integer)
        by_year = [dict(r) for r in s.execute(
            select(year.label("key"), func.count(c.id).label("crashes"),
                   func.coalesce(func.sum(c.fatalities), 0).label("fatalities"))
            .where(*where).group_by(year).order_by(year)).mappings()]

        # Crashes per CDA zone, counted with a point-in-polygon join (ST_Intersects).
        z = m.Zone
        by_zone = [dict(r) for r in s.execute(
            select(z.id, z.name.label("key"), func.count(c.id).label("crashes"),
                   func.coalesce(func.sum(c.fatalities), 0).label("fatalities"),
                   func.round(cast(func.ST_Area(geog(z.geom)) / 1e6, m.Numeric), 1).label("area_km2"))
            .select_from(z).outerjoin(c, and_(func.ST_Intersects(z.geom, c.geom), *where))
            .group_by(z.id, z.name).order_by(z.name)).mappings()]

        vehicles = s.execute(text("""
            SELECT trim(v) AS key, count(*)::int AS crashes
            FROM crashes c, unnest(string_to_array(lower(c.vehicles), ';')) AS v
            WHERE c.id = ANY(:ids) AND trim(v) <> ''
            GROUP BY trim(v) ORDER BY crashes DESC, key LIMIT 8
        """), {"ids": list(s.scalars(select(c.id).where(*where)))}).mappings().all()
        groups = dict(by_severity=grouped(c.severity), by_collision=grouped(c.collision_type, 8),
                      by_road=grouped(c.road_name, 10))

    return jsonify(
        totals={**totals, "first": totals["first"] and totals["first"].isoformat(),
                "last": totals["last"] and totals["last"].isoformat()},
        by_year=by_year, **groups, by_zone=[{**r, "area_km2": float(r["area_km2"])} for r in by_zone],
        by_vehicle=[dict(r) for r in vehicles],
    )


@api.get("/annual")
def annual():
    """Police-registered totals for the territory, to set the mapped sample in context."""
    a = m.AnnualStatistic
    with Session() as s:
        rows = s.execute(select(a.fiscal_year, a.accidents, a.fatal_accidents, a.nonfatal_accidents, a.killed,
                                a.injured, a.vehicles_involved, a.source).order_by(a.fiscal_year)).mappings().all()
    return jsonify([dict(r) for r in rows])


@api.get("/options")
def options():
    """Values for the filter menus, read from the data so they never go stale."""
    c = m.Crash
    with Session() as s:
        years = s.execute(select(func.min(func.extract("year", c.occurred_on)), func.max(func.extract("year", c.occurred_on)))).one()
        roads = s.scalars(select(c.road_name).where(c.road_name.is_not(None)).group_by(c.road_name)
                          .order_by(func.count().desc(), c.road_name)).all()
        collisions = s.scalars(select(distinct(c.collision_type)).where(c.collision_type.is_not(None)).order_by(c.collision_type)).all()
        zones = [dict(r) for r in s.execute(select(m.Zone.id, m.Zone.name).order_by(m.Zone.name)).mappings()]
    return jsonify(years=[int(years[0] or 0), int(years[1] or 0)], roads=roads, collisions=collisions, zones=zones,
                   severities=SEVERITIES, infrastructure=INFRA_KINDS, risk_levels=RISK_LEVELS)


# ---- map layers -----------------------------------------------------------

@api.get("/crashes")
def crashes():
    c = m.Crash
    with Session() as s:
        rows = s.execute(select(as_geojson(c.geom).label("geometry"), crash_props())
                         .where(*crash_filters()).order_by(c.occurred_on.desc(), c.id)).all()
    return jsonify(collection(rows))


@api.get("/crashes/<int:crash_id>")
def crash(crash_id):
    """One crash with the distances that explain its setting (ST_Distance on geography, in metres)."""
    c = m.Crash
    # The crash point as a subquery, so every distance below is worked out inside PostGIS.
    here = select(c.geom).where(c.id == crash_id).scalar_subquery()
    with Session() as s:
        row = s.execute(select(as_geojson(c.geom).label("geometry"), crash_props()).where(c.id == crash_id)).first()
        if not row:
            abort(404, description="No crash with that id.")

        def nearest(model, *conds):
            # <-> orders by distance using the GiST index; ST_Distance on geography then gives exact metres.
            return s.execute(
                select(model.name, model.kind, func.round(func.ST_Distance(geog(model.geom), geog(here))).label("metres"))
                .where(*conds).order_by(model.geom.op("<->")(here)).limit(1)).mappings().first()

        context = {
            "nearest_hospital": dict(nearest(m.EmergencyFacility, m.EmergencyFacility.kind == "Hospital") or {}),
            "nearest_crossing": dict(nearest(m.SafetyInfrastructure, m.SafetyInfrastructure.kind.in_(("Pedestrian crossing", "Footbridge"))) or {}),
            "nearest_signal": dict(nearest(m.SafetyInfrastructure, m.SafetyInfrastructure.kind == "Traffic signal") or {}),
        }
        zone = s.scalar(select(m.Zone.name).where(func.ST_Intersects(m.Zone.geom, here)))
        seg = s.execute(select(m.SegmentRisk.id, m.SegmentRisk.road_name, m.SegmentRisk.risk_level, m.SegmentRisk.score)
                        .where(func.ST_DWithin(geog(m.SegmentRisk.geom), geog(here), 120))
                        .order_by(m.SegmentRisk.geom.op("<->")(here)).limit(1)).mappings().first()
    for v in context.values():
        if "metres" in v:
            v["metres"] = int(v["metres"])
    props = {**row.props, "zone": zone, "segment": dict(seg) if seg else None, **context}
    return jsonify({"type": "Feature", "id": crash_id, "geometry": json.loads(row.geometry), "properties": props})


@api.get("/segments")
def segments():
    r = m.SegmentRisk
    levels = choice_list("level", RISK_LEVELS) or [lv for lv in RISK_LEVELS if lv != "None recorded"]
    where = [r.risk_level.in_(levels)]
    road = text_arg("road")
    if road:
        where.append(r.road_name == road)
    box = bbox_arg()
    if box is not None:
        where.append(func.ST_Intersects(r.geom, box))
    props = func.json_build_object(
        "id", r.id, "road", r.road_name, "road_class", r.road_class, "length_m", r.length_m, "crashes", r.crashes,
        "fatal_crashes", r.fatal_crashes, "fatalities", r.fatalities, "injuries", r.injuries, "score", r.score,
        "nearby_score", r.nearby_score, "crossings_nearby", r.crossings_nearby, "signals_nearby", r.signals_nearby, "risk_level", r.risk_level,
        "score_per_km", func.round(r.score / (r.length_m / 1000), 1),
    ).label("props")
    with Session() as s:
        rows = s.execute(select(as_geojson(r.geom, 5).label("geometry"), props).where(*where).order_by(r.score)).all()
    return jsonify(collection(rows))


@api.get("/segments/top")
def top_segments():
    r = m.SegmentRisk
    limit = number("limit", 10, 1, 50, integer=True)
    with Session() as s:
        rows = s.execute(
            select(r.id, r.road_name, r.road_class, r.length_m, r.crashes, r.fatal_crashes, r.fatalities, r.injuries,
                   r.score, r.nearby_score, r.risk_level, r.crossings_nearby, r.signals_nearby,
                   func.ST_Y(func.ST_LineInterpolatePoint(r.geom, 0.5)).label("lat"),
                   func.ST_X(func.ST_LineInterpolatePoint(r.geom, 0.5)).label("lng"),
                   func.ST_AsGeoJSON(func.ST_Envelope(r.geom), 5).label("bbox"),
                   # The nearest named place, so "Srinagar Highway" says where along it.
                   select(m.Place.name).order_by(m.Place.geom.op("<->")(func.ST_LineInterpolatePoint(r.geom, 0.5)))
                   .limit(1).scalar_subquery().label("near"))
            .where(r.score > 0).order_by(r.score.desc(), r.nearby_score.desc(), r.fatalities.desc(), r.id).limit(limit)).mappings().all()
    out = []
    for row in rows:
        d = dict(row)
        d["length_m"] = float(d["length_m"])
        coords = json.loads(d.pop("bbox"))["coordinates"][0]
        d["bounds"] = [min(p[0] for p in coords), min(p[1] for p in coords), max(p[0] for p in coords), max(p[1] for p in coords)]
        out.append(d)
    return jsonify(out)


@api.get("/hotspots")
def hotspots():
    h = m.Hotspot
    props = func.json_build_object("id", h.id, "crashes", h.crashes, "score", h.score, "gi_z", h.gi_z,
                                   "confidence", case((h.gi_z >= 2.58, "99%"), (h.gi_z >= 1.96, "95%"),
                                                      (h.gi_z >= 1.65, "90%"), else_=None)).label("props")
    with Session() as s:
        # Hexagons with no crashes and no significant neighbours add nothing to the map.
        rows = s.execute(select(as_geojson(h.geom, 5).label("geometry"), props)
                         .where(or_(h.crashes > 0, h.gi_z >= 1.65))).all()
    return jsonify(collection(rows))


@api.get("/infrastructure")
def infrastructure():
    i = m.SafetyInfrastructure
    where = []
    kinds = choice_list("kind", INFRA_KINDS)
    if kinds:
        where.append(i.kind.in_(kinds))
    box = bbox_arg()
    if box is not None:
        where.append(func.ST_Intersects(i.geom, box))
    props = func.json_build_object("id", i.id, "kind", i.kind, "detail", i.detail, "name", i.name,
                                   "osm", func.concat("https://www.openstreetmap.org/", i.osm_type, "/", i.osm_id)).label("props")
    with Session() as s:
        rows = s.execute(select(as_geojson(i.geom).label("geometry"), props).where(*where)).all()
    return jsonify(collection(rows))


@api.get("/facilities")
def facilities():
    f = m.EmergencyFacility
    kinds = choice_list("kind", FACILITY_KINDS)
    props = func.json_build_object("id", f.id, "name", f.name, "kind", f.kind, "emergency", f.emergency,
                                   "osm", func.concat("https://www.openstreetmap.org/", f.osm_type, "/", f.osm_id)).label("props")
    with Session() as s:
        rows = s.execute(select(as_geojson(f.geom).label("geometry"), props)
                         .where(*([f.kind.in_(kinds)] if kinds else []))).all()
    return jsonify(collection(rows))


@api.get("/blackspots")
def blackspots():
    b = m.Blackspot
    props = func.json_build_object("id", b.id, "name", b.name, "road", b.road_name, "reason", b.reason,
                                   "source_name", b.source_name, "source_url", b.source_url,
                                   "source_date", b.source_date).label("props")
    with Session() as s:
        rows = s.execute(select(as_geojson(b.geom).label("geometry"), props).order_by(b.id)).all()
    return jsonify(collection(rows))


@api.get("/zones")
def zones():
    z, c = m.Zone, m.Crash
    props = func.json_build_object(
        "id", z.id, "name", z.name,
        "area_km2", func.round(cast(func.ST_Area(geog(z.geom)) / 1e6, m.Numeric), 1),
        "crashes", select(func.count(c.id)).where(func.ST_Intersects(z.geom, c.geom)).scalar_subquery(),
    ).label("props")
    with Session() as s:
        rows = s.execute(select(as_geojson(func.ST_SimplifyPreserveTopology(z.geom, 0.0002), 5).label("geometry"), props)
                         .order_by(z.name)).all()
    return jsonify(collection(rows))


@api.get("/study-area")
def study_area():
    a = m.StudyArea
    props = func.json_build_object("id", a.id, "name", a.name,
                                   "area_km2", func.round(cast(func.ST_Area(geog(a.geom)) / 1e6, m.Numeric), 1)).label("props")
    with Session() as s:
        rows = s.execute(select(as_geojson(func.ST_SimplifyPreserveTopology(a.geom, 0.0002), 5).label("geometry"), props)).all()
    return jsonify(collection(rows))


# ---- spatial queries ------------------------------------------------------

@api.get("/nearby")
def nearby():
    """ST_DWithin: everything within a radius of a clicked point, plus ST_Distance to the nearest help."""
    lat, lng = lat_lng()
    radius = number("radius", 500, 50, 5000)
    here = point(lng, lat)
    c, i, f, r = m.Crash, m.SafetyInfrastructure, m.EmergencyFacility, m.SegmentRisk
    within = func.ST_DWithin(geog(c.geom), geog(here), radius)
    with Session() as s:
        inside = s.scalar(select(func.ST_Intersects(m.StudyArea.geom, here)))
        crash_rows = s.execute(
            select(as_geojson(c.geom).label("geometry"),
                   crash_props(("distance_m", func.round(func.ST_Distance(geog(c.geom), geog(here)))))).where(within, *crash_filters())
            .order_by(func.ST_Distance(geog(c.geom), geog(here)))).all()
        infra = [dict(row) for row in s.execute(
            select(i.kind, func.count(i.id).label("count")).where(func.ST_DWithin(geog(i.geom), geog(here), radius))
            .group_by(i.kind).order_by(i.kind)).mappings()]
        hospitals = [dict(row) for row in s.execute(
            select(f.id, f.name, func.round(func.ST_Distance(geog(f.geom), geog(here))).label("metres"),
                   func.ST_Y(f.geom).label("lat"), func.ST_X(f.geom).label("lng"))
            .where(f.kind == "Hospital").order_by(f.geom.op("<->")(here)).limit(3)).mappings()]
        segments_hit = [dict(row) for row in s.execute(
            select(r.id, r.road_name, r.risk_level, r.score).where(r.score > 0, func.ST_DWithin(geog(r.geom), geog(here), radius))
            .order_by(r.score.desc()).limit(5)).mappings()]
    for h in hospitals:
        h["metres"] = int(h["metres"])
    return jsonify(collection(crash_rows, {"query": {
        "lat": lat, "lng": lng, "radius_m": radius, "inside_study_area": bool(inside),
        "infrastructure": infra, "nearest_hospitals": hospitals, "risky_segments": segments_hit,
    }}))


@api.post("/within")
def within():
    """ST_Intersects: crashes, risky segments and infrastructure inside a polygon drawn on the map."""
    body = request.get_json(silent=True) or {}
    geometry = body.get("geometry")
    if not isinstance(geometry, dict) or geometry.get("type") != "Polygon":
        bad("Send a GeoJSON Polygon as {\"geometry\": {...}}.")
    ring = (geometry.get("coordinates") or [[]])[0]
    if not 4 <= len(ring) <= 200:
        bad("The polygon needs between 3 and 199 corners.")
    try:
        ring = [[float(x), float(y)] for x, y in ring]
    except (TypeError, ValueError):
        bad("Polygon coordinates must be numbers.")
    shape_json = json.dumps({"type": "Polygon", "coordinates": [ring]})
    area = func.ST_MakeValid(func.ST_SetSRID(func.ST_GeomFromGeoJSON(shape_json), 4326))
    c, i, r = m.Crash, m.SafetyInfrastructure, m.SegmentRisk
    with Session() as s:
        area_km2 = s.scalar(select(func.round(cast(func.ST_Area(geog(area)) / 1e6, m.Numeric), 2)))
        if area_km2 is None or area_km2 > 400:
            bad("Draw an area smaller than 400 km2.")
        crash_rows = s.execute(select(as_geojson(c.geom).label("geometry"), crash_props())
                               .where(func.ST_Intersects(c.geom, area), *crash_filters())).all()
        infra = [dict(row) for row in s.execute(
            select(i.kind, func.count(i.id).label("count")).where(func.ST_Intersects(i.geom, area))
            .group_by(i.kind).order_by(i.kind)).mappings()]
        seg = s.execute(select(func.count(r.id), func.coalesce(func.sum(r.length_m), 0))
                        .where(r.score > 0, func.ST_Intersects(r.geom, area))).one()
        road_km = s.scalar(select(func.coalesce(func.sum(func.ST_Length(geog(func.ST_Intersection(m.Road.geom, area)))), 0) / 1000)
                           .where(func.ST_Intersects(m.Road.geom, area), m.Road.is_link.is_(False)))
    return jsonify(collection(crash_rows, {"query": {
        "area_km2": float(area_km2), "infrastructure": infra, "risky_segments": seg[0],
        "risky_length_km": round(float(seg[1]) / 1000, 2), "road_km": round(float(road_km), 1),
    }}))


@api.get("/corridor")
def corridor():
    """ST_Buffer + ST_Intersects: crashes inside a buffer around one named road."""
    # "name", not "road": road is already the crash filter for the reported road name.
    road = text_arg("name")
    if not road:
        bad("name is required: the road to buffer.")
    width = number("width", 100, 20, 500)
    c = m.Crash
    with Session() as s:
        line = select(func.ST_Union(m.Road.geom)).where(m.Road.name == road).scalar_subquery()
        buffer = func.ST_Buffer(geog(line), width)
        # Area over width counts a dual carriageway once; ST_Length would add both directions.
        length_km = s.scalar(select(func.ST_Area(buffer) / (2 * width) / 1000))
        if not length_km:
            abort(404, description="No road with that name.")
        shape_json = s.scalar(select(func.ST_AsGeoJSON(cast(func.ST_SimplifyPreserveTopology(cast(buffer, m.Geometry), 0.00005), m.Geometry), 5)))
        rows = s.execute(select(as_geojson(c.geom).label("geometry"), crash_props())
                         .where(func.ST_Intersects(geog(c.geom), buffer), *crash_filters())).all()
    fatal = sum(1 for r in rows if r.props["severity"] == "Fatal")
    return jsonify(collection(rows, {"query": {
        "road": road, "width_m": width, "length_km": round(length_km, 1), "crashes": len(rows), "fatal_crashes": fatal,
        "crashes_per_10km": round(len(rows) / length_km * 10, 1), "buffer": json.loads(shape_json),
    }}))


@api.get("/gaps")
def gaps():
    """ST_Distance: pedestrian crashes farther than a set distance from any crossing or footbridge."""
    min_m = number("min_distance", 200, 50, 2000)
    c, i = m.Crash, m.SafetyInfrastructure
    nearest = (select(func.ST_Distance(geog(i.geom), geog(c.geom)))
               .where(i.kind.in_(("Pedestrian crossing", "Footbridge")))
               .order_by(i.geom.op("<->")(c.geom)).limit(1).correlate(c).scalar_subquery())
    with Session() as s:
        rows = s.execute(select(as_geojson(c.geom).label("geometry"),
                                crash_props(("nearest_crossing_m", func.round(nearest))))
                         .where(c.collision_type.ilike("%pedestrian%"), nearest > min_m, *crash_filters())
                         .order_by(nearest.desc())).all()
        total = s.scalar(select(func.count(c.id)).where(c.collision_type.ilike("%pedestrian%"), *crash_filters()))
    return jsonify(collection(rows, {"query": {"min_distance_m": min_m, "pedestrian_crashes": total}}))


@api.get("/search")
def search():
    q = text_arg("q", 60)
    if len(q) < 2:
        return jsonify([])
    pattern = like(q)
    with Session() as s:
        roads = s.execute(text("""
            SELECT 'Road' AS kind, name AS label, road_class AS detail,
                   ST_XMin(e) AS w, ST_YMin(e) AS s, ST_XMax(e) AS e, ST_YMax(e) AS n
            FROM (SELECT name, min(road_class) AS road_class, ST_Extent(geom)::geometry AS e
                  FROM roads WHERE name ILIKE :p GROUP BY name) r
            ORDER BY position(lower(:q) IN lower(name)), name LIMIT 5
        """), {"p": pattern, "q": q}).mappings().all()
        zones = s.execute(text("""
            SELECT 'Zone' AS kind, name AS label, 'CDA zone' AS detail, ST_XMin(geom) AS w, ST_YMin(geom) AS s,
                   ST_XMax(geom) AS e, ST_YMax(geom) AS n FROM zones WHERE name ILIKE :p LIMIT 3
        """), {"p": pattern}).mappings().all()
        points = s.execute(text("""
            (SELECT 'Place' AS kind, name AS label, initcap(place) AS detail, ST_X(geom) AS lng, ST_Y(geom) AS lat
             FROM places WHERE name ILIKE :p ORDER BY length(name) LIMIT 5)
            UNION ALL
            (SELECT kind, name, 'Emergency facility', ST_X(geom), ST_Y(geom)
             FROM emergency_facilities WHERE name ILIKE :p ORDER BY length(name) LIMIT 4)
            UNION ALL
            (SELECT 'Crash', coalesce(landmark, location_text), to_char(occurred_on, 'DD Mon YYYY') || ', ' || severity,
                    ST_X(geom), ST_Y(geom)
             FROM crashes WHERE location_text ILIKE :p OR landmark ILIKE :p ORDER BY occurred_on DESC LIMIT 4)
        """), {"p": pattern}).mappings().all()
    out = [{**dict(r), "bounds": [r["w"], r["s"], r["e"], r["n"]]} for r in [*roads, *zones]]
    for r in out:
        for k in ("w", "s", "e", "n"):
            r.pop(k)
    out += [dict(r) for r in points]
    return jsonify(out)


@api.get("/roads")
def road_names():
    """Named main roads longer than 2 km, for the corridor tool."""
    r = m.Road
    length = func.sum(func.ST_Length(geog(r.geom))) / 1000
    with Session() as s:
        rows = s.execute(select(r.name, func.round(cast(length, m.Numeric), 1).label("km"))
                         .where(r.name.is_not(None), r.road_class.in_(("motorway", "trunk", "primary", "secondary")))
                         .group_by(r.name).having(length > 2).order_by(r.name)).mappings().all()
    return jsonify([{"name": row["name"], "km": float(row["km"])} for row in rows])


@api.get("/tables")
def tables():
    """Row counts for the data section."""
    with Session() as s:
        row = s.execute(text("""
            SELECT (SELECT count(*) FROM crashes) AS crashes, (SELECT count(*) FROM road_segments) AS segments,
                   (SELECT count(*) FROM hotspot_grid) AS hexagons, (SELECT count(*) FROM roads) AS roads,
                   (SELECT count(*) FROM safety_infrastructure) AS infrastructure,
                   (SELECT count(*) FROM emergency_facilities) AS facilities, (SELECT count(*) FROM blackspots) AS blackspots,
                   (SELECT count(*) FROM zones) AS zones, (SELECT count(*) FROM study_area) AS study_area,
                   (SELECT count(*) FROM annual_statistics) AS annual
        """)).mappings().one()
    return jsonify(dict(row))
