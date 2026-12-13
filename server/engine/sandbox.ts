import { Effect, FileSystem, Path } from 'effect';
import type { PlatformError } from 'effect';

const sandboxProgram = 'bwrap';
const passwordFileName = 'passwd';
const sandboxUser = '1000';
const bridgeTarget = '/ngspice-bridge';

// The host writes decks into the session folder, so the bridge sees it read-only: a bridge that
// could write there could swap the deck for a link or a FIFO that the host's next write follows.
// bwrap's own root and `/dev` are tmpfs mounts with no size limit, so both are remounted read-only,
// and nested user namespaces are disabled, so the bridge cannot mount a writable tmpfs of its own.
// The bridge writes only to a size-limited tmpfs that the host never touches.
const workFolder = '/work';
const scratchFolder = '/tmp';
const scratchMebibytes = 64;
const bytesPerMebibyte = 1_048_576;
const scratchBytes = String(scratchMebibytes * bytesPerMebibyte);

// libngspice crashes when the current user has no passwd entry, so the sandbox gets a passwd file
// with one user and no host accounts.
const passwordText = `bridge:x:${sandboxUser}:${sandboxUser}::${scratchFolder}:/nonexistent\n`;

// Only library and ngspice data paths are mounted, none holds `/bin/sh`, and the read-only root
// stops anything from creating one, so a deck's shell command has nothing to run. On NixOS the whole store is mounted, so programs exist there, but
// the namespaces, not missing programs, keep a compromised bridge from the host's files and
// network. Absent paths are skipped, so one list serves NixOS and FHS distributions.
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
  '--unshare-user',
  '--disable-userns',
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
  '--ro-bind',
  sessionFolder,
  workFolder,
  '--ro-bind',
  passwordFile,
  '/etc/passwd',
  '--size',
  scratchBytes,
  '--tmpfs',
  scratchFolder,
  '--remount-ro',
  '/',
  '--remount-ro',
  '/dev',
  '--chdir',
  workFolder,
  '--clearenv',
  '--setenv',
  'HOME',
  scratchFolder,
  '--setenv',
  'TMPDIR',
  scratchFolder,
  '--',
  bridgeTarget,
  ...bridgeArguments,
];

// bwrap binds host paths, so the bridge path must be absolute. The passwd file sits in the session
// folder, so it goes away with the session.
export const sandboxedInvocation = Effect.fn('Engine.sandboxedInvocation')(function* (
  command: readonly [string, ...(readonly string[])],
  sessionFolder: string,
): Effect.fn.Return<
  { readonly executable: string; readonly args: readonly string[] },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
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
