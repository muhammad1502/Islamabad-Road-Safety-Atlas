-- The spatial queries behind the map, written out so they can be run in psql.
-- Each one matches an API endpoint; the endpoint builds the same SQL with GeoAlchemy2
-- and passes user input as bound parameters.
--
--   psql "$DATABASE_URL" -f db/03_spatial_queries.sql

\echo '1. ST_DWithin + ST_Distance: crashes within 1 km of Zero Point, nearest first  (GET /api/nearby)'
-- Casting to geography makes the radius and the distance metres on the ellipsoid,
-- instead of degrees. ST_DWithin can use the GiST index on geom::geography.
SELECT c.id, c.location_text, c.severity, c.fatalities,
       round(ST_Distance(c.geom::geography, p.g)) AS metres
FROM crashes c,
     (SELECT ST_SetSRID(ST_MakePoint(73.0551, 33.6938), 4326)::geography AS g) p
WHERE ST_DWithin(c.geom::geography, p.g, 1000)
ORDER BY metres;

\echo '2. ST_Intersects: crashes and deaths per CDA zone  (GET /api/summary, zone filter)'
-- Point-in-polygon join. LEFT JOIN keeps zones with no reported crash.
SELECT z.name,
       count(c.id) AS crashes,
       coalesce(sum(c.fatalities), 0) AS killed,
       round((ST_Area(z.geom::geography) / 1e6)::numeric, 1) AS area_km2
FROM zones z
LEFT JOIN crashes c ON ST_Intersects(z.geom, c.geom)
GROUP BY z.id, z.name
ORDER BY z.name;

\echo '3. ST_Distance + KNN: pedestrian crashes more than 200 m from a crossing or footbridge  (GET /api/gaps)'
-- <-> orders by distance using the index, so each crash finds its nearest crossing
-- without measuring all of them; ST_Distance then gives the exact metres.
SELECT c.id, c.location_text, c.occurred_on, n.kind, round(n.metres) AS metres_to_crossing
FROM crashes c
CROSS JOIN LATERAL (
  SELECT i.kind, ST_Distance(i.geom::geography, c.geom::geography) AS metres
  FROM safety_infrastructure i
  WHERE i.kind IN ('Pedestrian crossing', 'Footbridge')
  ORDER BY i.geom <-> c.geom
  LIMIT 1
) n
WHERE c.collision_type = 'Pedestrian struck' AND n.metres > 200
ORDER BY n.metres DESC;

\echo '4. ST_Buffer + ST_Intersects: crashes in a 150 m corridor along Srinagar Highway  (GET /api/corridor)'
WITH corridor AS (
  SELECT ST_Buffer(ST_Union(geom)::geography, 150) AS g
  FROM roads WHERE name = 'Srinagar Highway'
)
SELECT c.id, c.location_text, c.severity, c.fatalities
FROM crashes c, corridor
WHERE ST_Intersects(c.geom::geography, corridor.g)
ORDER BY c.occurred_on;

\echo '5. ST_Intersects with a drawn polygon: everything inside a box over the Blue Area  (POST /api/within)'
WITH area AS (
  SELECT ST_GeomFromGeoJSON('{"type":"Polygon","coordinates":[[[73.04,33.70],[73.10,33.70],[73.10,33.73],[73.04,33.73],[73.04,33.70]]]}') AS g
)
SELECT 'crashes' AS layer, count(*) FROM crashes, area WHERE ST_Intersects(crashes.geom, area.g)
UNION ALL
SELECT kind, count(*) FROM safety_infrastructure, area WHERE ST_Intersects(safety_infrastructure.geom, area.g) GROUP BY kind
ORDER BY 1;

\echo '6. Risky road sections: the ten highest-scoring 250 m pieces  (GET /api/segments/top)'
-- segment_risk is a materialized view built in 02_analysis.sql: each crash is snapped
-- to its nearest piece within 120 m and weighted 10 / 3 / 1 by severity.
SELECT road_name, risk_level, crashes, fatalities, score, nearby_score,
       round(ST_Length(geom::geography)) AS metres
FROM segment_risk
ORDER BY score DESC, nearby_score DESC
LIMIT 10;

\echo '7. Getis-Ord Gi*: hexagons that are hot spots at 95% confidence or more  (GET /api/hotspots)'
SELECT count(*) FILTER (WHERE gi_z >= 2.58) AS hot_99,
       count(*) FILTER (WHERE gi_z >= 1.96 AND gi_z < 2.58) AS hot_95,
       count(*) AS hexagons
FROM hotspot_grid;
