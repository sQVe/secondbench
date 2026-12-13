import { Effect, FileSystem, Path } from 'effect';

const sandboxProgram = 'bwrap';
const passwordFileName = 'passwd';
const sandboxUser = '1000';
const workFolder = '/work';
const bridgeTarget = '/ngspice-bridge';

// libngspice crashes when the current user has no passwd entry, so the sandbox gets a passwd file
// with one user and no host accounts.
const passwordText = `bridge:x:${sandboxUser}:${sandboxUser}::${workFolder}:/nonexistent\n`;

// Only library and ngspice data paths are mounted. No shell or other program exists inside, so a
// deck's shell command has nothing to run. Absent paths are skipped, so one list serves NixOS and
// FHS distributions.
const systemPaths = [
  '/usr/lib',
  '/usr/lib64',
  '/usr/share/ngspice',
  '/usr/local/lib',
  '/usr/local/share/ngspice',
  '/lib',
  '/lib64',
  '/etc/ld.so.cache',
  '/nix/store',
];

const readOnlyMounts = (): string[] => systemPaths.flatMap((path) => ['--ro-bind-try', path, path]);

const sandboxArguments = (
  bridge: string,
  bridgeArguments: readonly string[],
  sessionFolder: string,
  passwordFile: string,
): string[] => [
  '--unshare-all',
  '--die-with-parent',
  '--new-session',
  '--uid',
  sandboxUser,
  '--gid',
  sandboxUser,
  '--proc',
  '/proc',
  '--dev',
  '/dev',
  ...readOnlyMounts(),
  '--ro-bind',
  bridge,
  bridgeTarget,
  '--bind',
  sessionFolder,
  workFolder,
  '--ro-bind',
  passwordFile,
  '/etc/passwd',
  '--chdir',
  workFolder,
  '--clearenv',
  '--setenv',
  'HOME',
  workFolder,
  '--setenv',
  'TMPDIR',
  workFolder,
  '--',
  bridgeTarget,
  ...bridgeArguments,
];

// bwrap binds host paths, so the bridge path must be absolute. The passwd file sits in the session
// folder, so it goes away with the session.
export const sandboxedInvocation = Effect.fn('Engine.sandboxedInvocation')(function* (
  command: readonly [string, ...(readonly string[])],
  sessionFolder: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [bridge, ...bridgeArguments] = command;
  const passwordFile = path.join(sessionFolder, passwordFileName);

  yield* fileSystem.writeFileString(passwordFile, passwordText);

  return {
    executable: sandboxProgram,
    args: sandboxArguments(path.resolve(bridge), bridgeArguments, sessionFolder, passwordFile),
  };
});
