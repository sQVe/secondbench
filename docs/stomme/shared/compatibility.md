# Compatibility guide

Apply these rules to a program that saves a file and parses it again. The
[coding guide](./coding.md#drop-backwards-compatibility-by-default) holds the rules for changing an
interface.

## Version each saved format

- A saved file is a record when the program parses it again, in this run or a later one. A write-only
  diagnostic file that no code reads back needs no version.
- Each record format has its own version in a `version` field. The version names the format only,
  never another value the reader can derive.
- Any change to the saved fields changes the version, including a new optional field.
- Readers stay strict and reject unknown fields.
- A reader classifies each record by version as current, previous and supported, retired, or newer.
  It reads the first two and skips the others with a notice that names the fix.
- A record that claims a known version but fails its schema is malformed. The reader reports it, and
  no unreadable record stops an operation that does not need it.
