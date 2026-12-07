"""Pack the notebook outputs (outputs/) into compact files for the web explorer (site/data/)."""
import json, sys
from pathlib import Path
import numpy as np, geopandas as gpd

OUT, SITE = Path(sys.argv[1]), Path(sys.argv[2])
SITE.mkdir(parents=True, exist_ok=True)
gpkg = OUT / 'beja_graph_mining.gpkg'
net = json.loads((OUT / 'network.json').read_text())

roads = gpd.read_file(gpkg, layer='roads').sort_values('eid').to_crs(4326)
assert (roads.eid.values == np.arange(len(net['edges']))).all(), 'road ids must align with network.json edges'
coords = [[round(c, 5) for xy in g.coords for c in xy] for g in roads.geometry.simplify(0.00001)]
packed = {'coords': coords, 'bc': roads.edge_bc.round(5).tolist(),
          'lost_pairs': roads.lost_pairs.astype(int).tolist(),
          'name': roads.road_name.fillna('').tolist(), 'cls': roads.road_class.map({'national': 1, 'regional': 2, 'local': 3}).fillna(4).astype(int).tolist(), 'zones_cut': roads.zones_cut.astype(int).tolist()}
(SITE / 'roads.json').write_text(json.dumps(packed, separators=(',', ':')))
(SITE / 'network.json').write_text(json.dumps(net, separators=(',', ':')))

# Junction nodes for scenarios: nearest graph node to each exported key junction.
nodes = np.array(net['nodes'])
junc = gpd.read_file(gpkg, layer='key_junctions').to_crs(4326)
def nearest(pt): return int(np.argmin((nodes[:, 0] - pt.x) ** 2 + (nodes[:, 1] - pt.y) ** 2))
scen = {'worst_junction': nearest(junc[junc.role == 'worst junction failure'].geometry.iloc[0]),
        'top_junctions': [nearest(p) for p in junc[junc.role == 'top betweenness'].sort_values('rank').geometry]}
crit = roads[roads.lost_pairs > 0].sort_values(['lost_pairs', 'length_m'], ascending=[False, True])
scen['critical_eids'] = crit.eid.astype(int).tolist()
(SITE / 'scenarios.json').write_text(json.dumps(scen))

for name, cols in [('delegations', ['delegation', 'urban_zones', 'median_dist_TO_road_m', 'median_dist_BY_road_to_Beja_km',
                                    'zones_behind_a_critical_bridge', 'vulnerability_share']),
                   ('urban_zones', ['zone_id']),
                   ('urban_centres', ['zone_id', 'delegation', 'area_ha']),
                   ('shortcuts_unverified', ['zone_a', 'zone_b', 'straight_km', 'road_km', 'detour_ratio', 'kind'])]:
    g = gpd.read_file(gpkg, layer=name)[cols + ['geometry']].to_crs(4326)
    if name == 'delegations': g['geometry'] = g.geometry.simplify(0.0003)
    g.to_file(SITE / f'{name}.geojson', driver='GeoJSON', COORDINATE_PRECISION=5)
(SITE / 'findings.json').write_text((OUT / 'findings.json').read_text())
for p in sorted(SITE.iterdir()): print(f'{p.name:<28}{p.stat().st_size/1e6:6.2f} MB')
