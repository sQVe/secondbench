# Development

## Set up

1. Install [mise](https://mise.jdx.dev).
2. Run `mise trust mise.toml` after you open `mise.toml` and check the tools it pins. The command
   marks the file as trusted, so mise reads it.
3. Run `mise install`. It installs the Node and pnpm that `mise.toml` pins.
4. Activate mise in your shell, so the pinned tools are on `PATH`. Follow
   [mise activation](https://mise.jdx.dev/getting-started.html#activate-mise), or prefix each
   command with `mise exec --`.
5. Install a C compiler and the ngspice shared library with its headers. The tests build the engine
   bridge from them. On Debian or Ubuntu, install `build-essential` and `libngspice0-dev`; on Arch,
   install `base-devel` and `ngspice`.
6. Install [bubblewrap](https://github.com/containers/bubblewrap), so `bwrap` is on `PATH`. The
   engine runs each ngspice bridge inside it. Install `bubblewrap` on Debian, Ubuntu or Arch, and
   `pkgs.bubblewrap` on NixOS. The engine needs bubblewrap 0.8 or later, without the setuid bit,
   because it sizes the sandbox's tmpfs and disables nested user namespaces. Ubuntu 22.04 ships 0.6,
   so use Ubuntu 24.04 or later. On Ubuntu 24.04, AppArmor blocks the user namespaces that `bwrap`
   needs unless a profile allows it; see the [CI workflow](../.github/workflows/ci.yml) for the
   setting it uses.
7. Run `pnpm install`. It also installs the Git hooks that run the full check before each commit and
   merge commit.
8. Set your editor to start `pnpm exec effect-tsgo tsc --lsp --stdio` as its only TypeScript
   language server, so it shows the same Effect diagnostics as the check.

## Try a private layout

Run `pnpm dev` on Linux with KiCad 10, its system Python bindings and a systemd user session. Open
`http://localhost:5173/?preview` and request a sign-in link. For local development Better Auth
writes the link to the owner-only file shown on screen. Open the link within five minutes.

Choose one `.kicad_pcb` file up to 32 MiB. The preview leaves out embedded files and images and says
so. Text in custom fonts may look different. If KiCad can't close the board outline, the page offers
an estimate for that preview only. Before the board opens, you can correct the footprints whose
bodies matter most, or open it with estimates. Close the preview or reload to discard it. It expires
after 30 minutes. The development server accepts only localhost. Run `check.py`, `check_curate.py`,
`check_population.py`, `check_leadless.py`, `check_passives.py`, `check_drilled.py`,
`check_modules.py`, `check_plugged.py`, `check_housings.py`, `check_families.py`,
`check_named_cases.py`, `check_unnamed_cases.py`, `check_other_side.py`, `check_sockets.py`,
`check_key_switch.py`, `check_key_socket.py`, `check_designators.py`, `check_loose_header.py`,
`check_carrier_socket.py`, `check_mini_fit.py` and `check_lying_button.py` in `boards/tools` with
`python3 -I` for the offline importer tests.

An AI can estimate the parts, but only after the person at the page agrees. It is off until you
start the server with a key for the Anthropic API in `SECONDBENCH_AI_KEY`. It spends at most $5 a
day, in UTC. Set `SECONDBENCH_AI_DAILY_LIMIT` to another number of dollars. The server counts what
it spent in `secondbench/spending.sqlite` in your state folder, usually `~/.local/state`.

To use your own Claude subscription instead, set `SECONDBENCH_AI_COMMAND` to `claude` after you sign
in to that command. Use this only on your own computer and only for yourself. The daily limit then
counts what the same use would cost with a key. The command replaces the key if you set both. Your
[privacy settings](https://claude.ai/settings/data-privacy-controls) decide whether Anthropic may
train on what you send.

It keeps the answers in `secondbench/estimates.sqlite` there, so nobody pays twice for the same
part. To ask again about every part, stop the server and delete that file.

## Update a branch

Run `git fetch origin` and `git rebase origin/main` to bring a branch up to date. During a merge,
`stomme check` can flag tests already removed on `main`, because Git still points to the first
parent when the hook runs. Rebasing gives `stomme check` the updated baseline.

## Run the full check

Run the full check before you finish a change. The pre-commit hook runs it again on the staged
files, in a clean copy with a fresh install:

```sh
pnpm run check
```

For a local run, `stomme check` needs `origin/main` and enough Git history to find its merge base
with `HEAD`. Fetch `origin` before running the check if the ref is missing. See the
[ratchet guide](stomme/shared/ratchet.md#target-branch-resolution).

The check runs the static steps in parallel, then the tests, then the build:

1. `pnpm run "/^check:static:/"`: `effect-tsgo` typecheck of the app, of `server/` and of `tests/`,
   `stomme-style`, `vp fmt --check`, `vp lint`, knip and `stomme check`
2. `pnpm test`
3. `pnpm build`

Fix lint, style and format problems with `pnpm run fix` and `pnpm run style:fix`.
