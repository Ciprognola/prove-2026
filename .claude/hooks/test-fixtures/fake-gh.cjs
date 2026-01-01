// Stub for `gh pr view ... --json baseRefName,number,statusCheckRollup`,
// used only by main-guard.test.mjs via GH_TEST_STUB. Never invoked during
// normal Claude Code use.
process.stdout.write(
  JSON.stringify({
    baseRefName: process.env.FAKE_BASE,
    number: Number(process.env.FAKE_NUMBER ?? '99'),
    statusCheckRollup: JSON.parse(process.env.FAKE_CHECKS ?? '[]'),
  }),
);
