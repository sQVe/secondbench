# Architecture decision records

Record lasting decisions and their reasons, not how a feature works. Follow
[shared ADR 0001](../stomme/shared/adr/0001-documentation-scope.md) and the
[template](./TEMPLATE.md). The shared ADRs in
[docs/stomme/shared/adr](../stomme/shared/adr/README.md) already decide module structure, file
names, results, tests and compatibility; project ADRs do not repeat them.

## Index

- [0001: Realism means behavior, checked per diagnostic decision](./0001-realism-means-behavior.md)
- [0002: Native ngspice sessions on the server, with cached readings](./0002-ngspice-sessions-on-the-server.md)
- [0003: Own MIT part-model library with provenance per value](./0003-own-part-model-library.md)
- [0004: Real open KiCad boards first, in board packs with their own licences](./0004-open-kicad-boards-first.md)
- [0005: AI cases are chosen from simulator-enumerated faults](./0005-ai-cases-from-enumerated-faults.md)
- [0006: Better Auth on the server, login required](./0006-better-auth-on-the-server.md)
- [0007: One package with stomme roles; the server sits outside them](./0007-one-package-with-stomme-roles.md)
- [0008: React and three.js render the bench views](./0008-react-and-threejs-views.md)
- [0009: No changesets](./0009-no-changesets.md)

## Retired

| ADR | Title | Replaced by | Last commit |
| --- | ----- | ----------- | ----------- |
