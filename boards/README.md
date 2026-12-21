# Import both board faces

Only the owner imports reviewed boards. Keep each source, notice, revision link and trust notes in
its own pack. The offline importer uses bubblewrap, NumPy and KiCad 10's CLI and Python bindings
(tested on 10.0.9). The web app needs none of these.

1. Save the original layout as board.kicad_pcb and the notice as LICENSE. Review the terms and
   register the exact notice digest in [the importer](tools/import.py).
2. Add pack.json with title, licence, credit and the reviewed layout's sha256. Optional
   markings.json records observed text, orientation and pin-one shape. Cite the photo in the pack.
   Keep visual decisions in the shared package library.
3. For each licensed STEP file, keep the original bytes gzipped under models/. Map the exact KiCad
   model reference in models/sources.json to its local file, pinned source URL and uncompressed
   sha256. Record the catalog's SHA-256 as modelCatalog and the credits as modelNotice in pack.json.
   The importer matches references literally and never fetches a model or opens a board-supplied
   path. A changed catalog or asset fails the import.
4. From the project root run the following, substituting the pack directory.

```sh
pack=boards/gm702b
sh boards/tools/import.sh "$pack" > "$pack/board.tmp" && mv "$pack/board.tmp" "$pack/board.json"
pnpm format
python3 -I boards/tools/check.py
```

The app discovers packs at build time. Open a board from the inspector or use `?board=gm702b`.
Switching boards clears local probe and inspection state.

Each face uses KiCad's closed outline, stored copper fills and clipped silk. Reviewed STEP models
take precedence over estimated packages. Unknown footprints without models show pads only.

A reviewed terminalFinish (linear RGB bytes in hex) and optional terminalMaxZ (millimetres above the
board) identify potential contact surfaces on a model. Only a matching pad or solder joint can
supply a pad ID. Without a reviewed finish, the model blocks probes.

Slotted drills are rejected. Visual estimates do not establish electrical connectivity or validate a
diagnostic case.

For simplified assemblies, estimatePassives looks for paired end bands around a raised rectangular
body. opticalFinish identifies a reviewed barrel colour with a recessed circular window. These
optional finishes change only the display. Probe picking always uses the source colours.
