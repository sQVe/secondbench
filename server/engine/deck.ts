import { groundNode } from '../../src/core/circuit.ts';
import type { Circuit, CircuitElement } from '../../src/core/circuit.ts';

type BuckOutput = Extract<CircuitElement, { _tag: 'buckOutput' }>;

type TwoTerminal = Exclude<CircuitElement, BuckOutput>;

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
    if (element._tag === 'buckOutput') {
      pushBuckOutputLines(lines, element);
    } else {
      lines.push(twoTerminalLine(element));
    }
  }

  lines.push('.end', '');

  return lines.join('\n');
};

const hasSameBuckPins = (loaded: BuckOutput, target: BuckOutput): boolean =>
  loaded.input === target.input &&
  loaded.output === target.output &&
  loaded.ground === target.ground;

const hasSameBuckLimits = (loaded: BuckOutput, target: BuckOutput): boolean =>
  loaded.setpointVolts === target.setpointVolts &&
  loaded.currentLimitAmps === target.currentLimitAmps &&
  loaded.regulationSiemens === target.regulationSiemens;

const hasSameBuckSupply = (loaded: BuckOutput, target: BuckOutput): boolean =>
  loaded.undervoltageLockoutVolts === target.undervoltageLockoutVolts &&
  loaded.efficiency === target.efficiency &&
  loaded.quiescentOhms === target.quiescentOhms;

const isSameBuckOutput = (loaded: BuckOutput, target: BuckOutput): boolean => {
  if (loaded === target) {
    return true;
  }

  if (loaded.name !== target.name) {
    return false;
  }

  return (
    hasSameBuckPins(loaded, target) &&
    hasSameBuckLimits(loaded, target) &&
    hasSameBuckSupply(loaded, target)
  );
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

  if (loaded._tag === 'buckOutput' || target._tag === 'buckOutput') {
    const sameBuck =
      loaded._tag === 'buckOutput' &&
      target._tag === 'buckOutput' &&
      isSameBuckOutput(loaded, target);

    return sameBuck ? '' : undefined;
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
