-- Islamabad Road Safety Atlas: database schema
-- Run in an empty database:  CREATE DATABASE islamabad_road_safety;
-- Running it again drops and recreates every table.
-- Geometries are stored in WGS 84 (EPSG:4326) for the web map. Lengths, areas
-- and grids are worked out in UTM zone 43N (EPSG:32643), which covers Islamabad.

CREATE EXTENSION IF NOT EXISTS postgis;

DROP MATERIALIZED VIEW IF EXISTS hotspot_grid CASCADE;
DROP MATERIALIZED VIEW IF EXISTS segment_risk CASCADE;
DROP TABLE IF EXISTS annual_statistics, crashes, blackspots, road_segments, roads, safety_infrastructure,
  emergency_facilities, places, zones, study_area CASCADE;

CREATE TABLE study_area (
  id      serial PRIMARY KEY,
  name    text NOT NULL UNIQUE,
  osm_id  bigint,
  geom    geometry(MultiPolygon, 4326) NOT NULL
);

-- The five CDA planning zones. They cover the whole territory, so every crash
-- falls in exactly one; used for ST_Intersects queries and zone summaries.
CREATE TABLE zones (
  id      serial PRIMARY KEY,
  name    text NOT NULL UNIQUE,
  osm_id  bigint,
  geom    geometry(MultiPolygon, 4326) NOT NULL
);

CREATE TABLE roads (
  id            serial PRIMARY KEY,
  osm_id        bigint NOT NULL UNIQUE,
  name          text,
  ref           text,
  road_class    text NOT NULL CHECK (road_class IN ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')),
  is_link       boolean NOT NULL DEFAULT false,
  oneway        boolean NOT NULL DEFAULT false,
  lanes         smallint CHECK (lanes BETWEEN 1 AND 12),
  maxspeed_kmh  smallint CHECK (maxspeed_kmh BETWEEN 10 AND 140),
  lit           boolean,
  surface       text,
  bridge        boolean NOT NULL DEFAULT false,
  geom          geometry(LineString, 4326) NOT NULL
);

-- Roads cut into pieces of about 250 m, so a risk score describes a stretch
-- someone can act on rather than a whole highway. Filled by build_road_segments().
CREATE TABLE road_segments (
  id          serial PRIMARY KEY,
  road_name   text NOT NULL,
  road_class  text NOT NULL,
  length_m    numeric(8, 1) NOT NULL,
  geom        geometry(LineString, 4326) NOT NULL
);

CREATE TABLE crashes (
  id                 serial PRIMARY KEY,
  occurred_on        date NOT NULL,
  -- News reports do not always give the day; 'month' means the day is unknown.
  date_precision     text NOT NULL CHECK (date_precision IN ('day', 'month')),
  location_text      text NOT NULL,
  road_name          text,
  landmark           text,
  fatalities         smallint CHECK (fatalities >= 0),
  injuries           smallint CHECK (injuries >= 0),
  severity           text NOT NULL CHECK (severity IN ('Fatal', 'Injury', 'Unknown')),
  vehicles           text,
  collision_type     text,
  -- How exactly the point was placed from the report's wording.
  geocode_precision  text NOT NULL CHECK (geocode_precision IN ('intersection', 'road-section', 'sector')),
  -- How the point was placed: from an OSM feature or the wording, and how far it was moved onto the named road.
  placement          text NOT NULL,
  collision_detail   text,
  source_name        text NOT NULL,
  source_url         text NOT NULL,
  headline           text,
  geom               geometry(Point, 4326) NOT NULL,
  CONSTRAINT fatal_has_deaths CHECK (severity <> 'Fatal' OR coalesce(fatalities, 1) > 0)
);

CREATE TABLE blackspots (
  id           serial PRIMARY KEY,
  name         text NOT NULL,
  road_name    text,
  reason       text,
  source_name  text NOT NULL,
  source_url   text NOT NULL,
  source_date  text,
  geom         geometry(Point, 4326) NOT NULL
);

CREATE TABLE safety_infrastructure (
  id        serial PRIMARY KEY,
  osm_id    bigint NOT NULL,
  osm_type  text NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('Traffic signal', 'Pedestrian crossing', 'Footbridge', 'Speed camera',
                                          'Traffic calming', 'Street lamp', 'Bus stop', 'Roundabout')),
  detail    text,
  name      text,
  geom      geometry(Point, 4326) NOT NULL
);

CREATE TABLE emergency_facilities (
  id         serial PRIMARY KEY,
  osm_id     bigint NOT NULL,
  osm_type   text NOT NULL,
  name       text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('Hospital', 'Police', 'Fire station')),
  emergency  boolean NOT NULL DEFAULT false,
  geom       geometry(Point, 4326) NOT NULL
);

CREATE TABLE places (
  id      serial PRIMARY KEY,
  osm_id  bigint NOT NULL,
  name    text NOT NULL,
  place   text NOT NULL,
  geom    geometry(Point, 4326) NOT NULL
);

-- Police-registered totals for the whole territory (Pakistan Bureau of
-- Statistics). Not spatial: used to show how the mapped sample compares.
CREATE TABLE annual_statistics (
  fiscal_year        text PRIMARY KEY CHECK (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$'),
  accidents          integer NOT NULL CHECK (accidents >= 0),
  fatal_accidents    integer NOT NULL CHECK (fatal_accidents >= 0),
  nonfatal_accidents integer NOT NULL CHECK (nonfatal_accidents >= 0),
  killed             integer NOT NULL CHECK (killed >= 0),
  injured            integer NOT NULL CHECK (injured >= 0),
  vehicles_involved  integer CHECK (vehicles_involved >= 0),
  source             text NOT NULL,
  CONSTRAINT parts_add_up CHECK (fatal_accidents + nonfatal_accidents = accidents)
);

-- GiST indexes let ST_DWithin, ST_Intersects and the <-> nearest-neighbour
-- operator use the index instead of scanning every row.
CREATE INDEX study_area_geom_idx  ON study_area USING gist (geom);
CREATE INDEX zones_geom_idx       ON zones USING gist (geom);
CREATE INDEX roads_geom_idx       ON roads USING gist (geom);
CREATE INDEX roads_name_idx       ON roads (name);
CREATE INDEX segments_geom_idx    ON road_segments USING gist (geom);
CREATE INDEX crashes_geom_idx     ON crashes USING gist (geom);
CREATE INDEX crashes_geog_idx     ON crashes USING gist ((geom::geography));
CREATE INDEX crashes_date_idx     ON crashes (occurred_on);
CREATE INDEX blackspots_geom_idx  ON blackspots USING gist (geom);
CREATE INDEX infra_geom_idx       ON safety_infrastructure USING gist (geom);
CREATE INDEX infra_geog_idx       ON safety_infrastructure USING gist ((geom::geography));
CREATE INDEX infra_kind_idx       ON safety_infrastructure (kind);
CREATE INDEX facilities_geom_idx  ON emergency_facilities USING gist (geom);
CREATE INDEX places_geom_idx      ON places USING gist (geom);
