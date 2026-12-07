# Béja road resilience: applied spatial graph mining

Mohamed Ali Aoun, M2 AI & Data Science, Université Paris Dauphine Tunis.

Graph mining on the Béja governorate road layer (17,739 road lines, 87 urban zones, 9 delegations), from a routable road graph to centrality, link prediction, motifs, failures, message passing and a delegation comparison. Two extra analyses go beyond the brief.

## Deliverables

| | Where |
|---|---|
| Executed notebook with interpretations (S1 to S8, plus bonus S9 and S10) | [`BejaGraphMining.ipynb`](BejaGraphMining.ipynb) |
| qgis2web (Leaflet) web map | [`site/map/`](site/map/index.html), served at `/map/` |
| Interactive explorer: close any road and watch towns lose their route to Béja | [`site/`](site/index.html), served at `/` |
| GeoPackage (EPSG:32632) and GeoJSON (EPSG:4326) | [`outputs/`](outputs/) |
| Styled QGIS project and the script that exports it with qgis2web | [`qgis/`](qgis/) |

## Key results

- **S1.** Noding the 17,739 lines gives 17,756 road sections in 133 pieces; 85 of 87 towns sit on the main piece. Town 10 is 100 m from town 11 yet unreachable by road: a digitising gap, not isolation.
- **S2.** The most central junctions lie on the Béja to Testour corridor, but removing any of them isolates no town. Central is not critical.
- **S3.** Against distance-matched negatives, Adamic–Adar reaches AUC 0.80 while straight-line distance falls to 0.54.
- **S4.** The 6 km urban graph has about 6× more triangles than degree-preserving random graphs, mostly an effect of spatial proximity.
- **S6.** Of 5,275 bridges, only 36 separate a town. The worst, a 171 m section in Nefza, cuts 246 town pairs.
- **S7.** Over all 84 three-delegation hold-outs, a one-number circuity baseline beats both the MLP and the GCN.
- **S8.** Distance *to* a road and distance *by* road to Béja are unrelated (ρ ≈ 0.08).
- **S9 (bonus).** Removing under 2% of sections by betweenness halves the number of connected town pairs; random failures of the same size barely register.
- **S10 (bonus).** The road classes were never missing: `rte_be32.shp` and `RTE_BE32.DBF` differ only in letter case, which Linux and Colab do not forgive. Recovered, they show that every one of the 36 town-separating sections is an unclassified track.

## Run it

**Notebook.** Open `BejaGraphMining.ipynb` in Colab, run the first cell and upload the ZIP in `data/`. Everything else runs top to bottom (about 5 minutes on CPU).

**qgis2web map.** In QGIS, open `qgis/beja_map.qgz` and use Web > qgis2web > Leaflet > Export. The same export can run headless:

```bash
QT_QPA_PLATFORM=offscreen python3 qgis/build_qgis2web_map.py outputs/beja_graph_mining.gpkg qgis <path-to-qgis2web-plugin-parent>
```

**Explorer data.** After the notebook runs, `python3 tools/build_site_data.py outputs site/data` refreshes the files the explorer reads.

## Deploy on Vercel

Import the repository in Vercel and keep the defaults: `vercel.json` serves the static `site/` folder, with no build step. The explorer is at `/` and the qgis2web map at `/map/`.

## Notes on method

- Working CRS EPSG:32632. The source files carry no `.prj`; coordinates were checked against UTM 32N bounds before the CRS was assigned, never transformed.
- Road crossings are noded in 2D, so overpasses are treated as junctions. Distances are along mapped lines; the link from a town centre to its nearest road is a straight-line approximation.
- Shortcuts are shown as dashed, **unverified** hypotheses, never as real roads.
- qgis2web 5.0.0 was used with a two-line fix in `leafletStyleScripts.py` that keeps a reference to the renderer's ranges and categories; without it, a headless export can read a freed symbol.
