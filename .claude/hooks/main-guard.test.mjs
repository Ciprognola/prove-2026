import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateCommand } from './main-guard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE_GH = path.join(__dirname, 'test-fixtures', 'fake-gh.cjs');

const GREEN_CHECK = { name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' };
const FAILING_CHECK = { name: 'build', status: 'COMPLETED', conclusion: 'FAILURE' };
const PENDING_CHECK = { name: 'build', status: 'IN_PROGRESS' };
const LEGACY_GREEN = { context: 'ci/legacy', state: 'SUCCESS' };

function withGhStub(env, fn) {
  const prevStub = process.env.GH_TEST_STUB;
  const prevEnv = {};
  for (const key of Object.keys(env)) prevEnv[key] = process.env[key];

  process.env.GH_TEST_STUB = FAKE_GH;
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    process.env.GH_TEST_STUB = prevStub;
    for (const key of Object.keys(env)) {
      if (prevEnv[key] === undefined) delete process.env[key];
      else process.env[key] = prevEnv[key];
    }
  }
}

// ---------------------------------------------------------------------------
// git push
// ---------------------------------------------------------------------------

const gitPushCases = [
  // [description, command, gitContext, expectBlocked]
  ['push origin main', 'git push origin main', {}, true],
  ['push dev:main refspec', 'git push origin dev:main', {}, true],
  ['push with +main force refspec', 'git push origin +main', {}, true],
  ['push HEAD:main', 'git push origin HEAD:main', {}, true],
  ['push HEAD:refs/heads/main', 'git push origin HEAD:refs/heads/main', {}, true],
  ['push :main (delete via refspec)', 'git push origin :main', {}, true],
  ['push --delete main', 'git push origin --delete main', {}, true],
  ['push -d main (short delete flag)', 'git push origin -d main', {}, true],
  ['push --all', 'git push --all origin', {}, true],
  ['push --mirror', 'git push --mirror', {}, true],
  ['bare push while on main', 'git push', { currentBranch: 'main' }, true],
  ['push <remote> while upstream is main', 'git push origin', { upstreamBranch: 'main' }, true],
  ['push via git -C <path>', 'git -C ../other push origin main', {}, true],
  ['push via git -c k=v', 'git -c user.name=test push origin main', {}, true],
  ['chained with &&', 'npm run build && git push origin main', {}, true],
  ['chained with ;', 'echo hi; git push origin main', {}, true],

  ['push to dev is fine', 'git push origin dev', {}, false],
  ['push feature branch to dev', 'git push origin feat/foo:dev', {}, false],
  ['bare push while on dev', 'git push', { currentBranch: 'dev' }, false],
  ['delete a non-main branch', 'git push origin --delete feat/foo', {}, false],
  ['commit message mentioning push/main is not a push', 'git commit -m "push to main later"', {}, false],
];

for (const [description, command, gitContext, expectBlocked] of gitPushCases) {
  test(`git push: ${description}`, () => {
    const result = evaluateCommand(command, gitContext);
    assert.equal(result.decision, expectBlocked ? 'deny' : 'allow', result.reason);
  });
}

// ---------------------------------------------------------------------------
// gh pr merge
// ---------------------------------------------------------------------------

const mergeCases = [
  // [description, command, env, expectBlocked]
  ['base dev, checks green, allowed', 'gh pr merge 1 --squash', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([GREEN_CHECK]) }, false],
  ['base dev, legacy status green, allowed', 'gh pr merge 1 --squash', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([LEGACY_GREEN]) }, false],
  ['base dev, no checks configured, allowed', 'gh pr merge 1 --squash', { FAKE_BASE: 'dev', FAKE_CHECKS: '[]' }, false],
  ['base main, blocked regardless of checks', 'gh pr merge 1 --squash', { FAKE_BASE: 'main', FAKE_CHECKS: JSON.stringify([GREEN_CHECK]) }, true],
  ['base dev, a check is failing', 'gh pr merge 1 --squash', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([FAILING_CHECK]) }, true],
  ['base dev, a check is still pending', 'gh pr merge 1 --squash', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([PENDING_CHECK]) }, true],
  ['base dev, one of several checks failing', 'gh pr merge 1 --squash', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([GREEN_CHECK, FAILING_CHECK]) }, true],
  ['--admin always blocked, even base dev + green', 'gh pr merge 1 --squash --admin', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([GREEN_CHECK]) }, true],
  ['gh api merge endpoint, base main', 'gh api -X PUT repos/utente/sito-prova/pulls/1/merge', { FAKE_BASE: 'main', FAKE_CHECKS: '[]' }, true],
  ['gh api merge endpoint, base dev + green', 'gh api -X PUT repos/utente/sito-prova/pulls/1/merge', { FAKE_BASE: 'dev', FAKE_CHECKS: JSON.stringify([GREEN_CHECK]) }, false],
];

for (const [description, command, env, expectBlocked] of mergeCases) {
  test(`gh pr merge: ${description}`, () => {
    const result = withGhStub(env, () => evaluateCommand(command));
    assert.equal(result.decision, expectBlocked ? 'deny' : 'allow', result.reason);
  });
}

test('gh pr merge: gh view failure fails closed', () => {
  const prevStub = process.env.GH_TEST_STUB;
  process.env.GH_TEST_STUB = path.join(__dirname, 'test-fixtures', 'does-not-exist.cjs');
  try {
    const result = evaluateCommand('gh pr merge 1 --squash');
    assert.equal(result.decision, 'deny');
  } finally {
    process.env.GH_TEST_STUB = prevStub;
  }
});

// ---------------------------------------------------------------------------
// wrangler deploy
// ---------------------------------------------------------------------------

const wranglerCases = [
  ['wrangler deploy', 'wrangler deploy', true],
  ['npx wrangler deploy', 'npx wrangler deploy', true],
  ['wrangler versions deploy', 'wrangler versions deploy', true],
  ['wrangler dev stays allowed', 'wrangler dev', false],
  ['wrangler versions upload stays allowed', 'wrangler versions upload', false],

  // 0.2-T17: secrets are set only by the PO in the Cloudflare dashboard.
  ['wrangler secret put', 'wrangler secret put SUPABASE_SECRET_KEY_PROD', true],
  ['npx wrangler secret put', 'npx wrangler secret put SUPABASE_SECRET_KEY_PROD', true],
  ['wrangler secret delete', 'wrangler secret delete SUPABASE_SECRET_KEY_PROD', true],
  ['wrangler secret list', 'wrangler secret list', true],
  ['wrangler versions secret put', 'wrangler versions secret put SUPABASE_SECRET_KEY_PROD', true],
  ['npx wrangler versions secret put', 'npx wrangler versions secret put SUPABASE_SECRET_KEY_PROD', true],
  ['chained with &&', 'npm run build && wrangler secret put FOO', true],

  // Preview-only secrets are a different, lower-risk mechanism the task
  // doesn't ask to block (ADR-009 implementation notes).
  ['wrangler preview secret put stays allowed', 'wrangler preview secret put SUPABASE_SECRET_KEY_DEV', false],
  [
    'wrangler preview base-config secret put stays allowed',
    'wrangler preview base-config secret put SUPABASE_SECRET_KEY_DEV',
    false,
  ],
];

for (const [description, command, expectBlocked] of wranglerCases) {
  test(`wrangler: ${description}`, () => {
    const result = evaluateCommand(command);
    assert.equal(result.decision, expectBlocked ? 'deny' : 'allow', result.reason);
  });
}

// ---------------------------------------------------------------------------
// Unrelated commands always pass through
// ---------------------------------------------------------------------------

const unrelatedCases = ['npm test', 'npm run build', 'ls -la', ''];

for (const command of unrelatedCases) {
  test(`unrelated command allowed: "${command}"`, () => {
    const result = evaluateCommand(command);
    assert.equal(result.decision, 'allow');
  });
}
