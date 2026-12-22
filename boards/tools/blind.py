"""Run and score the 30-board blind evaluation. boards/README.md describes the inputs and rules."""

import argparse
import json
from pathlib import Path
import sys

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import blind_run
from blind_inputs import SLOTS, cause, check_slots, check_source, folder, inventory
from blind_score import score_run

READY, FAILED, UNVERIFIED, FAULT = range(4)


def parse():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=TOOLS.parent, help="folder holding the 30 slots")
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("inventory", help="list footprints and pads").add_argument("slots", nargs="+", choices=SLOTS)
    validate = commands.add_parser("validate", help="check inputs and list what needs review, without importing")
    validate.add_argument("slots", nargs="*", help="every slot when omitted")
    commands.add_parser("seal", help="print the record to approve and its digest")
    commands.add_parser("first", help="record or resume the one blind run").add_argument("--seal", required=True)
    replay = commands.add_parser("replay", help="record a later run beside the first")
    replay.add_argument("label")
    replay.add_argument("slots", nargs="*", help="every slot when omitted")
    score = commands.add_parser("score", help="score recorded evidence")
    score.add_argument("--seal", required=True)
    score.add_argument("--run", default="first")
    options = parser.parse_args()
    if not set(getattr(options, "slots", None) or SLOTS) <= set(SLOTS):
        parser.error("Unknown slot")
    if options.action == "replay" and (options.label == "first" or not options.label.isidentifier()):
        parser.error("Choose a new label")
    return options


def act(options):
    root = options.root.resolve()
    slots = getattr(options, "slots", None) or SLOTS
    if options.action == "inventory":
        for slot in slots:
            print(json.dumps(inventory(check_source(slot, folder(root, slot))[1]), indent=1))
        return READY
    if options.action == "validate":
        problems, reviews = check_slots(root, slots)
        print(json.dumps(dict(review=reviews, problems=problems), indent=1))
        return FAILED if problems else READY
    if options.action == "seal":
        record, unknown = blind_run.seal(root)
        # Someone must accept these before the seal, because the reference can't change afterwards.
        print(json.dumps(dict(unknownClaims=unknown, record=record), indent=1, sort_keys=True))
        print("Seal", blind_run.identify(record))
        return READY
    if options.action in ("first", "replay"):
        first = options.action == "first"
        faults = blind_run.first(root, options.seal) if first else blind_run.replay(root, options.label, slots)
        return FAULT if faults else READY
    results, summary = score_run(root, options.run, options.seal)
    print(json.dumps(dict(slots=results, summary=summary), indent=1, sort_keys=True))
    if any("fault" in result for result in results):
        return FAULT
    return dict(zip(("pass", "fail", "unverified"), (READY, FAILED, UNVERIFIED), strict=True))[summary["result"]]


def main():
    try:
        return act(parse())
    except SystemExit as stop:
        # argparse exits with 2, which would read as an unverified score.
        return FAULT if stop.code else READY
    except Exception as error:
        print(cause(error, limit=20_000), file=sys.stderr)
        return FAULT


if __name__ == "__main__":
    sys.exit(main())
