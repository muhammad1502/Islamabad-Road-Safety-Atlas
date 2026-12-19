// Long-form text for the details sheets. Every figure here is either from the
// database or from a source named next to it.
export const DETAILS = {
  gistar: {
    eyebrow: 'Hotspot test',
    title: 'Getis-Ord Gi* on a hexagon grid',
    sections: [
      {
        label: 'Grid',
        paragraphs: [
          'PostGIS builds the grid with <code>ST_HexagonGrid</code> in UTM zone 43N (EPSG:32643), so every hexagon has 750 m sides and covers about 1.46 km². Only hexagons that touch the territory are kept.',
        ],
      },
      {
        label: 'Score',
        paragraphs: [
          'Each hexagon gets the severity score of the crashes inside it: 10 for a fatal crash, 3 for an injury crash and 1 for any other. Gi* then adds up the scores of the hexagon and its six neighbours and compares that local total with what the territory-wide average would predict.',
        ],
      },
      {
        label: 'Reading it',
        list: [
          'A z-score of 1.65 or more is a hot spot at 90% confidence, 1.96 at 95% and 2.58 at 99%.',
          'The test describes reported crashes only. A quiet hexagon may simply have had no crash reported in the press.',
          'The whole calculation is one SQL statement in <code>db/02_analysis.sql</code> and is stored as the <code>hotspot_grid</code> materialized view.',
        ],
      },
    ],
  },
  sources: {
    eyebrow: 'Sources',
    title: 'Where the data comes from',
    sections: [
      {
        label: 'Crash records',
        paragraphs: [
          'Compiled for this project from individual reports in Dawn, The News, Express Tribune, Geo, Dunya, The Nation and others, from 2020 to 2026. Each crash keeps the link to its report, the date, the people killed and injured, the vehicles and the type of crash, as reported.',
          'A point is placed at the named junction or landmark when OpenStreetMap has it, otherwise from the wording of the report. If the report names a road, the point is then moved onto that road, never more than 1.5 km. The map shows how each point was placed.',
        ],
      },
      {
        label: 'Roads and safety infrastructure',
        paragraphs: [
          'OpenStreetMap, downloaded through the Overpass API in December 2026: motorways down to tertiary roads, traffic signals, pedestrian crossings, footbridges, speed cameras, traffic calming, street lamps, bus stops, roundabouts, hospitals, police and fire stations, the territory boundary and the five CDA zones. © OpenStreetMap contributors, ODbL.',
        ],
      },
      {
        label: 'Territory totals',
        paragraphs: [
          'Police-registered accident totals for Islamabad for fiscal years 2012-13 to 2019-20 from the Pakistan Bureau of Statistics, published on Open Data Pakistan. They are kept in the <code>annual_statistics</code> table to show how small the mapped sample is.',
        ],
      },
    ],
  },
  limits: {
    eyebrow: 'Limits',
    title: 'What the map can and cannot say',
    sections: [
      {
        label: 'No official register',
        paragraphs: [
          'Islamabad Traffic Police, ICT Police and the Pakistan Bureau of Statistics publish totals, not locations. No open, point-level crash dataset for the territory was found, so the crashes here are those that reached the news.',
        ],
      },
      {
        label: 'A biased sample',
        list: [
          'Most mapped crashes are fatal, because fatal crashes are the ones reported. Minor crashes are almost absent.',
          'Police-registered totals run at roughly 190 to 330 accidents a year, so the map holds a small share of all crashes.',
          'Coverage depends on what was searched and reported, so a year with fewer points is not necessarily a safer year.',
          'Points are approximate. Most sit within a few hundred metres of the true spot.',
        ],
      },
      {
        label: 'How to use it',
        paragraphs: [
          'Read the risk ranking and the hotspots as a list of places worth a closer look, not as a measured crash rate. The same database and API would take an official register without any change to the code.',
        ],
      },
    ],
  },
};

export const TABLES = [
  ['crashes', 'Reported crashes with date, severity, vehicles, source link and placement', 'crashes'],
  ['road_segments', 'Roads cut into pieces of about 250 m with ST_LineSubstring', 'segments'],
  ['segment_risk', 'Materialized view: crashes, severity score and nearby crossings per segment', 'segments'],
  ['hotspot_grid', 'Materialized view: Getis-Ord Gi* z-score per 750 m hexagon', 'hexagons'],
  ['roads', 'OpenStreetMap roads, motorway to tertiary', 'roads'],
  ['safety_infrastructure', 'Signals, crossings, footbridges, cameras, calming, lamps, stops, roundabouts', 'infrastructure'],
  ['emergency_facilities', 'Hospitals, police and fire stations', 'facilities'],
  ['blackspots', 'Hazardous places named by police, the CDA or the press', 'blackspots'],
  ['zones', 'The five CDA planning zones', 'zones'],
  ['study_area', 'Islamabad Capital Territory boundary', 'study_area'],
  ['annual_statistics', 'Police-registered yearly totals from PBS (not spatial)', 'annual'],
];

export const ENDPOINTS = [
  ['GET', '/api/crashes', 'Crashes as GeoJSON. Filters: from, to, severity, road, collision, vehicle, zone, q, bbox.', '/api/crashes?severity=Fatal&from=2024'],
  ['GET', '/api/crashes/{id}', 'One crash with ST_Distance to the nearest hospital, crossing and signal.', '/api/crashes/1'],
  ['GET', '/api/nearby', 'ST_DWithin: crashes, infrastructure and risky roads within a radius of a point.', '/api/nearby?lat=33.6646&lng=73.0871&radius=1000'],
  ['POST', '/api/within', 'ST_Intersects: everything inside a GeoJSON polygon sent in the body.', null],
  ['GET', '/api/corridor', 'ST_Buffer around a named road, with the crashes inside it.', '/api/corridor?name=Srinagar%20Highway&width=150'],
  ['GET', '/api/gaps', 'ST_Distance: pedestrian crashes far from any crossing or footbridge.', '/api/gaps?min_distance=200'],
  ['GET', '/api/segments', 'Road segments with their risk level and score as GeoJSON.', '/api/segments?level=Very%20high,High'],
  ['GET', '/api/segments/top', 'The highest-risk segments, ranked.', '/api/segments/top?limit=10'],
  ['GET', '/api/hotspots', 'Gi* hexagons as GeoJSON.', '/api/hotspots'],
  ['GET', '/api/infrastructure', 'Safety infrastructure as GeoJSON, by kind or bbox.', '/api/infrastructure?kind=Footbridge'],
  ['GET', '/api/facilities', 'Hospitals, police and fire stations as GeoJSON.', '/api/facilities?kind=Hospital'],
  ['GET', '/api/blackspots', 'Named black spots as GeoJSON.', '/api/blackspots'],
  ['GET', '/api/zones', 'CDA zones with area and a crash count from ST_Intersects.', '/api/zones'],
  ['GET', '/api/summary', 'Counts by year, severity, type, vehicle, road and zone. Takes the same filters.', '/api/summary'],
  ['GET', '/api/annual', 'Police-registered yearly totals for the territory.', '/api/annual'],
  ['GET', '/api/search', 'Roads, zones, places, facilities and crashes by name.', '/api/search?q=faizabad'],
  ['GET', '/api/health', 'Database versions and row counts.', '/api/health'],
];
