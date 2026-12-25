"""Read compare.mjs JSON on stdin. Requires an existing tiktoken environment."""
import json
import sys
from statistics import mean

import tiktoken

data = json.load(sys.stdin)
encoding = tiktoken.get_encoding("o200k_base")


def count(parts):
    return sum(len(encoding.encode_ordinary(part)) for part in parts)


for version in ("old", "new"):
    print(version, "surface", count([data[version]]))
    rows = [s for s in data["samples"] if s["version"] == version]
    print("passed", sum(s["passed"] for s in rows), "/", len(rows))
    print("one-call passes", sum(s["passed"] and s["turns"] == 1 for s in rows), "/", len(rows))
    for task in [*dict.fromkeys(s["task"] for s in rows), "ALL"]:
        group = [s for s in rows if task == "ALL" or s["task"] == task]
        values = [count(s["input"]) + count(s["output"]) for s in group]
        print(task, "turns", sum(s["turns"] for s in group), "bridge",
              sum(len(s["commands"]) for s in group), "tokens", sum(values),
              "mean", round(mean(values), 1), "range", min(values), max(values))

if not all(row["passed"] for row in data["samples"]):
    sys.exit(1)
