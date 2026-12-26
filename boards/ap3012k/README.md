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

`cases/` holds the repairs of this board. `no-5v.json` names L1 as the fault, and it takes 5 V
within 5% as repaired. Both the complaint and that tolerance are secondbench's own choice.
