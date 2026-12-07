import { groundNode } from '../../src/core/circuit.ts';
import type { Circuit, CircuitElement } from '../../src/core/circuit.ts';

export const formatNumber = (value: number): string => value.toExponential();

const nodeName = (node: string): string => (node === groundNode ? '0' : `n_${node}`);

export const nodeVoltageVector = (node: string): string => `v(${nodeName(node)})`;

export const resistorDevice = (name: string): string => `r_${name}`;

const buckOutputLines = (
  element: Extract<CircuitElement, { _tag: 'buckOutput' }>,
): readonly string[] => {
  const setpointNode = nodeName(`${element.name}__setpoint`);
  const output = nodeName(element.output);
  const limit = formatNumber(element.currentLimitAmps);
  const gain = formatNumber(element.regulationSiemens);
  const current = `${limit}*tanh(${gain}*v(${setpointNode},${output})/${limit})`;

  return [
    `v_${element.name}__setpoint ${setpointNode} 0 dc ${formatNumber(element.setpointVolts)}`,
    `b_${element.name}__limit ${setpointNode} ${output} i={${current}}`,
  ];
};

const twoTerminalLine = (element: Exclude<CircuitElement, { _tag: 'buckOutput' }>): string => {
  const nodes = `${nodeName(element.positive)} ${nodeName(element.negative)}`;

  if (element._tag === 'resistor') {
    return `${resistorDevice(element.name)} ${nodes} ${formatNumber(element.ohms)}`;
  }

  if (element._tag === 'capacitor') {
    return `c_${element.name} ${nodes} ${formatNumber(element.farads)}`;
  }

  if (element._tag === 'inductor') {
    return `l_${element.name} ${nodes} ${formatNumber(element.henries)}`;
  }

  return `v_${element.name} ${nodes} dc ${formatNumber(element.volts)}`;
};

const elementLines = (element: CircuitElement): readonly string[] =>
  element._tag === 'buckOutput' ? buckOutputLines(element) : [twoTerminalLine(element)];

export const buildDeck = (circuit: Circuit): string => {
  const lines = [
    `secondbench ${circuit.title}`,
    ...circuit.elements.flatMap(elementLines),
    '.end',
    '',
  ];

  return lines.join('\n');
};
