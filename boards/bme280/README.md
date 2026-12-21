# BME280 breakout v1.0

[Source at c3fd79a](https://github.com/Maniek19-ENG/sensor-pcb/tree/c3fd79a034655a14c78d4c91315b15bc15acead0)
by Mariusz Swistak, © 2026. The original hardware/sensor-breakout.kicad_pcb and the derived
front.json carry the [MIT notice](LICENSE).

The owner can regenerate the front with `sh boards/bme280/import.sh > boards/bme280/front.json` and
`pnpm format`. Use Python 3 and bubblewrap. The offline extractor accepts only the reviewed licence
and file hashes. This revision has one rectangular outline and unrotated front footprints. Reading
those records directly preserves pad timestamps and drills that a flat image would lose.

## Trust

- Coordinates are millimetres from the upper left of Edge.Cuts, increasing right and down. Pad
  centres add footprint and local offsets. Corner radii use KiCad’s shorter-side ratio. Tracks,
  vias, silk, pad nets and part values come from the layout. R1 and 3V3 crowd each other.
- Estimated visuals include the green mask, metal finishes, lettering, tented vias and bodies based
  on nominal package dimensions. J1 is shown unpopulated. Body coverage blocks probes.
- Only the front is drawn. Unfilled zones are omitted. No measurements, connectivity checks,
  simulation model or validated diagnostic behaviour accompany this pack.
