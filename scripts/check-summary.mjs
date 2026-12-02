#!/usr/bin/env node
/**
 * PR gate for feature/<ID> -> release/*: the feature summary must exist and describe
 * exactly the metadata files the branch changes. This is what makes a later rollback
 * cheap: the rollback trusts the summaries instead of re-discovering ownership.
 *
 * Usage: node scripts/check-summary.mjs <FEATURE-ID> <base-ref>
 */
import fs from 'node:fs';
import { git, lines, summaryPath, isSummaryFile } from './rollback/lib.mjs';

const [featureId, baseRef] = process.argv.slice(2);
if (!featureId || !baseRef) {
  console.error('Usage: check-summary.mjs <FEATURE-ID> <base-ref>');
  process.exit(2);
}

const errors = [];
const file = summaryPath(featureId);
if (!fs.existsSync(file)) {
  console.error(`::error::Missing ${file}. Every feature must deliver a summary (see features/README.md).`);
  process.exit(1);
}

let s;
try {
  s = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`::error::${file} is not valid JSON: ${e.message}`);
  process.exit(1);
}

for (const k of ['id', 'title', 'description', 'dependsOn', 'components']) if (s[k] === undefined) errors.push(`${file}: missing "${k}".`);
if (s.id !== featureId) errors.push(`${file}: id is "${s.id}", expected "${featureId}".`);
if (s.rollback) errors.push(`${file}: "rollback" is set by the rollback action only.`);
for (const [i, c] of (s.components || []).entries()) {
  for (const k of ['type', 'name', 'file', 'action']) if (!c[k]) errors.push(`${file}: components[${i}] missing "${k}".`);
  if (!['created', 'modified', 'deleted'].includes(c.action)) errors.push(`${file}: components[${i}].action must be created|modified|deleted.`);
  if (c.action === 'modified' && !c.changes) errors.push(`${file}: components[${i}] (${c.name}) is "modified" but has no "changes" description.`);
}

const range = `${baseRef}...HEAD`;
const changed = new Map();
for (const l of lines(git('diff', '--name-status', '--no-renames', range, '--', 'force-app'))) {
  const [st, f] = l.split('\t');
  changed.set(f, st);
}
const declared = new Map((s.components || []).map((c) => [c.file, c]));
const expected = { A: 'created', M: 'modified', D: 'deleted' };

for (const [f, st] of changed) {
  const c = declared.get(f);
  if (!c) errors.push(`\`${f}\` is changed by this branch but not declared in ${file}.`);
  else if (expected[st] && c.action !== expected[st]) errors.push(`\`${f}\` is ${expected[st]} by this branch but declared as "${c.action}".`);
}
for (const f of declared.keys()) if (!changed.has(f)) errors.push(`\`${f}\` is declared in ${file} but this branch does not change it.`);

const otherSummaries = lines(git('diff', '--name-only', range, '--', 'features')).filter((f) => isSummaryFile(f) && f !== file);
if (otherSummaries.length) errors.push(`This branch changes other features' summaries: ${otherSummaries.join(', ')}.`);

for (const d of s.dependsOn || []) {
  if (!fs.existsSync(summaryPath(d.feature))) console.log(`::warning::${featureId} depends on ${d.feature}, which is not in the release branch yet. Merge it first.`);
}

if (errors.length) {
  errors.forEach((e) => console.error(`::error::${e}`));
  process.exit(1);
}
console.log(`${file} matches the ${changed.size} metadata file(s) this branch changes.`);
