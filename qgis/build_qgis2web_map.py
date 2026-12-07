"""Build the styled QGIS project (beja_map.qgz) from the notebook GeoPackage and export it with qgis2web (Leaflet).

Run inside QGIS (Plugins > Python Console > Run script) or headless:
    QT_QPA_PLATFORM=offscreen python3 build_qgis2web_map.py <gpkg> <out_dir> <qgis2web_plugin_parent_dir>
The headless path drives the qgis2web plugin's own LeafletWriter, so the output is a genuine qgis2web export.
"""
import os, sys, shutil, glob
from collections import OrderedDict

GPKG, OUT = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
PLUGIN_PARENT = sys.argv[3] if len(sys.argv) > 3 else os.path.expanduser('~/.local/share/QGIS/QGIS3/profiles/default/python/plugins')
sys.path[:0] = [PLUGIN_PARENT, '/usr/share/qgis/python/plugins']

from qgis.core import (QgsApplication, QgsWkbTypes, QgsProject, QgsVectorLayer, QgsRasterLayer, QgsCoordinateReferenceSystem,
                       QgsSymbol, QgsSimpleLineSymbolLayer, QgsGraduatedSymbolRenderer, QgsRendererRange,
                       QgsCategorizedSymbolRenderer, QgsRendererCategory, QgsSingleSymbolRenderer,
                       QgsPalLayerSettings, QgsTextFormat, QgsTextBufferSettings, QgsVectorLayerSimpleLabeling,
                       QgsRectangle, QgsCoordinateTransform, QgsUnitTypes)
from qgis.PyQt.QtGui import QColor, QFont
from qgis.PyQt.QtCore import Qt

app = QgsApplication([], True); app.initQgis()
from qgis.gui import QgsMapCanvas
import processing  # noqa: F401  (qgis2web imports it)
from processing.core.Processing import Processing; Processing.initialize()

project = QgsProject.instance()
project.setCrs(QgsCoordinateReferenceSystem('EPSG:3857'))
project.setTitle('Béja | Road network resilience (S1 to S10)')
md = project.metadata()
md.setAbstract('Mohamed Ali Aoun. Applied spatial graph mining on the Béja road layer (17,739 lines, 87 urban zones, 9 delegations). '
               'Blue: most central sections. Red: road sections whose loss separates towns (all are unclassified tracks). Dashed violet: UNVERIFIED shortcut hypotheses, not real roads.')
project.setMetadata(md)

INK, SLATE, MUTED = '#0f172a', '#334155', '#94a3b8'

def layer(name, title):
    lyr = QgsVectorLayer(f'{GPKG}|layername={name}', title, 'ogr')
    assert lyr.isValid(), name
    return lyr

def line_symbol(color, width, dash=None, cap=Qt.RoundCap):
    s = QgsSymbol.defaultSymbol(QgsWkbTypes.LineGeometry)
    sl = QgsSimpleLineSymbolLayer(QColor(color), width)
    sl.setWidthUnit(QgsUnitTypes.RenderMillimeters); sl.setPenCapStyle(cap)
    if dash:
        sl.setPenStyle(dash)       # qgis2web maps Qt pen styles to Leaflet dashArray
    s.changeSymbolLayer(0, sl)
    return s

def fill_symbol(fill, stroke, stroke_w=0.3, alpha=1.0):
    s = QgsSymbol.defaultSymbol(QgsWkbTypes.PolygonGeometry)
    c = QColor(fill); c.setAlphaF(alpha)
    s.setColor(c)
    s.symbolLayer(0).setStrokeColor(QColor(stroke)); s.symbolLayer(0).setStrokeWidth(stroke_w)
    return s

def marker_symbol(fill, stroke, size):
    s = QgsSymbol.defaultSymbol(QgsWkbTypes.PointGeometry)
    s.setColor(QColor(fill)); s.setSize(size)
    s.symbolLayer(0).setStrokeColor(QColor(stroke)); s.symbolLayer(0).setStrokeWidth(0.4)
    return s

def aliases(lyr, mapping):
    for f, a in mapping.items():
        i = lyr.fields().indexOf(f)
        if i >= 0: lyr.setFieldAlias(i, a)

def popup(lyr, keep):
    """OrderedDict field → qgis2web label mode; fields not in `keep` are hidden."""
    return OrderedDict((f.name(), 'inline label - always visible' if f.name() in keep else 'hidden field') for f in lyr.fields())

def drop_slivers(lyr):
    """Sub-2 m sections collapse to points at 5-decimal web precision (Leaflet would draw them as pins)."""
    from qgis.core import QgsFeatureRequest
    out = QgsVectorLayer(f'LineString?crs={lyr.crs().authid()}', lyr.name(), 'memory')
    out.dataProvider().addAttributes(lyr.fields().toList()); out.updateFields()
    out.dataProvider().addFeatures(list(lyr.getFeatures(QgsFeatureRequest().setFilterExpression('"length_m" >= 2'))))
    out.updateExtents(); out.setRenderer(lyr.renderer().clone()); out.setOpacity(lyr.opacity())
    for i in range(lyr.fields().count()): out.setFieldAlias(i, lyr.attributeAlias(i))
    QgsProject.instance().addMapLayer(out, False)
    return out

# ---- Basemap (CARTO light, no labels) --------------------------------------------------------------
base = QgsRasterLayer('type=xyz&url=https://a.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}.png&zmax=19&zmin=0',
                      'CARTO light', 'wms')
assert base.isValid()

# ---- Delegations: graduated by median road distance to Béja ------------------------------------------
dele = layer('delegations', 'Delegations · median km by road to Béja')
ramp = ['#fff7ec', '#fdd49e', '#fc8d59', '#d7301f', '#7f0000']
breaks = [(0, 12, '≤ 12 km'), (12, 20, '12–20 km'), (20, 40, '20–40 km'), (40, 50, '40–50 km'), (50, 80, '> 50 km')]
rngs = [QgsRendererRange(lo, hi, fill_symbol(c, '#ffffff', 0.6, 0.55), lab) for (lo, hi, lab), c in zip(breaks, ramp)]
dele.setRenderer(QgsGraduatedSymbolRenderer('median_dist_BY_road_to_Beja_km', rngs))
aliases(dele, {'delegation': 'Delegation', 'urban_zones': 'Urban zones', 'median_dist_TO_road_m': 'Median distance TO road (m)',
               'median_dist_BY_road_to_Beja_km': 'Median distance BY road to Béja (km)', 'median_circuity': 'Median circuity',
               'share_on_main_network': 'Share on main network', 'zones_behind_a_critical_bridge': 'Zones behind a critical section',
               'median_classified_road_m': 'Median distance to a classified road (m)',
               'vulnerability_share': 'Vulnerability share', 'mean_urban_degree': 'Mean urban-graph degree'})
lab = QgsPalLayerSettings(); lab.fieldName = 'delegation'
tf = QgsTextFormat(); tf.setFont(QFont('Arial')); tf.setSize(9); tf.setColor(QColor(SLATE))
bf = QgsTextBufferSettings(); bf.setEnabled(True); bf.setSize(1); bf.setColor(QColor('#ffffff')); tf.setBuffer(bf)
lab.setFormat(tf); dele.setLabeling(QgsVectorLayerSimpleLabeling(lab)); dele.setLabelsEnabled(True)

# ---- Roads -----------------------------------------------------------------------------------------
roads = layer('roads', 'All mapped road sections')
roads.setName('Roads · official class (recovered from RTE_BE32.DBF)')
roads.setRenderer(QgsCategorizedSymbolRenderer('road_class', [
    QgsRendererCategory('national', line_symbol(INK, 0.9), 'national road (RN)'),
    QgsRendererCategory('regional', line_symbol('#48584f', 0.55), 'regional road (RR)'),
    QgsRendererCategory('local', line_symbol('#6f7d74', 0.4), 'local road (RL)'),
    QgsRendererCategory('unclassified track', line_symbol('#97a39b', 0.15), 'unclassified track')]))
roads.setOpacity(0.85)

spine = layer('road_spine', 'Road spine · top 400 sections by betweenness')
spine_r = [QgsRendererRange(0, 0.05, line_symbol('#1a72a8', 0.6), 'betweenness < 0.05'),
           QgsRendererRange(0.05, 0.15, line_symbol('#1a72a8', 1.0), '0.05–0.15'),
           QgsRendererRange(0.15, 1.0, line_symbol('#1a72a8', 1.5), '> 0.15')]
spine.setRenderer(QgsGraduatedSymbolRenderer('edge_bc', spine_r))
aliases(spine, {'road_name': 'Road', 'road_class': 'Official class', 'edge_bc': 'Edge betweenness (sampled)', 'length_m': 'Length (m)', 'source_row': 'Source row'})

crit = layer('critical_roads', 'Critical sections · loss separates towns')
crit.setRenderer(QgsSingleSymbolRenderer(line_symbol('#dc2626', 1.4)))
aliases(crit, {'road_name': 'Road', 'road_class': 'Official class', 'zones_cut': 'Urban zones cut off', 'lost_pairs': 'Urban pairs lost', 'cut_zones': 'Zones cut off (IDs)',
               'length_m': 'Length (m)', 'source_row': 'Source row'})

sc = layer('shortcuts_unverified', 'UNVERIFIED shortcut hypotheses (dashed)')
sc_cats = [QgsRendererCategory('long-detour corridor', line_symbol('#7c3aed', 0.7, dash=Qt.DashLine, cap=Qt.FlatCap), 'long-detour corridor'),
           QgsRendererCategory('probable digitising gap', line_symbol('#d97706', 0.9, dash=Qt.DotLine, cap=Qt.FlatCap), 'probable digitising gap')]
sc.setRenderer(QgsCategorizedSymbolRenderer('kind', sc_cats))
aliases(sc, {'status': 'Status', 'kind': 'Type', 'zone_a': 'Zone A', 'zone_b': 'Zone B', 'straight_km': 'Straight line (km)',
             'road_km': 'Mapped road trip (km, -1 = none)', 'detour_ratio': 'Detour ratio', 'km_saved_if_built': 'km saved for this pair'})

links = layer('urban_links_6km', 'Urban graph · road trip ≤ 6 km')
links.setRenderer(QgsCategorizedSymbolRenderer('cross_delegation', [
    QgsRendererCategory(0, line_symbol('#0d9488', 0.35), 'within delegation'),
    QgsRendererCategory(1, line_symbol('#db2777', 0.6), 'crosses a delegation border')]))
aliases(links, {'zone_a': 'Zone A', 'zone_b': 'Zone B', 'road_km': 'Road trip (km)', 'cross_delegation': 'Crosses delegation border'})

# ---- Urban zones (polygons) by access gap ------------------------------------------------------------
zones = layer('urban_zones', 'Urban zones · access gap')
zones.setRenderer(QgsCategorizedSymbolRenderer('access_gap', [
    QgsRendererCategory('ok', fill_symbol(INK, INK, 0.2), 'on network, ≤ 100 m to road'),
    QgsRendererCategory('> 100 m to road', fill_symbol('#ea580c', '#7c2d12', 0.3), '> 100 m to nearest road'),
    QgsRendererCategory('off main network', fill_symbol('#facc15', '#713f12', 0.4), 'not on the main road network')]))
aliases(zones, {'zone_id': 'Urban zone', 'delegation': 'Delegation', 'area_ha': 'Area (ha)', 'road_access_m': 'Distance TO road (m)',
                'hub_road_km': 'Distance BY road to Béja (km)', 'circuity': 'Circuity (road / straight)', 'urban_degree': 'Neighbours ≤ 6 km',
                'cross_deleg_nbrs': 'Cross-delegation neighbours', 'classified_road_m': 'Distance to a classified road (m)', 'bridges_behind': 'Critical sections it depends on', 'access_gap': 'Access gap'})

junc = layer('key_junctions', 'Key junctions')
junc.setRenderer(QgsCategorizedSymbolRenderer('role', [
    QgsRendererCategory('top betweenness', marker_symbol('#ffffff', INK, 3.2), 'top-5 betweenness junction'),
    QgsRendererCategory('worst junction failure', marker_symbol('#dc2626', '#ffffff', 3.6), 'worst single junction failure')]))
aliases(junc, {'rank': 'Rank', 'betweenness': 'Betweenness (sampled)', 'degree': 'Degree', 'role': 'Role', 'zones_cut': 'Zones cut off'})

order = [base, dele, roads, links, spine, crit, sc, zones, junc]   # bottom → top
for l in order: project.addMapLayer(l)
root = project.layerTreeRoot()
for i, l in enumerate(reversed(order)):          # top of tree = drawn last
    node = root.findLayer(l.id()); clone = node.clone(); root.insertChildNode(i, clone); node.parent().removeChildNode(node)
root.findLayer(links.id()).setItemVisibilityChecked(False)

os.makedirs(OUT, exist_ok=True)
qgz = os.path.join(OUT, 'beja_map.qgz'); project.write(qgz); print('saved', qgz)

# ---- qgis2web (Leaflet) export ----------------------------------------------------------------------
from qgis2web.leafletWriter import LeafletWriter
from qgis2web.configparams import getDefaultParams

canvas = QgsMapCanvas(); canvas.resize(1400, 1000)
canvas.setDestinationCrs(project.crs()); canvas.setLayers(list(reversed(order)))
ext = QgsCoordinateTransform(dele.crs(), project.crs(), project).transformBoundingBox(dele.extent()); ext.scale(1.05)
canvas.setExtent(ext); canvas.refresh()
class Iface:            # qgis2web only needs iface.mapCanvas()
    def mapCanvas(self): return canvas

w = LeafletWriter()
roads_web, spine_web = drop_slivers(roads), drop_slivers(spine)   # web-only copies; the .qgz keeps the full GeoPackage layers
layers = [base, dele, roads_web, links, spine_web, crit, sc, zones, junc]
w.layers = layers
w.groups, w.collapsedGroup = {}, []
w.visible = [True, True, True, False, True, True, True, True, True]
w.interactive = [False, True, False, True, True, True, True, True, True]
w.json = [False, True, False, False, False, False, False, True, False]
w.cluster = [False] * len(layers); w.getFeatureInfo = [False] * len(layers)
w.pbfVectorTile = [(False, None, None)] * len(layers)
w.baseMap = [True] + [False] * (len(layers) - 1)
w.popup = [OrderedDict(),
           popup(dele, ['delegation', 'urban_zones', 'median_dist_TO_road_m', 'median_dist_BY_road_to_Beja_km', 'median_circuity',
                        'zones_behind_a_critical_bridge', 'vulnerability_share']),
           OrderedDict(),
           popup(links, ['zone_a', 'zone_b', 'road_km', 'cross_delegation']),
           popup(spine_web, ['road_name', 'road_class', 'edge_bc', 'length_m']),
           popup(crit, ['road_class', 'zones_cut', 'lost_pairs', 'cut_zones', 'length_m', 'source_row']),
           popup(sc, ['status', 'kind', 'zone_a', 'zone_b', 'straight_km', 'road_km', 'detour_ratio']),
           popup(zones, ['zone_id', 'delegation', 'area_ha', 'road_access_m', 'classified_road_m', 'hub_road_km', 'circuity', 'urban_degree',
                         'cross_deleg_nbrs', 'bridges_behind', 'access_gap']),
           popup(junc, ['role', 'rank', 'betweenness', 'degree', 'zones_cut'])]
p = getDefaultParams()
p['Appearance'].update({'Title': 'upper left', 'Abstract': 'lower left', 'Layers list': 'Expanded', 'Highlight on hover': True,
                        'Measure tool': 'Metric', 'Template': 'full-screen', 'Widget Icon': '#0f172a', 'Widget Background': '#ffffff'})
p['Data export'].update({'Precision': '5', 'Minify GeoJSON files': True})
p['Scale/Zoom'].update({'Extent': 'Fit to vector layers extent', 'Min zoom level': '8', 'Max zoom level': '18'})
w.params = p
res = w.write(Iface(), OUT)
print('qgis2web export:', res.index_file)
final = os.path.join(OUT, 'webmap_qgis2web')
if os.path.exists(final): shutil.rmtree(final)
shutil.move(os.path.dirname(res.index_file), final)
print('moved to', final)
app.exitQgis()
