"""Build private RTDB rules for a deployment's provisioned relay and CT mappings."""
import argparse
import json
import re
from pathlib import Path

NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")
QUOTED = re.compile(r"'([^']*)'")


def example_channel(rules):
    device, relays = next(iter(rules["stage2Capture"].items()))
    relay, sensors = next(iter(relays.items()))
    return {"device": device, "relay": relay, "ct": next(iter(sensors))}


def generate(document, channels, *, include_example=True):
    if not isinstance(channels, list):
        raise ValueError("Expected an array of channel mappings.")
    rules = document["rules"]
    source = example_channel(rules)
    devices = [source, *channels] if include_example else channels
    pairs = set()
    triples = set()
    for item in devices:
        if not isinstance(item, dict):
            raise ValueError("Each channel must include device, relay and ct.")
        keys = tuple(item.get(key) for key in ("device", "relay", "ct"))
        if any(not isinstance(k, str) or not NAME.fullmatch(k) for k in keys):
            raise ValueError("Invalid hardware identifier.")
        if keys[:2] in pairs:
            raise ValueError("Duplicate relay assignment.")
        pairs.add(keys[:2])
        triples.add(keys)

    def enrolled(keys, parts):
        if not keys:
            return "false"
        choices = "|".join(":".join(names) for names in sorted(keys))
        joined = " + ':' + ".join(parts)
        return f"({joined}).matches(/^({choices})$/)"

    pair = enrolled(pairs, ["$device", "$relay"])
    triple = enrolled(triples, ["$device", "$relay", "$ct"])
    qualified = "root.child('relayCommissioning').child($device).child($relay).child('ctId').val()"
    commissioned = enrolled(triples, ["$device", "$relay", qualified])
    variables = {source[key]: "$" + key for key in ("device", "relay", "ct")}

    def substitute(match):
        value = match[1]
        if value in variables:
            return variables[value]
        parts = value.split("/")
        if not any(part in variables for part in parts):
            return match[0]
        return ").child(".join(variables.get(part, "'" + part + "'") for part in parts)

    def scope(node, permission):
        if isinstance(node, str):
            return QUOTED.sub(substitute, node).replace(qualified + " === $ct", commissioned)
        if not isinstance(node, dict):
            return node
        out = {}
        for key, value in node.items():
            expanded = scope(value, permission)
            if key in (".read", ".write") and isinstance(expanded, str):
                expanded = f"({permission}) && ({expanded})"
            out[key] = expanded
        return out

    device, relay, ct = (source[k] for k in ("device", "relay", "ct"))
    command = rules["relayStage1"][device][relay]
    capture = rules["stage2Capture"][device][relay][ct]
    raw = rules["stage2Raw"]["$device"][relay][ct]
    ack = rules["stage2Ack"]["$device"][relay][ct]
    rules["relayStage1"] = {"$device": {"$relay": scope(command, pair)}}
    for branch, template in (("stage2Capture", capture), ("stage2Raw", raw), ("stage2Ack", ack)):
        rules[branch] = {"$device": {"$relay": {"$ct": scope(template, triple)}}}
    for branch in ("automationPrograms", "automationReceipts"):
        rules[branch] = scope(rules[branch], pair)
    return document


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("channels", type=Path, help="JSON array of mapped hardware channels")
    parser.add_argument("output", type=Path, help="New private candidate filename")
    parser.add_argument("--all", action="store_true", help="Input contains the complete enrollment, including any original channel")
    args = parser.parse_args()
    rules = json.loads(Path(__file__).with_name("database.rules.json").read_text())
    candidate = generate(rules, json.loads(args.channels.read_text()), include_example=not args.all)
    with args.output.open("x") as out:
        json.dump(candidate, out, indent=2)
        out.write("\n")
