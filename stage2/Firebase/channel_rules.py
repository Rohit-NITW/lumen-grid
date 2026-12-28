"""Generate a private rules candidate for explicitly enrolled additional channels."""
import argparse
import json
import re
from pathlib import Path

NAME = re.compile(r"[A-Za-z0-9_-]{1,48}")
TOKENS = re.compile(r"(?<![a-zA-Z0-9_-])(LG001|RLY1|CT1)(?![a-zA-Z0-9_-])")


def generate(document, additional):
    if not isinstance(additional, list) or len(additional) > 100:
        raise ValueError("Expected a list of up to 100 additional channels.")
    rules = document["rules"]
    relay_template = json.dumps(rules["relayStage1"]["LG001"]["RLY1"])
    raw_template = json.dumps(rules["stage2Raw"]["$device"]["RLY1"]["CT1"])
    capture_template = json.dumps(rules["stage2Capture"]["LG001"]["RLY1"]["CT1"])
    ack_template = json.dumps(rules["stage2Ack"]["$device"]["RLY1"]["CT1"])
    used = {("LG001", "RLY1")}
    sensors = {("LG001", "CT1")}
    for item in additional:
        device, relay, ct = (item[k] for k in ("device", "relay", "ct"))
        if any(not isinstance(k,str) or not NAME.fullmatch(k) for k in (device, relay, ct)):
            raise ValueError("Invalid hardware identifier.")
        if (device, relay) in used or (device, ct) in sensors:
            raise ValueError("Duplicate relay or CT assignment.")
        used.add((device, relay))
        sensors.add((device, ct))
        aliases = {"LG001": device, "RLY1": relay, "CT1": ct}
        def expand(template):
            return json.loads(TOKENS.sub(lambda match: aliases[match[0]], template))
        # Device-specific command paths preserve the original freshness and identity checks.
        rules["relayStage1"].setdefault(device, {})[relay] = expand(relay_template)
        rules["stage2Capture"].setdefault(device, {}).setdefault(relay, {})[ct] = expand(capture_template)
        # Keep the original shared CT1 path for legacy registered devices. New paths grant
        # access only to the exact registered writer of each explicitly enrolled device.
        for branch, template, permission in (("stage2Raw",raw_template,".write"),("stage2Ack",ack_template,".read")):
            if (relay,ct) == ("RLY1","CT1"):
                continue
            target = rules[branch]["$device"].setdefault(relay,{})
            if ct in target:
                target[ct][permission] = f"({target[ct][permission]}) || ($device === '{device}' && ({expand(template)[permission]}))"
            else:
                node = expand(template)
                node[permission] = f"$device === '{device}' && ({node[permission]})"
                target[ct] = node
    return document


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("channels",type=Path,help="File containing STAGE2_EXTRA_CHANNELS as a JSON array")
    parser.add_argument("output",type=Path,help="New candidate filename")
    args = parser.parse_args()
    rules = json.loads(Path(__file__).with_name("database.rules.json").read_text())
    candidate = generate(rules, json.loads(args.channels.read_text()))
    with args.output.open("x") as out:
        json.dump(candidate, out, indent=2)
        out.write("\n")
