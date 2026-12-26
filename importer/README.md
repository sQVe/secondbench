# Import both board faces

Only the owner imports reviewed boards. Keep each source, notice, revision link and trust notes in
its own pack. The offline importer uses bubblewrap, NumPy and KiCad 10's CLI and Python bindings
(tested on 10.0.9). The web app needs none of these.

1. Save the original layout as board.kicad_pcb and the notice as LICENSE. Review the terms and
   register the exact notice digest in [the importer](import.py).
2. Add pack.json with title, licence, credit and the reviewed layout's sha256. Optional
   markings.json records observed text, orientation and pin-one shape. Cite the photo in the pack.
   Keep visual decisions in the shared package library.
3. For each licensed STEP file, keep the original bytes under models/, optionally gzipped. Map the
   KiCad model reference in models/sources.json to its local file, pinned source URL and
   uncompressed sha256. Record the catalog's SHA-256 as modelCatalog and the credits as modelNotice
   in pack.json. Exact references take priority. A moved library can match a unique filename in the
   approved catalog. Ambiguous names fall back. The importer never opens a board-supplied path or
   downloads a model. A changed catalog or asset fails the import.
4. From the project root run the following, substituting the pack directory.

```sh
pack=boards/gm702b
sh importer/import.sh "$pack" > "$pack/board.tmp" && mv "$pack/board.tmp" "$pack/board.json"
pnpm format
python3 -I importer/check.py
```

The app discovers packs at build time. Open a board from the inspector or use `?board=gm702b`.
Switching boards clears local probe and inspection state.

Each face uses KiCad's closed outline, stored copper fills and clipped silk. Reviewed STEP models
take precedence over estimated packages. Without a model, pad rows and fabrication outlines can
support a body estimate. Courtyards limit its size, and a few outline the part themselves.
Unsupported footprints keep their pads.

The importer converts up to four verified models at once. Each worker has its own temporary files
and KiCad settings. A conversion failure leaves the other models available and the inspector flags
the missing asset. The cache lasts one import. It retains primitive ranges, source transforms and
declared material properties. Mask, silk and metal finish come from the stackup when specified. The
inspector labels fallback colors. LED lenses and package finishes are visual estimates. They convey
no power state.

## Component recognition

The importer looks up the uncompressed STEP digest in the [component library](components.json).
Review each revision once. Keep licensed files, sources and credits in the pack. The library stores
only recognition rules. A renamed file retains its profile. A changed file loses its reviewed finish
rules.

For a single STEP model without a terminal profile, the importer looks for separate feet near the
board surface. Each foot must fit a unique pad without competing claims. A lone match needs explicit
metallic evidence. A through-hole pin must fit inside the round bore. The inspector labels estimated
leads. An inferred contact requires an accessible hit on the matched foot or solder over the same
imported pad. Decorative solder cannot grant contact.

A terminalFinish (linear RGB bytes in hex) and optional terminalMaxZ (millimetres above the board)
identify potential probe contacts. Only an overlapping pad or solder joint supplies a pad ID. An
opticalFinish identifies the barrel of a recessed window.

The importer estimates paired passive ends and shallow rounded panels from geometry, even on
unrecognised models. These estimates leave source colours and probe access unchanged. They do not
establish material composition, markings, electrical connectivity or diagnostic behavior. Oval
drills keep their slot contour on both faces.

Observed package markings take priority. The renderer estimates resistor codes from representable
values and uses short part numbers when the top code is unknown. The SS and CE estimates follow
[Fairchild BSS138, page 1](https://cdn.sparkfun.com/datasheets/BreakoutBoards/BSS138.pdf) and
[Nexperia PMEG4005EJ, table 4](https://assets.nexperia.com/documents/data-sheet/PMEG4005EJ.pdf).
Actual markings can vary by manufacturer and lot.

## Measure import coverage

Run `pnpm run bench:imports` to compare each pack twice. Standalone receives only the KiCad layout.
Enriched uses the publication checks, models and observed markings. Both use the same sandbox and
renderer rules. The command checks that both layouts agree and that the enriched result matches
board.json.

Each pack's expectations.json lists the expected mounted parts, nominal body dimensions in mm and
solder connections per part. Derive these from the assembly and package data independently of the
renderer. Count retaining tabs and hidden joints. Exclude open headers, jumpers, fiducials and test
points. Include a separate flex assembly even if its outline has no pads.

Each pack's probes.json records independent physical checks in board coordinates, in mm from the
outline origin. Use the same coordinates on both faces. Set back to true for rear checks and padId
to the expected pad UUID or null for a blocked point. A wrong pad or a contact at a blocked point
fails even when recording. Reports list missed contacts separately.

Review overlap candidates before accepting a new baseline. The check compares oriented 3D bounds on
each face and projects them over other footprints' pads. Mating connectors can share space within
those bounds. A warning alone cannot establish physical interference.

Bodies counts drawn parts without a known family conflict. Packages counts distinct footprint names
with all expected bodies resolved. Area weights those bodies by their estimated rectangular area.
These measure coverage, not visual accuracy. Joints counts planned solder surfaces, not validated
electrical contacts. The visualOnly count includes simulated deposits on lands such as retaining
tabs and leadless packages. LED material warnings prompt manual review.

Inspect reports/standalone.json and reports/enriched.json inside each pack for individual outcomes.
The files stay local. The table shows extraction time and the largest individual extractor or child
process RSS before serialization. It excludes Node and does not sum concurrent memory use.

A changed baseline fails the command. Review the differences before running
`pnpm run bench:imports --record` and `pnpm run format` to update the tracked snapshots.

## Development trial

Run `pnpm run bench:trial` to replay six unpublished layouts twice through the isolated importer.
Each pack has a pinned source, licence and gzipped layout. Only the decompressed layout reaches it.
The trial checks repeatability, geometry, net and pad identities, probe hits and blocked points.

The worker combines dense or overlapping bores into a milling plan. It allows up to 300 slots and
64,000 points around drilled holes. On the keyboard layout, `checkBores` checks that every drill
center stays open and that probes make no contact there on either face.

If KiCad can't close the outline of a layout, its import fails. To measure it anyway with an
estimated outline, set `ESTIMATE_OUTLINE_SHA256` to the SHA-256 of that unzipped layout for one run.

Read each pack's reports/trial.json alongside its trial.json. A body match requires the annotated
family and both dimensions within 20% of their estimates. Neutral envelopes earn no credit, unless
the importer states their type. The view then draws a plain box with that label. Area weights
matches by the annotated footprint of the body. Visible lead rows are scored separately. The command
fails on new gaps or incorrect contacts. These boards informed the rules, so they are no independent
test of them. Passing the trial establishes neither visual accuracy nor electrical behavior.
