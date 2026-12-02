#!/usr/bin/env node
/**
 * Deterministic half of a feature rollback.
 *
 * Usage: node scripts/rollback/plan.mjs <FEATURE-ID> [--cascade]
 *
 * 1. Checks the feature shipped in the current release (release.json) and is not rolled back yet.
 * 2. Checks no other live feature in the release depends on it (or, with --cascade, adds them).
 * 3. For every file the feature(s) touched:
 *      - only touched by the target, created in the release -> delete it
 *      - only touched by the target, existed before          -> restore the pre-release version
 *      - also touched by another live feature in the release -> leave for the AI (surgical edit)
 * 4. Exports everything the AI needs into rollback-work/ (pre-release and release versions,
 *    diffs, a plan.json) so the agent reads files instead of re-deriving history.
 * 5. Marks the target summaries as rolled back.
 *
 * It never uses feature-branch history (it is squashed away). It only uses master's own
 * commits: the release commit (last change to release.json) and its parent (the baseline).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  WORK_DIR, git, gitOrNull, lines, readJson, writeFile, writeJson,
  summaryPath, currentRelease, referenceToken,
} from './lib.mjs';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
const cascade = args.includes('--cascade');
if (!target) {
  console.error('Usage: plan.mjs <FEATURE-ID> [--cascade]');
  process.exit(2);
}

function fail(msg) {
  console.error(`::error::${msg}`);
  writeFile(`${WORK_DIR}/report.md`, `## Rollback refused\n\n${msg}\n`);
  process.exit(1);
}

fs.rmSync(WORK_DIR, { recursive: true, force: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

// ---------------------------------------------------------------- release scope
const release = currentRelease();
if (!release.featureIds.includes(target)) {
  fail(`${target} did not ship in the current release (${release.id}). Features in this release: ${release.featureIds.join(', ') || 'none'}. A feature can only be rolled back in the release it was deployed in.`);
}

const summaries = Object.fromEntries(release.featureIds.map((id) => [id, readJson(summaryPath(id))]));
const isLive = (id) => !summaries[id].rollback;
if (!isLive(target)) fail(`${target} was already rolled back (${summaries[target].rollback.date}).`);

// ---------------------------------------------------------------- dependencies
const targets = new Set([target]);
const dependentsOf = (id) => release.featureIds.filter((other) =>
  other !== id && isLive(other) && (summaries[other].dependsOn || []).some((d) => d.feature === id));

for (let changed = true; changed;) {
  changed = false;
  for (const id of [...targets]) {
    const blocking = dependentsOf(id).filter((d) => !targets.has(d));
    if (!blocking.length) continue;
    if (!cascade) {
      const why = blocking.map((d) => {
        const r = summaries[d].dependsOn.find((x) => x.feature === id).reason;
        return `- **${d}** (${summaries[d].title}) depends on ${id}: ${r}`;
      }).join('\n');
      fail(`${id} cannot be rolled back alone. Live features in ${release.id} depend on it:\n\n${why}\n\nRe-run with cascade enabled to roll them back together, or roll them back first.`);
    }
    blocking.forEach((d) => targets.add(d));
    changed = true;
  }
}
const keep = release.featureIds.filter((id) => isLive(id) && !targets.has(id));

// ---------------------------------------------------------------- file ownership
const releaseChanges = new Map(); // file -> A/M/D (baseline -> release commit)
for (const l of lines(git('diff', '--name-status', '--no-renames', release.baseline, release.releaseCommit, '--', 'force-app'))) {
  const [status, file] = l.split('\t');
  releaseChanges.set(file, status);
}

const owners = new Map(); // file -> [{feature, component}]
for (const id of release.featureIds) {
  for (const c of summaries[id].components) {
    if (!owners.has(c.file)) owners.set(c.file, []);
    owners.get(c.file).push({ feature: id, component: c });
  }
}

const warnings = [];
for (const file of releaseChanges.keys()) {
  if (!owners.has(file)) warnings.push(`\`${file}\` changed in ${release.id} but no feature summary declares it. It was not touched.`);
}

const existsAt = (rev, file) => gitOrNull('cat-file', '-e', `${rev}:${file}`) !== null;
const show = (rev, file) => gitOrNull('show', `${rev}:${file}`);

const deterministic = [];
const aiTasks = [];
const targetFiles = new Set();
for (const id of targets) for (const c of summaries[id].components) targetFiles.add(c.file);

for (const file of [...targetFiles].sort()) {
  const fileOwners = owners.get(file);
  const mine = fileOwners.filter((o) => targets.has(o.feature));
  const others = fileOwners.filter((o) => keep.includes(o.feature));
  const inBaseline = existsAt(release.baseline, file);
  const inHead = fs.existsSync(file);

  if (!releaseChanges.has(file)) {
    warnings.push(`\`${file}\` is declared by ${mine.map((m) => m.feature).join(', ')} but did not change in ${release.id}. Summary may be inaccurate.`);
  }

  if (!others.length) {
    if (!inBaseline) {
      if (inHead) fs.rmSync(file);
      deterministic.push({ file, action: 'delete', reason: `created in ${release.id} only by ${mine.map((m) => m.feature).join(', ')}` });
    } else {
      writeFile(file, show(release.baseline, file));
      deterministic.push({ file, action: 'restore-baseline', reason: `only ${mine.map((m) => m.feature).join(', ')} changed it in ${release.id}` });
    }
    continue;
  }

  // Shared file: export context for the agent.
  const ctx = (kind) => `${WORK_DIR}/context/${kind}/${file}`;
  if (inBaseline) writeFile(ctx('baseline'), show(release.baseline, file));
  const atRelease = show(release.releaseCommit, file);
  if (atRelease !== null) writeFile(ctx('at-release'), atRelease);
  const diff = git('diff', release.baseline, release.releaseCommit, '--', file);
  writeFile(`${WORK_DIR}/context/diffs/${file}.diff`, diff + '\n');
  const changedSinceRelease = lines(git('diff', '--name-only', release.releaseCommit, 'HEAD', '--', file)).length > 0;

  aiTasks.push({
    file,
    existedBeforeRelease: inBaseline,
    changedSinceRelease,
    remove: mine.map((o) => ({ feature: o.feature, ...o.component })),
    keep: others.map((o) => ({ feature: o.feature, ...o.component })),
    context: {
      baseline: inBaseline ? ctx('baseline') : null,
      atRelease: atRelease !== null ? ctx('at-release') : null,
      releaseDiff: `${WORK_DIR}/context/diffs/${file}.diff`,
    },
  });
}

// ---------------------------------------------------------------- guardrail data
// Names created by the rolled-back features must disappear from every file that
// survives; names from kept features must stay wherever they were at release.
const removedTokens = [];
for (const id of targets) for (const c of summaries[id].components) {
  const t = referenceToken(c);
  if (c.action === 'created' && t) removedTokens.push({ feature: id, token: t, component: c.name });
}
const keptTokens = [];
for (const id of keep) for (const c of summaries[id].components) {
  const t = referenceToken(c);
  if (c.action === 'created' && t) keptTokens.push({ feature: id, token: t, component: c.name });
}

// ---------------------------------------------------------------- mark summaries
const runUrl = process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : 'local';
for (const id of targets) {
  summaries[id].rollback = {
    date: new Date().toISOString(),
    release: release.id,
    requestedFeature: target,
    cascade: id !== target,
    run: runUrl,
  };
  writeJson(summaryPath(id), summaries[id]);
}

// ---------------------------------------------------------------- outputs
const plan = {
  requestedFeature: target,
  cascade,
  release: release.id,
  releaseCommit: release.releaseCommit,
  baselineCommit: release.baseline,
  rollingBack: [...targets],
  keeping: keep,
  alreadyRolledBack: release.featureIds.filter((id) => !isLive(id) && !targets.has(id)),
  summaries: Object.fromEntries(release.featureIds.map((id) => [id, summaryPath(id)])),
  deterministic,
  aiTasks,
  guardrails: { removedTokens, keptTokens },
  warnings,
};
writeJson(`${WORK_DIR}/plan.json`, plan);

const md = [];
md.push(`## Rollback of ${[...targets].join(', ')} from release \`${release.id}\``);
md.push('');
md.push(`Requested: **${target}**${targets.size > 1 ? ` (cascade added ${[...targets].filter((t) => t !== target).join(', ')})` : ''}`);
md.push(`Kept in release: ${keep.join(', ') || '_none_'}`);
md.push(`Baseline (pre-release) commit: \`${release.baseline.slice(0, 10)}\` · release commit: \`${release.releaseCommit.slice(0, 10)}\``);
md.push('');
md.push('### Handled deterministically');
md.push(deterministic.length ? deterministic.map((d) => `- \`${d.action}\` ${d.file} — ${d.reason}`).join('\n') : '_none_');
md.push('');
md.push('### Shared files sent to the AI');
md.push(aiTasks.length ? aiTasks.map((t) => `- ${t.file} — remove ${t.remove.map((r) => r.feature).join(', ')}, keep ${t.keep.map((k) => k.feature).join(', ')}`).join('\n') : '_none_');
if (warnings.length) {
  md.push('');
  md.push('### Warnings');
  md.push(warnings.map((w) => `- ${w}`).join('\n'));
}
writeFile(`${WORK_DIR}/report.md`, md.join('\n') + '\n');

console.log(md.join('\n'));
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `ai_tasks=${aiTasks.length}\nfeatures=${[...targets].join(',')}\n`);
}
