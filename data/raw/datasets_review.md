# Road accident data for Islamabad Capital Territory: what exists publicly

Checked December 2026.

## Summary

No public point-level (geocoded, per-crash) road accident dataset for ICT was found. ITP, ICT Police, the Islamabad Capital Emergency Service (Rescue 1122 equivalent run by CDA) and NHMP do not publish crash-level records. What exists is:
- yearly aggregate counts (PBS, via Open Data Pakistan)
- press statements quoting ITP figures, often in percentages only
- individual news reports, which is how `crashes_reported.csv` was compiled.

Kaggle, HDX, Zenodo and figshare searches turned up nothing for Islamabad. A Mendeley "Road Traffic Accident Dataset, Rawalpindi" (Rescue 1122 Rawalpindi) exists, but it covers the neighbouring district, not ICT. Academic black-spot studies found (MUET Research Journal; Civil Engineering Journal 2020) cover the M-1, M-2 and M-3 motorways, not ICT urban roads.

## 1. Open Data Pakistan: "Traffic Accidents in Islamabad, Pakistan 2010 to 2020"

- **Page:** https://opendata.com.pk/dataset/traffic-accidents-in-islamabad-pakistan-2010-to-2020
- **Download (CSV, verified working):** https://opendata.com.pk/dataset/b49718e7-34b2-4e76-bc9e-1bbeec74d6b7/resource/da5eacfd-ae7a-4506-a910-d089261d4476/download/traffic-accidents-in-islamabad-pakistan-2010-to-2020.csv
- **Publisher:** Pakistan Bureau of Statistics. The original source is the Pakistan Statistical Year Book 2020.
- **Licence:** none stated.
- **Granularity:** ICT total per fiscal year. Non-spatial.
- **Coverage:** despite the title, the file only covers fiscal years 2012-13 to 2019-20.

Contents (downloaded copy):

| Year | Total accidents | Fatal | Non-fatal | Killed | Injured | Vehicles involved |
|---|---|---|---|---|---|---|
| 2012-13 | 201 | 107 | 94 | 109 | 180 | 212 |
| 2013-14 | 256 | 120 | 136 | 132 | 206 | 256 |
| 2014-15 | 216 | 107 | 109 | 118 | 182 | 217 |
| 2015-16 | 244 | 120 | 124 | 140 | 209 | 244 |
| 2016-17 | 226 | 127 | 99 | 129 | 124 | 216 |
| 2017-18 | 259 | 157 | 102 | 167 | 162 | 259 |
| 2018-19 | 238 | 127 | 111 | 136 | 134 | 239 |
| 2019-20 | 189 | 111 | 78 | 118 | 121 | 189 |

## 2. PBS "Data on Traffic Accidents" table

- **URL:** https://www.pbs.gov.pk/sites/default/files/tables/social_statistics/Data_on_Traffic_Accidents.pdf
- **Format:** PDF with police-reported totals by province and Islamabad. The 2012-13 Islamabad row matches the table above.
- **Definitions in the PDF:**
  - A fatal accident is one where a death occurs on the spot or the victim dies later.
  - A non-fatal accident is one with injury or property damage only.
- **Status:** a direct curl request returned an HTML page instead of the PDF. An older PBS URL (tarffic_accidents_annaul__09_02_2021.pdf) now returns 404.

## 3. Other official or quoted aggregate figures

| Period | Figure | Source | URL |
|---|---|---|---|
| 2023 | 227 accidents (117 fatal, 110 non-fatal) | The News, 15 Apr 2025, citing "official statistics" | https://thenews.com.pk/print/1301550-2024-saw-33pc-fewer-accidents-than-2023 |
| 2024 | 128 fatal, 199 non-fatal (327 total, calculated) | same | same |
| "Last year" (2023) | over 7,000 recorded road traffic accidents, nearly 400 fatalities (ITP data as quoted) | The News, 28 Sep 2024 | https://thenews.com.pk/amp/1234575-urgent-call-for-action-on-road-safety-in-islamabad |
| 2025 | road accidents down 22% on 2024 (no counts given), violations down 45% | The News, 24 Dec 2025, citing ITP 2025 Performance Audit Report | https://www.thenews.pk/print/1388555-itp-record-45pc-drop-in-traffic-violations-in-2025 |
| 2021 (Srinagar Highway) | 56.3% of accidents fatal; speeding caused 118 accidents (59% fatal) | Dawn, 8 Oct 2022, ITP data | https://www.dawn.com/news/1713981 |
| 2013 and 2014 | ITP: 86 killed and 135 injured (2013); 65 killed and 90 injured (2014). ICT Police: 125 killed and 104 injured (2013); 110 killed and 101 injured (2014) | Express Tribune, 9 Feb 2015 | https://tribune.com.pk/story/835238/road-accidents-declined-in-the-capital-in-2014 |
| 2016-17 | 226 accidents; fatality rate 6.1 per 100,000 population (cited to the Federal Bureau of Statistics in an IHC petition) | Dawn, 6 Apr 2019 | https://www.dawn.com/news/1474164 |
| 2019 | ITP accident analysis by road: GT Road Tarnol 60, Express Highway 29, Murree Road 15 | PakWheels Blog, 16 Jan 2020 | https://www.pakwheels.com/blog/top-reasons-of-road-accidents-in-islamabad-revealed/amp |
| 2025 | Islamabad Capital Emergency Service handled 16,190 emergency calls (no road-crash breakdown) | APP | https://www.app.com.pk/?p=1140969 |

## Caveats

- **The sources disagree by more than an order of magnitude.** The PBS and police-registered figures are about 200 to 330 accidents a year. The quoted ITP figure is "over 7,000" accidents with about 400 deaths. The 2014 death count also differs between ITP and ICT Police. The likely cause is a mix of reporting scope (registered FIRs vs all crashes attended) and definitions. Treat each figure as belonging to its own source.
- **PBS figures use fiscal years (July to June).** The press figures use calendar years.
- **Infrastructure context, not crash data:**
  - ITP audit, Oct 2016: faulty signals at named chowks. https://www.dawn.com/news/1290628
  - ITP, 2017: only 2 of 381 U-turns meet standards (Zero Point and the F-7 U-turn on Faisal Avenue). https://tribune.com.pk/story/1460863/two-proper-u-turns-islamabad-traffic-police
  - CDA, 2023: Rs25m Road Safety Audit approved; no findings published. https://www.dawn.com/news/1748592
- **13 ITP black spots:** a Zameen.com blog (6 Sep 2019) says ITP identified 13 black spots but does not name them. No official list was found.
