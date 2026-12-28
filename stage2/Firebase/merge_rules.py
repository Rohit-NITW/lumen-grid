"""Compose a candidate rules file offline. This program never connects to Firebase."""
import argparse
import json
from pathlib import Path

def has_grant(value):
    return value not in (None, False, "false")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("current", type=Path, help="private JSON backup of the currently published rules")
    parser.add_argument("output", type=Path, help="new filename for review")
    parser.add_argument("--platform-rules", type=Path, default=Path(__file__).with_name("database.rules.json"), help="Stage 2 rules or the candidate generated for additional enrolled channels")
    args = parser.parse_args()
    try:
        current = json.loads(args.current.read_text(encoding="utf-8-sig"))
        addition = json.loads(args.platform_rules.read_text())["rules"]
        rules = current["rules"]
        if not isinstance(rules, dict):
            raise ValueError("Expected an object under rules")
        if any(k.startswith("$") for k in rules) or any(has_grant(rules.get(k)) for k in (".write", ".read", ".validate")):
            raise ValueError("Root grants, wildcard children or root validation require manual review. See the guide before merging.")
        for name, branch in addition.items():
            if name in rules and rules[name] != branch:
                raise ValueError(f"Existing branch {name} differs. Review and merge manually.")
            rules[name] = branch
        with args.output.open("x", encoding="utf-8") as fp:
            json.dump(current, fp, indent=2, ensure_ascii=False)
            fp.write("\n")
    except (OSError, ValueError, KeyError, TypeError) as err:
        parser.exit(1, f"No deployable merge produced: {err}\n")
    print("Candidate created. Check registry write permissions and role tests before publishing.")
if __name__ == "__main__":
    main()
