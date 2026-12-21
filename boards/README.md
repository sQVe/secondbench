# Import a front view

Only the owner imports reviewed boards. Keep each source, notice, revision link and trust notes in
its own pack. The offline importer uses bubblewrap and KiCad 10's Python bindings (tested on
10.0.9). The web app needs neither.

1. Save the original layout as board.kicad_pcb and the notice as LICENSE. Review the terms and
   register the exact notice digest in [the importer](tools/import.py).
2. Add pack.json with title, licence, credit and the reviewed layout's sha256. Optional
   markings.json records observed text, orientation and pin-one shape. Cite the photo in the pack.
   Keep visual decisions in the shared package library.
3. From the project root run the following, substituting the pack directory.

```sh
pack=boards/gm702b
sh boards/tools/import.sh "$pack" > "$pack/front.tmp" && mv "$pack/front.tmp" "$pack/front.json"
pnpm format
python3 -I boards/tools/check.py
```

The app discovers packs at build time. Open a board from the inspector or use `?board=gm702b`.
Switching boards clears local probe and inspection state.

The front view uses KiCad's closed outline, stored copper fills and clipped silk. It displays
unknown footprints as pads only. Slotted drills are rejected. Visual estimates do not establish
electrical connectivity or validate a diagnostic case.
