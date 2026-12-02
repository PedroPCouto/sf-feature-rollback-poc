#!/usr/bin/env node
/**
 * Deterministic guardrails run AFTER the AI edited the shared files.
 * The org check-only deploy (scripts/ci/deploy-delta.sh validate) is the final gate;
 * these checks catch the cheap mistakes before spending an org validation.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { XMLValidator } from 'fast-xml-parser';
import { WORK_DIR, readJson, writeFile, summaryPath, gitOrNull } from './lib.mjs';

const plan = readJson(`${WORK_DIR}/plan.json`);
const errors = [];
const notes = [];

// 1. The agent reported success
if (plan.aiTasks.length) {
  const resultFile = `${WORK_DIR}/ai-result.json`;
  if (!fs.existsSync(resultFile)) {
    errors.push('The AI step did not write rollback-work/ai-result.json.');
  } else {
    const result = readJson(resultFile);
    if (result.status !== 'ok') errors.push(`The AI step reported status "${result.status}": ${(result.issues || []).join(' | ')}`);
    const done = new Set((result.files || []).map((f) => f.file));
    for (const t of plan.aiTasks) if (!done.has(t.file)) errors.push(`The AI step did not report on \`${t.file}\`.`);
  }
}

// 2. Only expected files changed
const allowed = new Set([
  ...plan.deterministic.map((d) => d.file),
  ...plan.aiTasks.map((t) => t.file),
  ...plan.rollingBack.map(summaryPath),
]);
const status = execFileSync('git', ['status', '--porcelain', '-z', '--untracked-files=all'], { encoding: 'utf8' })
  .split('\0').filter(Boolean).map((e) => e.slice(3));
for (const f of status) if (!allowed.has(f)) errors.push(`Unexpected change outside the rollback plan: \`${f}\`.`);

// 3. XML is well formed
for (const f of status) {
  if (!f.endsWith('.xml') || !fs.existsSync(f)) continue;
  const res = XMLValidator.validate(fs.readFileSync(f, 'utf8'));
  if (res !== true) errors.push(`\`${f}\` is not valid XML: ${res.err.msg} (line ${res.err.line}).`);
}

// 4. Apex braces still balance in edited classes (cheap syntax smoke test)
for (const t of plan.aiTasks) {
  if (!/\.(cls|trigger)$/.test(t.file) || !fs.existsSync(t.file)) continue;
  const src = fs.readFileSync(t.file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'(?:\\.|[^'\\])*'/g, "''");
  const open = (src.match(/\{/g) || []).length;
  const close = (src.match(/\}/g) || []).length;
  if (open !== close) errors.push(`\`${t.file}\` has unbalanced braces (${open} { vs ${close} }).`);
}

// 5. Nothing still references what was removed
const listFiles = () => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'force-app'], { encoding: 'utf8' })
  .split('\0').filter((f) => f && fs.existsSync(f));
const files = listFiles();
for (const { feature, token, component } of plan.guardrails.removedTokens) {
  const re = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  for (const f of files) {
    if (!re.test(fs.readFileSync(f, 'utf8'))) continue;
    const before = gitOrNull('show', `${plan.baselineCommit}:${f}`);
    if (before && re.test(before)) continue; // name existed before the release
    errors.push(`\`${f}\` still references \`${token}\` (${component}, created by ${feature}). Either the edit missed it or a feature depends on ${feature} without declaring it.`);
  }
}

// 6. What kept features added to shared files is still there
for (const t of plan.aiTasks) {
  if (!t.context.atRelease || !fs.existsSync(t.file)) continue;
  const atRelease = fs.readFileSync(t.context.atRelease, 'utf8');
  const now = fs.readFileSync(t.file, 'utf8');
  for (const { feature, token, component } of plan.guardrails.keptTokens) {
    const re = new RegExp(`\\b${token}\\b`);
    if (re.test(atRelease) && !re.test(now)) {
      errors.push(`\`${t.file}\` lost its reference to \`${token}\` (${component}, kept feature ${feature}).`);
    }
  }
}

notes.push(`Changed files: ${status.length}`);
const md = ['### Guardrails', '', errors.length ? errors.map((e) => `- ❌ ${e}`).join('\n') : '- ✅ All deterministic checks passed', '', ...notes.map((n) => `_${n}_`)].join('\n');
writeFile(`${WORK_DIR}/validation.md`, md + '\n');
console.log(md);
if (errors.length) {
  errors.forEach((e) => console.error(`::error::${e}`));
  process.exit(1);
}
