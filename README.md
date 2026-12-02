# Salesforce feature rollback — proof of concept

**Hypothesis:** if every feature ships a machine-readable *summary* of what it created or
changed, a GitHub Action can roll back **one** feature from a release, even when other
features in the same release changed the same metadata files. Most of the work stays
deterministic, and an AI (Claude Code on Amazon Bedrock with a dedicated skill) only
handles the files that features share.

## GitOps model (mirrors the real one)

```
master ──┬─────────────────────────────────────────────── squash(release) ── squash(rollback PR)
         │                                                    ▲                    ▲
         ├─ feature/FEAT-101 ─(TEST/Stage)─ squash ─┐         │                    │
         ├─ feature/FEAT-102 ─(TEST/Stage)─ squash ─┼─ release/2026.12.R1 ─────────┘
         └─ feature/FEAT-103 ─(TEST/Stage)─ squash ─┘                    feature-rollback action
```

- Everything is squash-merged, so feature-branch history is gone. The rollback never uses it.
- CD deploys each master commit's own delta (`HEAD~1 → HEAD`, via sfdx-git-delta). A rollback is
  just one more master commit, so **the normal CD deploys it**. No special deploy path.
- `release.json` holds the current release id. The master commit that last changed it is the
  **release commit**; its parent is the **baseline** (the org before the release).
- A feature can only be rolled back while its release is the current one.

## What each feature delivers

`features/<ID>.json` (schema: [features/feature-summary.schema.json](features/feature-summary.schema.json)):
every file under `force-app` it created/modified/deleted, *what* it changed inside modified
files, and which other features of the release it depends on. The
[summary check](.github/workflows/summary-check.yml) blocks a feature PR whose summary doesn't
match the files it actually changes.

## How the rollback works

[`feature-rollback.yml`](.github/workflows/feature-rollback.yml) (manual `workflow_dispatch`, input: feature id):

| Step | Who | What |
|---|---|---|
| Plan | [plan.mjs](scripts/rollback/plan.mjs) | Checks the feature is in the current release and not rolled back. Refuses if a live feature `dependsOn` it (or adds it, with *cascade*). Files only the target touched: **deleted** (created in release) or **restored to baseline**. Shared files: exported with baseline, release version and diff for the AI. |
| Surgical edit | Claude Code + [sf-feature-rollback skill](.claude/skills/sf-feature-rollback/SKILL.md) | For each shared file: current − target's hunks, everything else byte-identical. Can answer `blocked` instead of guessing. |
| Guardrails | [validate.mjs](scripts/rollback/validate.mjs) | Only planned files changed, XML valid, no leftover references to removed components, kept features' references still present. |
| Org check | [deploy-delta.sh](scripts/ci/deploy-delta.sh) `validate` | Check-only deploy of the rollback delta against prod, with local tests. |
| PR | `gh pr create` | Rollback branch → master with the full report. Merge = deploy. |

## The test release

| Feature | Creates | Modifies (shared) | Depends on |
|---|---|---|---|
| FEAT-101 Shipment priority | `Priority__c` picklist | Layout, `Shipment_User` perm set | – |
| FEAT-102 Tracking number | `Tracking_Number__c` | Layout, perm set, `ShipmentService`, `ShipmentServiceTest` | – |
| FEAT-103 Priority SLA | `ShipmentSlaCalculator` (+test) | perm set, `ShipmentService`, `ShipmentServiceTest` | FEAT-101 |

Scenarios to run:
1. Roll back **FEAT-102** → field deleted; AI removes it from layout, perm set, service and test; 101 and 103 intact.
2. Roll back **FEAT-101** → refused (FEAT-103 depends on it). With cascade → 101 + 103 removed, 102 intact.
3. Roll back **FEAT-103** → class deleted; AI edits perm set, service, test.
4. Two rollbacks in a row in the same release (e.g. 102 then 103).

Each AI result is compared against the "ground truth": the same release built without that feature.

## Results (2026-12-02, Claude Opus 4.6 on Bedrock, GitHub Actions)

| Scenario | Outcome | vs ground truth | Check-only deploy | AI cost |
|---|---|---|---|---|
| FEAT-102 alone ([#5](https://github.com/PedroPCouto/sf-feature-rollback-poc/pull/5), merged + deployed) | field deleted deterministically; AI edited service, test, layout, perm set | all files identical; the two Apex files (where `git merge-file` conflicts) checked by diff | ✅ | $0.47, 43 s, 25 turns |
| FEAT-101 alone | refused: FEAT-103 depends on it | as designed | – | – |
| FEAT-101 cascade (after 102) | 101 + 103 removed; no AI needed (102 already rolled back, so every shared file had no live owner) | `force-app` identical to baseline | ✅ | – |
| FEAT-103 alone, second rollback ([#6](https://github.com/PedroPCouto/sf-feature-rollback-poc/pull/6), merged + deployed) | 6 files deterministic; AI edited only the perm set | identical to baseline + FEAT-101 | ✅ | $0.36, 42 s, 14 turns |

Ground truth note: a feature branch that merged the release to resolve conflicts (FEAT-103 here) contains other features' code, so build ground truth from the release's squash commits, not from feature-branch tips.

## Demo

Release 2026.12.R2 (ten overlapping features) is set up for showing the three kinds of rollback. See [docs/DEMO.md](docs/DEMO.md).

## Setup

| What | Where |
|---|---|
| `SF_AUTH_URL` (secret) | sfdx auth URL of the "production" org (`sf org display --verbose`) |
| `AWS_BEDROCK_ROLE_ARN` (variable) | IAM role trusted by this repo through GitHub OIDC, allowed to invoke the Bedrock model |
| `AWS_REGION` (variable) | Bedrock region |
| `BEDROCK_MODEL_ID` (variable) | Bedrock model id / inference profile for Claude |
| `BEDROCK_SMALL_MODEL_ID` (variable, optional) | Bedrock id for Claude Code's small/fast model |

Gotchas found while setting it up:
- **GitHub OIDC subject.** Repos with immutable subjects send `repo:<owner>@<owner-id>/<repo>@<repo-id>:ref:...`. Check `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` and match that in the role's trust policy.
- **Bedrock + Anthropic.** The account must submit the Anthropic use case form once (`aws bedrock put-use-case-for-model-access`, or the console when first using a Claude model). Model availability differs per account; test with `aws bedrock-runtime converse` before choosing `BEDROCK_MODEL_ID`.
- **`SF_AUTH_URL`.** Recent Salesforce CLI versions print `sfdxAuthUrl` as `[REDACTED]`, so for CI prefer JWT login with a connected app / External Client App. In this PoC the org deploys (CD and check-only) were run locally with `scripts/ci/deploy-delta.sh` and the action ran with `validate_in_org=false`.
- **PR creation.** Without "Allow GitHub Actions to create and approve pull requests", the action prints a compare link instead of opening the PR.

## Running the planner locally

```bash
npm install
node scripts/rollback/plan.mjs FEAT-102      # writes rollback-work/, edits the working tree
# ... let Claude Code apply the skill locally, then:
node scripts/rollback/validate.mjs
git checkout -- . && git clean -fd force-app  # reset
```
