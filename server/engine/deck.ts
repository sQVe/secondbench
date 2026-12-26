import { groundNode, isSameElement } from '../../src/core/circuit.ts';
import type { Circuit, CircuitElement } from '../../src/core/circuit.ts';

type BuckOutput = Extract<CircuitElement, { _tag: 'buckOutput' }>;

type BoostRegulator = Extract<CircuitElement, { _tag: 'boostRegulator' }>;

type Diode = Extract<CircuitElement, { _tag: 'diode' }>;

type TwoTerminal = Exclude<CircuitElement, BuckOutput | BoostRegulator | Diode>;

const isTwoTerminal = (element: CircuitElement): element is TwoTerminal =>
  element._tag !== 'buckOutput' && element._tag !== 'boostRegulator' && element._tag !== 'diode';

const formatNumber = (value: number): string => value.toExponential();

const nodePrefix = 'n_';

export const nodeName = (node: string): string =>
  node === groundNode ? '0' : `${nodePrefix}${node}`;

// The inverse of nodeName, for names ngspice reports back. A name without the prefix is ngspice's
// own and stays as it is.
export const circuitNodeName = (name: string): string => {
  if (name === '0') {
    return groundNode;
  }

  return name.startsWith(nodePrefix) ? name.slice(nodePrefix.length) : name;
};

// The constants of the buck template are all `estimated`. The lockout width, in volts, sets how
// softly the output turns on around the lockout threshold. It has no hysteresis, so an input that
// sits at the threshold holds a partial output that a real converter would not. The input floor
// only keeps the input draw finite when the input sits at 0 V, where the output is already off. The
// maximum duty cycle is a typical one for a small buck and keeps the output below its input. The
// dropout width sets how softly the setpoint turns from the target to the input-limited value. The
// power direction width sets how softly the input turns from drawing the output power over the
// efficiency to returning sunk power times the efficiency.
const lockoutWidthVolts = 0.1;
const inputFloorVoltsSquared = 0.01;
const maximumDutyCycle = 0.98;
const dropoutWidthVoltsSquared = 0.01;
const powerDirectionWidthWatts = 0.1;
const halfStep = 0.5;

const lockoutWidthText = formatNumber(lockoutWidthVolts);
const inputFloorText = formatNumber(inputFloorVoltsSquared);
const maximumDutyCycleText = formatNumber(maximumDutyCycle);
const dropoutWidthText = formatNumber(dropoutWidthVoltsSquared);
const powerDirectionWidthText = formatNumber(powerDirectionWidthWatts);
const halfStepText = formatNumber(halfStep);

// The output follows a setpoint node through a current-limited transconductance. The setpoint is a
// smooth minimum of the target and the input at the maximum duty cycle. A smooth undervoltage
// lockout on the input scales both the setpoint and the output current, so the buck carries no
// current once its input is a few lockout widths below the threshold; inside that band it passes
// part of its limit. The setpoint is a node rather than a constant in the output expression, so
// Newton solves it together with the output and stays in the limiter's linear range. The input
// draws the output power over the efficiency. When another source drives the output above its
// setpoint, the output sinks current and the input returns that power times the efficiency, so the
// converter never gives back more than it takes. A quiescent resistance also gives the input node a
// DC path when nothing else drives it.
const pushBuckOutputLines = (lines: string[], element: BuckOutput): void => {
  const input = nodeName(element.input);
  const output = nodeName(element.output);
  const ground = nodeName(element.ground);
  const setpoint = nodeName(`${element.name}__setpoint`);
  const power = nodeName(`${element.name}__power`);
  const inputVolts = `v(${input},${ground})`;
  const outputVolts = `v(${output},${ground})`;
  const limit = formatNumber(element.currentLimitAmps);
  const gain = formatNumber(element.regulationSiemens);
  const lockout = formatNumber(element.undervoltageLockoutVolts);
  const enable = `${halfStepText}*(1+tanh((${inputVolts}-${lockout})/${lockoutWidthText}))`;
  const setpointVolts = formatNumber(element.setpointVolts);
  const inputLimit = `${maximumDutyCycleText}*${inputVolts}`;
  const gap = `sqrt((${setpointVolts}-${inputLimit})^2+${dropoutWidthText})`;
  const target = `${halfStepText}*(${setpointVolts}+${inputLimit}-${gap})`;
  const current = `${enable}*${limit}*tanh(${gain}*v(${setpoint},${output})/${limit})`;
  const inputMagnitude = `sqrt(${inputVolts}^2+${inputFloorText})`;
  const drawnPerWatt = 1 / element.efficiency;
  const returnedPerWatt = element.efficiency;
  const average = formatNumber(halfStep * (drawnPerWatt + returnedPerWatt));
  const spread = formatNumber(halfStep * (drawnPerWatt - returnedPerWatt));
  const powerWatts = `v(${power},${ground})`;
  const direction = `tanh(${powerWatts}/${powerDirectionWidthText})`;
  const draw = `${powerWatts}*(${average}+${spread}*${direction})/${inputMagnitude}`;

  lines.push(
    `r_${element.name}__quiescent ${input} ${ground} ${formatNumber(element.quiescentOhms)}`,
    `b_${element.name}__setpoint ${setpoint} ${ground} v={${target}*${enable}}`,
    `b_${element.name}__output ${setpoint} ${output} i={${current}}`,
    `b_${element.name}__power ${power} ${ground} v={${outputVolts}*${current}}`,
    `b_${element.name}__input ${input} ${ground} i={${draw}}`,
  );
};

const thermalVolts = 0.025_85;
const gateWidthVolts = 0.02;
const directionWidthVolts = 0.05;
const voltageFloorSquared = 0.01;
const driveVoltsPerAmp = 100;
const currentGain = 100;
const clampOhms = 1000;
const baseOhms = driveVoltsPerAmp * currentGain - clampOhms;
const junctionAmps = 1e-14;
const enableKneeAmps = 1e-4;
const excessOhms = 1e5;

const gateWidthText = formatNumber(gateWidthVolts);
const directionWidthText = formatNumber(directionWidthVolts);
const voltageFloorText = formatNumber(voltageFloorSquared);
const junctionText = formatNumber(junctionAmps);

// The averaged switch is a transistor, so ngspice's own junction limiting carries Newton through
// the knees at zero current, at saturation and at the current limit. The gate node falls from one
// to zero without supply or without enable. It scales both the drive, which is the feedback error
// times the transconductance, and the limit. A diode clamps the drive at the limit, and its drop
// cancels the drop of the transistor's base. Another diode keeps the drive from falling far below
// ground. Output voltage above the overvoltage limit reaches the
// excess node through a diode and lowers the error, so an output without feedback stops within a
// volt of that limit. It holds there, while a real chip may shut down until it is restarted. The
// output gets the power that the switch node gives up, less the losses, over the higher of the two
// voltages, because a boost cannot step down. A switch node below ground gives no power. The enable
// pin is a junction behind a resistance. The quiescent resistance also draws while the regulator is
// off.
const pushBoostRegulatorLines = (lines: string[], element: BoostRegulator): void => {
  const ground = nodeName(element.ground);
  const supply = nodeName(element.supply);
  const output = nodeName(element.output);
  const internal = (part: string) => nodeName(`${element.name}__${part}`);
  const own = (part: string) => `${element.name}__${part}`;
  const toGround = (node: string) => `v(${node},${ground})`;
  const magnitude = (volts: string) => `sqrt(${volts}^2+${voltageFloorText})`;

  const above = (node: string, volts: number) =>
    `${halfStepText}*(1+tanh((${toGround(nodeName(node))}-${formatNumber(volts)})/${gateWidthText}))`;

  const supplied = above(element.supply, element.undervoltageLockoutVolts);
  const enabled = above(element.enable, element.enableThresholdVolts);
  const gate = toGround(internal('gate'));
  const gain = formatNumber(driveVoltsPerAmp * element.regulationSiemens);
  const reference = formatNumber(element.referenceVolts);
  const excess = toGround(internal('excess'));
  const error = `(${reference}-${toGround(nodeName(element.feedback))}-${excess})`;
  const limitVolts = formatNumber((element.currentLimitAmps * baseOhms) / currentGain);
  const enableAmps = enableKneeAmps * Math.exp(-element.enableOffsetVolts / thermalVolts);
  const switchVolts = toGround(nodeName(element.switchNode));
  const switchSize = magnitude(switchVolts);
  const outputSize = magnitude(toGround(output));
  const gap = `sqrt((${outputSize}-${switchSize})^2+${voltageFloorText})`;
  const higher = `(${halfStepText}*(${outputSize}+${switchSize}+${gap}))`;
  const efficiency = formatNumber(element.efficiency);
  const forward = `${halfStepText}*(1+tanh(${switchVolts}/${directionWidthText}))`;

  lines.push(
    `r_${own('quiescent')} ${supply} ${ground} ${formatNumber(element.quiescentOhms)}`,
    `r_${own('feedback')} ${nodeName(element.feedback)} ${ground} ${formatNumber(element.feedbackOhms)}`,
    `r_${own('leakage')} ${nodeName(element.switchNode)} ${ground} ${formatNumber(element.switchLeakageOhms)}`,
    `r_${own('enable')} ${nodeName(element.enable)} ${internal('enable')} ${formatNumber(element.enableOhms)}`,
    `d_${own('enable')} ${internal('enable')} ${ground} m_${own('enable')}`,
    `.model m_${own('enable')} d(is=${formatNumber(enableAmps)})`,
    `v_${own('overvoltage')} ${internal('overvoltage')} ${internal('excess')} dc ${formatNumber(element.overvoltageVolts - element.referenceVolts)}`,
    `d_${own('overvoltage')} ${output} ${internal('overvoltage')} m_${own('overvoltage')}`,
    `.model m_${own('overvoltage')} d(is=${junctionText})`,
    `r_${own('excess')} ${internal('excess')} ${ground} ${formatNumber(excessOhms)}`,
    `b_${own('gate')} ${internal('gate')} ${ground} v={${supplied}*${enabled}}`,
    `b_${own('drive')} ${internal('drive')} ${ground} v={${gate}*${gain}*${error}}`,
    `r_${own('clamp')} ${internal('drive')} ${internal('clamp')} ${formatNumber(clampOhms)}`,
    `b_${own('limit')} ${internal('limit')} ${ground} v={${gate}*${limitVolts}}`,
    `d_${own('clamp')} ${internal('clamp')} ${internal('limit')} m_${own('clamp')}`,
    `.model m_${own('clamp')} d(is=${junctionText})`,
    `d_${own('floor')} ${ground} ${internal('clamp')} m_${own('clamp')}`,
    `r_${own('base')} ${internal('clamp')} ${internal('base')} ${formatNumber(baseOhms)}`,
    `v_${own('sense')} ${nodeName(element.switchNode)} ${internal('switch')} dc 0`,
    `q_${own('switch')} ${internal('switch')} ${internal('base')} ${ground} m_${own('switch')}`,
    `.model m_${own('switch')} npn(is=${junctionText} bf=${formatNumber(currentGain)} rc=${formatNumber(element.switchOhms)})`,
    `b_${own('power')} ${internal('power')} ${ground} v={${efficiency}*i(v_${own('sense')})*${switchVolts}*${forward}}`,
    `b_${own('output')} ${ground} ${output} i={${toGround(internal('power'))}/${higher}}`,
  );
};

const pushDiodeLines = (lines: string[], element: Diode): void => {
  const saturation = formatNumber(element.saturationAmps);
  const emission = formatNumber(element.emission);
  const series = formatNumber(element.seriesOhms);

  lines.push(
    `d_${element.name} ${nodeName(element.anode)} ${nodeName(element.cathode)} m_${element.name}`,
    `.model m_${element.name} d(is=${saturation} n=${emission} rs=${series})`,
  );
};

const devicePrefixes = {
  resistor: 'r',
  capacitor: 'c',
  inductor: 'l',
  voltageSource: 'v',
} as const satisfies Record<TwoTerminal['_tag'], string>;

const deviceName = (element: TwoTerminal): string =>
  `${devicePrefixes[element._tag]}_${element.name}`;

const valueOf = (element: TwoTerminal): number => {
  if (element._tag === 'resistor') {
    return element.ohms;
  }

  if (element._tag === 'capacitor') {
    return element.farads;
  }

  return element._tag === 'inductor' ? element.henries : element.volts;
};

const twoTerminalLine = (element: TwoTerminal): string => {
  const positive = nodeName(element.positive);
  const negative = nodeName(element.negative);
  const value = formatNumber(valueOf(element));
  const sourceValue = element._tag === 'voltageSource' ? `dc ${value}` : value;

  return `${deviceName(element)} ${positive} ${negative} ${sourceValue}`;
};

export const buildDeck = (circuit: Circuit): string => {
  const lines: string[] = [`secondbench ${circuit.title}`];

  for (const element of circuit.elements) {
    switch (element._tag) {
      case 'buckOutput':
        pushBuckOutputLines(lines, element);

        break;
      case 'boostRegulator':
        pushBoostRegulatorLines(lines, element);

        break;
      case 'diode':
        pushDiodeLines(lines, element);

        break;
      case 'resistor':
      case 'capacitor':
      case 'inductor':
      case 'voltageSource':
        lines.push(twoTerminalLine(element));
    }
  }

  lines.push('.end', '');

  return lines.join('\n');
};

const isSameIdentity = (loaded: TwoTerminal, target: TwoTerminal): boolean =>
  loaded._tag === target._tag && loaded.name === target.name;

const isSameTopology = (loaded: TwoTerminal, target: TwoTerminal): boolean =>
  isSameIdentity(loaded, target) &&
  loaded.positive === target.positive &&
  loaded.negative === target.negative;

// Returns an alter command, an empty string when unchanged, or undefined when a new deck is needed.
const elementAlter = (loaded: CircuitElement, target: CircuitElement): string | undefined => {
  if (loaded === target) {
    return '';
  }

  if (!isTwoTerminal(loaded) || !isTwoTerminal(target)) {
    return isSameElement(loaded, target) ? '' : undefined;
  }

  if (!isSameTopology(loaded, target)) {
    return undefined;
  }

  const value = valueOf(target);

  return valueOf(loaded) === value ? '' : `alter ${deviceName(target)} = ${formatNumber(value)}`;
};

// The alters that turn the loaded deck into the target circuit, or undefined when the target needs
// a new deck. Each alter starts from the deck's own values, never from an earlier alter.
export const alterCommands = (loaded: Circuit, target: Circuit): readonly string[] | undefined => {
  if (loaded === target) {
    return [];
  }

  const loadedElements = loaded.elements;
  const targetElements = target.elements;

  if (loadedElements.length !== targetElements.length) {
    return undefined;
  }

  const commands: string[] = [];

  for (let index = 0; index < targetElements.length; index += 1) {
    const loadedElement = loadedElements[index];
    const targetElement = targetElements[index];

    if (loadedElement === undefined || targetElement === undefined) {
      return undefined;
    }

    const alter = elementAlter(loadedElement, targetElement);

    if (alter === undefined) {
      return undefined;
    }

    if (alter !== '') {
      commands.push(alter);
    }
  }

  return commands;
};
