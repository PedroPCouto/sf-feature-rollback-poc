#!/usr/bin/env bash
# Deploy (or check-only validate) the metadata delta between two commits.
# Mirrors the production CD: HEAD~1 -> HEAD of master, deletions become post-destructive changes.
#
# Usage: deploy-delta.sh <deploy|validate> [from=HEAD~1] [to=HEAD]
# Env:   SF_TARGET_ORG (default: prod)
set -euo pipefail

MODE="${1:?usage: deploy-delta.sh <deploy|validate> [from] [to]}"
FROM="${2:-HEAD~1}"
TO="${3:-HEAD}"
ORG="${SF_TARGET_ORG:-prod}"
OUT=.delta

rm -rf "$OUT" && mkdir -p "$OUT"
sf sgd source delta --from "$FROM" --to "$TO" --output-dir "$OUT" --source-dir force-app --generate-delta

PKG="$OUT/package/package.xml"
DES="$OUT/destructiveChanges/destructiveChanges.xml"
has_members() { [ -f "$1" ] && grep -q "<members>" "$1"; }

echo "--- package.xml";            cat "$PKG" || true
echo "--- destructiveChanges.xml"; cat "$DES" || true

if ! has_members "$PKG" && ! has_members "$DES"; then
  echo "No metadata changes between $FROM and $TO. Nothing to $MODE."
  exit 0
fi

ARGS=(--target-org "$ORG" --manifest "$PKG" --wait 60 --verbose)
has_members "$DES" && ARGS+=(--post-destructive-changes "$DES")

# Production requires tests whenever Apex is deployed or deleted.
if grep -qE "<name>Apex(Class|Trigger)</name>" "$PKG" "$DES" 2>/dev/null || [ "$MODE" = validate ]; then
  ARGS+=(--test-level RunLocalTests)
else
  ARGS+=(--test-level NoTestRun)
fi

if [ "$MODE" = validate ]; then
  sf project deploy validate "${ARGS[@]}"
else
  sf project deploy start "${ARGS[@]}"
fi
