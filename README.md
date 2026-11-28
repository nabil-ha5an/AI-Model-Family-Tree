# Who Descends from Whom? The AI Model Family Tree as a Complex Network
COMP 6917 Complex Networks, Fall 2026, Nabil Hasan

Directed lineage graph of public Hugging Face models: an edge `child -> parent`
means the child model was derived (fine-tuned, adapted, quantized or merged)
from the parent, as declared in its model card (`base_model`).

## Folder layout
```
src/01_collect.py      step 1: download model metadata  -> data/raw/models.parquet
src/02_build_graph.py  step 2: build the graph          -> data/processed/nodes.csv, edges.csv
src/03_analyze.py      steps 3-5: metrics and figures   -> data/processed/metrics/*.csv,
                                                           results/figures/*.png|pdf,
                                                           results/summary.json
data/raw/              raw downloaded data
data/processed/        graph + computed metric tables
results/               figures and a JSON summary of every metric
src/04_export_web.py   step 6: export a slice for the website -> docs/data/*.json
docs/                  the interactive website (GitHub Pages serves this folder)
```

## How to run (Python 3.10+)
```
pip install -r requirements.txt
python src/01_collect.py          # ~5-60 min depending on source
python src/02_build_graph.py      # ~1-3 min
python src/03_analyze.py          # ~5-20 min (add --fast to skip communities/small-world)
python src/04_export_web.py       # ~1 min, then open docs/index.html via a local server:
python -m http.server -d docs 8000   # -> http://localhost:8000
```

## Metrics
| id | metric | course topic |
|----|--------|--------------|
| M1 | size, density, weak components | measures & metrics |
| M2 | acyclicity (DAG check, cycles removed) | citation networks |
| M3 | in-degree distribution, power-law fit (CCDF, MLE, vs lognormal) | scale-free networks |
| M4 | generations (longest derivation chain to a root) | paths |
| M5 | descendants, PageRank | centrality |
| M6 | concentration of ancestry by root model / organisation | hubs |
| M7 | preferential attachment Π(k) from timestamps | network growth (BA model) |
| M8 | robustness: targeted vs random removal of root models | robustness |
| M9 | average path length, clustering (undirected skeleton) | small world |
| M10 | Louvain communities, modularity | communities |
| M11 | monthly growth by family and relation type | temporal networks |
