# secondbench

Build board-level repair experience without buying faulty boards.

secondbench is a free, open-source electronics repair simulator. You open a real board, read the
customer's complaint, probe it with simulated instruments, rework it and prove the fix. Every
reading comes from one simulated fault state, so all instruments agree, and the numbers stay
plausible to an experienced repair technician.

## Learn more

- [Development](docs/development.md): local setup and the full check.
- [Architecture decision records](docs/adr/README.md): lasting decisions and the reasons behind
  them.
- [Application design](docs/design/README.md): the bench design direction, mockup and research.

## Licence

The code is [MIT](LICENSE). The part-model library is MIT too, and each board pack in
`boards/<board>/` carries its own licence and notices.
