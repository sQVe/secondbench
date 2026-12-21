# SparkFun GM-702B · SEN-32070 v10

[Original KiCad layout](https://github.com/sparkfun/SparkFun_Qwiic_Gas_Sensors_GM-X02B/blob/8d49430765976da9cc5eb9c46d274ee6195aa951/Hardware/GM-702B/SparkFun_Qwiic_Gas_Sensor_GM-702B.kicad_pcb)
by SparkFun Electronics, saved unchanged as board.kicad_pcb. The layout and adapted board data
(front.json, examples.json and markings.json) are
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See [SparkFun’s notice](LICENSE).
The
[product photos](https://www.sparkfun.com/sparkfun-carbon-monoxide-gas-sensor-gm-702b-qwiic.html)
serve as visual references only.

## Trust

KiCad supplies the front copper including saved zone fills, silkscreen clipped to mask openings,
drills, pad UUIDs, nets and positions in millimetres from the upper left. The board has a
rectangular outline and right-angle rotations. The six header holes are open.

[SparkFun’s front photo](https://www.sparkfun.com/media/catalog/product/3/2/32070-Carbon-Monoxide-Gas-Sensor-GM702B-Front.jpg)
supplies visible package markings. Codes can vary between production runs. The lettering, body
sizes, connector offsets, colours, lead shapes, solder and shadows are estimated. Probes can touch
exposed chip leads and passive terminations. Insulating bodies block access. No electrical model or
measurements are included.

## Reproduce

Only regeneration needs bubblewrap and KiCad 10 with its pcbnew Python bindings (tested on 10.0.9).
Run `sh boards/gm702b/import.sh > boards/gm702b/front.json` then `pnpm format`. Run
`python3 -I boards/gm702b/check.py` to compare geometry and verify refusal of changed inputs.
