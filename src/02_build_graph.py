"""
Step 2 - Build the lineage graph G = (V, E).

  V: Hugging Face models
  E: directed edge (child -> parent) meaning "child was derived from parent",
     the same direction as a citation (citing paper -> cited paper).
     Each edge has a relation: finetune | adapter | quantized | merge | unknown

Lineage comes from the model's tags, which the Hub generates from the
model card's `base_model` field:
    base_model:<parent>                 (declared base, no relation given)
    base_model:<relation>:<parent>      (declared base with relation)

Output (data/processed/):
    nodes.csv   one row per model: id, author, createdAt, downloads, likes,
                pipeline_tag, library_name, in_hub (False = parent mentioned
                but not found in the dump, e.g. deleted or private)
    edges.csv   child, parent, relation, createdAt (of the child)
    cleaning_log.json   what was dropped and why
"""
import json
import os

import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw", "models.parquet")
PROC = os.path.join(ROOT, "data", "processed")
RELATIONS = {"finetune", "adapter", "quantized", "merge"}


def parse_tags(tags):
    """Return {parent_id: relation} for one model."""
    out = {}
    for t in tags:
        t = str(t)
        if not t.startswith("base_model:"):
            continue
        rest = t[len("base_model:"):]
        head, _, tail = rest.partition(":")
        if head in RELATIONS and tail:
            out[tail] = head                    # relation tag wins
        elif rest and rest not in out:
            out[rest] = "unknown"
    return out


def main():
    os.makedirs(PROC, exist_ok=True)
    df = pd.read_parquet(RAW)
    df["createdAt"] = pd.to_datetime(df["createdAt"], utc=True, errors="coerce")
    log = {"models_in_dump": int(len(df))}

    # Hub ids are case-insensitive; normalise for matching
    canon = {i.lower(): i for i in df["id"]}

    rows, self_loops, dangling = [], 0, 0
    for mid, tags, ts in zip(df["id"], df["tags"], df["createdAt"]):
        if tags is None:
            continue
        for parent, rel in parse_tags(tags).items():
            p = canon.get(parent.lower(), parent)
            if p.lower() == mid.lower():
                self_loops += 1
                continue
            if p.lower() not in canon:
                dangling += 1
            rows.append((mid, p, rel, ts))
    edges = pd.DataFrame(rows, columns=["child", "parent", "relation", "createdAt"])
    edges = edges.drop_duplicates(["child", "parent"])
    log.update(edges=int(len(edges)), self_loops_dropped=self_loops,
               edges_to_parent_not_in_dump=dangling,
               relation_counts=edges["relation"].value_counts().to_dict())

    # Nodes: every model that has a parent or a child, plus missing parents
    in_graph = set(edges["child"]) | set(edges["parent"])
    nodes = df[df["id"].isin(in_graph)].copy()
    nodes["in_hub"] = True
    missing = sorted(in_graph - set(nodes["id"]))
    if missing:
        extra = pd.DataFrame({"id": missing, "in_hub": False})
        extra["author"] = extra["id"].str.split("/").str[0]
        nodes = pd.concat([nodes, extra], ignore_index=True)
    nodes["author"] = nodes["author"].fillna(nodes["id"].str.split("/").str[0])
    nodes = nodes.drop(columns=["tags"], errors="ignore")
    log.update(nodes=int(len(nodes)), parents_not_in_dump=len(missing),
               models_without_lineage=int(len(df) - df["id"].isin(in_graph).sum()))

    nodes.to_csv(os.path.join(PROC, "nodes.csv"), index=False)
    edges.to_csv(os.path.join(PROC, "edges.csv"), index=False)
    json.dump(log, open(os.path.join(PROC, "cleaning_log.json"), "w"), indent=2, default=str)
    print(json.dumps(log, indent=2, default=str))


if __name__ == "__main__":
    main()
