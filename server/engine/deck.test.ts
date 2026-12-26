import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { maximumNameLength, parseCircuit } from '../../src/core/circuit.ts';
import type { CircuitElement } from '../../src/core/circuit.ts';
import { alterCommands, buildDeck } from './deck.ts';

const elements: readonly CircuitElement[] = [
  { _tag: 'voltageSource', name: 'supply', positive: 'input', negative: 'ground', volts: 12 },
  {
    _tag: 'buckOutput',
    name: 'buck',
    input: 'input',
    ground: 'power_ground',
    output: 'switch_node',
    setpointVolts: 3.3,
    currentLimitAmps: 3,
    regulationSiemens: 100,
    undervoltageLockoutVolts: 4,
    efficiency: 0.9,
    quiescentOhms: 100e3,
  },
  { _tag: 'inductor', name: 'coil', positive: 'switch_node', negative: 'rail', henries: 2.2e-6 },
  { _tag: 'capacitor', name: 'bulk', positive: 'rail', negative: 'ground', farads: 22e-6 },
  { _tag: 'resistor', name: 'load', positive: 'rail', negative: 'ground', ohms: 0.05 },
  {
    _tag: 'diode',
    name: 'rectifier',
    anode: 'boost_switch',
    cathode: 'boosted',
    saturationAmps: 2e-6,
    emission: 1.05,
    seriesOhms: 0.2,
  },
  {
    _tag: 'boostRegulator',
    name: 'boost',
    supply: 'rail',
    switchNode: 'boost_switch',
    output: 'boosted',
    feedback: 'divider',
    enable: 'enable',
    ground: 'power_ground',
    referenceVolts: 1.25,
    currentLimitAmps: 0.75,
    regulationSiemens: 10,
    switchOhms: 1.1,
    undervoltageLockoutVolts: 2.1,
    overvoltageVolts: 29,
    enableThresholdVolts: 1,
    enableOffsetVolts: 0.65,
    enableOhms: 40e3,
    feedbackOhms: 28e6,
    switchLeakageOhms: 500e6,
    efficiency: 0.8,
    quiescentOhms: 1200,
  },
];

const circuitOf = (items: readonly unknown[]) =>
  parseCircuit({ title: 'every_element', elements: items });

const changed = (name: string, fields: Record<string, unknown>) =>
  elements.map((item) => (item.name === name ? { ...item, ...fields } : item));

it.effect('buildDeck prefixes every name, maps ground to node 0 and formats each number', () =>
  Effect.gen(function* () {
    const everyElement = yield* circuitOf(elements);

    const lines = buildDeck(everyElement).split('\n');
    const enable = '5e-1*(1+tanh((v(n_input,n_power_ground)-4e+0)/1e-1))';
    const inputLimit = '9.8e-1*v(n_input,n_power_ground)';
    const target = `5e-1*(3.3e+0+${inputLimit}-sqrt((3.3e+0-${inputLimit})^2+1e-2))`;
    const current = `${enable}*3e+0*tanh(1e+2*v(n_buck__setpoint,n_switch_node)/3e+0)`;
    const power = 'v(n_buck__power,n_power_ground)';
    const average = (0.5 * (1 / 0.9 + 0.9)).toExponential();
    const spread = (0.5 * (1 / 0.9 - 0.9)).toExponential();

    const supplied = '5e-1*(1+tanh((v(n_rail,n_power_ground)-2.1e+0)/2e-2))';
    const enabled = '5e-1*(1+tanh((v(n_enable,n_power_ground)-1e+0)/2e-2))';
    const gate = 'v(n_boost__gate,n_power_ground)';
    const forward = '5e-1*(1+tanh(v(n_boost_switch,n_power_ground)/5e-2))';
    const enableAmps = (1e-4 * Math.exp(-0.65 / 0.025_85)).toExponential();
    const switchSize = 'sqrt(v(n_boost_switch,n_power_ground)^2+1e-2)';
    const boostedSize = 'sqrt(v(n_boosted,n_power_ground)^2+1e-2)';
    const gap = `sqrt((${boostedSize}-${switchSize})^2+1e-2)`;
    const higher = `(5e-1*(${boostedSize}+${switchSize}+${gap}))`;

    expect(lines).toEqual([
      'secondbench every_element',
      'v_supply n_input 0 dc 1.2e+1',
      'r_buck__quiescent n_input n_power_ground 1e+5',
      `b_buck__setpoint n_buck__setpoint n_power_ground v={${target}*${enable}}`,
      `b_buck__output n_buck__setpoint n_switch_node i={${current}}`,
      `b_buck__power n_buck__power n_power_ground v={v(n_switch_node,n_power_ground)*${current}}`,
      `b_buck__input n_input n_power_ground i={${power}*(${average}+${spread}*tanh(${power}/1e-1))/sqrt(v(n_input,n_power_ground)^2+1e-2)}`,
      'l_coil n_switch_node n_rail 2.2e-6',
      'c_bulk n_rail 0 2.2e-5',
      'r_load n_rail 0 5e-2',
      'd_rectifier n_boost_switch n_boosted m_rectifier',
      '.model m_rectifier d(is=2e-6 n=1.05e+0 rs=2e-1)',
      'r_boost__quiescent n_rail n_power_ground 1.2e+3',
      'r_boost__feedback n_divider n_power_ground 2.8e+7',
      'r_boost__leakage n_boost_switch n_power_ground 5e+8',
      'r_boost__enable n_enable n_boost__enable 4e+4',
      'd_boost__enable n_boost__enable n_power_ground m_boost__enable',
      `.model m_boost__enable d(is=${enableAmps})`,
      'v_boost__overvoltage n_boost__overvoltage n_boost__excess dc 2.775e+1',
      'd_boost__overvoltage n_boosted n_boost__overvoltage m_boost__overvoltage',
      '.model m_boost__overvoltage d(is=1e-14)',
      'r_boost__excess n_boost__excess n_power_ground 1e+5',
      `b_boost__gate n_boost__gate n_power_ground v={${supplied}*${enabled}}`,
      `b_boost__drive n_boost__drive n_power_ground v={${gate}*1e+3*(1.25e+0-v(n_divider,n_power_ground)-v(n_boost__excess,n_power_ground))}`,
      'r_boost__clamp n_boost__drive n_boost__clamp 1e+3',
      `b_boost__limit n_boost__limit n_power_ground v={${gate}*6.75e+1}`,
      'd_boost__clamp n_boost__clamp n_boost__limit m_boost__clamp',
      '.model m_boost__clamp d(is=1e-14)',
      'd_boost__floor n_power_ground n_boost__clamp m_boost__clamp',
      'r_boost__base n_boost__clamp n_boost__base 9e+3',
      'v_boost__sense n_boost_switch n_boost__switch dc 0',
      'q_boost__switch n_boost__switch n_boost__base n_power_ground m_boost__switch',
      '.model m_boost__switch npn(is=1e-14 bf=1e+2 rc=1.1e+0)',
      `b_boost__power n_boost__power n_power_ground v={8e-1*i(v_boost__sense)*v(n_boost_switch,n_power_ground)*${forward}}`,
      `b_boost__output n_power_ground n_boosted i={v(n_boost__power,n_power_ground)/${higher}}`,
      '.end',
      '',
    ]);
  }),
);

const commandBufferBytes = 1024;

const longest = (letter: string) => letter.repeat(maximumNameLength);

const longestNamed = (letter: string, text: string) =>
  `${text}${longest(letter).slice(text.length)}`;

const withLongestNames = (item: CircuitElement): CircuitElement => {
  const name = longestNamed('z', item.name);

  if (item._tag === 'buckOutput') {
    return { ...item, name, input: longest('i'), output: longest('o'), ground: longest('g') };
  }

  return item._tag === 'boostRegulator'
    ? {
        ...item,
        name,
        supply: longest('s'),
        switchNode: longest('w'),
        output: longest('o'),
        feedback: longest('f'),
        enable: longest('e'),
        ground: longest('g'),
      }
    : { ...item, name };
};

const withNewValue = (item: CircuitElement): CircuitElement =>
  item._tag === 'resistor' ? { ...item, ohms: 1.234_567e-3 } : item;

it.effect('builds behavioral expressions without min, max, abs or if', () =>
  Effect.gen(function* () {
    const everyElement = yield* circuitOf(elements);

    const expressions = buildDeck(everyElement).match(/\{[^}]*\}/g) ?? [];
    const banned = expressions.filter((expression) => /\b(?:min|max|abs|if)\(/.test(expression));

    expect(expressions.length).toBeGreaterThan(0);
    expect(banned).toEqual([]);
  }),
);

// The test ratchet reads the name from the declaration line.
// oxfmt-ignore
it.effect('keeps every deck line and alter command inside the ngspice command buffer at the longest names', () =>
  Effect.gen(function* () {
    const renamed = elements.map(withLongestNames);
    const loaded = yield* circuitOf(renamed);
    const target = yield* circuitOf(renamed.map(withNewValue));
    const alters = alterCommands(loaded, target) ?? [];
    const lines = [...buildDeck(loaded).split('\n'), ...alters];
    const longestCommand = Math.max(...lines.map((line) => `command ${line}`.length));

    expect(alters.length).toBeGreaterThan(0);
    expect(longestCommand).toBeLessThan(commandBufferBytes);
  }),
);

describe('alterCommands', () => {
  it.effect('alters nothing for the loaded circuit', () =>
    Effect.gen(function* () {
      const everyElement = yield* circuitOf(elements);

      expect(alterCommands(everyElement, everyElement)).toEqual([]);
    }),
  );

  it.effect('alters each changed value of a source, resistor, capacitor and inductor', () =>
    Effect.gen(function* () {
      const everyElement = yield* circuitOf(elements);

      const target = yield* circuitOf(
        elements.map((item) => {
          switch (item.name) {
            case 'supply': {
              return { ...item, volts: 0 };
            }

            case 'load': {
              return { ...item, ohms: 3.3 };
            }

            case 'bulk': {
              return { ...item, farads: 1e-6 };
            }

            case 'coil': {
              return { ...item, henries: 4.7e-6 };
            }

            default: {
              return item;
            }
          }
        }),
      );

      expect(alterCommands(everyElement, target)).toEqual([
        'alter v_supply = 0e+0',
        'alter l_coil = 4.7e-6',
        'alter c_bulk = 1e-6',
        'alter r_load = 3.3e+0',
      ]);
    }),
  );

  it.effect.each([
    ['a removed element', elements.filter((item) => item.name !== 'supply')],
    ['an added element', [...elements, { ...elements[4], name: 'extra' }]],
    ['a moved terminal', changed('load', { positive: 'switch_node' })],
    ['a renamed element', changed('load', { name: 'other_load' })],
    ['a changed buck value', changed('buck', { setpointVolts: 5 })],
    ['a changed boost value', changed('boost', { currentLimitAmps: 1 })],
    ['a changed diode value', changed('rectifier', { emission: 1.2 })],
    ['a reordered element list', elements.toReversed()],
  ] as const)('asks for a new deck for %s', ([, targetElements]) =>
    Effect.gen(function* () {
      const everyElement = yield* circuitOf(elements);
      const target = yield* circuitOf(targetElements);

      expect(alterCommands(everyElement, target)).toBeUndefined();
    }),
  );
});
