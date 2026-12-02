import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const WORK_DIR = 'rollback-work';
export const FEATURES_DIR = 'features';

export function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).replace(/\n$/, '');
}

export function gitOrNull(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

export const lines = (s) => (s ? s.split('\n').map((l) => l.trim()).filter(Boolean) : []);

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export function writeJson(file, data) {
  writeFile(file, JSON.stringify(data, null, 2) + '\n');
}

export const summaryPath = (id) => `${FEATURES_DIR}/${id}.json`;
export const isSummaryFile = (f) => /^features\/[A-Z][A-Z0-9]+-[0-9]+\.json$/.test(f);
export const featureIdFromPath = (f) => path.basename(f, '.json');

/**
 * The API name a component exposes to other metadata (used by guardrails to
 * look for leftover references). Shipment__c.Priority__c -> Priority__c,
 * ApexClass ShipmentSlaCalculator -> ShipmentSlaCalculator.
 */
export function referenceToken(component) {
  const last = component.name.split('.').pop();
  return last.length >= 4 ? last : null;
}

/** Resolve the release the repo is currently in, and the master commit that shipped it. */
export function currentRelease() {
  const release = readJson('release.json');
  const releaseCommit = git('log', '-1', '--format=%H', '--', 'release.json');
  if (!releaseCommit) throw new Error('release.json has no history on this branch.');
  const parent = gitOrNull('rev-parse', '--verify', '--quiet', `${releaseCommit}^`);
  if (!parent) throw new Error(`Release commit ${releaseCommit} has no parent; nothing to roll back to.`);
  const baseline = parent.trim();
  const added = lines(git('diff', '--name-only', '--diff-filter=A', baseline, releaseCommit, '--', FEATURES_DIR));
  const featureIds = added.filter(isSummaryFile).map(featureIdFromPath).sort();
  return { id: release.id, releaseCommit, baseline, featureIds };
}
