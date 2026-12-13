export const sandboxProgram = 'bwrap';

export const sandboxPasswordFile = 'passwd';

const sandboxUser = '1000';
const workFolder = '/work';
const bridgeTarget = '/ngspice-bridge';

// libngspice crashes when the current user has no passwd entry, so the sandbox gets a passwd file
// with one user and no host accounts.
export const sandboxPasswordText = `bridge:x:${sandboxUser}:${sandboxUser}::${workFolder}:/nonexistent\n`;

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

export const sandboxArguments = (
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
