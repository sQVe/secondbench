# ADR 0023: Name five shared roles

**Date**: 2026-12-18\
**Status**: Accepted

## Context

Some parts recur in every project with the same shape: the core that holds the domain, the user
interface, the command line entry, and so on. When each project names these parts its own way, a
shared rule such as "the command line does not depend on UI code" cannot name them. Capabilities
differ from project to project.

## Decision

The shared roles are exactly `core`, `ui`, `kit`, `app`, and `cli`. A project maps each role it has
to one path in the `[roles]` table of `stomme.toml`. The role list is closed, so a shared rule can
rely on it. Adding a role is a change to this ADR. Capability names stay with the project. The
[structure guide](../structure.md#roles) holds the rules for each role.

## Consequences

Shared rules can say which roles may depend on which, and every project reads those rules the same
way. A project with roles and no module rows still has its role directions checked. A project whose
parts do not fit the five roles must map its paths to the closest ones, or leave a part outside
every role.

## Alternatives considered

Letting each project pick its own role names means shared rules cannot name the parts they
constrain.

Requiring a role's folder to match the role name or end with `-<role>` forced a project that maps a
role to `src` to record an exception. The `[roles]` table already names each role's path.

Shared names for common capabilities, such as a store or a sync module, would fit some projects and
mislead others, because capabilities differ.
