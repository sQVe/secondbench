# ADR 0002: Native ngspice sessions on the server, with cached readings

**Date**: 2026-12-05\
**Status**: Accepted\
**Related**: [ADR 0001 (Realism means behavior)](./0001-realism-means-behavior.md)

## Context

Every reading must come from one simulated fault state, so all instruments agree with each other and
with the physics. Boards have thousands of parts. A powered operating-point solve of a 3,000-part
board took about half a second in native ngspice and about ten times longer in a TypeScript SPICE
engine. A fresh process per probe was too slow. A long-lived session saves the process start and the
deck load, but each operating point after a change is still a cold solve: on a synthetic 3,000-part
board it fell back to gmin stepping in every state with a rail up and took about 180 to 320 ms.

KiCad's own SPICE export copies raw `Sim.*` text and include paths into the deck, so a hostile board
file could inject commands.

## Decision

A Node-only `engine` module drives native ngspice in long-lived, sandboxed sessions on the server,
behind an engine-neutral circuit description.

- Each session is one process of `ngspice-bridge`, a small C program that links libngspice and
  answers in length-prefixed frames on stdout. The tested `ngspice` command needs an X display in
  its long-lived modes and crashes without one, so it cannot serve a headless server. libngspice
  does not need a display, and an ngspice failure ends only its own session.
- The circuit description is built from parsed board and model values only. No raw text from a KiCad
  file reaches ngspice, and the KiCad SPICE export is never used.
- Readings are cached by board revision, model library version, instrument model version, engine
  version, and a key computed from the folded session state the reading depends on: fault state,
  power state, instrument settings, lead pair and any earlier events that change the result. A model
  fix therefore never serves a reading from the old model, and two histories that reach the same
  state share one entry. The owner CLI precomputes common probes per case.
- Sessions run with no network, no secrets, no database access and no writes outside a temp folder.
  Work is bounded per account and across the server.
- Each bridge runs inside bubblewrap, because libngspice parses deck text and can run shell commands
  from control blocks, so a parser or libngspice bug must not reach the server's files. The sandbox
  mounts only library and ngspice data paths and its session folder, all read-only, because the
  host writes decks into that folder and must never follow a link the bridge planted. The bridge
  writes only to a 64 MiB tmpfs. It has no network and no `/bin/sh`. The sandbox is on by default;
  only tests with stand-in bridges and the bench baseline turn it off. It costs a few milliseconds
  at session start and nothing measurable per solve, so a pool of warm bridges is not needed.
- Behavioral templates stay smooth. A deck test bans `min`, `max`, `abs` and `if` in template
  expressions. Smooth templates alone do not stop gmin stepping on a large board.
- IC state machines, sequencing and thermal run in TypeScript between solves, outside the engine.

### The Simulation port

The engine serves the `Simulation` port that ADR 0011 names. A solve takes the whole circuit state
and returns every node voltage with the solver's notes, so callers never see alters, reloads or
seeds, and later speed work stays behind the port.

- A solve answers as a fresh session would for the same circuit. ngspice starts an operating point
  from the state the last one left, so the same circuit can solve to another answer after a
  different one. The engine therefore resets a loaded deck before it alters the changed values, and
  loads a new deck when elements or terminals change. A property test compares warm solves with
  fresh ones.
- Every solve returns its notes, such as a singular matrix or a convergence aid like gmin stepping
  or a transient operating point, because ngspice can return a voltage for a node with no DC path.
- One bridge request returns every vector of the solve, because one request per net costs more than
  ten times as long on a 3,000-part deck.
- A session that fails in an unknown state is dropped, and the next solve opens a new one. Session
  state is a pure fold of events, so nothing needs recovery.
- A seeded solve must give the answer an unseeded solve gives, and seeds come only from the folded
  state, because a `.nodeset` can move a circuit with two stable states to the other one.

## Consequences

### Positive

- One reference solver; no second engine to keep correct.
- The engine can be swapped later because the circuit description is engine-neutral.

### Negative

- The project builds and owns a small C bridge, so each host needs a C compiler and the libngspice
  headers.
- Each host needs bubblewrap and unprivileged user namespaces. Ubuntu 24.04 restricts these through
  AppArmor unless a profile allows bubblewrap.
- The simulator needs the server; the app cannot run offline.
- Each cache miss costs server time, so load must be bounded.
- A solve after a change can take hundreds of milliseconds on a large board unless it starts from a
  good initial guess. Seeding it with the rail voltages of a matching cached state avoided stepping
  on the synthetic board, but no real board has confirmed it yet.

## Alternatives considered

### ngspice compiled to WebAssembly in the browser

Rejected because of the memory per session and the LGPL duties of shipping a modified engine.

### A TypeScript SPICE engine, such as deadboard's

Rejected because it was about ten times slower on large boards, and we would own every solver bug.

### The `ngspice` command in pipe mode

One `ngspice -p` process per session, driven over stdin. Rejected because the tested ngspice crashes
at start without an X display in every mode except one-shot batch, and the server has no display.

### libngspice through an FFI package in a Node child process

Rejected because it adds a native npm dependency and a Node runtime per session, and libngspice
reports a failed solve the same way to every caller, so FFI gives no better errors than the bridge.
