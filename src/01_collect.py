"""
Step 1 - Collect model metadata from the Hugging Face Hub.

Two sources, tried in order:
  A) The public "hub-stats" dataset: a daily dump of every public model's
     metadata as one Parquet file (fast: a single download).
  B) The Hub REST API (/api/models), paged 1000 models at a time
     (slower, but always up to date). Resumable: re-run to continue.

Output: data/raw/models.parquet  (columns: id, author, createdAt, downloads,
        likes, pipeline_tag, library_name, tags)

Usage:
    python src/01_collect.py              # try A, fall back to B
    python src/01_collect.py --api        # force B
    python src/01_collect.py --api --max-pages 50   # quick test (50k models)
"""
import argparse
import json
import os
import sys
import time

import pandas as pd
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw")
OUT = os.path.join(RAW, "models.parquet")
KEEP = ["id", "author", "createdAt", "downloads", "likes",
        "pipeline_tag", "library_name", "tags"]

HUB_STATS_URL = ("https://huggingface.co/datasets/cfahlgren1/hub-stats/"
                 "resolve/main/models.parquet")
API_URL = "https://huggingface.co/api/models"


def download(url, path):
    with requests.get(url, stream=True, timeout=60) as r:
        r.raise_for_status()
        total = int(r.headers.get("content-length", 0))
        done = 0
        with open(path, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
                done += len(chunk)
                if total:
                    print(f"\r  {done/1e6:,.0f} / {total/1e6:,.0f} MB", end="")
    print()


def from_hub_stats():
    tmp = os.path.join(RAW, "hub_stats_models.parquet")
    print("Downloading hub-stats dump ...")
    if not os.path.exists(tmp):
        download(HUB_STATS_URL, tmp + ".part")
        os.replace(tmp + ".part", tmp)
    import pyarrow.parquet as pq
    cols = pq.read_schema(tmp).names
    print("  columns in dump:", cols)
    missing = [c for c in ["id", "createdAt", "tags"] if c not in cols]
    if missing:
        raise RuntimeError(f"dump is missing columns {missing}")
    # read only the needed columns (the full dump does not fit in RAM)
    df = pd.read_parquet(tmp, columns=[c for c in KEEP if c in cols])
    for c in KEEP:
        if c not in df.columns:
            df[c] = None
    df = df[KEEP]
    df["tags"] = df["tags"].apply(lambda t: list(t) if t is not None else [])
    return df


def from_api(max_pages=None, sleep=0.3):
    """Page through /api/models. Each page is saved as JSONL so a crash or
    rate limit can be resumed by running the script again."""
    pages_dir = os.path.join(RAW, "api_pages")
    os.makedirs(pages_dir, exist_ok=True)
    state_file = os.path.join(pages_dir, "_next_url.txt")
    params = [("limit", "1000"), ("full", "false")]
    params += [("expand[]", f) for f in
               ["createdAt", "downloads", "likes", "pipeline_tag",
                "library_name", "tags", "author"]]
    url = requests.Request("GET", API_URL, params=params).prepare().url
    page = len([f for f in os.listdir(pages_dir) if f.endswith(".jsonl")])
    if page and os.path.exists(state_file):
        url = open(state_file).read().strip() or None
        print(f"Resuming at page {page}")
    s = requests.Session()
    while url and (max_pages is None or page < max_pages):
        r = s.get(url, timeout=60)
        if r.status_code == 429:
            wait = int(r.headers.get("Retry-After", 60))
            print(f"\n  rate limited, waiting {wait}s")
            time.sleep(wait)
            continue
        r.raise_for_status()
        rows = r.json()
        with open(os.path.join(pages_dir, f"page_{page:05d}.jsonl"), "w") as f:
            for m in rows:
                m["id"] = m.get("id") or m.get("modelId")
                f.write(json.dumps({k: m.get(k) for k in KEEP}) + "\n")
        url = r.links.get("next", {}).get("url")
        open(state_file, "w").write(url or "")
        page += 1
        print(f"\r  page {page}: {page*1000:,} models", end="")
        time.sleep(sleep)
    print()
    frames = [pd.read_json(os.path.join(pages_dir, f), lines=True)
              for f in sorted(os.listdir(pages_dir)) if f.endswith(".jsonl")]
    return pd.concat(frames, ignore_index=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", action="store_true", help="skip the dump, use the API")
    ap.add_argument("--max-pages", type=int, default=None)
    a = ap.parse_args()
    os.makedirs(RAW, exist_ok=True)
    df = None
    if not a.api:
        try:
            df = from_hub_stats()
        except Exception as e:
            print(f"  hub-stats failed ({e}); falling back to the API")
    if df is None:
        df = from_api(a.max_pages)
    df = df.drop_duplicates("id")
    df.to_parquet(OUT, index=False)
    n_base = df["tags"].apply(lambda t: any(str(x).startswith("base_model:") for x in t)).sum()
    print(f"Saved {len(df):,} models to {OUT}")
    print(f"  {n_base:,} of them declare a base model ({n_base/len(df):.1%})")


if __name__ == "__main__":
    sys.exit(main())
