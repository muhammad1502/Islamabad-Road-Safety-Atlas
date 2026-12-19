"""GeoAlchemy2 models for the tables in db/01_schema.sql and the views in db/02_analysis.sql."""
from datetime import date

from geoalchemy2 import Geometry
from sqlalchemy import BigInteger, Boolean, Date, Float, Integer, Numeric, SmallInteger, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


def geom(kind):
    # The schema already creates the GiST indexes, so GeoAlchemy2 must not add its own.
    return mapped_column(Geometry(kind, srid=4326, spatial_index=False), nullable=False)


class StudyArea(Base):
    __tablename__ = "study_area"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    osm_id: Mapped[int | None] = mapped_column(BigInteger)
    geom = geom("MULTIPOLYGON")


class Zone(Base):
    __tablename__ = "zones"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    osm_id: Mapped[int | None] = mapped_column(BigInteger)
    geom = geom("MULTIPOLYGON")


class Road(Base):
    __tablename__ = "roads"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    osm_id: Mapped[int] = mapped_column(BigInteger)
    name: Mapped[str | None] = mapped_column(Text)
    ref: Mapped[str | None] = mapped_column(Text)
    road_class: Mapped[str] = mapped_column(Text)
    is_link: Mapped[bool] = mapped_column(Boolean)
    oneway: Mapped[bool] = mapped_column(Boolean)
    lanes: Mapped[int | None] = mapped_column(SmallInteger)
    maxspeed_kmh: Mapped[int | None] = mapped_column(SmallInteger)
    lit: Mapped[bool | None] = mapped_column(Boolean)
    surface: Mapped[str | None] = mapped_column(Text)
    bridge: Mapped[bool] = mapped_column(Boolean)
    geom = geom("LINESTRING")


class Crash(Base):
    __tablename__ = "crashes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    occurred_on: Mapped[date] = mapped_column(Date)
    date_precision: Mapped[str] = mapped_column(Text)
    location_text: Mapped[str] = mapped_column(Text)
    road_name: Mapped[str | None] = mapped_column(Text)
    landmark: Mapped[str | None] = mapped_column(Text)
    fatalities: Mapped[int | None] = mapped_column(SmallInteger)
    injuries: Mapped[int | None] = mapped_column(SmallInteger)
    severity: Mapped[str] = mapped_column(Text)
    vehicles: Mapped[str | None] = mapped_column(Text)
    collision_type: Mapped[str | None] = mapped_column(Text)
    geocode_precision: Mapped[str] = mapped_column(Text)
    placement: Mapped[str] = mapped_column(Text)
    collision_detail: Mapped[str | None] = mapped_column(Text)
    source_name: Mapped[str] = mapped_column(Text)
    source_url: Mapped[str] = mapped_column(Text)
    headline: Mapped[str | None] = mapped_column(Text)
    geom = geom("POINT")


class AnnualStatistic(Base):
    __tablename__ = "annual_statistics"
    fiscal_year: Mapped[str] = mapped_column(Text, primary_key=True)
    accidents: Mapped[int] = mapped_column(Integer)
    fatal_accidents: Mapped[int] = mapped_column(Integer)
    nonfatal_accidents: Mapped[int] = mapped_column(Integer)
    killed: Mapped[int] = mapped_column(Integer)
    injured: Mapped[int] = mapped_column(Integer)
    vehicles_involved: Mapped[int | None] = mapped_column(Integer)
    source: Mapped[str] = mapped_column(Text)


class Blackspot(Base):
    __tablename__ = "blackspots"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    road_name: Mapped[str | None] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(Text)
    source_name: Mapped[str] = mapped_column(Text)
    source_url: Mapped[str] = mapped_column(Text)
    source_date: Mapped[str | None] = mapped_column(Text)
    geom = geom("POINT")


class SafetyInfrastructure(Base):
    __tablename__ = "safety_infrastructure"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    osm_id: Mapped[int] = mapped_column(BigInteger)
    osm_type: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    detail: Mapped[str | None] = mapped_column(Text)
    name: Mapped[str | None] = mapped_column(Text)
    geom = geom("POINT")


class EmergencyFacility(Base):
    __tablename__ = "emergency_facilities"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    osm_id: Mapped[int] = mapped_column(BigInteger)
    osm_type: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    emergency: Mapped[bool] = mapped_column(Boolean)
    geom = geom("POINT")


class Place(Base):
    __tablename__ = "places"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    osm_id: Mapped[int] = mapped_column(BigInteger)
    name: Mapped[str] = mapped_column(Text)
    place: Mapped[str] = mapped_column(Text)
    geom = geom("POINT")


class RoadSegment(Base):
    __tablename__ = "road_segments"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    road_name: Mapped[str] = mapped_column(Text)
    road_class: Mapped[str] = mapped_column(Text)
    length_m: Mapped[float] = mapped_column(Numeric(8, 1))
    geom = geom("LINESTRING")


class SegmentRisk(Base):
    """Read-only: the segment_risk materialized view."""
    __tablename__ = "segment_risk"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    road_name: Mapped[str] = mapped_column(Text)
    road_class: Mapped[str] = mapped_column(Text)
    length_m: Mapped[float] = mapped_column(Numeric(8, 1))
    crashes: Mapped[int] = mapped_column(Integer)
    fatal_crashes: Mapped[int] = mapped_column(Integer)
    fatalities: Mapped[int] = mapped_column(Integer)
    injuries: Mapped[int] = mapped_column(Integer)
    score: Mapped[int] = mapped_column(Integer)
    nearby_score: Mapped[int] = mapped_column(Integer)
    crossings_nearby: Mapped[int] = mapped_column(Integer)
    signals_nearby: Mapped[int] = mapped_column(Integer)
    risk_level: Mapped[str] = mapped_column(Text)
    geom = geom("LINESTRING")


class Hotspot(Base):
    """Read-only: the hotspot_grid materialized view."""
    __tablename__ = "hotspot_grid"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    crashes: Mapped[int] = mapped_column(Integer)
    score: Mapped[int] = mapped_column(Integer)
    gi_z: Mapped[float | None] = mapped_column(Float)
    geom = geom("POLYGON")
