"""Resolve reviewed component properties without opening paths from a layout."""

from pathlib import Path
import json

profiles = json.loads(Path(__file__).with_name("components.json").read_text())


def basename(reference):
    return reference.replace("\\", "/").rsplit("/", 1)[-1].casefold()


def resolver(sources):
    aliases = {}
    for reference, entry in sources.items():
        name = basename(reference)
        if name in aliases and aliases[name] != entry:
            aliases[name] = None
        else:
            aliases[name] = entry

    def resolve(reference):
        return sources.get(reference, aliases.get(basename(reference)))

    return resolve
