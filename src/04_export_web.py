"""
Step 6 (communication) - Export a small slice of the results for the website.

The full graph has far too many nodes to draw in a browser, so we export:
  docs/data/graph.json   ~2,000 models: the biggest hubs, every ancestor
                        needed to connect them to a root, and a random
                        sample of their children (so the "bushiness" shows)
  docs/data/stats.json   summary.json + the tables the charts need
"""
import json
import os
import random

import networkx as nx
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROC = os.path.join(ROOT, "data", "processed")
MET = os.path.join(PROC, "metrics")
OUT = os.path.join(ROOT, "docs", "data")
N_HUBS, N_LEAVES = 700, 1300


def read_ids_as_str(path, id_cols, **kw):
    """Read a CSV but never turn model ids like 'None' / 'NA' into NaN."""
    from pandas._libs.parsers import STR_NA_VALUES
    cols = pd.read_csv(path, nrows=0).columns
    na = {c: list(STR_NA_VALUES) for c in cols if c not in id_cols}
    return pd.read_csv(path, keep_default_na=False, na_values=na,
                       dtype={c: str for c in id_cols}, **kw)


def org_of(m):
    return m.split("/")[0] if "/" in m else m


def uploaders(nodes, edges, top=12):
    """Who creates the links? Credit each edge to the account that uploaded the child."""
    author = nodes["author"].to_dict() if "author" in nodes else {}
    e = edges.copy()
    e["who"] = [author.get(c) or org_of(c) for c in e["child"]]
    e["month"] = pd.to_datetime(e["createdAt"], utc=True, errors="coerce").dt.strftime("%Y-%m")
    per = e["who"].value_counts()
    n_top1 = max(1, int(round(len(per) * 0.01)))
    leaders = per.index[:top].tolist()
    by_rel = (e[e["who"].isin(leaders)].groupby(["who", "relation"]).size()
              .unstack(fill_value=0).reindex(leaders))
    top10 = set(per.index[:10])
    e["group"] = ["top 10 uploaders" if w in top10 else "everyone else" for w in e["who"]]
    monthly = e.dropna(subset=["month"]).groupby(["month", "group"]).size().unstack(fill_value=0).sort_index()
    return {
        "n_uploaders": int(len(per)),
        "top1pct_share": float(per.iloc[:n_top1].sum() / per.sum()),
        "top10_share": float(per.iloc[:10].sum() / per.sum()),
        "leaders": [{"who": w, "total": int(per[w]),
                     **{r: int(by_rel.at[w, r]) for r in by_rel.columns}} for w in leaders],
        "monthly": {"month": monthly.index.tolist(),
                    "top": monthly.get("top 10 uploaders", pd.Series(0, monthly.index)).astype(int).tolist(),
                    "rest": monthly.get("everyone else", pd.Series(0, monthly.index)).astype(int).tolist()},
    }


def main():
    os.makedirs(OUT, exist_ok=True)
    nodes = read_ids_as_str(os.path.join(PROC, "nodes.csv"), ["id"], low_memory=False).set_index("id")
    edges = read_ids_as_str(os.path.join(PROC, "edges.csv"), ["child", "parent"])
    cyc = os.path.join(MET, "cycle_edges_removed.csv")
    if os.path.exists(cyc):
        bad = set(map(tuple, read_ids_as_str(cyc, ["child", "parent"]).values))
        edges = edges[[(c, p) not in bad for c, p in zip(edges["child"], edges["parent"])]]
    G = nx.DiGraph()
    G.add_edges_from(zip(edges["child"], edges["parent"]))
    rel = dict(zip(zip(edges["child"], edges["parent"]), edges["relation"]))
    gen = read_ids_as_str(os.path.join(MET, "node_generation.csv"), ["Unnamed: 0"]).set_index("Unnamed: 0")["generation"].to_dict()

    indeg = dict(G.in_degree())
    hubs = sorted(G, key=lambda v: indeg[v], reverse=True)[:N_HUBS]
    keep = set(hubs)
    for h in hubs:                       # ancestors so every hub reaches a root
        keep |= nx.descendants(G, h)     # (edges point child -> parent)
    rng = random.Random(0)
    pool = [c for h in hubs for c in G.predecessors(h) if c not in keep]
    keep |= set(rng.sample(pool, min(N_LEAVES, len(pool))))

    # family = organisation of the root(s) a model descends from
    def family(v):
        anc = nx.descendants(G, v) | {v}
        roots = {a for a in anc if G.out_degree(a) == 0}
        orgs = {org_of(r) for r in roots}
        return orgs.pop() if len(orgs) == 1 else "mixed"

    created = pd.to_datetime(nodes["createdAt"], utc=True, errors="coerce")
    out_nodes = []
    for v in keep:
        c = created.get(v)
        out_nodes.append({
            "id": v, "org": org_of(v), "family": family(v),
            "children": int(indeg.get(v, 0)), "gen": int(gen.get(v, 0)),
            "t": None if c is None or pd.isna(c) else c.strftime("%Y-%m"),
            "downloads": None if v not in nodes.index or pd.isna(nodes.at[v, "downloads"])
            else int(nodes.at[v, "downloads"])})
    out_edges = [{"source": c, "target": p, "rel": rel.get((c, p), "unknown")}
                 for c, p in G.subgraph(keep).edges()]
    # parents with no date get the date of their earliest child
    first = {}
    tmap = {n["id"]: n["t"] for n in out_nodes}
    for e in out_edges:
        if tmap[e["source"]]:
            first[e["target"]] = min(first.get(e["target"], "9999"), tmap[e["source"]])
    for n in out_nodes:
        if not n["t"]:
            n["t"] = first.get(n["id"], "2020-01")
    json.dump({"nodes": out_nodes, "links": out_edges},
              open(os.path.join(OUT, "graph.json"), "w"), separators=(",", ":"))

    summary = json.load(open(os.path.join(ROOT, "results", "summary.json")))
    def tab(name, **kw):
        p = os.path.join(MET, name)
        return json.loads(pd.read_csv(p, **kw).to_json(orient="split")) if os.path.exists(p) else None
    stats = {
        "summary": summary,
        "indegree": tab("in_degree_distribution.csv"),
        "pa": tab("preferential_attachment.csv"),
        "robustness": tab("robustness.csv"),
        "generations": tab("generation_distribution.csv"),
        "family_monthly": tab("monthly_new_derived_by_family.csv"),
        "relation_monthly": tab("monthly_edges_by_relation.csv"),
        "org_share": tab("org_share_of_derived.csv", nrows=15),
        "top_models": tab("top_models_influence.csv", nrows=40),
    }
    stats["uploaders"] = uploaders(nodes, edges)
    rd = os.path.join(MET, "root_descendants.csv")
    if os.path.exists(rd):
        stats["top_roots"] = read_ids_as_str(rd, ["root"], nrows=10)["root"].tolist()
    json.dump(stats, open(os.path.join(OUT, "stats.json"), "w"), separators=(",", ":"), default=str)
    print(f"docs/data: {len(out_nodes)} nodes, {len(out_edges)} links")


if __name__ == "__main__":
    main()
