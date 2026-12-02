# Demo: rolling back one feature from a release

Release **2026.12.R2** (PR #17) is on master and deployed to the demo org. It holds ten features
that overlap on purpose. Every rollback run only **opens a PR**; master and the org do not change
unless you merge it. So you can run each scenario as often as you like and close the PR afterwards.

## The release

| Feature | What it does | Creates | Also changes (shared files) | Depends on |
|---|---|---|---|---|
| FEAT-201 | Delivery notes | `Delivery_Notes__c` | layout, perm set | – |
| FEAT-202 | Package weight | `Weight_Kg__c` | layout, perm set, `ShipmentService.totalWeightKg` + test | – |
| FEAT-203 | Shipping cost calculator | `ShippingCostCalculator` + test | perm set | **FEAT-202** |
| FEAT-204 | Express surcharge | `Express__c` | **`ShippingCostCalculator.costFor`** (FEAT-203's class) + its test, layout, perm set | **FEAT-203** |
| FEAT-205 | Shipping label formatter | `ShipmentLabelFormatter` + test | – | – |
| FEAT-206 | Mark shipments delivered | – | `ShipmentService.markDelivered` + test | – |
| FEAT-207 | Expected delivery / delayed list | `Expected_Delivery__c` | layout, perm set, `ShipmentService.findDelayed` + test | – |
| FEAT-208 | Insurance flag | `Insured__c` | layout, perm set | – |
| FEAT-209 | Weight must be positive | validation rule | – | **FEAT-202** |
| FEAT-210 | Carrier tracking links | `CarrierTrackingUrl` + test | – | – |

Dependency chain: FEAT-204 → FEAT-203 → FEAT-202 ← FEAT-209.

Run the scenarios in this order: 1 clean, 2 same file, 3 dependencies. If you merge the PRs to show
the org, the dependency cascade must come last, because it would also remove FEAT-204.
The slides for the demo are generated outside the repo (they contain the logins).

## Before the demo (about 5 minutes)

1. Log in to AWS: `aws sso login --sso-session PedroPaivaSession`.
2. Turn Bedrock on for a few hours. It turns itself off after that, even if you forget to turn it off:
   ```bash
   AWS_PROFILE=financas bash scripts/aws/bedrock-access.sh up 4
   ```
3. Open in browser tabs:
   - the org: **App Launcher → Shipments → All**, and record **SHP-0001** (it shows every R2 field);
   - GitHub → Actions → **Feature rollback**;
   - the release PR #17 ("Files changed" shows the shared files).
4. Optional dry run without AI, on your machine: `node scripts/rollback/plan.mjs FEAT-204`, then
   `git checkout -- . && git clean -fd force-app features && rm -rf rollback-work`.

## Scenario 1: clean rollback (FEAT-205 or FEAT-210)

*Story:* the label formatter is wrong; take it out.

- Run the workflow with `feature = FEAT-205`, `cascade = false`, `validate_in_org = false`.
- **What to show:**
  - the plan step: 4 files to delete, **0 files sent to the AI**;
  - the Claude step is skipped, so it costs nothing and finishes in about a minute;
  - the PR diff: the two classes disappear, plus a `rollback` note in `features/FEAT-205.json`.
- **Point to make:** most rollbacks are like this. The summaries let a plain script do them.

## Scenario 2: two features in the same file (FEAT-204)

*Story:* express pricing must go, but the cost calculator stays.

- Run with `feature = FEAT-204`, `cascade = false`.
- Show `ShippingCostCalculator.cls` in the PR. FEAT-203 created it and FEAT-204 edited it. The AI
  removes only the `EXPRESS_SURCHARGE` constant and the `if (shipment.Express__c == true)` block,
  plus the test `expressAddsSurcharge`. The base-fee logic is untouched.
- Also show the layout: only the Express item goes. Weight (FEAT-202, just above it) and Insured
  (FEAT-208, just below it) stay.
- **Point to make:** `git revert` of FEAT-204's commit **conflicts** in the layout and the perm set,
  because neighbouring lines belong to other features. The summaries tell the AI which lines are
  whose.
- Before this run, try `FEAT-203` alone: refused because FEAT-204 depends on it.
- **Code-only alternative:** FEAT-206 (`markDelivered`, between FEAT-202's and FEAT-207's methods
  in `ShipmentService`; `git revert` conflicts there too).

## Scenario 3: rollback with dependencies (FEAT-202)

*Story:* the weight field was a mistake.

1. Run with `feature = FEAT-202`, `cascade = false`.
   - It **fails on purpose**. The log names FEAT-203 and FEAT-209 and quotes *why* each depends on
     FEAT-202. The reasons come from their summaries.
2. Run again with `feature = FEAT-202`, `cascade = true`.
   - The plan rolls back **FEAT-202, 203 and 209** together (FEAT-204 is already rolled back in
     scenario 2; run before it, the cascade would include FEAT-204 too).
   - The script deletes the calculator classes, the Weight field and the validation rule.
   - The AI gets 4 shared files and keeps FEAT-201, 206, 207 and 208 inside them.
- **What to show:** the PR diff. `ShipmentService` loses only `totalWeightKg`; `markDelivered` and
  `findDelayed` stay. The layout loses Weight; Delivery Notes, Expected Delivery and
  Insured stay.

## Showing the result in the org (optional)

The action does not deploy. To show a rollback landing in the org:
1. Squash-merge the PR.
2. On your machine:
   ```bash
   git pull && SF_TARGET_ORG=poc-prod bash scripts/ci/deploy-delta.sh deploy HEAD~1 HEAD
   ```
   This is the same HEAD~1 → HEAD deploy that CD does.
3. Refresh SHP-0001: the field is gone.

After a merge, that feature is rolled back for good in this release. To repeat the demo, create a
new release (see "Resetting").

## After the demo

1. Close the rollback PRs you did not merge, and delete their `rollback/*` branches.
2. Bedrock costs about $0.30–0.60 per AI run with Opus 4.6.
3. Turn Bedrock off: `AWS_PROFILE=financas bash scripts/aws/bedrock-access.sh down`.

## Notes

- The org deploys run from your machine: the Salesforce CLI shows the org login URL as
  `[REDACTED]`, so the workflow has no org credentials and runs with `validate_in_org = false`. The
  check-only deploy is `SF_TARGET_ORG=poc-prod bash scripts/ci/deploy-delta.sh validate HEAD~1 HEAD`
  on the rollback branch.
- Without "Allow GitHub Actions to create and approve pull requests" (repo settings), the action
  prints a compare link instead of opening the PR. Open it from there, or enable the setting.
- Known gap: the leftover-reference guardrail only tracks names a feature **created**. For a feature
  that only adds a method to an existing class (FEAT-206), review the diff yourself.
- Resetting: rollbacks only apply to the current release, so to rerun a merged scenario, cut a new
  release. A release is a new `release.json` id plus squash-merged feature PRs.
