# ADR 0011: The server owns each bench session; the browser holds a projection

**Date**: 2026-12-06\
**Status**: Accepted\
**Related**: [ADR 0001 (Realism means behavior)](./0001-realism-means-behavior.md),
[ADR 0002 (ngspice sessions on the server)](./0002-ngspice-sessions-on-the-server.md),
[ADR 0007 (One package with stomme roles)](./0007-one-package-with-stomme-roles.md)

## Context

Every reading must come from one simulated fault state, so the 2D view, 3D view, schematic and every
instrument agree. The fault state is the answer to the case, readings come from ngspice on the
server, and each reading is cached by the state that determines it. The browser therefore cannot
hold the true bench. Readings arrive late and out of order, panels unmount while commands are in
flight, and Effect UI restores old query results on Back. Heat, freeze spray and charging capacitors
change over time, so the bench needs a clock that replays the same way.

## Decision

The server owns each bench session as an event log. The browser holds one learner-visible projection
of it, and every view reads that projection.

### Session

- Commands (power, probe, rework, inject) produce numbered events. The session state is a pure fold
  of them, and it holds the fault state, which never leaves the server.
- Each event records the simulated time since the previous event. The server measures it and caps it
  at the end of the trajectory in force. Replay uses the recorded time, never the wall clock.
- A time-varying reading is one server answer: a trajectory from the state at that event. The
  browser plays it back, and the next event that changes the circuit ends it.
- Each session records the board, model library, instrument model, engine and event Schema versions.
  When a deploy changes any of them, the server answers `SessionOutdated` and the learner restarts
  the case. Old events are never re-folded on new code.
- The RPC handshake rejects a client built for another `src/core/api` version.

### Readings and commands

- Each reading carries a state key that the server computes from the folded state the reading
  depends on, plus the versions ADR 0002 names. The readings cache and the freshness check both use
  it, so moving one probe does not mark another instrument pending.
- Every command carries an ID that lives as long as the session. A repeated ID returns the original
  outcome and is never applied twice.
- Input in motion, such as a dragged lead or a turning knob, stays in the browser. Only a contact or
  a release becomes a command.
- A pure `applyPending(projection, commandsInFlight)` in `src/core/bench` shows sent commands until
  the server confirms them, so a released lead does not snap back.

### Projection

- `PlayerBench` is the session state without faults. A pure function in `src/core/bench` marks a
  reading current only when its key matches, the link is up, and the server has confirmed the
  session and its latest sequence since the page loaded or reconnected. Otherwise the reading shows
  pending.
- The projection never rolls back: a snapshot older than the latest applied sequence is dropped.
- One `Bench` interface has two Layers. The session Layer runs in the server, the CLI and tests, and
  reaches ngspice through a `Simulation` port. The remote Layer runs in the browser over Effect RPC
  and holds the command outbox, so closing a panel does not interrupt a sent command.
- Panels read the projection through one shared stream and never copy bench state into their own
  Models.

### Boundaries

- RPC and command Schemas live in `src/core/api` and reference only `PlayerBench`.
- The browser, the server and the CLI encode and decode each message with the same Schema.
- Browser code may not import `src/core/faults`, `circuit`, `library`, `session` or `thermal`. A
  lint rule enforces this, and a bundle test searches the browser bundle for a marker string
  exported from `src/core/faults`.

## Consequences

### Positive

- The CLI, the tests and the browser see the same fold and the same readings.
- The event log gives replay after reload, cache keys and solver traces from one source.
- A late, restored or replayed reading never shows as current.

### Negative

- Every probe and rework needs a round trip to the server, and the game cannot run offline.
- A deploy that changes a model restarts every open case.
- Fault secrecy only stops casual peeking if the cases live in the public repository.

## Alternatives considered

### Bench state in component Models

Each panel keeps the bench state it shows. Rejected because panels would disagree, and bench logic
would import an unstable UI package.

### A full bench simulation in the browser

The browser holds the whole bench and solves it. Rejected because ngspice runs on the server and the
fault state must not reach the browser.
