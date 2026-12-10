import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export type FakeBridgeMode =
  | 'quiet'
  | 'malformed'
  | 'malformedIgnoringTerm'
  | 'malformedWhileIdle'
  | 'exitWhileIdle'
  | 'truncated'
  | 'nonFiniteVoltage'
  | 'failedCommand'
  | 'unknownVersion'
  | 'multiLineNotes';

const [mode, folder] = process.argv.slice(2);

if (mode === undefined) {
  throw new Error('The stand-in bridge needs a mode.');
}

if (folder === undefined) {
  throw new Error('The stand-in bridge needs a record folder.');
}

const processRecord = join(folder, 'pids');
const requestRecord = join(folder, 'requests');
const repliesWithMalformedFrame = mode.startsWith('malformed') && mode !== 'malformedWhileIdle';

if (mode === 'malformedIgnoringTerm') {
  process.on('SIGTERM', () => {
    // The test checks that the engine forces this process to stop.
  });

  setInterval(() => {
    // Keep the process alive after the engine closes stdin.
  }, 1000);
}

const frame = (kind: number, payload: Buffer) => {
  const header = Buffer.alloc(5);

  header.writeUInt32LE(payload.length, 0);
  header[4] = kind;
  process.stdout.write(Buffer.concat([header, payload]));
};

const vector = (name: string, value: number) => {
  const nameBytes = Buffer.from(name);
  const payload = Buffer.alloc(16 + nameBytes.length);

  payload.writeUInt32LE(nameBytes.length, 0);
  nameBytes.copy(payload, 4);
  payload.writeUInt32LE(1, 4 + nameBytes.length);
  payload.writeDoubleLE(value, 8 + nameBytes.length);
  frame(2, payload);
};

const done = () => {
  frame(4, Buffer.alloc(4));
};

let requests = 0;

appendFileSync(processRecord, `${process.pid}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(requestRecord, `${line}\n`);
  requests += 1;

  if (mode !== 'unknownVersion' && line === 'command version -s') {
    frame(1, Buffer.from('stdout ** ngspice-47 shared library\nstdout ** Creation Date: today'));
  }

  if (repliesWithMalformedFrame && requests > 2) {
    frame(9, Buffer.alloc(0));

    return;
  }

  if (mode === 'truncated' && requests > 2) {
    process.stdout.write(Buffer.from([4, 0]), () => {
      process.exit(0);
    });

    return;
  }

  if (mode === 'nonFiniteVoltage' && line === 'vectors') {
    for (const node of ['input', 'switch_node', 'rail', 'rail_sense']) {
      const voltage = node === 'rail_sense' ? Number.NaN : 1;

      vector(`n_${node}`, voltage);
    }
  }

  if (mode === 'multiLineNotes' && line === 'command op') {
    frame(
      1,
      Buffer.from(
        'stderr Warning: singular matrix:  check node n_rail\nstderr Note: Starting true gmin stepping\n',
      ),
    );
  }

  if (mode === 'failedCommand' && line.startsWith('command source')) {
    frame(4, Buffer.from([1, 0, 0, 0]));

    return;
  }

  done();

  if (mode === 'exitWhileIdle' && line === 'command destroy all') {
    setTimeout(() => {
      process.exit(0);
    }, 50);
  }

  if (mode === 'malformedWhileIdle' && line === 'command destroy all') {
    setTimeout(() => {
      frame(9, Buffer.alloc(0));
    }, 50);
  }
});
