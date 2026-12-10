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
6. Run `pnpm install`.
7. Set your editor to start `pnpm exec effect-tsgo tsc --lsp --stdio` as its only TypeScript
   language server, so it shows the same Effect diagnostics as the check.

## Run the full check

Run the full check before you finish a change:

```sh
pnpm run check
```

For a local run, `stomme check` needs `origin/main` and enough Git history to find its merge base
with `HEAD`. Fetch `origin` before running the check if the ref is missing. See the
[weakened-test guide](stomme/shared/ratchet.md#when-the-target-does-not-resolve).

The check runs the static steps in parallel, then the tests, then the build:

1. `pnpm run "/^check:static:/"`: `effect-tsgo` typecheck of the app, of `server/` and of `tests/`,
   `stomme-style`, `vp fmt --check`, `vp lint`, knip and `stomme check`
2. `pnpm test`
3. `pnpm build`

Fix lint, style and format problems with `pnpm run fix` and `pnpm run style:fix`.
