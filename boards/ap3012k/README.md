# SparkFun Qwiic 5V Boost AP3012K

SparkFun Electronics supplies the
[KiCad layout](https://github.com/sparkfun/SparkFun_Qwiic_5V_Boost_AP3012K/blob/2150213414cbaf2031fed3081900049d023473f1/Hardware/SparkFun_Qwiic_5V_Boost_AP3012K.kicad_pcb)
and [licence](LICENSE). The original layout and adapted two-sided geometry are
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See
[STEP sources](models/sources.json), [credits](pack.json) and the original model headers for
component terms.

The layout assigns an 0805 capacitor model to L1, a 10 µH inductor. The import preserves that
assignment. Package markings are unverified. Solder and finishes are estimates.

`circuit.json` gives each part a model from `models/`. The tests compare the circuit with the
behavior signatures of a boost converter, not with a real board. These points are estimates:

- The rectifier, the LED, the resistance of L1 and some limits of the converter are typical values.
- The circuit is the board as delivered, with nothing plugged in. The signal lines are idle, so each
  level shifter is modelled as its body diode only.
- With L1 open, the 5 V output reads about 2.8 V, because the pull-up resistors still feed it.
- The enable pin reads about 1.4 V on a working board, because the converter loads its 100 kΩ
  pull-up. The datasheet gives that load from 2.7 V up, so this reading extends the curve. The
  converter must start at a lower voltage than that. If its limit were the 1.5 V that the datasheet
  promises, the healthy model would not start.
- With R1 open, the 5 V output holds at about 29.5 V. A real chip may shut down instead, so R1 is
  not ready to be a fault.
- With R4 or R5 open, its signal line reads too high, because a body diode alone does not hold it.
- With the power off, L1 reads 0.5 Ω. With L1 open, the same pads read about 340 kΩ with the red
  lead on the 3.3 V side and about 3.6 MΩ the other way round. The second number runs through the
  junctions of the converter, which are estimates. It moves between about 2 MΩ and 6 MΩ with them.
- With the power off, a reading that runs backward through D2 depends on its estimated leakage. The
  level shifters count only as body diodes there too.

`cases/` holds the repairs of this board. They share one complaint on purpose, so only measurements
tell them apart. Each takes 5 V within 5% as repaired. The complaint and that tolerance are
secondbench's own choice. These readings against ground locate the fault:

| Case      | Fault   | 5 V output | L1 at D2 | Enable pin | Feedback pin |
| --------- | ------- | ---------- | -------- | ---------- | ------------ |
| Healthy   | None    | 5.04 V     | 3.30 V   | 1.39 V     | 1.25 V       |
| `no-5v`   | L1 open | 2.83 V     | 0.02 V   | 1.39 V     | 0.70 V       |
| `no-5v-2` | R2 open | 3.30 V     | 3.30 V   | 1.39 V     | 3.29 V       |
| `no-5v-3` | U5 dead | 3.24 V     | 3.30 V   | 3.30 V     | 0.80 V       |
| `no-5v-4` | R6 open | 3.24 V     | 3.30 V   | 0.00 V     | 0.80 V       |

A dead U5 conducts nothing on any pin. A real dead chip may still load its enable pin and hide that
clue. With R6 open, the enable pin floats on a real board and may read a few tenths of a volt.

The other parts are not ready to be a fault:

- With D2 open, the coil has no path for its energy. On a real board the switch pin can then pass
  its 38 V limit and break U5. The model averages the switching, so it does not show this.
- R1, R4 and R5 have readings that are not trusted, as above.
- With R7 or R8 open, the signal line reads 3.3 V through a body diode that carries almost no
  current. A real meter would load that line and read less.
- With D1 or R3 open, only the light fails. Its healthy voltage rests on an LED model that is a
  complete estimate, so no goal for it can be trusted.
- Without C1, C2, Q1 or Q2, no DC reading changes.
