# Import both board faces

Only the owner imports reviewed boards. Keep each source, notice, revision link and trust notes in
its own pack. The offline importer uses bubblewrap, NumPy and KiCad 10's CLI and Python bindings
(tested on 10.0.9). The web app needs none of these.

1. Save the original layout as board.kicad_pcb and the notice as LICENSE. Review the terms and
   register the exact notice digest in [the importer](tools/import.py).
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
sh boards/tools/import.sh "$pack" > "$pack/board.tmp" && mv "$pack/board.tmp" "$pack/board.json"
pnpm format
python3 -I boards/tools/check.py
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

The importer looks up the uncompressed STEP digest in the
[component library](tools/components.json). Review each revision once. Keep licensed files, sources
and credits in the pack. The library stores only recognition rules. A renamed file retains its
profile. A changed file loses its reviewed finish rules.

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

Run `pnpm run bench:trial` to replay six unpublished layouts twice through the private preview
worker. Each pack has a pinned source, licence and gzipped layout. Only the decompressed layout
reaches the worker. The trial checks repeatability, geometry, net and pad identities, probe hits and
blocked points.

The worker combines dense or overlapping bores into a milling plan. It allows up to 300 slots and
64,000 points around drilled holes. On the keyboard layout, `checkBores` checks that every drill
center stays open and that probes make no contact there on either face.

Read each pack's reports/trial.json alongside its trial.json. A body match requires the annotated
family and both dimensions within 20% of their estimates. Neutral envelopes earn no credit, unless
the importer states their type. The view then draws a plain box with that label. Area weights
matches by the annotated footprint of the body. Visible lead rows are scored separately. The command
fails on new gaps or incorrect contacts. These boards informed the rules and are retired from blind
evaluation. Passing the trial establishes neither visual accuracy nor electrical behavior.

## Choosing the boards of a blind trial

`boards/tools/curate.py` chooses 30 public boards by a rule that is fixed, with the importer, before
anybody searches. Its header lists the steps. Every step writes a record that names the digest of
the one before it. Every step also checks all earlier records and its own tools against the plan,
and stops on a difference.

A practice round was held before this trial, to find faults in the importer. It drew 42 public
boards. The importer was changed after seeing them, so all 42 are shut out, with their owners and
relatives. The plan fixes their number and digests before the draw. Their list and layouts are not
in this repository. The plan and the ranked list of the draw name them too, so those two files stay
private. Only their digests are public.

1. **Plan.** Save the time of the draw, the digests of the tools, and every repository and owner
   that may not return: the boards of the earlier trial and of the practice round, every repository
   that a tracked file names, and the origins of their forks. Names in test files are invented and
   do not count. The plan also holds the number of old boards, and the digest of each file and old
   layout this was read from.
2. **Publish** two digests before the draw exists: of the plan, and of the saved search. `search`
   prints both texts to post. A plan is void only if no search digest was posted before its round.
   Only then may a new plan follow, with the reason published. Otherwise somebody could make several
   plans and keep the one with the best draw. Choose a time at least a day ahead, because the search
   takes about an hour.
3. **Search.** Ask GitHub for `kicad <term>` in name, description, topics and readme of public
   repositories, without forks, with 5 stars or more. There are 53 terms in 15 subject groups. Each
   query covers one year of creation dates. A year with over 1,000 results is split again, because
   GitHub shows no more. The saved answers are the frame, because a later search will differ.
4. **Draw** the order by a random number that nobody knows yet: the first round of
   [drand](https://drand.love) after the planned time. Two separate operators must give the same
   value, and it must be the hash of its signature. The signature itself is not checked. Rank by
   SHA-256 of the value and the lowercase `owner/repository`.
5. **Pin** each repository at its last commit before the round, and record the commit, path, blob ID
   and licence before any layout is read.
6. **Filter** by script. A repository stays in line if it has:
   - a layout of 20 kB to 32 MiB that is not a backup, panel, template or tutorial. If there are
     several, the lowest SHA-256 of the value, `owner/repository`, `/` and path wins
   - a schematic and a file named as a parts list, such as `bom.csv`, `cpl.csv` or `ibom.html`. No
     other layout may lie closer to them in the folder tree
   - licence files at or above the layout, all on this list: MIT, BSD, Apache, GPL, CERN-OHL,
     Solderpad, TAPR, CC0, CC BY and CC BY-SA. A file that holds the LGPL or AGPL fails, also beside
     the GPL. Non-commercial and no-derivatives terms fail
7. **Mix** two ages (repository made up to 2020, or later) and three layout sizes (under 1 MB, 1 to
   5 MB, over 5 MB), with 5 boards in each of the 6 cells. The first in line wins. Take one board
   per owner and at most 4 per subject group. If several groups found a board, the draw picks one.
   If a cell runs dry, the next smaller size of the same age fills its places.
8. **Read** the readme and licence of each board that would get in. Only three reasons reject it: no
   real electronic board, unclear rights or a copy of a commercial layout, and "never built" stated
   by its maker. The verdicts are saved before the first layout is read. After that, only new ones
   may be added.
9. **Leave out relatives.** A relative has 30% or more of its footprints with the same package at
   the same relative place as an earlier, practice or chosen board, at any shift or quarter turn.
   One shared footprint is not enough.
10. **Freeze** the choice in slots `second-01` to `second-30`, in the order of the draw, with the
    reason for every repository that is not in it. After that a board leaves for one reason only:
    more than 5% of its parts are unsettled. The next in line that fits takes the empty slot, and no
    other board moves. A withdrawn board never returns.

A repository, layout or licence that vanishes before it is read gets the reason "gone", and the next
in line follows. `gone.json` is only a note of that. Before each freeze, the script asks GitHub
again for every new entry, and stops if the files are still there.

Only the script reads candidate layouts, for the relative check, after step 6 and in the inventory's
sandbox. A layout leaves the line as "unreadable" if the inventory refuses its content, or if it
holds a position that is not finite or over a kilometre away. It leaves as "too heavy to read" if it
needs over 30 seconds of processor time or 2 GiB of memory, twice, with no other layout being read.
Any other fault stops the step.

The result speaks for boards whose makers publish a parts list. The 30% rule can also hit an
unrelated board by chance, if it is small or very regular, such as a keyboard. The next in line then
takes its place.

## Blind evaluation

`pnpm run bench:blind` measures the frozen importer on layouts nobody has tuned it for. This is the
second trial. [`blind_inputs.py`](tools/blind_inputs.py) holds the names of its slots, `second-01`
to `second-30`, and of the first trial's, which are spent. Everything for a slot stays in its
ignored `reports/phase5b/` folder. The first trial can only be scored at its own Git tag.

| File                 | Content                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `board.kicad_pcb.gz` | The original layout, gzipped                                                                                                                                       |
| `LICENSE`            | The upstream notice                                                                                                                                                |
| `source.json`        | `id` (the slot), `title`, `project`, `revision`, `url`, `license`, `credit`, `licenseUrl` and `sha256` of the unzipped layout. The HTTPS `url` contains `revision` |
| `population.json`    | Who annotated it, from which sources, and what isn't fitted                                                                                                        |
| `expectations.json`  | One group per kind of fitted part                                                                                                                                  |
| `probes.json`        | Points in the layout's own coordinates, in mm                                                                                                                      |

Annotate before anyone sees an import. List every footprint once, as fitted, `excluded` or
`optional`. `inventory` prints their names.

- Each `basis` names a source for `fit`, `kind`, `side`, `size` and `leads`. A size needs a
  datasheet, standard, maker's 3D model or photo, with the page or figure and the exact part. A size
  or lead count never comes from the layout, because the importer reads that too.
- `estimatedSizeMm` and `leadRows` accept null when no source settles them. `unsettled` then gives
  the reason and `atMost`, the largest value it could have. A board with more than 5% unsettled
  parts is replaced.
- `sideNotInFile` gives the reason when a source shows a part on the side that the layout doesn't
  name.
- `leadRows: []` claims that no leads show. The families are closed. Only a module may show more
  leads than it has joints, on up to four edges.
- `reasons` maps each excluded or optional name to a basis, a colon and a reason. `linked` ties an
  optional footprint to the fitted one that shares its body.
- `probes.json` needs 8 different positions, with accessible and blocked points on both faces.
  `part` names the part that decides the answer. Drop a point if the side of that part isn't in the
  file. `noAccess` gives the reason when a face has no accessible point.
- `centers` lists as `owners` every pad that may answer at a pad center that other copper may reach.
  `[]` means blocked.

1. `validate` checks the slots without importing. It also lists what only a person can judge.
2. `seal` needs every slot to be complete, the first trial's layouts to compare with, and the tag
   `second-trial-frozen` on the frozen commit. It prints a record of the inputs, code, tools and
   installed packages, one digest and a start notice. It also lists what the reference withholds on
   each board: optional parts, dropped points, and unsettled claims with their `atMost`. Publish the
   notice before the first run. A later start under the same trial then can't pass for the first.
3. `first --seal DIGEST` records each slot's import, geometry checks and six browser views. Run it
   again after a stop. It continues under the same seal and never repeats an import. An import that
   stopped or gave no answer counts as a failed board, and the command exits with 3 each time. At
   the end it prints a notice with the evidence digest. Publish that too.
4. `score --seal DIGEST` checks the evidence against the seal. It exits with 0 for a pass, 1 for a
   failure, 2 for unverified and 3 for a fault in the harness. Compare its `evidence` with the
   published digest, because nothing else reveals a later edit to `checks.json`.
5. If a script that makes checks or views breaks during the first run, fix it and run
   `repair --seal DIGEST --evidence DIGEST` with the evidence digest you published, then score
   again. It fills in only the checks and views that the first run lacks. Everything recorded stays,
   also a blank picture or a failed check, because those are results. There is one repair. It can be
   finished after a stop, but not repeated. It first prints a start notice and stops. Publish that,
   then add `--published` to measure. Publish the end notice too. It may change only `views.ts`,
   `viewPage.ts`, `measure.ts`, `audit.ts`, `blind_checks.py` and `baseline.py`. The score then has
   the status `repaired` and lists the first evidence digest, the faults, what was filled in and
   each changed file. If any other tool is at fault, the seal can't verify a result.
6. After a fix, `replay LABEL` and `score --seal DIGEST --run LABEL` measure the same slots again. A
   replay isn't blind and never changes the first run.

Set `CHROME` to the Chrome executable that lies beside its resource files. Set `BLIND_PACKAGES` to a
`sha256sum` list of the Arch package archives that KiCad was installed from. `seal` checks every
file they installed under `/usr`. Keep copies of those archives outside pacman's cache, which a
cleanup can empty, and name the copies in the list.

Never delete anything under `runs/`. `first` would measure results again that were deleted before
its end notice was published, and nothing would show it.

Seal and run in a separate checkout at the tag, without installs or system updates in between,
because either one changes the seal. At the freeze, save the output of
`python3 boards/tools/blind.py tools`. Before the seal, compare the machine with it by
`tools --compare FILE`, which exits with 1 and names what changed.

A pad without layers, or a Latin-1 character in a designator or pad number, makes a board fail as
different from its layout.

A slot succeeds when two imports match, every pad, net and drill agrees with the separate inventory
and all six views draw. These gates must all pass:

- **Previews:** 29 of 30 slots succeed.
- **Parts:** 90% of bodies and 90% of body area match in kind, size and side.
- **Lead arrangements:** 90% of parts match with exactly the expected visible rows. `[]` is an
  expectation too, so leads drawn on a leadless part are wrong, and so is a missing body.
- **Visible lead arrangements:** the same, counting only parts that show leads, so that easy
  leadless parts can't hide failures.
- **Individual leads:** 90% of the single visible leads.
- **Contacts:** none wrong or missed and no drill blocked. Where several pads may answer and the
  product names none, `withheldCenters` reports it instead.
- **Isolation:** both tenant checks pass.

Every family or group must reach the three lead gates. A family is judged alone if it has at least
20 parts on 3 boards. Smaller ones share a fixed group, and groups under 20 parts form one last
group. For the two gates on visible leads, only parts with visible leads count towards the 20. The
score prints every family and names each pooled one below 90%.

A failed import counts all its parts as missed. Its probe points were never measured, so they aren't
contact errors. The score lists their number as `notProbed`. It also lists each import that stopped,
gave no answer or gave two answers. If such a board still has a projection, check or picture, its
evidence was altered and the contacts gate can't pass. An unsettled size leaves only the area count,
and unsettled leads leave only the lead counts. A side that isn't in the file isn't compared, but
the part's other claims still count. Limits apply in name order, and claims past them count as
misses:

| Claims                        | Limit                              |
| ----------------------------- | ---------------------------------- |
| Unsettled sizes and leads     | 2% of all parts, 10% of any family |
| Sides that aren't in the file | 2% of all parts                    |

A part with an unsettled size can't match as a body. The score lists every such claim. It also
prints `withheld`, `besideTheGates`, `stricter`, the same numbers with all such claims counted as
wrong, and `withSocketPins`, the lead counts if the pins inside upward sockets were visible. None of
these decides a gate. Scoring rejects evidence once the harness or any file that decides a score has
changed.

If KiCad can't close the outline of a layout, its slot fails. To measure it anyway with an estimated
outline, set `ESTIMATE_OUTLINE_SHA256` to the SHA-256 of that unzipped layout for one replay. The
recorded projection says so. A first run ignores it.

`seal` rejects a layout, repository or project name that repeats or belongs to an earlier board. It
also rejects a layout if at least 30% of its footprints lie in the same relative places as on
another. A person must still check for renamed or edited copies, the licence and every annotation.
The sessions check uses a stand-in importer, and the worker check uses separate processes. The
results don't establish visual accuracy or electrical behavior.

## Test the private preview with corrections

This test asks whether a user who corrects a few footprints gets a good board
([ADR 0044](../docs/adr/0044-ask-about-parts.md)). It uses ten boards that no trial or practice
round has used. The code, this rule and the scorer are committed before the boards are chosen.

1. Take the boards in the drawn order of the second trial. Use the first ten that pass
   [its filters](#choosing-the-boards-of-a-blind-trial). Leave out every earlier board, its owner
   and its relatives. Take one board per owner and at most two per subject group. There are no cells
   for age and size, because ten boards are too few to fill them.
2. Annotate the boards as for a blind evaluation, before anyone sees an import. Replace a board only
   if more than 5% of its parts are unsettled.
3. Publish the digest of the references and the name of the commit.
4. Run `python3 boards/tools/assisted.py PACK...` once and publish the result.

The answers come from the reference, so they stand for a user who measures every part right. The
user goes through the questions in the page's order and stops after correcting three footprints. One
answer covers every part with that footprint, so it is the one that is right for most of them. If
KiCad can't close the outline, the user accepts the estimate.

A board passes if 90% of its bodies and 90% of its body area match in kind, size and side. The test
passes if seven of the ten boards do. A board that doesn't import fails. A `fault` means that the
script broke. Publish it, repair the script without changing the rule, and run again. The result
also states what each board reaches without corrections, its leads, its wrong and missed contacts
and how many questions the user saw.

`ticked` gives the same scores after the user also ticks each bare row of holes that mostly holds
headers. `answered` gives them after the user corrects every wrong footprint, and `answers` says how
many that takes. Neither decides whether a board passes.

A part whose size the reference does not know counts as wrong, whatever the app draws. One large
part like that can fail a board. So `sized` in each score leaves those parts out, and `unknown` says
how many they are. It doesn't decide whether a board passes. Publish it only beside the score with
every part.

The kind `other` counts as right only if the user gave it and the size matches. As an estimate it
names nothing, so it stays wrong.
