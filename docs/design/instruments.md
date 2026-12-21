# Instruments

Review criteria for [ADR 0001](../adr/0001-realism-means-behavior.md),
[ADR 0002](../adr/0002-native-ngspice-on-the-server.md),
[ADR 0012](../adr/0012-keep-focus-selection-and-active-lead-independent.md),
[ADR 0035](../adr/0035-place-leads-without-snapping.md) and
[ADR 0036](../adr/0036-keep-power-under-explicit-control.md).

## Direction

- **Launch kit.** Start the public short-hunting course with a multimeter, current-limited supply
  and thermal camera. Keep oscilloscope, cooling tools and advanced meters as architecture targets
  only.
- **Multimeter.** Compact buttons cover frequent modes with secondary functions under `More`,
  keeping red socket choice independent of mode. Save `OL` as valid and leave a dash unsavable.
- **Supply and ports.** Group delivered voltage, current and `CV` or `CC` above setpoints and output
  toggle. Supply a compatible cable automatically unless cable resistance affects diagnosis, and
  offer an inline USB meter for supported USB inputs. Edit ports via the port inspector and
  connector quick actions.
- **Thermal and later tools.** Thermal opens as a full-canvas overlay with linked views available,
  starting in manual `Spot` mode with optional `Track hottest` sampling measured pixels only.
  Cooling clicks for a burst and holds to sweep. Future scopes open beside the board with expand,
  movable ground clips, unsaved single-shots replaced on `Run` and separate before-and-after traces
  first.
- **Collapsed minimums.** Keep mode, units, contacts, output state, delivered values, `CV` or `CC`,
  scale mode and stopped state visible in the rack.

## Key rejections

Rotary dials, paired setpoint rows, permanent Connections tabs, routine cable picking and default
overlay comparisons hid state or wasted space.

## Illustrative mock

[bench.html](mockups/bench.html) scripts one steady rail, withholds powered resistance readings,
models one active source and lists future tools as disconnected rows.

## Unproven

Meter ranges, loading, fuse curves, USB-C negotiation, board thermals, cooling airflow, scope
loading and multi-input boards remain unvalidated.
