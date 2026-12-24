# Verification guide

Apply these rules when you add or change a journey, a law, or the project's verification guidance,
or when you choose how to check a change. The [testing guide](./testing.md) holds the rules for
placing and writing tests.

## What the project owns

- The project owns its verification guidance and scripts. Its index lists the user goals it
  covers, what affects each one, and how to check it. Include indirect effects through shared code.
- Keep setup, the journey index, evidence instructions, and cleanup in `verification/README.md`.
- Add `verification/journeys/` and `verification/laws/` when each gets its first entry.
- Unit tests stay beside their owner. Link to integration and end-to-end suites where they already
  live instead of moving them.
- Once `verification/` exists, `stomme check` requires `verification/README.md`.

## Journeys

- A journey describes a user goal: a known starting state, the user's actions, and the results
  anyone can observe on the running product.
- Name how to check each journey. A journey can be checked by a script, a browser test, or a manual
  run, and its check can change while the goal stays the same.
- Update an affected journey with the change that affects it. If the product breaks a journey,
  report the regression and keep the expectation.

## Laws

- A law states a lasting guarantee, such as never deleting a file the user did not select.
- Write the guarantee in `verification/laws/`, one law per file. Keep the checks that run only to
  hold a law in a `tests/laws/` folder, and name them from the law.
- Never add, change or remove a law in `verification/laws/` or `tests/laws/` without the owner's
  approval. A passing check covers only the cases it exercises, so weakening a law can hide a
  broken guarantee.
- Show that a law's check catches a realistic violation in isolation.

## Approving a law change

`stomme check` reports each added, edited, or deleted file in `verification/laws/` or in a
`tests/laws/` folder at any depth, against the merge base with the target branch. A rename out of a
law folder counts as a deletion, and a rename or copy into one as an addition.

After the owner approves the change, add the `stomme:law-change` label to the pull request. The
check reads labels from the GitHub event payload in `GITHUB_EVENT_PATH`, as it does for
[deleted test cases](./ratchet.md#approving-a-deleted-case). `stomme:deleted-tests` does not approve
a law change, and `stomme:law-change` does not approve a deleted test case.

Outside a pull request run, such as in a local run, a pre-commit hook or a merge queue run, the
check prints each law change as a notice and does not fail on it. The pull request still needs the
label. A run counts as a pull request run when `GITHUB_EVENT_NAME` is `pull_request` or
`pull_request_target`. If such a run cannot read its event file, no label approves a change and the
check fails on each law change. If Git cannot list the changes, the check fails in any run.

The label records approval. It does not show who gave it: anyone who can label the pull request can
add it. Get the owner's approval before you change a law, then add the label.

## Forms of verification

Choose evidence by what the change must prove. One run can answer several questions.

| Form           | Question                                                        |
| -------------- | --------------------------------------------------------------- |
| Static checks  | Does the code meet the project's lint and type rules?           |
| Tests          | Does the changed behavior match expectations?                   |
| Journeys       | Can a user complete the affected task?                          |
| Laws           | Do lasting guarantees still hold?                               |
| Code review    | What might the author have missed?                              |
| Independent QA | Can someone who did not make the change show the open outcomes? |

## Choosing a check

- State the promise first: the user goal or the guarantee. Then choose a check that can observe
  the result.

  | Check            | What it exercises                             |
  | ---------------- | --------------------------------------------- |
  | Unit test        | An isolated decision                          |
  | Integration test | Components working together across a boundary |
  | Browser test     | Behavior in a real browser                    |

- Before adding a permanent check, name the failure that existing checks miss. Choose the cheapest
  check that reliably catches it, counting upkeep and run time. When two reliable checks cost the
  same, prefer the one that compares the observed result with the expected one automatically.
- For a regression test or a check for a new feature, see the expected failure before the change.
  A setup error does not show that the check works.
- Use formal verification only for an important guarantee that ordinary tests check poorly, such as
  retries and concurrent operations. State the model's assumptions, its bounds, and how it connects
  to the code.
