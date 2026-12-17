"""Compare the proposed AMEP examples. Python 3, standard library only."""
import json
from pathlib import Path
import sys
from urllib.request import urlopen

BEFORE = "49dbef368f85868b5e5a18b70ca87409a22ee21b"
AFTER = "a6c5d4f3ece3740898d271e4c124dd66520280a0"
PATH = "interop/standalone-acknowledgment/expected.json"


def fetch(revision):
    url = f"https://raw.githubusercontent.com/stafordtituss/amep/{revision}/{PATH}"
    with urlopen(url, timeout=30) as response:
        return json.load(response)["cases"]


def compare(old, new):
    if old.keys() != new.keys() or len(new) != 15:
        raise ValueError("Unexpected case set")
    changed = []
    for key, case in new.items():
        prior = old[key]
        fields = {k for k in prior.keys() | case.keys()
                  if k not in prior or k not in case or prior[k] != case[k]}
        if fields - {"why"}:
            raise ValueError(f"{key}: unexpected changes {sorted(fields)}")
        if fields:
            changed.append(key.split("-")[0])
    if sorted(changed) != ["k10", "k12", "k13"]:
        raise ValueError(f"Unexpected explanation changes {changed}")
    print("15 cases compared. Only why changed in k10, k12 and k13.")
    for key, case in new.items():
        label = key.split("-")[0]
        if label in ("k10", "k11", "k12"):
            queue = case["results"]["buyer:review-queue:enqueue-0042"]
            print(label, "receipt", list(case["acknowledgments"].values()) or "absent",
                  "queue", queue["outcome"], "gaps", queue["gaps"])


if __name__ == "__main__":
    if len(sys.argv) == 1:
        compare(fetch(BEFORE), fetch(AFTER))
    elif len(sys.argv) == 3:
        compare(*(json.loads(Path(f).read_text(encoding="utf-8"))["cases"]
                  for f in sys.argv[1:]))
    else:
        sys.exit("Usage: python3 verify.py [before.json after.json]")
