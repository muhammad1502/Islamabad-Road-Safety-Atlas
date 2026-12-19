-- Derived layers: road segments, segment risk and the crash hotspot grid.
-- Run after the tables are loaded (scripts/load_db.py does both).

-- 1. Cut roads into pieces of about 250 m.
-- Ways that share a name and class are merged first, so a segment can run
-- across the joins between OSM ways. Slip roads (links) are left out: crashes
-- reported "on Srinagar Highway" belong to the main carriageway.
CREATE OR REPLACE FUNCTION build_road_segments(piece_m double precision DEFAULT 250)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  TRUNCATE road_segments RESTART IDENTITY;
  WITH merged AS (
    SELECT coalesce(name, initcap(road_class) || ' road') AS road_name, road_class,
           (ST_Dump(ST_LineMerge(ST_Union(ST_Transform(geom, 32643))))).geom AS g
    FROM roads
    WHERE NOT is_link
    GROUP BY coalesce(name, initcap(road_class) || ' road'), road_class
  ), pieces AS (
    SELECT road_name, road_class, g, ST_Length(g) AS len,
           greatest(1, round(ST_Length(g) / piece_m))::int AS parts
    FROM merged
    WHERE ST_Length(g) > 20
  )
  INSERT INTO road_segments (road_name, road_class, length_m, geom)
  SELECT road_name, road_class,
         round((len / parts)::numeric, 1),
         ST_Transform(ST_LineSubstring(g, i::float8 / parts, (i + 1)::float8 / parts), 4326)
  FROM pieces, generate_series(0, parts - 1) AS i;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- 2. Segment risk.
-- Each crash is given to its single nearest segment within 120 m (news
-- locations are approximate), so no crash is counted twice.
-- Severity score: a fatal crash counts 10, an injury crash 3, any other 1.
-- These weights are this project's choice, in the spirit of the "equivalent
-- property damage only" method used by road agencies.
CREATE MATERIALIZED VIEW segment_risk AS
WITH snapped AS (
  SELECT c.id AS crash_id, c.severity, c.fatalities, c.injuries, s.id AS segment_id
  FROM crashes c
  CROSS JOIN LATERAL (
    SELECT rs.id FROM road_segments rs
    WHERE ST_DWithin(rs.geom::geography, c.geom::geography, 120)
    ORDER BY rs.geom <-> c.geom
    LIMIT 1
  ) s
), per_segment AS (
  SELECT segment_id,
         count(*)::int AS crashes,
         count(*) FILTER (WHERE severity = 'Fatal')::int AS fatal_crashes,
         coalesce(sum(fatalities), 0)::int AS fatalities,
         coalesce(sum(injuries), 0)::int AS injuries,
         sum(CASE severity WHEN 'Fatal' THEN 10 WHEN 'Injury' THEN 3 ELSE 1 END)::int AS score
  FROM snapped GROUP BY segment_id
)
SELECT rs.id, rs.road_name, rs.road_class, rs.length_m, rs.geom,
       coalesce(p.crashes, 0) AS crashes,
       coalesce(p.fatal_crashes, 0) AS fatal_crashes,
       coalesce(p.fatalities, 0) AS fatalities,
       coalesce(p.injuries, 0) AS injuries,
       coalesce(p.score, 0) AS score,
       -- Severity score of every crash within 500 m, so a stretch next to a
       -- cluster ranks above an isolated crash with the same own score.
       (SELECT coalesce(sum(CASE c.severity WHEN 'Fatal' THEN 10 WHEN 'Injury' THEN 3 ELSE 1 END), 0)
          FROM crashes c WHERE ST_DWithin(c.geom::geography, rs.geom::geography, 500))::int AS nearby_score,
       (SELECT count(*) FROM safety_infrastructure i
         WHERE i.kind IN ('Pedestrian crossing', 'Footbridge')
           AND ST_DWithin(i.geom::geography, rs.geom::geography, 60))::int AS crossings_nearby,
       (SELECT count(*) FROM safety_infrastructure i
         WHERE i.kind = 'Traffic signal'
           AND ST_DWithin(i.geom::geography, rs.geom::geography, 60))::int AS signals_nearby,
       CASE
         WHEN coalesce(p.score, 0) >= 20 THEN 'Very high'
         WHEN coalesce(p.score, 0) >= 10 THEN 'High'
         WHEN coalesce(p.score, 0) >= 4  THEN 'Elevated'
         WHEN coalesce(p.score, 0) >= 1  THEN 'Recorded'
         ELSE 'None recorded'
       END AS risk_level
FROM road_segments rs
LEFT JOIN per_segment p ON p.segment_id = rs.id;

CREATE INDEX segment_risk_geom_idx ON segment_risk USING gist (geom);
CREATE INDEX segment_risk_score_idx ON segment_risk (score DESC);

-- 3. Hotspot grid: Getis-Ord Gi* on a hexagon grid.
-- Hexagons have 750 m sides (about 1.46 km2 each) and are kept where they
-- touch the territory. Each hexagon's neighbours are itself plus the six
-- around it (binary weights). Gi* is a z-score: above 1.96 means the cluster
-- of severity scores is unlikely to be chance at the 95% level.
CREATE MATERIALIZED VIEW hotspot_grid AS
WITH area AS (
  SELECT ST_Transform(geom, 32643) AS g FROM study_area LIMIT 1
), hex AS (
  SELECT h.geom AS g, row_number() OVER () AS id
  FROM area, ST_HexagonGrid(750, area.g) h
  WHERE ST_Intersects(h.geom, area.g)
), scored AS (
  SELECT hex.id, hex.g, ST_X(ST_Centroid(hex.g)) AS cx, ST_Y(ST_Centroid(hex.g)) AS cy,
         count(c.id)::int AS crashes,
         coalesce(sum(CASE c.severity WHEN 'Fatal' THEN 10 WHEN 'Injury' THEN 3 ELSE 1 END), 0)::float8 AS x
  FROM hex
  LEFT JOIN crashes c ON ST_Intersects(hex.g, ST_Transform(c.geom, 32643))
  GROUP BY hex.id, hex.g
), stats AS (
  SELECT count(*)::float8 AS n, avg(x) AS mean, sqrt(avg(x * x) - avg(x) ^ 2) AS s FROM scored
), local AS (
  -- Neighbours are found from the centre coordinates (plain arithmetic in
  -- metres), which is far faster than a geometry join for 700+ hexagons.
  SELECT a.id, sum(b.x) AS wx, count(b.id)::float8 AS w
  FROM scored a
  JOIN scored b ON abs(a.cx - b.cx) < 1400 AND abs(a.cy - b.cy) < 1400
               AND (a.cx - b.cx) ^ 2 + (a.cy - b.cy) ^ 2 <= (750 * sqrt(3) * 1.01) ^ 2
  GROUP BY a.id
)
SELECT s.id, ST_Transform(s.g, 4326)::geometry(Polygon, 4326) AS geom, s.crashes, s.x::int AS score,
       round(((l.wx - st.mean * l.w) /
         nullif(st.s * sqrt((st.n * l.w - l.w ^ 2) / (st.n - 1)), 0))::numeric, 2) AS gi_z
FROM scored s
JOIN local l USING (id)
CROSS JOIN stats st;

CREATE INDEX hotspot_grid_geom_idx ON hotspot_grid USING gist (geom);
