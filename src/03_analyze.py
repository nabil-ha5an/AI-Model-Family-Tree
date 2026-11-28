"""
Steps 3-5 - Compute the metrics on the lineage graph and save tables + plots.

Edge direction is child -> parent, so:
    in-degree(v)  = number of models directly derived from v ("children")
    out-degree(v) = number of declared parents (>1 usually means a merge)
    roots         = models with no parent (foundation / base models)

Metrics (with the course topic they come from):
  M1  basic structure: |V|, |E|, density, weak components    (Topic 2/3)
  M2  acyclicity check (citation-network analogue)          (Topic 1)
  M3  in-degree distribution + power-law fit                 (Topic 3/4)
  M4  generations: longest derivation chain to a root        (Topic 3)
  M5  influence: descendants, PageRank                       (Topic 3)
  M6  concentration: which roots/orgs everything descends from
  M7  preferential attachment measured from timestamps       (Topic 4)
  M8  robustness: removing top roots vs random roots         (Topic 4)
  M9  small-world / clustering on the undirected skeleton    (Topic 0/3)
  M10 communities (Louvain) on the undirected skeleton       (Topic 4)
  M11 growth over time: new models per family per month

Usage:
    python src/03_analyze.py                 # everything
    python src/03_analyze.py --fast          # skip the slow M9/M10
"""
import argparse
import json
import os
import random
import time
from collections import Counter, defaultdict

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import networkx as nx
import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROC = os.path.join(ROOT, "data", "processed")
MET = os.path.join(PROC, "metrics")
FIG = os.path.join(ROOT, "results", "figures")
SUMMARY = {}
T0 = time.time()

plt.rcParams.update({"figure.dpi": 150, "font.size": 10,
                     "axes.spines.top": False, "axes.spines.right": False})


def log(msg):
    print(f"[{time.time()-T0:7.1f}s] {msg}", flush=True)


def save(fig, name):
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, name + ".png"))
    fig.savefig(os.path.join(FIG, name + ".pdf"))
    plt.close(fig)


def org_of(model_id):
    return model_id.split("/")[0] if "/" in model_id else model_id


# ---------------------------------------------------------------- loading
def read_ids_as_str(path, id_cols, **kw):
    """Read a CSV but never turn model ids like 'None' / 'NA' / 'null' into NaN."""
    from pandas._libs.parsers import STR_NA_VALUES
    cols = pd.read_csv(path, nrows=0).columns
    na = {c: list(STR_NA_VALUES) for c in cols if c not in id_cols}
    return pd.read_csv(path, keep_default_na=False, na_values=na,
                       dtype={c: str for c in id_cols}, **kw)


def load():
    nodes = read_ids_as_str(os.path.join(PROC, "nodes.csv"), ["id"], low_memory=False)
    edges = read_ids_as_str(os.path.join(PROC, "edges.csv"), ["child", "parent"])
    for d in (nodes, edges):
        d["createdAt"] = pd.to_datetime(d["createdAt"], utc=True, errors="coerce")
    G = nx.DiGraph()
    G.add_nodes_from(nodes["id"])
    G.add_edges_from(zip(edges["child"], edges["parent"]))
    nx.set_edge_attributes(
        G, dict(zip(zip(edges["child"], edges["parent"]), edges["relation"])), "relation")
    log(f"loaded |V|={G.number_of_nodes():,} |E|={G.number_of_edges():,}")
    return nodes.set_index("id"), edges, G


# ---------------------------------------------------------------- M1, M2
def basic_and_acyclic(G, nodes):
    wcc = sorted(nx.weakly_connected_components(G), key=len, reverse=True)
    n = G.number_of_nodes()
    roots = [v for v in G if G.out_degree(v) == 0]
    SUMMARY["M1_basic"] = {
        "nodes": n, "edges": G.number_of_edges(),
        "density": nx.density(G),
        "mean_children_per_model": G.number_of_edges() / n,
        "roots_no_parent": len(roots),
        "roots_with_at_least_one_child": sum(1 for r in roots if G.in_degree(r) > 0),
        "leaves_no_children": sum(1 for v in G if G.in_degree(v) == 0),
        "models_with_multiple_parents": sum(1 for v in G if G.out_degree(v) > 1),
        "weak_components": len(wcc),
        "largest_wcc_nodes": len(wcc[0]),
        "largest_wcc_fraction": len(wcc[0]) / n,
        "parents_not_in_hub": int((~nodes["in_hub"].astype(bool)).sum()),
    }
    pd.Series([len(c) for c in wcc]).value_counts().sort_index().to_csv(
        os.path.join(MET, "wcc_size_distribution.csv"), header=["count"])

    # M2: is it a DAG like a citation network?
    is_dag = nx.is_directed_acyclic_graph(G)
    cyc = {"is_dag": is_dag}
    if not is_dag:
        sccs = [c for c in nx.strongly_connected_components(G) if len(c) > 1]
        removed = []
        for c in sccs:
            sub = G.subgraph(c)
            removed += list(sub.edges())
        cyc.update(n_cycles_sccs=len(sccs), nodes_in_cycles=sum(map(len, sccs)),
                   edges_removed_to_make_dag=len(removed),
                   example_cycles=[sorted(c)[:6] for c in sccs[:5]])
        G.remove_edges_from(removed)
        pd.DataFrame(removed, columns=["child", "parent"]).to_csv(
            os.path.join(MET, "cycle_edges_removed.csv"), index=False)
    SUMMARY["M2_acyclicity"] = cyc
    log(f"M1/M2 done (DAG={is_dag})")
    return wcc


# ---------------------------------------------------------------- M3
def degree_distribution(G):
    indeg = np.array([d for _, d in G.in_degree()])
    outdeg = np.array([d for _, d in G.out_degree()])
    pd.DataFrame({"k": np.arange(indeg.max() + 1),
                  "count": np.bincount(indeg)}).to_csv(
        os.path.join(MET, "in_degree_distribution.csv"), index=False)
    res = {"max_in_degree": int(indeg.max()),
           "mean_in_degree_of_parents": float(indeg[indeg > 0].mean()),
           "share_of_edges_to_top_1pct_parents": None,
           "out_degree_counts": {int(k): int(c) for k, c in
                                 zip(*np.unique(outdeg, return_counts=True))}}
    pos = np.sort(indeg[indeg > 0])[::-1]
    top = max(1, len(pos) // 100)
    res["share_of_edges_to_top_1pct_parents"] = float(pos[:top].sum() / pos.sum())
    # Gini coefficient of children counts among models that have children
    x = np.sort(pos)
    res["gini_children_among_parents"] = float(
        (2 * np.arange(1, len(x) + 1) - len(x) - 1).dot(x) / (len(x) * x.sum()))

    fig, ax = plt.subplots(figsize=(5, 3.8))
    k = np.sort(pos)
    ccdf = 1 - np.arange(len(k)) / len(k)
    ax.loglog(k, ccdf, ".", ms=2, color="#2b6cb0", label="data (models with ≥1 child)")
    try:
        import powerlaw
        fit = powerlaw.Fit(pos, discrete=True, verbose=False)
        R_ln, p_ln = fit.distribution_compare("power_law", "lognormal", normalized_ratio=True)
        R_ex, p_ex = fit.distribution_compare("power_law", "exponential", normalized_ratio=True)
        res["powerlaw"] = {"alpha": fit.power_law.alpha, "xmin": int(fit.power_law.xmin),
                           "sigma": fit.power_law.sigma,
                           "n_tail": int((pos >= fit.power_law.xmin).sum()),
                           "vs_lognormal_R": R_ln, "vs_lognormal_p": p_ln,
                           "vs_exponential_R": R_ex, "vs_exponential_p": p_ex}
        xs = np.logspace(np.log10(fit.power_law.xmin), np.log10(k.max()), 50)
        frac_tail = (pos >= fit.power_law.xmin).mean()
        ax.loglog(xs, frac_tail * (xs / fit.power_law.xmin) ** (1 - fit.power_law.alpha),
                  "-", color="#c53030",
                  label=f"power law fit, α={fit.power_law.alpha:.2f}, "
                        f"k_min={int(fit.power_law.xmin)}")
    except Exception as e:  # powerlaw not installed or fit failed
        res["powerlaw"] = f"skipped: {e}"
    ax.set_xlabel("number of direct children k")
    ax.set_ylabel("P(K ≥ k)")
    ax.set_title("In-degree (children) distribution, CCDF")
    ax.legend(fontsize=8, frameon=False)
    save(fig, "fig_indegree_ccdf")
    SUMMARY["M3_degree"] = res
    log("M3 done")


# ---------------------------------------------------------------- M4, M5, M6
def lineage(G, nodes):
    order = list(reversed(list(nx.topological_sort(G))))   # parents first
    depth, roots_of = {}, {}
    for v in order:
        ps = list(G.successors(v))
        if not ps:
            depth[v], roots_of[v] = 0, frozenset([v])
        else:
            depth[v] = 1 + max(depth[p] for p in ps)
            if len(ps) == 1:
                roots_of[v] = roots_of[ps[0]]
            else:
                roots_of[v] = frozenset().union(*(roots_of[p] for p in ps))
    d = pd.Series(depth)
    dist = d.value_counts().sort_index()
    dist.to_csv(os.path.join(MET, "generation_distribution.csv"), header=["count"])
    deepest = d.idxmax()
    chain = [deepest]
    while list(G.successors(chain[-1])):
        chain.append(max(G.successors(chain[-1]), key=lambda p: depth[p]))
    SUMMARY["M4_generations"] = {
        "max_generation": int(d.max()),
        "mean_generation_of_derived": float(d[d > 0].mean()),
        "share_gen1_of_derived": float((d == 1).sum() / (d > 0).sum()),
        "deepest_chain": chain}

    fig, ax = plt.subplots(figsize=(5, 3.5))
    dd = dist[dist.index > 0]
    ax.bar(dd.index, dd.values, color="#2b6cb0")
    ax.set_yscale("log")
    ax.set_xlabel("generation (derivation steps from a root model)")
    ax.set_ylabel("number of models (log)")
    ax.set_title("How deep do fine-tuning chains go?")
    save(fig, "fig_generations")
    log("M4 done")

    # M6: concentration over roots and root organisations
    derived = [v for v in G if depth[v] > 0]
    root_weight = Counter()        # fractional credit for merges
    root_any = Counter()           # count a model for every root it reaches
    for v in derived:
        rs = roots_of[v]
        for r in rs:
            root_weight[r] += 1 / len(rs)
            root_any[r] += 1
    rw = pd.DataFrame({"descendants": pd.Series(root_any),
                       "weighted_descendants": pd.Series(root_weight)})
    rw["org"] = [org_of(r) for r in rw.index]
    rw = rw.sort_values("descendants", ascending=False)
    rw.index.name = "root"
    rw.to_csv(os.path.join(MET, "root_descendants.csv"))
    org = rw.groupby("org")["weighted_descendants"].sum().sort_values(ascending=False)
    org_share = org / len(derived)
    org_share.to_csv(os.path.join(MET, "org_share_of_derived.csv"), header=["share"])
    cum = org_share.cumsum()
    SUMMARY["M6_concentration"] = {
        "derived_models": len(derived),
        "roots_with_descendants": int((rw["descendants"] > 0).sum()),
        "top10_roots": rw.head(10)["descendants"].astype(int).to_dict(),
        "top10_orgs_share": org_share.head(10).round(4).to_dict(),
        "orgs_needed_for_50pct": int((cum < 0.5).sum() + 1),
        "orgs_needed_for_80pct": int((cum < 0.8).sum() + 1),
        "top5_orgs_cum_share": float(cum.iloc[:5].iloc[-1]),
        "share_with_multiple_roots": float(np.mean([len(roots_of[v]) > 1 for v in derived])),
    }

    fig, ax = plt.subplots(figsize=(5.5, 3.6))
    top = org_share.head(12)[::-1]
    ax.barh(top.index, top.values * 100, color="#2b6cb0")
    ax.set_xlabel("% of all derived models descending from this organisation")
    ax.set_title("Who is everyone's ancestor?")
    save(fig, "fig_org_share")
    log("M6 done")

    # M5: influence of individual models
    indeg = dict(G.in_degree())
    cand = sorted(G, key=lambda v: indeg[v], reverse=True)[:300]
    R = G.reverse(copy=False)
    desc = {v: len(nx.descendants(R, v)) for v in cand}
    pr = nx.pagerank(G, alpha=0.85)
    inf = pd.DataFrame({"children": {v: indeg[v] for v in cand},
                        "all_descendants": desc,
                        "pagerank": {v: pr[v] for v in cand},
                        "generation": {v: depth[v] for v in cand}})
    inf["org"] = [org_of(v) for v in inf.index]
    inf["downloads"] = nodes.reindex(inf.index)["downloads"].values
    inf = inf.sort_values("all_descendants", ascending=False)
    inf.index.name = "model"
    inf.to_csv(os.path.join(MET, "top_models_influence.csv"))
    pd.Series(pr).sort_values(ascending=False).head(1000).to_csv(
        os.path.join(MET, "pagerank_top1000.csv"), header=["pagerank"])
    hub_not_root = inf[inf["generation"] > 0].head(10)
    SUMMARY["M5_influence"] = {
        "top10_by_descendants": inf.head(10)["all_descendants"].to_dict(),
        "top10_by_pagerank": pd.Series(pr).nlargest(10).round(6).to_dict(),
        "top_hubs_that_are_themselves_derived": hub_not_root["all_descendants"].to_dict(),
        "spearman_children_vs_downloads": float(
            inf[["children", "downloads"]].corr("spearman").iloc[0, 1]),
    }
    log("M5 done")
    return depth, roots_of, rw


# ---------------------------------------------------------------- M7
def preferential_attachment(edges, nodes):
    """Barabasi (Network Science, ch.5): for each month, take every parent's
    in-degree k at the start of the month and count how many new edges it
    receives during the month. Pi(k) = new edges to degree-k nodes / number
    of degree-k nodes. Linear PA means Pi(k) ~ k^1."""
    e = edges.dropna(subset=["createdAt"]).copy()
    e["month"] = e["createdAt"].dt.tz_localize(None).dt.to_period("M")
    born = nodes["createdAt"].dt.tz_localize(None).dt.to_period("M")
    months = sorted(e["month"].unique())
    months = [m for m in months if m >= pd.Period("2023-01", "M")]
    num, den = Counter(), Counter()
    deg = Counter(e.loc[e["month"] < months[0], "parent"])
    born_ok = born.dropna()
    for m in months:
        alive = set(born_ok.index[(born_ok < m).values])
        for k, c in Counter(deg.get(v, 0) for v in alive).items():
            den[k] += c
        new = e.loc[e["month"] == m, "parent"]
        for p in new:
            if p in alive:                      # parent existed before this month
                num[deg.get(p, 0)] += 1
        deg.update(new)
    ks = np.array(sorted(k for k in num if k > 0 and den[k] > 0))
    pik = np.array([num[k] / den[k] for k in ks])
    pd.DataFrame({"k": ks, "Pi_k": pik, "new_edges": [num[k] for k in ks],
                  "node_months": [den[k] for k in ks]}).to_csv(
        os.path.join(MET, "preferential_attachment.csv"), index=False)
    # log-binned fit of Pi(k) ~ k^alpha
    bins = np.unique(np.logspace(0, np.log10(ks.max() + 1), 20).astype(int))
    bk, bp = [], []
    for lo, hi in zip(bins[:-1], bins[1:]):
        sel = (ks >= lo) & (ks < hi)
        if sel.any():
            n_ = sum(num[k] for k in ks[sel]); d_ = sum(den[k] for k in ks[sel])
            if n_ > 0:
                bk.append(np.sqrt(lo * hi)); bp.append(n_ / d_)
    bk, bp = np.array(bk), np.array(bp)
    alpha, c = np.polyfit(np.log10(bk), np.log10(bp), 1)
    SUMMARY["M7_preferential_attachment"] = {
        "months_used": f"{months[0]}..{months[-1]}", "alpha_Pi_k": float(alpha),
        "interpretation": "alpha≈1 linear PA (rich get richer); <1 sublinear; >1 superlinear"}
    fig, ax = plt.subplots(figsize=(5, 3.8))
    ax.loglog(ks, pik, ".", ms=2, color="#a0aec0", label="Π(k), all k")
    ax.loglog(bk, bp, "o", color="#2b6cb0", label="log-binned")
    ax.loglog(bk, 10 ** c * bk ** alpha, "-", color="#c53030", label=f"fit: Π(k) ∝ k^{alpha:.2f}")
    ax.set_xlabel("children k at start of month")
    ax.set_ylabel("new children per model per month, Π(k)")
    ax.set_title("Do popular models attract more fine-tunes?")
    ax.legend(fontsize=8, frameon=False)
    save(fig, "fig_preferential_attachment")
    log(f"M7 done (alpha={alpha:.2f})")


# ---------------------------------------------------------------- M8
def robustness(G, depth, roots_of, rw, trials=20, kmax=30):
    derived = [v for v in G if depth[v] > 0]
    root_list = list(rw.index)
    setcount = Counter(roots_of[v] for v in derived)   # few distinct root sets
    def orphaned(removed):
        s = set(removed)
        return sum(c for rs, c in setcount.items() if rs <= s) / len(derived)
    targeted = [orphaned(root_list[:k]) for k in range(kmax + 1)]
    rng = random.Random(0)
    rand = np.mean([[orphaned(rng.sample(root_list, k)) for k in range(kmax + 1)]
                    for _ in range(trials)], axis=0)
    pd.DataFrame({"k_roots_removed": range(kmax + 1), "targeted": targeted,
                  "random": rand}).to_csv(os.path.join(MET, "robustness.csv"), index=False)
    by_org = {}
    for o in rw.groupby("org")["weighted_descendants"].sum().nlargest(8).index:
        by_org[o] = orphaned(rw.index[rw["org"] == o])
    SUMMARY["M8_robustness"] = {
        "orphaned_if_top1_root_removed": targeted[1],
        "orphaned_if_top10_roots_removed": targeted[10],
        "orphaned_if_10_random_roots_removed": float(rand[10]),
        "orphaned_if_all_roots_of_org_removed": by_org}
    fig, ax = plt.subplots(figsize=(5, 3.6))
    ax.plot(range(kmax + 1), np.array(targeted) * 100, "-o", ms=3, color="#c53030",
            label="targeted (largest families first)")
    ax.plot(range(kmax + 1), rand * 100, "-o", ms=3, color="#2b6cb0", label="random roots")
    ax.set_xlabel("number of root models removed")
    ax.set_ylabel("% of derived models left with no ancestor")
    ax.set_title("Attack vs. random failure")
    ax.legend(fontsize=8, frameon=False)
    save(fig, "fig_robustness")
    log("M8 done")


# ---------------------------------------------------------------- M9, M10
def small_world_and_communities(G, wcc, samples=100):
    U = G.subgraph(wcc[0]).to_undirected(as_view=False)
    rng = random.Random(0)
    src = rng.sample(list(U), min(samples, U.number_of_nodes()))
    lengths, ecc = [], []
    for s in src:
        dl = nx.single_source_shortest_path_length(U, s)
        vals = list(dl.values())
        lengths.extend(vals[1:]); ecc.append(max(vals))
    n = U.number_of_nodes()
    sample_nodes = rng.sample(list(U), min(20000, n))
    clus = nx.average_clustering(U, nodes=sample_nodes)
    k = 2 * U.number_of_edges() / n
    SUMMARY["M9_small_world"] = {
        "lwcc_nodes": n, "mean_degree_undirected": k,
        "avg_shortest_path_sampled": float(np.mean(lengths)),
        "diameter_lower_bound": int(max(ecc)),
        "ln_N_over_ln_k": float(np.log(n) / np.log(k)) if k > 1 else None,
        "avg_clustering_sampled": clus,
        "random_graph_clustering_k_over_N": k / n}
    log("M9 done")
    comms = nx.community.louvain_communities(U, seed=0, resolution=1.0)
    comms = sorted(comms, key=len, reverse=True)
    Q = nx.community.modularity(U, comms)
    rows = []
    for i, c in enumerate(comms[:20]):
        top = max(c, key=lambda v: G.in_degree(v))
        orgs = Counter(org_of(v) for v in c).most_common(3)
        rows.append({"community": i, "size": len(c), "hub": top,
                     "hub_children": G.in_degree(top), "top_orgs": orgs})
    pd.DataFrame(rows).to_csv(os.path.join(MET, "communities_top20.csv"), index=False)
    SUMMARY["M10_communities"] = {"n_communities": len(comms), "modularity": Q,
                                  "largest_sizes": [len(c) for c in comms[:10]]}
    log("M10 done")


# ---------------------------------------------------------------- M11
def growth(edges, nodes, roots_of, G):
    n = nodes[nodes["in_hub"].astype(bool)].copy()
    n["month"] = n["createdAt"].dt.tz_localize(None).dt.to_period("M")
    fam = {}
    for v in G:
        rs = roots_of.get(v)
        if rs and v not in rs:
            orgs = {org_of(r) for r in rs}
            fam[v] = orgs.pop() if len(orgs) == 1 else "(mixed)"
    n["family_org"] = n.index.map(fam)
    d = n.dropna(subset=["family_org", "month"])
    top = d["family_org"].value_counts().head(8).index
    d = d.assign(family_org=d["family_org"].where(d["family_org"].isin(top), "other"))
    tab = d.groupby(["month", "family_org"]).size().unstack(fill_value=0)
    tab = tab[tab.index >= pd.Period("2022-06", "M")]
    tab.to_csv(os.path.join(MET, "monthly_new_derived_by_family.csv"))
    rel = edges.dropna(subset=["createdAt"]).copy()
    rel["month"] = rel["createdAt"].dt.tz_localize(None).dt.to_period("M")
    rtab = rel.groupby(["month", "relation"]).size().unstack(fill_value=0)
    rtab = rtab[rtab.index >= pd.Period("2022-06", "M")]
    rtab.to_csv(os.path.join(MET, "monthly_edges_by_relation.csv"))

    share = tab.div(tab.sum(axis=1), axis=0)
    fig, ax = plt.subplots(figsize=(6.5, 3.8))
    cols = [c for c in share.columns if c != "other"] + (["other"] if "other" in share else [])
    ax.stackplot(share.index.to_timestamp(), *[share[c] * 100 for c in cols], labels=cols)
    ax.set_ylabel("% of new derived models that month")
    ax.set_title("Which family are new models built on?")
    ax.legend(fontsize=7, frameon=False, loc="center left", bbox_to_anchor=(1, 0.5))
    ax.set_ylim(0, 100)
    fig.autofmt_xdate()
    save(fig, "fig_family_share_over_time")

    fig, ax = plt.subplots(figsize=(6, 3.6))
    for c in rtab.columns:
        ax.plot(rtab.index.to_timestamp(), rtab[c], label=c)
    ax.set_yscale("log")
    ax.set_ylabel("new edges per month (log)")
    ax.set_title("Growth of each kind of derivation")
    fig.autofmt_xdate()
    ax.legend(fontsize=8, frameon=False)
    save(fig, "fig_relation_growth")
    last = share.iloc[-3:].mean().sort_values(ascending=False)
    SUMMARY["M11_growth"] = {"family_share_last_3_months": last.round(3).to_dict(),
                             "edges_by_relation_total": rel["relation"].value_counts().to_dict()}
    log("M11 done")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fast", action="store_true", help="skip small-world and communities")
    a = ap.parse_args()
    for d in (MET, FIG):
        os.makedirs(d, exist_ok=True)
    nodes, edges, G = load()
    wcc = basic_and_acyclic(G, nodes)
    degree_distribution(G)
    depth, roots_of, rw = lineage(G, nodes)
    preferential_attachment(edges, nodes)
    robustness(G, depth, roots_of, rw)
    growth(edges, nodes, roots_of, G)
    if not a.fast:
        small_world_and_communities(G, wcc)
    pd.Series(depth, name="generation").to_csv(os.path.join(MET, "node_generation.csv"))
    json.dump(SUMMARY, open(os.path.join(ROOT, "results", "summary.json"), "w"),
              indent=2, default=str)
    log("all done -> results/summary.json")


if __name__ == "__main__":
    main()
