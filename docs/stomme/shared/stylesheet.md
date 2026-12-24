# Stylesheet guide

Apply these rules when you add or edit CSS. A project opts in to the Stylelint check of these rules
through `@sqve/stomme-style`. The package's README holds the steps.

- Put one blank line between blocks.
- Nest at most one level deep. An at-rule with a block, such as `@media`, counts as a level unless it
  sits at the top of the file. Do not wrap rules in stacked at-rules. Put a file in a layer where you
  import it, as in `@import './button.css' layer(kit)`.
- Write an import as a string: `@import './button.css'`, not `@import url('./button.css')`.
- Give each `stylelint-disable` comment a reason after `--`. Prefer fixing the style.
- Run the project's style fix command first. It adds the blank lines. Fix what it still reports by
  hand.
- Follow the project's own rules for class names, tokens, and colors.
