"""Land available for solar within 10 km of each site, from ESA WorldCover land cover and slope.

GARUDA's park solar candidates (ip_generators.csv) come from a suitability raster that does not
exclude settlements or water (it marks most of central Jakarta and Lake Toba as suitable) and from
zonal statistics that summed whole patches touching each 10 km buffer. This recomputes the land
from public data instead:

  land cover  ESA WorldCover 2021 v200, 10 m (CC BY 4.0), read as cloud-optimised GeoTIFFs
  slope       Copernicus DEM GLO-30, 30 m, read the same way

For a 10 km circle around each site in data/parks.csv it counts, in km2:
  open      grassland, shrubland, bare or sparse land, sloping 10% or less: counted as available
  cropland  cropland sloping 10% or less: shown on its own, not counted as available
  excluded  built-up, water, wetland, mangroves, tree cover, and anything steeper than 10%
Solar room is available land x 60 MW/km2, the density in the GARUDA inputs.

Only each site's window is read from the remote files, not whole tiles.

Usage (needs rasterio and numpy, and internet access):
  python3 scripts/solar_land.py data/parks.csv > data/site_solar_land.csv
"""
import csv
import math
import os
import sys

import numpy as np
import rasterio
from rasterio.merge import merge

os.environ.setdefault('AWS_NO_SIGN_REQUEST', 'YES')
os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
os.environ.setdefault('CPL_VSIL_CURL_ALLOWED_EXTENSIONS', '.tif')

RADIUS_KM = 10
MW_PER_KM2 = 60
MAX_SLOPE_PCT = 10
WC = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{}_Map.tif'
DEM = 'https://copernicus-dem-30m.s3.amazonaws.com/{0}/{0}.tif'
# WorldCover classes
OPEN = [20, 30, 60]          # shrubland, grassland, bare / sparse vegetation
CROP = [40]                  # cropland
TREE = [10]
BUILT = [50]
WATER = [80, 90, 95]         # permanent water, herbaceous wetland, mangroves


def wc_tiles(w, s, e, n):
    out = set()
    for la in range(math.floor(s / 3) * 3, math.floor(n / 3) * 3 + 1, 3):
        for lo in range(math.floor(w / 3) * 3, math.floor(e / 3) * 3 + 1, 3):
            out.add('%s%02d%s%03d' % ('N' if la >= 0 else 'S', abs(la), 'E' if lo >= 0 else 'W', abs(lo)))
    return [WC.format(t) for t in sorted(out)]


def dem_tiles(w, s, e, n):
    out = []
    for la in range(math.floor(s), math.floor(n) + 1):
        for lo in range(math.floor(w), math.floor(e) + 1):
            name = 'Copernicus_DSM_COG_10_%s%02d_00_%s%03d_00_DEM' % ('N' if la >= 0 else 'S', abs(la),
                                                                      'E' if lo >= 0 else 'W', abs(lo))
            out.append(DEM.format(name))
    return out


def read(urls, bounds, res=None):
    """Mosaic of the remote tiles over bounds (only that window is fetched); tiles that do not exist
    (open sea) are skipped. Returns (array, transform) or (None, None)."""
    srcs = []
    for u in urls:
        try:
            srcs.append(rasterio.open('/vsicurl/' + u))
        except rasterio.errors.RasterioIOError:
            pass
    if not srcs:
        return None, None
    try:
        a, t = merge(srcs, bounds=bounds, res=res, nodata=0)
        return a[0], t
    finally:
        for s in srcs:
            s.close()


def main(parks):
    w = csv.writer(sys.stdout, lineterminator='\n')
    w.writerow(['site_id', 'lat', 'lng', 'circle_km2', 'land_km2', 'open_km2', 'cropland_km2', 'tree_km2', 'built_km2',
                'water_km2', 'steep_km2', 'available_km2', 'available_cropland_km2', 'solar_room_mw',
                'solar_room_with_cropland_mw'])
    for row in csv.DictReader(open(parks, encoding='utf-8-sig')):
        lat, lng = float(row['lat']), float(row['lng'])
        kx, ky = 111.320 * math.cos(math.radians(lat)), 110.574
        b = (lng - RADIUS_KM / kx, lat - RADIUS_KM / ky, lng + RADIUS_KM / kx, lat + RADIUS_KM / ky)
        lc, t = read(wc_tiles(*b), b)
        if lc is None:
            print('no land cover for', row['id'], file=sys.stderr)
            continue
        ys = t.f + (np.arange(lc.shape[0]) + 0.5) * t.e
        xs = t.c + (np.arange(lc.shape[1]) + 0.5) * t.a
        X, Y = np.meshgrid(xs, ys)
        inside = np.hypot((X - lng) * kx, (Y - lat) * ky) <= RADIUS_KM
        cell = abs(t.a * kx) * abs(t.e * ky)  # km2 per cell (constant over 20 km)

        # slope (%) on the DEM grid, looked up at each land-cover cell
        dem, dt = read(dem_tiles(*b), b)
        steep = np.zeros(lc.shape, bool)
        if dem is not None:
            z = dem.astype('float64')
            gy, gx = np.gradient(z, abs(dt.e) * ky * 1000, abs(dt.a) * kx * 1000)
            slope = 100 * np.hypot(gx, gy)
            r = np.clip(((Y - dt.f) / dt.e).astype(int), 0, slope.shape[0] - 1)
            c = np.clip(((X - dt.c) / dt.a).astype(int), 0, slope.shape[1] - 1)
            steep = slope[r, c] > MAX_SLOPE_PCT

        def km2(mask):
            return round(float(np.sum(mask & inside)) * cell, 1)
        isin = lambda cls: np.isin(lc, cls)
        land = (lc > 0) & ~isin([80])
        avail = km2(isin(OPEN) & ~steep)
        avail_crop = km2(isin(CROP) & ~steep)
        w.writerow([row['id'], lat, lng, km2(np.ones(lc.shape, bool)), km2(land), km2(isin(OPEN)), km2(isin(CROP)),
                    km2(isin(TREE)), km2(isin(BUILT)), km2(isin(WATER)), km2(steep & isin(OPEN + CROP)),
                    avail, avail_crop, round(avail * MW_PER_KM2), round((avail + avail_crop) * MW_PER_KM2)])
        sys.stdout.flush()


if __name__ == '__main__':
    main(sys.argv[1])
