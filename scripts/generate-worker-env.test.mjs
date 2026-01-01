import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitDelBuild, computeWorkerEnv, ramoPrincipale } from './generate-worker-env.mjs';

test('main branch selects prod and coming-soon', () => {
  assert.deepEqual(computeWorkerEnv({ workersCiBranch: 'main', siteModeOverride: undefined }), {
    target: 'prod',
    isComingSoon: true,
  });
});

test('dev branch selects dev and preview', () => {
  assert.deepEqual(computeWorkerEnv({ workersCiBranch: 'dev', siteModeOverride: undefined }), {
    target: 'dev',
    isComingSoon: false,
  });
});

test('a feature branch selects dev and preview', () => {
  assert.deepEqual(computeWorkerEnv({ workersCiBranch: 'feat/0.2-contact', siteModeOverride: undefined }), {
    target: 'dev',
    isComingSoon: false,
  });
});

test('local build (no branch) selects dev and preview', () => {
  assert.deepEqual(computeWorkerEnv({ workersCiBranch: undefined, siteModeOverride: undefined }), {
    target: 'dev',
    isComingSoon: false,
  });
});

test('SITE_MODE=coming-soon overrides coming-soon regardless of branch, but never the dev/prod target', () => {
  assert.deepEqual(computeWorkerEnv({ workersCiBranch: 'dev', siteModeOverride: 'coming-soon' }), {
    target: 'dev',
    isComingSoon: true,
  });
});

test('SITE_MODE=preview overrides coming-soon off even on main (target is still prod)', () => {
  assert.deepEqual(computeWorkerEnv({ workersCiBranch: 'main', siteModeOverride: 'preview' }), {
    target: 'prod',
    isComingSoon: false,
  });
});

test('the commit of the build, or nulls without Git', () => {
  const sha = 'a'.repeat(40);
  assert.deepEqual(commitDelBuild(() => `${sha} 2026-12-22T04:00:00+01:00\n`), { sha, data: '2026-12-22T04:00:00+01:00' });
  assert.deepEqual(commitDelBuild(() => { throw new Error('no git'); }), { sha: null, data: null });
});

test('only the builds of dev and main send the news', () => {
  assert.deepEqual(['dev', 'main', 'feat/x', undefined].map((ramo) => ramoPrincipale(ramo ?? '')), [true, true, false, false]);
});
