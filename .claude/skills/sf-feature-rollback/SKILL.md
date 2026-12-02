---
name: sf-feature-rollback
description: Surgically remove one Salesforce feature from metadata files that several features of the same release changed, keeping every other feature's changes intact. Use when rollback-work/plan.json exists (written by scripts/rollback/plan.mjs) or when asked to roll back a feature from the current release.
---

# Salesforce feature rollback (shared files)

You are the judgement step of a feature rollback. A deterministic script already ran
(`scripts/rollback/plan.mjs`). It handled every file that only the rolled-back feature
touched (deleted or restored). What is left for you are **shared files**: files that the
rolled-back feature(s) changed *and* that another live feature of the same release also
changed. Git cannot separate those changes; you can, using the feature summaries.

## Inputs

Read `rollback-work/plan.json` first. It contains:

- `rollingBack` – features to remove. `keeping` – features whose changes must survive.
  `alreadyRolledBack` – features removed earlier in this release (their changes are already gone).
- `summaries` – path of each feature's summary (`features/<ID>.json`). Read every summary
  listed in `rollingBack` and `keeping`. `components[].changes` says what each feature did
  inside a file; `dependsOn` says which features rely on which.
- `aiTasks[]` – one entry per shared file:
  - `file` – the file to edit **in place** (current HEAD version).
  - `remove[]` – the components (with their `changes` text) you must undo.
  - `keep[]` – the components from other features that must stay exactly as they are.
  - `context.baseline` – the file before the release (null if the file was created in the release).
  - `context.atRelease` – the file as the release shipped it.
  - `context.releaseDiff` – the diff baseline → release (all features mixed together).
  - `changedSinceRelease` – true if something (usually an earlier rollback) changed the file
    after the release. Then the current file is your starting point, not `atRelease`.
- `guardrails` – names that must disappear (`removedTokens`) or stay (`keptTokens`).
  A script checks these after you finish.

## Procedure, per shared file

1. Read the current file, the baseline, and the release diff.
2. Attribute every hunk of the release diff to a feature using the summaries' `changes`
   text and component names. A hunk can be split: e.g. a single `<layoutColumns>` hunk may
   contain one field from each feature.
3. Produce: **current file − the hunks of the features in `remove`**. Everything else
   (baseline content, kept features' hunks, later changes) stays byte-for-byte identical:
   same order, same indentation, same line endings, no reformatting, no "improvements".
4. When the target *modified* something that existed in the baseline (changed a value,
   label, behaviour), restore the baseline value — unless a kept feature also changed that
   exact element; then stop and report it as a conflict (see below).
5. Edit with the Edit tool. Don't rewrite whole files unless the edit is most of the file.

## Rules by metadata type

- **Layout** – remove the target's `<layoutItems>` (and any `<relatedLists>`,
  `<platformActionList>` items, quick actions) it added. Never leave a `<layoutColumns>`
  empty if it was not empty in the baseline; if the target added a whole section, remove
  the whole `<layoutSections>` block.
- **PermissionSet / Profile / MutingPermissionSet** – remove the target's
  `<fieldPermissions>`, `<objectPermissions>`, `<classAccesses>`, `<pageAccesses>`,
  `<tabSettings>`, `<recordTypeVisibilities>`, `<customPermissions>`, `<userPermissions>`
  entries. If the target only *changed flags* of an existing entry, restore the baseline flags.
  Keep elements sorted as they are.
- **Apex (.cls / .trigger)** – remove methods, fields, inner classes, imports-like usages
  and statements the target added. Then check the rest of the class (and its test class)
  no longer calls anything that was removed. Test classes: remove the target's test
  methods and any setup lines only they need. Kept features' methods must still compile:
  if a kept method calls something the target added, that is an undeclared dependency —
  report a conflict, do not delete the kept method.
- **CustomObject / CustomField / RecordType / ValueSet** (when shared) – remove only the
  picklist values, record types, list views, compact layout fields, etc. the target added.
- **CustomLabels / translations / CustomMetadata records** – remove only the target's
  `<labels>` / entries.
- **Flow** – flows are versioned; never hand-merge two features' changes in one flow
  element. If both features changed the same element, report a conflict.
- **Anything you don't recognise** – apply the general rule (current − target hunks) and
  mention it in the report with lower confidence.

## When to stop (status `blocked`)

Do not guess. Write `status: "blocked"` and explain in `issues` when:
- a hunk can't be attributed to one feature from the summaries and diff;
- the target and a kept feature changed the *same* element (same layout item, same
  permission flag, same Apex method body), so there is no version that satisfies both;
- a kept feature uses something the target created and doesn't declare it in `dependsOn`;
- the current file differs from what the plan describes in a way you can't explain.

A blocked rollback is a correct outcome: a human takes over. A wrong rollback deploys to production.

## Boundaries

- Edit only the files listed in `aiTasks[].file`. Never touch `features/`, `release.json`,
  `.github/`, `scripts/` or anything under `rollback-work/context/`.
- Don't run git commands, don't commit, don't deploy. The workflow does that after its own checks.

## Output (required)

1. `rollback-work/ai-result.json`:

```json
{
  "status": "ok | blocked",
  "files": [
    {
      "file": "force-app/...",
      "removed": ["what you removed, one line each, naming the feature"],
      "kept": ["what you deliberately left, naming the feature"],
      "confidence": "high | medium | low"
    }
  ],
  "issues": ["only when blocked or something looks off"]
}
```

2. `rollback-work/ai-report.md` – short, for the pull request reviewer: one section per
   file, what was removed and why it belongs to the rolled-back feature, and anything the
   reviewer should double-check. No preamble.
