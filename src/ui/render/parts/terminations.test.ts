import { expect, it } from '@effect/vitest';

import board from '../../../../boards/gm702b/board.json';
import { probed } from '../fixtures/probed.ts';
import { estimatedJoints, pick } from '../geometry.ts';
import { deposits } from '../solder/deposits.ts';
import { packageBody } from './packages.ts';

type Ring = { x: number; y: number }[];

type Sample = readonly [name: string, length: number, breadth: number];

const ring = (x: number, y: number, width: number, height: number): Ring => [
  { x: x - width / 2, y: y - height / 2 },
  { x: x + width / 2, y: y - height / 2 },
  { x: x + width / 2, y: y + height / 2 },
  { x: x - width / 2, y: y + height / 2 },
  { x: x - width / 2, y: y - height / 2 },
];

const passive = (
  name: string,
  length: number,
  breadth: number,
  {
    kind = 'capacitor',
    angle = 0,
    vertical = false,
    drawnEnds = Array.of<number>(),
    land = breadth,
    value = '',
  } = {},
) => {
  const turn = (-angle * Math.PI) / 180;
  const flip = ({ x, y }: Ring[number]) => (vertical ? { x: -y, y: x } : { x, y });

  const place = (p: Ring[number]) => {
    const { x, y } = flip(p);

    return {
      x: 6 + x * Math.cos(turn) - y * Math.sin(turn),
      y: 6 + x * Math.sin(turn) + y * Math.cos(turn),
    };
  };

  // Each land starts under the case and ends 0.4 mm beyond it.
  const cover = length / 4;
  const middle = length / 2 + (0.4 - cover) / 2;

  const pads = [-1, 1].map((side) => ({
    x: place({ x: side * middle, y: 0 }).x,
    y: place({ x: side * middle, y: 0 }).y,
    width: 0.4 + cover,
    height: land,
    number: side < 0 ? '1' : '2',
    net: '',
    id: 'end' + side,
    drill: 0,
    outline: [
      ring(side * middle, 0, 0.4 + cover, land)
        .slice(1)
        .map(place),
    ],
  }));

  const marks = drawnEnds.map((share, index) =>
    ring(((index * 2 - 1) * length * (1 - share)) / 2, 0, length * share, breadth),
  );

  const lines = [ring(0, 0, length, breadth), ...marks];

  const part = {
    x: 6,
    y: 6,
    angle,
    reference: 'X1',
    value,
    package: name,
    mounted: true,
    models: [],
    pads,
    layout: {
      fabrication: lines.map((line) => line.map(flip)),
      courtyard: [],
      role: 'unknown' as const,
      dnp: false,
      excludedFromBom: false,
    },
    fit: {
      kind,
      evidence: 'fabrication',
      width: vertical ? breadth : length,
      height: vertical ? length : breadth,
      offset: 0,
      offsetX: 0,
      axis: Number(vertical),
    },
  };

  const scene = { ...board, parts: [part], mounts: [] };

  const contacts = (inset: number) =>
    [-1, 1].map((side) => pick(scene, place({ x: side * (length / 2 - inset), y: 0 }))?.pad?.id);

  const probe = (inset: number) => {
    const empty = { ...scene, copper: [], nets: [], silk: [], openings: [], vias: [], parts: [] };
    const points = [-1, 1].map((side) => place({ x: side * (length / 2 - inset), y: 0 }));
    const front = { ...empty, parts: [part], back: empty };
    const rear = { ...empty, back: { ...empty, parts: [part] } };

    return [probed(front, false, points), probed(rear, true, points)];
  };

  return { part, scene, contacts, probe };
};

const ends = ['end-1', 'end1'];
const covered = [undefined, undefined];

const verdict = ({ part, scene, contacts }: ReturnType<typeof passive>) => {
  const seen = {
    joints: estimatedJoints(part).filter((joint) => joint.profile !== 'flush').length,
    solder: deposits(scene, []).length,
    outside: contacts(-0.1),
    drawing: part.pads.map((p) => pick(scene, p, true)?.pad?.id),
    top: contacts(0.05),
  };

  const actual = JSON.stringify(seen);
  const reachable = { outside: ends, drawing: ends };

  for (const [name, joints, solder, top] of [
    ['capped', 2, 0, ends],
    ['withheld', 0, 2, covered],
    ['footed', 2, 2, covered],
  ] as const) {
    if (actual === JSON.stringify({ joints, solder, ...reachable, top })) {
      return name;
    }
  }

  return part.package + ' ' + actual;
};

const placements = [{}, { angle: 90 }, { angle: 33 }, { vertical: true }];

const verdicts = (samples: readonly Sample[], options: Parameters<typeof passive>[3] = {}) => {
  const results = samples.flatMap((sample) =>
    placements.map((place) => {
      const placed = passive(...sample, { ...options, ...place });

      return verdict(placed);
    }),
  );

  return Array.from(new Set(results));
};

it('withholds end caps from an inductor whose name does not start with a chip size', () => {
  const samples: Sample[] = [
    ['Lab:L_Wuerth_WE-TPC_2520', 2.5, 2],
    ['Lab:L_TDK_VLS_2520_H1.2', 2.5, 2],
    ['Lab:L_Taiyo-Yuden_NR_2016', 2, 1.6],
    ['Lab:L_Murata_LQH32CN_3225', 3.2, 2.5],
    ['Lab:L_Coilcraft_1008CS', 2.54, 2.03],
    ['Lab:L_1008CS', 2.54, 2.03],
    ['Lab:L_Vendor_5050_5050Metric', 5, 5],
    ['Lab:L_Vendor_2520Metric', 2.5, 2],
    ['Lab:L_5050Metric', 5, 5],
    ['Lab:L_0805_5050Metric', 2, 1.25],
    ['Lab:L_Coilcraft_0403HQ_1008Metric', 1, 0.8],
    ['Lab:L_2016_MM', 2, 1.6],
    ['Lab:L_2520', 2.5, 2],
    ['Lab:L_3225', 3.2, 2.5],
    ['Lab:L_1608', 1.6, 0.8],
    ['Lab:L_1206', 5, 5],
    ['Lab:L_120610', 3.2, 1.6],
    ['Lab:L_Any2012', 2, 1.25],
    ['Lab:L_Any-2512', 6.3, 3.2],
    ['Lab_0805:Coil', 2, 1.25],
    ['Lab:INDC5050X40N', 5, 5],
  ];

  expect(verdicts(samples, { kind: 'inductor' })).toEqual(['withheld']);
});

it('gives an inductor end caps from a chip size or a size confirmed by its drawn terminals', () => {
  const samples: Sample[] = [
    ['Lab:L_0805', 2, 0.9],
    ['Lab:L_0806', 2, 1.6],
    ['Lab:FB_0603_1608Metric', 1.6, 0.8],
    ['Lab:L0805', 2, 1.25],
    ['Lab:0603', 1.6, 0.8],
    ['Lab:L-1210', 3.2, 2.5],
    ['Lab:l_0805_2012metric', 2, 1.25],
    ['Lab:C_0805_2012Metric', 2, 1.25],
    ['Lab:L_01005_0402Metric', 0.4, 0.2],
    ['Lab:L_0612_1632Metric', 1.6, 3.2],
    ['Lab:L_1008_2520Metric_Pad1.2x2.1mm', 2.5, 2],
    ['Lab:L_2520Metric', 2.5, 2],
    ['Lab:INDC1608X95N', 1.6, 0.8],
  ];

  expect(verdicts(samples, { kind: 'inductor' })).toEqual(['capped']);

  const drawn = { kind: 'inductor', drawnEnds: [0.24, 0.24] };
  expect(verdicts([['Lab:Maker__0805MP', 2, 1.3]], drawn)).toEqual(['capped']);
  expect(verdicts([['Lab:Maker__0805MP', 2, 1.3]], { kind: 'inductor' })).toEqual(['withheld']);

  const contradictory: Sample[] = [
    ['Lab:Maker_2520', 2.5, 2],
    ['Lab:Maker__0805MP', 4, 4],
  ];

  expect(verdicts(contradictory, drawn)).toEqual(['withheld']);
});

it('takes drawn blocks for terminals only when each covers a short end of the case', () => {
  const chip: Sample[] = [['Lab:Maker__0805MP', 2, 1.3]];

  const drawn = (...drawnEnds: number[]) => verdicts(chip, { kind: 'inductor', drawnEnds });

  for (const share of [0.1, 0.29, 0.38]) {
    expect(drawn(share, share)).toEqual(['capped']);
  }

  for (const share of [0, 0.42, 0.495, 0.5]) {
    expect(drawn(share, share)).toEqual(['withheld']);
    expect(drawn(0.24, share)).toEqual(['withheld']);
    expect(drawn(share, 0.24)).toEqual(['withheld']);
  }
});

it('withholds end caps from cans, moulded tantalum, trimmers and unidentified capacitors', () => {
  const samples: Sample[] = [
    ['Capacitor_SMD:C_Trimmer_Murata_TZY2', 3.2, 2.5],
    ['Capacitor_Tantalum_SMD:Case_1206', 3.2, 1.6],
    ['Lab:CASE-A_3216-18', 3.2, 1.6],
    ['Lab:cap_pol_1206', 3.2, 1.6],
    ['Lab:CPOL-1206', 3.2, 1.6],
    ['Lab:C_Moulded_1206', 3.2, 1.6],
    ['Lab:CAPMP3216X18N', 3.2, 1.6],
    ['Lab:CAP_SMD_10x10.5', 10.5, 10.5],
    ['Lab:C_3216', 3.2, 1.6],
    ['Lab:C_1206', 7.3, 4.3],
    ['Lab', 3.2, 1.6],
  ];

  const leaded: Sample[] = [
    ['Capacitor_SMD:CP_Elec_10x10.5', 10.5, 10.5],
    ['Capacitor_SMD:C_Elec_4x5.4', 4.3, 4.3],
    ['Capacitor_Tantalum_SMD:CP_EIA-3216-18_Kemet-A', 3.2, 1.6],
    ['Lab:TANT_1206', 3.2, 1.6],
    ['Lab:CP_1206_3216Metric', 3.2, 1.6],
    ['Lab:C_ELECTROLYTIC_1206', 3.2, 1.6],
  ];

  expect(verdicts(samples)).toEqual(['withheld']);
  expect(verdicts(leaded)).toEqual(['footed']);
});

it('withholds end caps from a capacitor size that no ceramic chip has', () => {
  const samples: Sample[] = [
    ['Lab:C_1411_3528Metric', 3.5, 2.8],
    ['Lab:C_2312_6032Metric', 6, 3.2],
    ['Lab:C_2917_7343Metric', 7.3, 4.3],
    ['Lab:C_2924_7360Metric', 7.3, 6],
    ['Lab:C_2917', 7.3, 4.3],
    ['Lab:C_7343Metric', 7.3, 4.3],
    ['Lab:C_5050Metric', 5, 5],
    ['Lab:C_6363Metric', 6.3, 6.3],
    ['Lab:CAPC7343X31N', 7.3, 4.3],
    ['Lab:CAPC3528X21N', 3.5, 2.8],
    ['Lab:CAPC0603', 0.6, 0.3],
    ['Lab:C_9110Metric', 9.1, 10.2],
  ];

  expect(verdicts(samples)).toEqual(['withheld']);
});

it('withholds end caps from a capacitor whose size codes disagree', () => {
  const samples: Sample[] = [
    ['Lab:C_0805_5050Metric', 5, 5],
    ['Lab:C_0805_5050Metric', 2, 1.25],
    ['Lab:C_0402_2012Metric', 2, 1.25],
    ['Lab:C_1206_3528Metric', 3.2, 1.6],
    ['Lab:C_0603_0603Metric', 1.6, 0.8],
    ['Lab:C_3640_5750Metric', 9.1, 10.2],
    ['Lab:C_2220_9110Metric', 5.7, 5],
    ['Lab:C_3640_9110Metric', 9.1, 1],
    ['Lab:C_1206_3216Metric_7343', 3.2, 1.6],
    ['Lab:C_1206_3216-18', 3.2, 1.6],
    ['Lab:C_3216Metric_2917', 3.2, 1.6],
    ['Lab:CAPC3216X18N_7343', 3.2, 1.6],
  ];

  const leaded: Sample[] = [['Lab:C_1206_T491', 3.2, 1.6]];

  expect(verdicts(samples)).toEqual(['withheld']);
  expect(verdicts(leaded)).toEqual(['footed']);
});

it('withholds end caps when the name or library states anything but a plain chip', () => {
  const names = [
    'Lab:C_Film_1206',
    'Lab:C_Alum_1206',
    'Lab:C_Supercap_1206',
    'Lab:C_Unheard-of_1206_3216Metric',
    'Lab:C_1206_Unheard',
    'Lab:C_1206_3216Metric_A',
    'Lab:C1206TA',
    'Lab:C_1206_PET',
    'Lab:Niobium_C1206',
    'Lab:C_1206_3216Metric_CAPMP3216X18N',
    'Lab:INDC3216X18N',
    'Capacitor_Tantalum_SMD:CAPC3216X18N',
    'Capacitor_Tantalum_SMD:C_1206_3216Metric',
    'Polymer_Capacitors:C_1206_3216Metric',
    'FilmCapacitors:C_1206_3216Metric',
    'Lab-Alum:C_1206_3216Metric',
    'MoldedCaps:C_1206',
    'Lab_CP:C_1206',
    'TantCaps:C_1206',
    'Lab:C_AL_1206',
    'Lab:C_1206_AL',
    'Lab:C_1206_PP',
  ];

  const leaded = [
    'Lab:C_Polymer_1206_3216Metric',
    'Lab:C_1206_3216Metric_Polymer',
    'Lab:T491_C1206',
  ];

  const samples = names.map((name) => [name, 3.2, 1.6] as const);

  const moulded = leaded.map((name) => [name, 3.2, 1.6] as const);

  expect(verdicts(samples)).toEqual(['withheld']);
  expect(verdicts(moulded)).toEqual(['footed']);
});

it('does not take a chip size from the name of a polarised capacitor with no drawing', () => {
  const plain = ({ part }: ReturnType<typeof passive>) => {
    const { fit: _fit, layout: _layout, ...rest } = part;

    return packageBody(rest);
  };

  expect(plain(passive('Lab:C_1206_Tantalum', 3.2, 1.6))).toBeNull();
  expect(plain(passive('Lab:C_1206_7343Metric', 3.2, 1.6))).toBeNull();
  expect(plain(passive('Lab-Film:C_1206', 3.2, 1.6))).toBeNull();
  expect(plain(passive('Lab:C_1206', 3.2, 1.6))).toMatchObject({ kind: 'capacitor' });
});

it('keeps end caps on ordinary chip capacitors and resistors', () => {
  const samples: Sample[] = [
    ['Capacitor_SMD:C_0805_2012Metric_Pad1.18x1.45mm_HandSolder', 2, 1.25],
    ['Capacitor_SMD:C_2220_5750Metric', 5.7, 5],
    ['Capacitor_SMD:C_3640_9110Metric', 9.1, 10.2],
    ['Capacitor_SMD:C_01005_0402Metric', 0.4, 0.2],
    ['OLIMEX_RLC-FP:C_0402_5MIL_DWS', 1, 0.5],
    ['Lab:_0402MP', 1, 0.5],
    ['Lab:rcl_C0805K', 2, 1.25],
    ['Electronics:Electronics_C0603', 1.6, 0.8],
    ['Lab:Constant_C0603', 1.6, 0.8],
    ['Lab:CAPC1608X90N', 1.6, 0.8],
    ['Lab:CAPC3225X270N_HandSoldering', 3.2, 2.5],
    ['Capacitor_SMD:C_0504_1310Metric', 1.3, 1],
    ['Capacitor_SMD:C_1808_4520Metric', 4.5, 2],
    ['Capacitor_SMD:C_1825_4564Metric', 4.5, 6.4],
    ['Capacitor_SMD:C_2225_5664Metric', 5.6, 6.4],
    ['Capacitor_SMD:C_3640_9110Metric_Pad2.10x10.45mm_HandSolder', 9.1, 10.2],
    ['Chemical_Microphones:C_0603', 1.6, 0.8],
    ['Lab:C_1206_3216', 3.2, 1.6],
    ['Lab:C_3216Metric', 3.2, 1.6],
    ['Lab:C_1608Metric_0603', 1.6, 0.8],
    ['Lab:CAPC0805', 2, 1.25],
    ['Lab:C_0402_NoSilk', 1, 0.5],
  ];

  expect(verdicts(samples)).toEqual(['capped']);
  expect(verdicts(samples, { land: 0.25 })).toEqual(['capped']);
  expect(verdicts([['Lab:Any', 3.2, 1.6]], { kind: 'resistor' })).toEqual(['capped']);
});

it('gives a capacitor on the lands of a chip resistor the metal ends of a chip', () => {
  const samples: Sample[] = [
    ['Resistor_SMD:R_1206_3216Metric_Pad1.30x1.75mm_HandSolder', 3.2, 1.6],
    ['Resistor_SMD:R_0402_1005Metric', 1, 0.5],
    ['Lab:R0805', 2, 1.25],
    ['Lab:R-1210', 3.2, 2.5],
    ['Lab:RES_0603', 1.6, 0.8],
    ['Lab:RESC2012X60N', 2, 1.25],
  ];

  expect(verdicts(samples, { value: '4.7uF 25V X7R' })).toEqual(['capped']);

  for (const place of placements) {
    const { probe } = passive('Lab:R_1206_3216Metric', 3.2, 1.6, place);
    expect(probe(0.1)).toEqual([ends, ends]);

    expect(probe(1.6)).toEqual([
      [null, null],
      [null, null],
    ]);
  }
});

it('withholds end caps from a capacitor on resistor lands that is not shown to be a chip', () => {
  const samples: Sample[] = [
    ['Lab:R_1206_3216Metric', 7.3, 4.3],
    ['Lab:R_1206_3528Metric', 3.2, 1.6],
    ['Lab:R_3216', 3.2, 1.6],
    ['Lab:R_1206_Shunt', 3.2, 1.6],
    ['Lab:R_MELF_MMB-0207', 5.8, 2.2],
    ['Lab:RM_1206', 3.2, 1.6],
    ['Lab:RESMELF3216X18N', 3.2, 1.6],
    ['Resistor_Film:R_1206', 3.2, 1.6],
  ];

  expect(verdicts(samples)).toEqual(['withheld']);

  for (const value of ['10uF Tantalum', '10uF/16V TAN', 'CP 22u', '47uF polymer']) {
    expect(verdicts([['Lab:R_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['footed']);
    expect(verdicts([['Lab:C_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['footed']);
  }
});

it('takes a capacitor that says it has no polarity for a chip', () => {
  const values = [
    '10uF non-polarized',
    '10uF nonpolarised',
    '10uF unpolarized',
    '1uF NON POLARIZED',
  ];

  for (const value of [...values, '10uF non-pol', '100nF NB', 'NB 10uF']) {
    expect(verdicts([['Lab:R_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['capped']);
    expect(verdicts([['Lab:C_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['capped']);
  }

  for (const value of [
    '10uF polarized',
    '10uF Polarised',
    '10uF pol',
    'Niobium 10uF',
    'NBO 10uF',
    '10uF NbO',
    'canon polarized',
  ]) {
    expect(verdicts([['Lab:C_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['withheld']);
  }
});

it('knows a tantalum capacitor from the series in its part number', () => {
  const tantalum = ['TAJA106K016RNJ', 'TCJA106M010R0300', 'T491A106K016AT', 'TPSA106K010R1800'];

  for (const value of [
    ...tantalum,
    'T520A107M006ATE070',
    '293D106X9016A2TE3',
    '10uF tpsd107m010r0050',
    '10uF TAJ',
    '594D',
  ]) {
    expect(verdicts([['Lab:R_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['footed']);
  }

  const ceramic = ['GRM31CR61E106KA12', 'CL31A106KAHNNNE', 'TMK316BJ106KL-T', 'C1206C106K4RAC'];

  for (const value of [
    ...ceramic,
    'CC1206KKX5R8BB106',
    '12061C104KAT2A',
    'C3216X5R1E106K',
    'TPS 10uF',
    'TPS54331',
    'TPSM53602',
  ]) {
    expect(verdicts([['Lab:R_1206_3216Metric', 3.2, 1.6]], { value })).toEqual(['capped']);
  }
});

const height = (...sample: Sample) => packageBody(passive(...sample).part)?.statedHeight;

it('reads the height of a can or a moulded case only when its drawn size agrees', () => {
  expect(height('Lab:CP_Elec_10x10.5', 10.5, 10.5)).toBe(10.5);
  expect(height('Lab:CP_Elec_3x5.4', 3.3, 3.3)).toBe(5.4);
  expect(height('Lab:CP_EIA-7343-31_Kemet-D_Pad2.25x2.55mm_HandSolder', 7.3, 4.3)).toBe(3.1);
  expect(height('Lab:CP_Elec_10x10.5', 6.6, 6.6)).toBeUndefined();
  expect(height('Lab:CP_Elec_10x10.5', 10.5, 7)).toBeUndefined();
  expect(height('Lab:CP_EIA-7343-31', 3.2, 1.6)).toBeUndefined();
  expect(height('Lab:CP_EIA-7361-438', 7.3, 6.1)).toBeUndefined();
});

it('draws an electrolytic can that blocks probing across its whole base', () => {
  const { part, contacts } = passive('Lab:CP_Elec_10x10.5', 10.5, 10.5, { land: 2.5 });
  expect(packageBody(part)).toMatchObject({ evidence: 'surface-can', depth: 10.5, core: 0 });
  expect(contacts(0.1)).toEqual(covered);
  expect(contacts(-0.1)).toEqual(ends);
});
