"""Join GARUDA run results to platform sites.

Reads finished GARUDA result folders (<scenario>_<island>_<year>_<case>/, as written by
captive-indonesia-2025's run_model.jl), keeps the runs that solved to within the gate, and writes:

  assets/js/results.js         window.GARUDA for the static site (region and facility pages)
  data/garuda_<year>_runs.csv  one row per island run: status, gap, cost, CO2, unserved demand
  data/garuda_<year>_sites.csv one row per site and run: capacity, new build, electricity supply

Model industrial-park nodes are joined to sites through data/model_crosswalk.csv (built by
build_parks.py); several nodes can roll up into one site, and nodes with no site are dropped.

Generation and demand are summed over the model's representative hours without period weights,
so the site figures are shares of park demand, not annual energy. The model reports unserved
demand per zone only; per site it is park demand minus what the park generated and imported.

Usage:
  python3 scripts/build_results.py RESULTS_DIR --inputs DIR [--year 2035] [--gate 0.01]

  RESULTS_DIR  folder holding the run folders (captive-indonesia-2025/results)
  --inputs     data_indonesia/<year>, for each island's ip_demand.csv and ip_demandheat.csv
  --gate       largest relative MIP gap a run may have and still be shown
"""
import argparse
import csv
import json
import os
import re
from collections import defaultdict
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# nocoal is left out for now (an extreme case, and in the model it still burns coal for process heat).
SCENARIOS = ['base', 'grid', 'captive', 'gridcaptive', 'highimportprice']
CASES = ['reference', 'clean']
ISLANDS = {'sulawesi': 'Sulawesi', 'north_maluku': 'Maluku', 'kalimantan': 'Kalimantan', 'sumatera': 'Sumatra',
           'jawa_bali': 'Java', 'nusa_tenggara': 'Nusa Tenggara', 'papua': 'Papua'}
# GARUDA province (zones.csv) -> basemap province name, for the region page's corridors.
# Single-zone islands (Maluku, North Maluku, Nusa Tenggara, Papua) have no corridors.
PROVINCES = {
    'north_sulawesi': 'Sulawesi Utara', 'gorontalo': 'Gorontalo', 'central_sulawesi': 'Sulawesi Tengah',
    'south_sulawesi': 'Sulawesi Selatan', 'southeast_sulawesi': 'Sulawesi Tenggara', 'west_sulawesi': 'Sulawesi Barat',
    'jakarta': 'Jakarta Raya', 'banten': 'Banten', 'west_jawa': 'Jawa Barat', 'central_jawa': 'Jawa Tengah',
    'yogyakarta': 'Yogyakarta', 'east_jawa': 'Jawa Timur', 'bali': 'Bali',
    'west_kalimantan': 'Kalimantan Barat', 'central_kalimantan': 'Kalimantan Tengah', 'south_kalimantan': 'Kalimantan Selatan',
    'east_kalimantan': 'Kalimantan Timur', 'north_kalimantan': 'Kalimantan Utara',
    'aceh': 'Aceh', 'north_sumatera': 'Sumatera Utara', 'west_sumatera': 'Sumatera Barat', 'riau': 'Riau', 'jambi': 'Jambi',
    'bengkulu': 'Bengkulu', 'south_sumatera': 'Sumatera Selatan', 'bangka_belitung': 'Bangka-Belitung', 'lampung': 'Lampung'}
# Misspelt province names in GARUDA's line names.
PROVINCE_ALIASES = {'bankga_belitung': 'bangka_belitung'}
# Pathways whose corridors the region page shows.
CORRIDOR_SCENARIOS = ['grid', 'gridcaptive']
TECH = {'coal_captive': 'coal', 'solar': 'solar', 'wind': 'wind', 'geothermal': 'geo', 'hydropower': 'hydro', 'battery': 'bat'}
# The gap at the gate can print as 0.0100000x; allow for float noise.
GATE_SLACK = 1e-6
# Park grid import price (US$/MWh) and the highimportprice multiplier, as in the model's preflight.jl.
IMPORT_PRICE = 59.0
HIGH_IMPORT = 1.21
# Financing behind the annualised capex in the inputs (2024 technology catalogue, 2030 column, as
# set by the run pipeline's make_variant.py): solar 30 years, batteries 20 years, at a 10% WACC.
CAPEX_WACC = 0.10
CAPEX_LIFE = {'solar': 30, 'battery': 20}
# Coal-price variants of the reference runs (input folder <island>_<variant>), the anchors of the
# facility coal-price slider, and the four pathways that have them. The slider is in $/t; captive
# coal is converted at 4,200 kcal/kg GAR, as on the website (facility.js MMBTU_PER_T). The runs carry
# a carbon price (co2p<P>, $/tCO2), which the pipeline adds to every fuel's Cost_per_MMBtu; the build
# takes it back out of the coal price and reports the carbon cost as its own part.
COAL_VARIANTS = ['p1_coal%d_co2p25' % c for c in (30, 40, 50, 60, 70, 80, 90, 100)]
# Grid-tariff runs ($/MWh) of the pathways that import, at every coal price: folders end
# __<anchor tag>_t<tariff>. A run missing here because it imports nothing at IMPORT_PRICE (a
# stand-in: a higher tariff cannot change it) takes the IMPORT_PRICE run's figures.
TARIFF_RUNS = [45, 71]
TARIFF_SCENARIOS = ['grid', 'gridcaptive']
# Solar + storage capex variants of the baseline-price runs (input folder <island>_<baseline>_capex<pct>),
# for the capex slider. Only the on-site pathways build at the park, so only they have them. The runs
# (70% and 130%) scale new solar and battery investment cost in the parks and the grid alike. Off until
# it is settled how to carry them to other coal prices: with none listed, the slider scales the cost
# with the build held fixed.
CAPEX_VARIANTS = []
CAPEX_SCENARIOS = ['captive', 'gridcaptive']
# The coal price the slider starts at and the pathways' headline figures use: the input folder of
# that variant supplies the price (falls back to the island's own inputs if it is missing).
BASELINE_VARIANT = 'p1_coal70_co2p25'
# Runs with park CO2 capped 35% below business as usual (the model's CO235reduction: one cap on the
# island's parks together, at 0.65 x the base run's park CO2) and electric steam boilers allowed in
# the parks, at every coal price and tariff above: folders end __<anchor tag><CAP_SUFFIX>[_t<tariff>].
# They give the facility page's "35% cut" view of the three clean pathways; business as usual stays
# the uncapped base run.
CAP_SUFFIX = '_cap35_eb'
# Pathways that build in the parks run on inputs with every park geothermal candidate closed (input
# folder <island>_<variant><NOGEO_SUFFIX>); business as usual and grid build nothing in the parks, so
# theirs are the plain variant's runs. Set to '' to show the runs that allow park geothermal.
NOGEO_SUFFIX = '_nogeo'
NOGEO_SCENARIOS = ['captive', 'gridcaptive']
# Islands whose inputs add the non-coal plants operating or under way at the parks (data/park_power.csv:
# Mentarang hydro at KIPI, solar and batteries at IMIP and IPIP) as existing capacity in every pathway,
# business as usual included: input folders end EXRE_SUFFIX (after any NOGEO_SUFFIX).
EXRE_SUFFIX = '_exre'
EXRE_ISLANDS = {'sulawesi', 'kalimantan'}


def exre(isl):
    return EXRE_SUFFIX if isl in EXRE_ISLANDS else ''
CAP_SCENARIOS = ['captive', 'grid', 'gridcaptive']
ANCHOR_SCENARIOS = ['base', 'grid', 'captive', 'gridcaptive']
MMBTU_PER_T = 16.67
BASELINE_T = 70  # $/t, the run behind BASELINE_VARIANT

# cost_results.csv column -> results.js key (US$ million per year)
COSTS = [
    ('Fixed_Costs_Generation', 'gridGen'), ('Fixed_Costs_Transmission', 'gridTx'),
    ('Fixed_Costs_Storage', 'gridStor'), ('Variable_Costs_Grid', 'gridVar'), ('StartCostsGrid', 'gridStart'),
    ('Fixed_Costs_IP', 'parkGen'), ('Fixed_Costs_IP_Storage', 'parkStor'), ('Variable_Costs_IP', 'parkVar'),
    ('StartCostsIP', 'parkStart'), ('Grid_Import_Costs', 'imports'),
    ('NSE_Costs', 'nseGrid'), ('IPNSECosts', 'nseParkElec'), ('IPNSEHeatCosts', 'nseParkHeat')]
# park cost parts of the model's objective (US$ m/yr), against which the per-park costs are checked.
# In the capped runs the electric boilers' own cost (the model's Costs_IP_EBoiler) is left out of the
# site's costs and data for the beta, as it is not a cost of supplying electricity; the power they
# use stays in.
PARK_PARTS = ('parkGen', 'parkStor', 'parkVar', 'parkStart', 'imports')


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def carbon_price(variant):
    """$/tCO2 of a variant name (..._co2p<P>), 0 without one."""
    m = re.search(r'co2p([\d.]+)', variant or '')
    return float(m.group(1)) if m else 0.0


def coal_tonne(fuels, cprice):
    """Captive coal price in $/t before carbon, from a fuels_data.csv table."""
    row = fuels.get('coal_captive', {})
    return round((num(row.get('Cost_per_MMBtu')) - cprice * num(row.get('CO2_content_tons_per_MMBtu'))) * MMBTU_PER_T, 1)


def rows(path):
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return []
    with open(path, newline='', encoding='utf-8-sig') as f:  # model inputs carry a byte-order mark
        return list(csv.DictReader(f))


def park_demand(path):
    """Sum of each demand_ip<N> column over the modelled hours, keyed by park index."""
    tot = defaultdict(float)
    for r in rows(path):
        for k, v in r.items():
            m = re.fullmatch(r'demand_ip(\d+)', k or '')
            if m:
                tot[int(m.group(1))] += num(v)
    return tot


def read_crosswalk():
    # one row per node and site; co-located sites can share a node, and each shows its full result
    xw = defaultdict(dict)
    for r in rows(os.path.join(ROOT, 'data', 'model_crosswalk.csv')):
        node = xw[r['island']].setdefault(int(r['ip']), {'sites': [], 'mw': num(r['model_mw'])})
        if r['site_id']:
            node['sites'].append(r['site_id'])
    return xw


def read_run(folder):
    info = json.load(open(os.path.join(folder, 'run_info.json')))
    cost = (rows(os.path.join(folder, 'cost_results.csv')) or [{}])[0]
    co2 = (rows(os.path.join(folder, 'clean_energy_results.csv')) or [{}])[0]
    cfg = info.get('config', {})
    run = {
        'status': info.get('termination_status'),
        'gap': round(num(info.get('relative_gap')), 4),
        'commit': info.get('git_commit'),
        'finished': (info.get('finished_at') or '')[:10],
        'hours': round(num(info.get('wall_time_s')) / 3600, 1),
        'cost': round(num(cost.get('Total_Costs')) / 1000, 3),
        'costParts': {k: round(num(cost.get(c)), 1) for c, k in COSTS},
        'co2Grid': round(num(co2.get('CO2_Emissions_Grid')) / 1e6, 2),
        'co2Park': round(num(co2.get('CO2_Emissions_IP')) / 1e6, 2),
        'reShare': round(num(co2.get('Grid_REShare')), 3),
    }
    if cfg.get('CO235reduction'):
        run['co2ParkCap'] = round(0.65 * num(cfg.get('BAUCO2emissions')) / 1e6, 2)
    return run


def tech_of(row):
    """A unit's technology. Some park batteries (North Maluku, Kalimantan) have a blank technology in
    the inputs and results; the model knows them by STOR, and their names end in _battery."""
    t = row.get('technology') or ''
    return 'battery' if not t and row.get('Resource', '').endswith('_battery') else t


def park_results(folder, dem_e, dem_h):
    """Per model park: capacity, new build, electricity supply shares, heat served."""
    cap = defaultdict(lambda: defaultdict(float))
    new = defaultdict(lambda: defaultdict(float))
    gen = defaultdict(lambda: defaultdict(float))
    for r in rows(os.path.join(folder, 'ip_generator_results.csv')):
        p, t = int(r['Industrial_Park']), TECH.get(tech_of(r), tech_of(r))
        cap[p][t] += num(r['Total_MW'])
        new[p][t] += max(0.0, num(r['Change_in_MW']))
        if t != 'bat':  # battery output is coal/solar energy shifted in time, not a source
            gen[p][t] += num(r['Electricity_GWh']) * 1000
    heat = defaultdict(float)
    for r in rows(os.path.join(folder, 'ip_heat_generator_results.csv')):
        heat[int(r['Industrial_Park'])] += num(r['GWh']) * 1000
    for r in rows(os.path.join(folder, 'ip_eboiler_results.csv')):  # electric boilers (capped runs)
        heat[int(r['Industrial_Park'])] += num(r['Heat_GWh']) * 1000
    imp, peak = {}, {}
    for r in rows(os.path.join(folder, 'ip_import_results.csv')):
        imp[int(r['ID'])] = num(r['Total_Import_MWh'])
        peak[int(r['ID'])] = num(r['Peak_Import_MW'])
    out = {}
    for p in set(dem_e) | set(cap):
        out[p] = {'cap': dict(cap[p]), 'new': dict(new[p]), 'gen': dict(gen[p], grid=imp.get(p, 0.0)),
                  'heat': heat[p], 'demE': dem_e.get(p, 0.0), 'demH': dem_h.get(p, 0.0), 'peak': peak.get(p, 0.0)}
    return out


def annual_demand(path):
    """Annual park demand (MWh), weighting each representative hour by its period's Sub_Weights."""
    rs = rows(path)
    weights = [num(r['Sub_Weights']) for r in rs if r.get('Sub_Weights')]
    hours = int(num(rs[0]['Timesteps_per_Rep_Period'])) if rs else 1
    tot = defaultdict(float)
    for i, r in enumerate(rs):
        w = weights[i // hours] / hours
        for k, v in r.items():
            m = re.fullmatch(r'demand_ip(\d+)', k or '')
            if m:
                tot[int(m.group(1))] += w * num(v)
    return tot


def capex_assumptions(isl_inputs):
    """Overnight capex behind the new-build solar and battery costs, which the inputs hold annualised
    (scripts/annualize_costs.py in captive-indonesia-2025): solar and battery power in $/kW, battery
    energy in $/kWh."""
    def crf(n):
        return CAPEX_WACC * (1 + CAPEX_WACC) ** n / ((1 + CAPEX_WACC) ** n - 1)
    new = [r for r in rows(os.path.join(isl_inputs, 'ip_generators.csv')) if num(r['New_Build']) == 1]
    solar = next(r for r in new if tech_of(r) == 'solar')
    bat = next(r for r in new if tech_of(r) == 'battery')
    return {'solar': round(num(solar['Inv_Cost_per_MWyr']) / crf(CAPEX_LIFE['solar']) / 1000),
            'batPower': round(num(bat['Inv_Cost_per_MWyr']) / crf(CAPEX_LIFE['battery']) / 1000),
            'batEnergy': round(num(bat['Inv_Cost_per_MWhyr']) / crf(CAPEX_LIFE['battery']) / 1000),
            'wacc': round(CAPEX_WACC * 100)}


def park_costs(folder, isl_inputs, run, parks, ann_e, ann_h, import_price, cprice=0.0):
    """What each park pays per year in one run, and the quantities the facility sliders scale.

    Park fixed costs (fixed O&M on all capacity, annualised investment on new build) are exact per
    unit. Operating costs, imports and start-ups come out of the model only as island totals, so
    each park gets its share by its own (unweighted) energy, then the shares are scaled to those
    totals. Battery energy capacity is not reported per park; the storage cost left after battery
    power is shared by new battery MW. Unserved-demand penalties are not a park cost and are left out.
    """
    units = {int(r['R_ID']): r for r in rows(os.path.join(isl_inputs, 'ip_generators.csv'))}
    fuels = {r['Fuel']: r for r in rows(os.path.join(isl_inputs, 'fuels_data.csv'))}
    parts = run['costParts']
    # Plants already built or under way at the parks (rows named *_existing_*, see data/park_power.csv)
    # are fixed capacity in the model, which charges them no investment. They are charged the same
    # annualised investment as new build of their technology, so park costs include their capital.
    # The hydropower row carries none in the inputs: it takes the lowest new-build hydropower cost
    # in the island's grid inputs.
    hydro_inv = min([num(g['Inv_Cost_per_MWyr']) for g in rows(os.path.join(isl_inputs, 'generators.csv'))
                     if g.get('technology') == 'hydropower' and num(g['New_Build']) == 1] or [0.0])
    fixed, var, mmbtu, mmbtu_heat, start_w, bat_mw, solar_inv, solar_mw, firm_mw, bat_inv = (defaultdict(float) for _ in range(10))
    for r in rows(os.path.join(folder, 'ip_generator_results.csv')):
        u = units[int(r['ID'])]
        # New-build candidates (New_Build = 1) start from nothing: their whole Total_MW is new build.
        # Their Start_MW / Change_in_MW are relative to a nominal size, not to existing capacity.
        p, mw = int(r['Industrial_Park']), num(r['Total_MW'])
        new = mw if num(u['New_Build']) == 1 else 0.0
        if num(u['New_Build']) != 1 and '_existing_' in u['Resource']:
            inv = num(u['Inv_Cost_per_MWyr']) or (hydro_inv if tech_of(u) == 'hydropower' else 0.0)
            fixed[p] += inv * mw + num(u.get('Inv_Cost_per_MWhyr')) * num(u.get('Existing_Cap_MWh'))
        if tech_of(u) == 'battery':
            fixed[p] += num(u['Fixed_OM_Cost_per_MWyr']) * mw  # in the model's park generation cost
            bat_mw[p] += new
            bat_inv[p] += num(u['Inv_Cost_per_MWyr']) * new
        else:
            fixed[p] += num(u['Fixed_OM_Cost_per_MWyr']) * mw + num(u['Inv_Cost_per_MWyr']) * new
            if tech_of(u) == 'solar':
                solar_inv[p] += num(u['Inv_Cost_per_MWyr']) * new
                solar_mw[p] += new
            elif tech_of(u) in ('geothermal', 'wind'):
                firm_mw[p] += new
        mwh = num(r['Electricity_GWh']) * 1000
        fuel = fuels.get(u.get('Fuel'), {})
        var[p] += (num(u['Var_OM_Cost_per_MWh']) + num(fuel.get('Cost_per_MMBtu')) * num(u['Heat_Rate_MMBTU_per_MWh'])) * mwh
        if u.get('Fuel') == 'coal_captive':
            mmbtu[p] += num(u['Heat_Rate_MMBTU_per_MWh']) * mwh
        if tech_of(u) == 'coal_captive':
            start_w[p] += mw
    for r in rows(os.path.join(folder, 'ip_heat_generator_results.csv')):
        u = units[int(r['ID'])]
        mwh = num(r['GWh']) * 1000
        fuel = fuels.get(u.get('Fuel'), {})
        var[int(r['Industrial_Park'])] += (num(u['Var_OM_Cost_per_MWh']) +
                                          num(fuel.get('Cost_per_MMBtu')) * num(u['Heat_Rate_MMBTU_per_MWh'])) * mwh
        if u.get('Fuel') == 'coal_captive':
            mmbtu[int(r['Industrial_Park'])] += num(u['Heat_Rate_MMBTU_per_MWh']) * mwh
            mmbtu_heat[int(r['Industrial_Park'])] += num(u['Heat_Rate_MMBTU_per_MWh']) * mwh
    imp = {int(r['ID']): num(r['Total_Import_MWh']) for r in rows(os.path.join(folder, 'ip_import_results.csv'))}
    # Electric boilers (capped runs): the model reports each park's annual cost (annualised investment,
    # fixed and variable O&M) and steam capacity. Their electricity is in the park supply above.
    boiler, boiler_mw = defaultdict(float), defaultdict(float)
    for r in rows(os.path.join(folder, 'ip_eboiler_results.csv')):
        boiler[int(r['Industrial_Park'])] += num(r['Annual_Cost_MUSD']) * 1e6
        boiler_mw[int(r['Industrial_Park'])] += num(r['Capacity_MW_steam'])

    def scale(total_m, shares):
        s = sum(shares.values())
        return total_m * 1e6 / s if s else 0.0
    k_var = scale(parts['parkVar'], var)
    k_imp = scale(parts['imports'], imp)
    k_start = scale(parts['parkStart'], start_w)
    k_bat = scale(parts['parkStor'] - sum(bat_inv.values()) / 1e6, bat_mw)
    co2 = num(fuels.get('coal_captive', {}).get('CO2_content_tons_per_MMBtu'))
    out = {}
    for p in parks:
        dem = parks[p]['demE'] + parks[p]['demH']
        served = (min(parks[p]['demE'], sum(parks[p]['gen'].values())) + min(parks[p]['demH'], parks[p]['heat'])) / dem if dem else 0
        bat = bat_inv[p] + k_bat * bat_mw[p]
        out[p] = {
            'cost': fixed[p] + k_var * var[p] + k_imp * imp.get(p, 0.0) + k_start * start_w[p] + bat,
            'mwh': (ann_e.get(p, 0.0) + ann_h.get(p, 0.0)) * served,
            'dem': ann_e.get(p, 0.0) + ann_h.get(p, 0.0),
            # annual fuel burned (MMBtu, scaled like operating costs) and grid imports (MWh), for the
            # coal-price and tariff sliders
            'coal': mmbtu[p] * k_var,
            'coalHeat': mmbtu_heat[p] * k_var,  # the part of it burned for process heat
            'solarMW': solar_mw[p], 'batMW': bat_mw[p], 'firmMW': firm_mw[p],  # what the model built
            # electric steam boilers: their own cost (US$/yr, not in 'cost'; see PARK_PARTS) and MW of steam
            'boiler': boiler[p], 'boilerMW': boiler_mw[p],
            'imp': k_imp * imp.get(p, 0.0) / import_price if import_price else 0.0,
            # annualised solar and battery investment, for the solar + storage capex slider
            're': solar_inv[p] + bat,
        }
        out[p]['co2'] = out[p]['coal'] * co2
        # the carbon charge inside the coal cost (the run's fuel price includes it)
        out[p]['carbon'] = out[p]['co2'] * cprice
    return out


def site_path(pc, nodes):
    """A site's pathway figures in one run: park costs summed over the site's model parks."""
    agg = defaultdict(float)
    for p in nodes:
        for k, x in pc[p].items():
            agg[k] += x
    return {'lcoe': round(agg['cost'] / agg['mwh'], 2) if agg['mwh'] else None,
            'served': round(agg['mwh'] / agg['dem'], 3) if agg['dem'] else None,
            'mwh': round(agg['mwh']), 'cost': round(agg['cost']), 'co2': round(agg['co2']),
            'coal': round(agg['coal']), 'coalHeat': round(agg['coalHeat']), 'imp': round(agg['imp']),
            're': round(agg['re']), 'carbon': round(agg['carbon']), 'solarMW': round(agg['solarMW'], 1),
            'batMW': round(agg['batMW'], 1), 'firmMW': round(agg['firmMW'], 1)}


def site_view(parks):
    """Roll one or more model parks up into a site's figures for one run."""
    cap, new, gen = defaultdict(float), defaultdict(float), defaultdict(float)
    heat = dem_e = dem_h = peak = 0.0
    for p in parks:
        for k, v in p['cap'].items():
            cap[k] += v
        for k, v in p['new'].items():
            new[k] += v
        for k, v in p['gen'].items():
            gen[k] += v
        heat += p['heat']
        dem_e += p['demE']
        dem_h += p['demH']
        peak += p['peak']
    supply = sum(gen.values())
    served = min(dem_e, supply)
    # Supply above demand is energy lost charging batteries; scale it back to what was served.
    scale = served / supply if supply else 0.0
    elec = {k: round(v * scale / dem_e, 3) for k, v in gen.items() if dem_e and v * scale / dem_e >= 0.0005}
    if dem_e:
        elec['unserved'] = round(1 - served / dem_e, 3)
    return {
        'cap': {k: round(v) for k, v in cap.items() if round(v)},
        'new': {k: round(v) for k, v in new.items() if round(v)},
        'elec': elec,
        'heatServed': round(min(heat, dem_h) / dem_h, 3) if dem_h else None,
        'importPeak': round(peak),
    }


def corridors(isl_inputs, folders):
    """Province-to-province corridors: GARUDA's lines summed per province pair.

    Existing capacity is the lines' Line_Max_Flow_MW, leaving out the *_new lines: they carry a
    500 MW placeholder that the model treats as existing, so here they count as new build. Each
    pathway's corridor capacity is the sum of the lines' Total_Transfer_Capacity, which with free
    retirement of unused capacity comes to about the peak flow; capacity above the existing lines
    is the upgrade the pathway needs. folders maps scenario -> result folder."""
    # Provinces come from the line name (<from>_to_<to>_<n|new>): in Jawa-Bali, network.csv's zone
    # columns and zones.csv number the provinces differently, and the names match the network.
    pair, out = {}, {}
    for r in rows(os.path.join(isl_inputs, 'network.csv')):
        ends = re.sub(r'_(\d+|new)$', '', r['path_name']).split('_to_')
        ends = sorted(PROVINCES.get(PROVINCE_ALIASES.get(e, e), e) for e in ends)
        if len(ends) != 2:
            continue
        c = out.setdefault(tuple(ends), {'a': ends[0], 'b': ends[1], 'mw': 0.0, 'used': {}, 'add': {}})
        pair[r['path_name']] = c
        if not r['path_name'].endswith('_new'):
            c['mw'] += num(r['Line_Max_Flow_MW'])
    for scen, folder in folders.items():
        f = os.path.join(folder, 'transmission_results.csv')
        if not os.path.exists(f):
            continue
        for r in rows(f):
            c = pair.get(r['Path'])
            if c:
                c['used'][scen] = c['used'].get(scen, 0.0) + num(r['Total_Transfer_Capacity'])
    for c in out.values():
        c['mw'] = round(c['mw'])
        c['add'] = {k: round(max(0.0, v - c['mw'])) for k, v in c['used'].items() if v - c['mw'] >= 1}
        c['used'] = {k: round(v) for k, v in c['used'].items()}
    return sorted(out.values(), key=lambda c: -c['mw'])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('results')
    ap.add_argument('--inputs', required=True)
    ap.add_argument('--year', default='2035')
    ap.add_argument('--gate', type=float, default=0.01)
    ap.add_argument('--anchor-tag', default='', help='run_tag of the coal-price anchor runs (e.g. relaxuc)')
    a = ap.parse_args()

    xw = read_crosswalk()
    islands, sites, run_rows, site_rows = {}, {}, [], []
    for isl, region in ISLANDS.items():
        if isl not in xw:
            continue
        # Demand and prices come from the baseline variant's inputs when they exist: its demand is the
        # one the runs solved (Jawa-Bali parks 12, 18 and 19 are scaled there; see build notes).
        isl_in = os.path.join(a.inputs, '%s_%s%s' % (isl, BASELINE_VARIANT, exre(isl)))
        if not (a.anchor_tag and os.path.isdir(isl_in)):
            isl_in = os.path.join(a.inputs, isl)
        dem_e = park_demand(os.path.join(isl_in, 'ip_demand.csv'))
        dem_h = park_demand(os.path.join(isl_in, 'ip_demandheat.csv'))
        ann_e = annual_demand(os.path.join(isl_in, 'ip_demand.csv'))
        ann_h = annual_demand(os.path.join(isl_in, 'ip_demandheat.csv'))
        fuels = {r['Fuel']: r for r in rows(os.path.join(isl_in, 'fuels_data.csv'))}
        cprice = carbon_price(os.path.basename(isl_in))
        prices = {'coal': coal_tonne(fuels, cprice) / MMBTU_PER_T, 'tariff': IMPORT_PRICE}
        runs, missing = {}, {}
        for scen in SCENARIOS:
            for case in CASES:
                key = '%s/%s' % (scen, case)
                folder = os.path.join(a.results, '%s_%s_%s_%s' % (scen, isl, a.year, case))
                if not os.path.exists(os.path.join(folder, 'run_info.json')):
                    missing[key] = 'pending'
                    continue
                run = read_run(folder)
                if run['gap'] > a.gate + GATE_SLACK:
                    missing[key] = 'gap'
                    print('  excluded %s %s: %s, gap %.1f%%' % (isl, key, run['status'], 100 * run['gap']))
                    continue
                parks = park_results(folder, dem_e, dem_h)
                se, sh = sum(dem_e.values()), sum(dem_h.values())
                served_e = sum(min(p['demE'], sum(p['gen'].values())) for p in parks.values())
                served_h = sum(min(p['demH'], p['heat']) for p in parks.values())
                run['parkUnservedElec'] = round(1 - served_e / se, 3) if se else 0
                run['parkUnservedHeat'] = round(1 - served_h / sh, 3) if sh else 0
                runs[key] = run
                run_rows.append(dict({'island': isl, 'scenario': scen, 'case': case},
                                     **{k: v for k, v in run.items() if k != 'costParts'}, **run['costParts']))

                pc = {}
                if case == 'reference':
                    price = IMPORT_PRICE * (HIGH_IMPORT if scen == 'highimportprice' else 1)
                    pc = park_costs(folder, os.path.join(a.inputs, isl), run, parks, ann_e, ann_h, price)
                    parts = run['costParts']
                    model = sum(parts[k] for k in PARK_PARTS)
                    print('  %s %s: park costs %.0f of %.0f M$/yr, park CO2 %.2f of %.2f Mt'
                          % (isl, key, sum(c['cost'] for c in pc.values()) / 1e6, model,
                             sum(c['co2'] for c in pc.values()) / 1e6, run['co2Park']))

                by_site = defaultdict(list)
                for p, res in parks.items():
                    node = xw[isl].get(p)
                    if not node or not node['sites']:
                        continue
                    coal = res['cap'].get('coal', 0.0)
                    if case == 'reference' and scen == 'base' and abs(coal - node['mw']) > 1:
                        print('  warning: %s park %d has %.0f MW coal in the run, %.0f MW in the crosswalk'
                              % (isl, p, coal, node['mw']))
                    for sid in node['sites']:
                        by_site[sid].append((p, res))
                for sid, lst in by_site.items():
                    s = sites.setdefault(sid, {'island': isl, 'nodes': sorted(p for p, _ in lst), 'runs': {}})
                    v = site_view([res for _, res in lst])
                    s['runs'][key] = v
                    if pc:
                        s.setdefault('path', {})[scen] = site_path(pc, [p for p, _ in lst])
                    site_rows.append(dict({'site_id': sid, 'island': isl, 'scenario': scen, 'case': case,
                                           'import_peak_mw': v['importPeak'], 'heat_served': v['heatServed']},
                                          **{'mw_' + k: x for k, x in v['cap'].items()},
                                          **{'new_mw_' + k: x for k, x in v['new'].items()},
                                          **{'elec_' + k: x for k, x in v['elec'].items()}))
        # Coal-price anchors: the same reference runs at other captive coal prices. With --anchor-tag
        # they are a separate set (e.g. relaxed UC, folders ending __<tag>) that includes the island's
        # own coal price, and the run at the baseline price (BASELINE_VARIANT) supplies the pathway's
        # headline figures, so every point on the coal slider comes from the same method.
        tag = '__' + a.anchor_tag if a.anchor_tag else ''
        site_nodes = defaultdict(list)
        for p, node in xw[isl].items():
            for sid in node['sites']:
                site_nodes[sid].append(p)
        for var in ([None] if tag else []) + COAL_VARIANTS:
            name = '%s_%s' % (isl, var) if var else isl
            vin = os.path.join(a.inputs, name)
            # the pathways without a CO2 cap, then the clean pathways under the 35% cut (CAP_SUFFIX)
            modes = [(sc, False) for sc in ANCHOR_SCENARIOS] + ([(sc, True) for sc in CAP_SCENARIOS] if tag and var else [])
            for scen, cap in modes:
                sname = name
                if var and scen in NOGEO_SCENARIOS:
                    sname = name + NOGEO_SUFFIX
                if var:
                    sname += exre(isl)
                vin = os.path.join(a.inputs, sname)
                folder = os.path.join(a.results, '%s_%s_%s_reference%s%s' % (scen, sname, a.year, tag, CAP_SUFFIX if cap else ''))
                if not os.path.exists(os.path.join(folder, 'run_info.json')):
                    continue
                run = read_run(folder)
                if run['gap'] > a.gate + GATE_SLACK:
                    print('  excluded %s %s/%s%s: %s, gap %.1f%%' % (isl, scen, var, ' cap' if cap else '', run['status'], 100 * run['gap']))
                    continue
                vf = {r['Fuel']: r for r in rows(os.path.join(vin, 'fuels_data.csv'))}
                vcp = carbon_price(var)
                tonne = coal_tonne(vf, vcp)
                # the run at IMPORT_PRICE, then (importing pathways) the same run at the other tariffs
                tariff_runs = [(IMPORT_PRICE, folder, run)]
                for g in TARIFF_RUNS if scen in TARIFF_SCENARIOS else []:
                    tf = '%s_t%d' % (folder, g)
                    if os.path.exists(os.path.join(tf, 'run_info.json')):
                        tr = read_run(tf)
                        if tr['gap'] <= a.gate + GATE_SLACK:
                            tariff_runs.append((float(g), tf, tr))
                            continue
                        print('  excluded %s %s/%s at $%d/MWh: gap %.1f%%' % (isl, scen, var, g, 100 * tr['gap']))
                    elif g > IMPORT_PRICE and run['costParts']['imports'] == 0:
                        tariff_runs.append((float(g), folder, run))  # stand-in: no imports at the base tariff
                    else:
                        print('  missing %s %s/%s at $%d/MWh' % (isl, scen, var, g))
                points = {}
                for g, f, r in tariff_runs:
                    parks = park_results(f, dem_e, dem_h)
                    pc = park_costs(f, vin, r, parks, ann_e, ann_h, g, vcp)
                    parts = r['costParts']
                    model = sum(parts[k] for k in PARK_PARTS)
                    print('  %s %s at $%.0f/t coal, $%.0f/MWh%s%s: park costs %.0f of %.0f M$/yr, park CO2 %.2f of %.2f Mt'
                          % (isl, scen, tonne, g, tag + (CAP_SUFFIX if cap else ''), ' (stand-in)' if f == folder and g != IMPORT_PRICE else '',
                             sum(c['cost'] for c in pc.values()) / 1e6, model,
                             sum(c['co2'] for c in pc.values()) / 1e6, r['co2Park']))
                    run_rows.append(dict({'island': isl, 'scenario': scen, 'case': 'reference', 'coal_usd_t': tonne,
                                          'tariff_usd_mwh': g,
                                          'stand_in': f == folder and g != IMPORT_PRICE, 'capex_pct': 100,
                                          'park_co2_cut': 0.35 if cap else 0},
                                         **{k: v for k, v in r.items() if k != 'costParts'}, **r['costParts']))
                    points[g] = (parks, pc)
                for sid, nodes in site_nodes.items():
                    parks, pc = points[IMPORT_PRICE]
                    if not all(p in pc for p in nodes):
                        continue
                    # islands without full-UC reference runs get their sites' pathways from these runs alone
                    s = sites.setdefault(sid, {'island': isl, 'nodes': sorted(nodes), 'runs': {}})
                    path = s.setdefault('path', {}).setdefault(scen, {})
                    if cap:  # the same pathway under the 35% cut
                        path = path.setdefault('cap', {})
                    anchor, others = None, []
                    for g in sorted(points):
                        gp, gc = points[g]
                        v = site_view([gp[p] for p in nodes if p in gp])
                        x = dict(site_path(gc, nodes), t=tonne, g=g, mix=v['elec'])
                        if g == IMPORT_PRICE:
                            anchor = x
                        else:
                            others.append(x)
                        site_rows.append(dict({'site_id': sid, 'island': isl, 'scenario': scen, 'coal_usd_t': tonne,
                                               'tariff_usd_mwh': g, 'park_co2_cut': 0.35 if cap else 0, 'import_peak_mw': v['importPeak'],
                                               'heat_served': v['heatServed']},
                                              **{'mw_' + k: y for k, y in v['cap'].items()},
                                              **{'new_mw_' + k: y for k, y in v['new'].items()},
                                              **{'elec_' + k: y for k, y in v['elec'].items()}))
                    if others:  # the same coal price at the other tariffs, for the tariff slider
                        anchor['tariffs'] = others
                    path.setdefault('anchors', []).append(anchor)
        for pct in CAPEX_VARIANTS if tag else []:
            name = '%s_%s_capex%d' % (isl, BASELINE_VARIANT, pct)
            vin = os.path.join(a.inputs, name)
            vcp = carbon_price(BASELINE_VARIANT)
            tonne = coal_tonne({r['Fuel']: r for r in rows(os.path.join(vin, 'fuels_data.csv'))}, vcp)
            for scen in CAPEX_SCENARIOS:
                folder = os.path.join(a.results, '%s_%s_%s_reference%s' % (scen, name, a.year, tag))
                if not os.path.exists(os.path.join(folder, 'run_info.json')):
                    continue
                run = read_run(folder)
                if run['gap'] > a.gate + GATE_SLACK:
                    print('  excluded %s %s capex %d%%: %s, gap %.1f%%' % (isl, scen, pct, run['status'], 100 * run['gap']))
                    continue
                parks = park_results(folder, dem_e, dem_h)
                pc = park_costs(folder, vin, run, parks, ann_e, ann_h, IMPORT_PRICE, vcp)
                parts = run['costParts']
                model = sum(parts[k] for k in PARK_PARTS)
                print('  %s %s at %d%% capex%s: park costs %.0f of %.0f M$/yr, park CO2 %.2f of %.2f Mt'
                      % (isl, scen, pct, tag, sum(c['cost'] for c in pc.values()) / 1e6, model,
                         sum(c['co2'] for c in pc.values()) / 1e6, run['co2Park']))
                run_rows.append(dict({'island': isl, 'scenario': scen, 'case': 'reference', 'coal_usd_t': tonne,
                                      'tariff_usd_mwh': IMPORT_PRICE, 'stand_in': False, 'capex_pct': pct},
                                     **{k: v for k, v in run.items() if k != 'costParts'}, **parts))
                for sid, nodes in site_nodes.items():
                    if all(p in pc for p in nodes) and sid in sites and scen in sites[sid].get('path', {}):
                        mix = site_view([parks[p] for p in nodes if p in parks])['elec']
                        sites[sid]['path'][scen].setdefault('capex', []).append(
                            dict(site_path(pc, nodes), t=tonne, g=IMPORT_PRICE, x=pct / 100, mix=mix))
        own = round(prices['coal'] * MMBTU_PER_T, 1)
        for sid in site_nodes:
            for scen, path in list(sites.get(sid, {}).get('path', {}).items()):
                if not path.get('anchors'):
                    continue
                fields = ('lcoe', 'served', 'mwh', 'cost', 'co2', 'coal', 'coalHeat', 'imp', 're', 'carbon', 'solarMW',
                          'batMW', 'firmMW', 'mix')
                if not any(x['t'] == own for x in path['anchors']):
                    if 'cost' not in path:  # no run at the baseline price yet: leave the pathway out
                        del sites[sid]['path'][scen]
                        continue
                    path['anchors'].append(dict({k: path.get(k) for k in fields}, t=own))
                path['anchors'].sort(key=lambda x: x['t'])
                path.update({k: v for k, v in next(x for x in path['anchors'] if x['t'] == own).items() if k in fields})
                if not path.get('mwh'):  # a node with no demand or units in the model (Kalimantan park 6)
                    print('  %s %s: no energy served in the model, pathway left out' % (sid, scen))
                    del sites[sid]['path'][scen]
                    continue
                if 'cap' in path:  # the 35% cut needs a run at every coal price the uncapped pathway has
                    path['cap']['anchors'].sort(key=lambda x: x['t'])
                    want = {x['t'] for x in path['anchors'] if x['t'] != own or len(path['anchors']) == len(COAL_VARIANTS)}
                    have = {x['t'] for x in path['cap']['anchors']}
                    if not want <= have or not all(x.get('mwh') for x in path['cap']['anchors']):
                        print('  %s %s: 35%% cut runs missing at $%s/t, left out' % (sid, scen, sorted(want - have)))
                        del path['cap']

        if runs or any(sites[sid].get('path') for sid in site_nodes if sid in sites):
            islands[isl] = {'region': region, 'runs': runs, 'missing': missing, 'prices': prices}

    # Corridors between provinces for every island with more than one zone: existing capacity from
    # the inputs, and what each pathway needs from its run at the baseline coal price (the slider's
    # start) once that run is in.
    lines = {}
    for isl in ISLANDS:
        tag = '__' + a.anchor_tag if a.anchor_tag else ''
        var = '%s_%s' % (isl, BASELINE_VARIANT)
        base = var if tag and os.path.isdir(os.path.join(a.inputs, var)) else isl
        x = exre(isl) if base == var else ''
        if not os.path.exists(os.path.join(a.inputs, base + x, 'network.csv')):
            continue
        cor = corridors(os.path.join(a.inputs, base + x), {
            scen: os.path.join(a.results, '%s_%s_%s_reference%s' % (
                scen, base + (NOGEO_SUFFIX if tag and scen in NOGEO_SCENARIOS else '') + x, a.year, tag)) for scen in CORRIDOR_SCENARIOS})
        if cor:
            lines[isl] = cor
            for c in cor:
                print('  %s corridor %s - %s: existing %d MW, used %s, upgrade %s'
                      % (isl, c['a'], c['b'], c['mw'], c['used'] or '(no run yet)', c['add'] or 'none'))

    # co-located sites that share a node show the same result; the facility page says so
    for isl_nodes in xw.values():
        for node in isl_nodes.values():
            for sid in node['sites']:
                if sid in sites and len(node['sites']) > 1:
                    sites[sid]['shared'] = sorted(set(sites[sid].get('shared', [])) | (set(node['sites']) - {sid}))

    js = ('/* GENERATED by scripts/build_results.py from GARUDA %s results. Do not edit by hand.\n'
          '   Only runs within a %.0f%% MIP gap are included; "missing" lists the rest (pending or gap).\n'
          '   Costs are US$ bn/yr (costParts US$ m/yr), CO2 Mt/yr. Site elec values are shares of the\n'
          '   park electricity demand met by each source; cap and new are MW. */\n'
          'window.GARUDA = %s;\n') % (a.year, 100 * a.gate, json.dumps(
              {'year': int(a.year), 'built': date.today().isoformat(), 'gate': a.gate,
               'capex': capex_assumptions(os.path.join(a.inputs, 'sulawesi_' + BASELINE_VARIANT if a.anchor_tag else 'sulawesi')),
               'scenarios': SCENARIOS, 'islands': islands, 'corridors': lines, 'sites': sites}, ensure_ascii=False, indent=1))
    with open(os.path.join(ROOT, 'assets', 'js', 'results.js'), 'w', encoding='utf-8') as f:
        f.write(js)

    # What the facility and region pages show, as flat tables: each site's pathway at each coal price,
    # and each corridor's existing capacity, use and upgrade.
    path_rows, corr_rows = [], []
    for sid, s in sorted(sites.items()):
        for scen, path in s.get('path', {}).items():
            baseline = next((x['t'] for x in path.get('anchors', []) if abs(x['t'] - BASELINE_T) < 1), None)
            points = []
            for x in path.get('anchors', []):
                points += [x] + x.get('tariffs', [])
            cut = []
            for x in path.get('cap', {}).get('anchors', []):
                cut += [x] + x.get('tariffs', [])
            for x in points + path.get('capex', []) + cut:
                r = {'site_id': sid, 'island': s['island'], 'shared_with': ';'.join(s.get('shared', [])),
                     'scenario': scen, 'park_co2_cut': 0.35 if any(x is y for y in cut) else 0, 'coal_usd_t': x.get('t', baseline), 'tariff_usd_mwh': x.get('g', IMPORT_PRICE),
                     'capex_pct': round(x.get('x', 1) * 100),
                     'lcoe_usd_mwh': x.get('lcoe'), 'cost_usd_yr': x.get('cost'), 'carbon_cost_usd_yr': x.get('carbon'),
                     'demand_mwh_yr': x.get('mwh'),
                     'served_share': x.get('served'), 'co2_t_yr': x.get('co2'), 'coal_mmbtu_yr': x.get('coal'),
                     'coal_heat_mmbtu_yr': x.get('coalHeat'), 'import_mwh_yr': x.get('imp'),
                     'solar_battery_inv_usd_yr': x.get('re'), 'new_solar_mw': x.get('solarMW'), 'new_battery_mw': x.get('batMW'),
                     'new_geothermal_wind_mw': x.get('firmMW')}
                r.update({'mix_' + k: v for k, v in sorted((x.get('mix') or {}).items())})
                path_rows.append(r)
    for isl, cs in lines.items():
        for c in cs:
            r = {'island': isl, 'province_a': c['a'], 'province_b': c['b'], 'existing_mw': round(c['mw'])}
            for scen in CORRIDOR_SCENARIOS:
                r['used_mw_' + scen] = round(c.get('used', {}).get(scen, 0)) if c.get('used') else None
                r['upgrade_mw_' + scen] = round(c.get('add', {}).get(scen, 0)) if c.get('used') else None
            corr_rows.append(r)

    for name, data in (('runs', run_rows), ('sites', site_rows), ('pathways', path_rows), ('corridors', corr_rows)):
        fields = []
        for r in data:
            fields += [k for k in r if k not in fields]
        with open(os.path.join(ROOT, 'data', 'garuda_%s_%s.csv' % (a.year, name)), 'w', newline='',
                  encoding='utf-8') as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader()
            w.writerows(data)

    for isl, d in islands.items():
        print('%s: %d runs shown, %d missing (%s)' % (isl, len(d['runs']), len(d['missing']),
                                                       ', '.join(sorted(set(d['missing'].values())))))
    print('%d sites with results' % len(sites))


if __name__ == '__main__':
    main()
