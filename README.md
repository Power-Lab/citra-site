# CITRA — Captive Industry Transition Roadmap Atlas

CITRA is an open-access atlas of Indonesia's captive coal fleet, the coal plants that power
industrial parks and plants directly rather than through the PLN grid. It covers 86 sites
(27 industrial parks and 59 standalone plants) with captive coal that is operating, under
construction or planned, and shows for each one what it would cost to move off coal by 2035.
It is available in English, Bahasa Indonesia and 简体中文.

**Open CITRA: <https://power-lab.github.io/citra-site/>**

CITRA is published by the [Power Transformation Lab](https://pwrlab.org), University of
California San Diego.

## What's in it

- **National map**: every site, filterable by sector, region and status, with a summary card for
  each.
- **Facility pages**: for each site, the 2035 cost per MWh of four pathways (business as
  usual on existing coal, grid connection to PLN, on-site renewables, and a hybrid of the two),
  the energy mix and cost breakdown of each, and sliders for the coal price, grid tariff and
  solar-plus-storage cost.
  Also the site's coal units, nearest PLN substation and any connection PLN has planned for it.
- **Ownership and financing**: who owns each site's coal units, up to the ultimate owner, and
  the disclosed loans behind them.
- **Regional grid maps**: sites, PLN substations and the transmission corridors between
  provinces, with their existing capacity.
- **Methodology**: how the results are produced, the data sources, and how to cite CITRA.

## Data sources

- **Sites, units, ownership and financing**: [Earthwise Institute](https://earthwise.institute),
  *Indonesian Power Summary Database* (2026).
- **Pathways, costs and transmission corridors**: 2035 runs of
  [GARUDA](https://github.com/Power-Lab/garuda) (Grid And Renewable Utilization & Deployment
  Analysis), the lab's open-source generation and transmission expansion model, using the
  [captive-indonesia-2025](https://github.com/Power-Lab/captive-indonesia-2025) study inputs.
  Each site is a node in the model, run at captive coal prices of $30 to $100 per tonne in $10 steps,
  and the pathways that buy grid power also at PLN tariffs of $45, $59 and $71 per MWh.
- **PLN substations**: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- **Land for solar around each site**: © ESA WorldCover project 2021, contains modified Copernicus
  Sentinel data (2021) processed by the ESA WorldCover consortium
  ([ESA WorldCover 2021 v200](https://esa-worldcover.org), CC BY 4.0); slope from the Copernicus DEM
  GLO-30, produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space
  GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA.
- **PLN's planned connections**: RUPTL 2025–2034 (PLN's electricity supply business plan),
  Appendix E.

## Data files

The tables behind the site are in [`data/`](data):

| File | Contents |
|---|---|
| `parks.csv` | The 86 sites: location, sector, captive coal capacity by status, main owner |
| `garuda_2035_pathways.csv` | Each site's four pathways at each coal price and tariff: $/MWh, cost, carbon cost, CO₂, energy mix. Rows with `park_co2_cut` 0.35 are the three clean pathways with the island's park CO₂ cut 35% |
| `garuda_2035_corridors.csv` | Transmission corridors between provinces: existing, used and added capacity |
| `site_solar_land.csv` | Land within 10 km of each site by cover type, the open land sloping 10% or less and its room for solar at 60 MW/km²; plus the solar capacity factor and the park's 2035 electricity demand in GARUDA |
| `site_substations.csv` | Each site's nearest PLN substation (150 kV and above), distance and rough connection cost |
| `ruptl_connections.csv` | Connections PLN plans for these sites in RUPTL 2025–2034 |
| `model_crosswalk.csv` | Which GARUDA model node each site is |

## How to cite

Power Transformation Lab, University of California San Diego. (2026). *CITRA: Captive Industry
Transition Roadmap Atlas* [Data set].

The methodology page has the full citation with version date, and a BibTeX entry.

## Licence

CITRA's results, figures and data files are available under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): you may reuse and adapt them for any
purpose, with credit to the Power Transformation Lab and CITRA. OpenStreetMap data are under the
[ODbL](https://opendatacommons.org/licenses/odbl/), and Earthwise Institute records should be
credited to Earthwise. See [`LICENSE`](LICENSE).

## Contact

Questions, corrections and requests for analysis: see the site's Contact page.

---

## For developers

CITRA is a static site (HTML, CSS and JavaScript, with [D3](https://d3js.org/),
[TopoJSON](https://github.com/topojson) and [Chart.js](https://www.chartjs.org/) from a CDN). To
run it locally:

```bash
python3 -m http.server 8000
```

then open http://localhost:8000. Interface text for all three languages is in
`assets/js/i18n.js`.

The data files and the generated `assets/js/parks.js`, `site-details.js`, `results.js` and
`substations.js` are built by three scripts in `scripts/`:

- **`build_parks.py`**: sites from the Earthwise workbooks, matched to GARUDA's park nodes
  (`--model-data`, the study's `data_indonesia/2035` island folders). Needs `openpyxl`.
  Corrections to the source rows are in `data/earthwise_corrections.csv`, owner and lender name
  merges in `data/owners.csv` and `data/lenders.csv`, and matches that need judgement in
  `data/crosswalk_overrides.csv`.

  ```bash
  python3 scripts/build_parks.py Earthwise-Institute_*_Indonesia-Captive-Coal-Database_*.xlsx \
    --extended Earthwise-Institute_*_Captive-Coal-Extended-Dims_*.xlsx --model-data inputs
  ```

- **`build_results.py`**: pathways and corridors from GARUDA run folders. It checks that every run
  solved and that each island's park costs and CO₂ add up to the model's totals.

  ```bash
  python3 scripts/build_results.py runs --inputs inputs --anchor-tag relaxuc_newnodes
  ```

- **`solar_land.py`** and **`build_solar_js.py`**: land within 10 km of each site, from ESA
  WorldCover and the Copernicus DEM (only each site's window is fetched; needs `rasterio`, `numpy`
  and internet access), then the facility pages' land data. With `--inputs`, `build_solar_js.py` also
  adds each site's solar capacity factor and electricity demand from GARUDA's inputs.

  ```bash
  python3 scripts/solar_land.py data/parks.csv > data/site_solar_land.csv
  python3 scripts/build_solar_js.py --inputs inputs
  ```

- **`build_substations.py`**: nearest substations from an OpenStreetMap Overpass extract of
  `power=substation`, with the [datamaps](https://github.com/markmarkoh/datamaps) basemap for
  the sea-crossing test.

  ```bash
  python3 scripts/build_substations.py substations.json --land idn.topo.json \
    --ruptl data/ruptl_connections.csv
  ```
