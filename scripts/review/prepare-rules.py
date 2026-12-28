"""Build the emulator-only rules for the exact channels configured in this review."""
import json
import os
import runpy
from pathlib import Path

root = Path(__file__).resolve().parents[2]
data = root / ".data/platform-review"
if os.environ.get("REVIEW_DATA") != str(data) or os.environ.get("GCLOUD_PROJECT") != "demo-candela-platform":
    raise SystemExit("Use the isolated review launcher")
source = root / "stage2/Firebase"
generate = runpy.run_path(str(source / "channel_rules.py"))["generate"]
document = generate(json.loads((source/"database.rules.json").read_text()), json.loads(os.environ["STAGE2_CHANNELS"]), include_example=False)
runpy.run_path(str(Path(__file__).with_name("packed-rules.py")))["permit_review_encoding"](document)
tmp = data / "review-rules.pending"
tmp.write_text(json.dumps(document, indent=2)+"\n")
tmp.replace(data / "rules.json")
