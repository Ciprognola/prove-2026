#!/usr/bin/env node
// PreToolUse hook (Bash): the single guard protecting `main` and production.
//
// Three independent checks, each on every top-level sub-command of the Bash
// call:
//   1. `git push` that would land on `main`, in any refspec form.
//   2. `gh pr merge` (or the REST merge endpoint via `gh api`) unless the
//      PR's base is `dev` AND every status check has completed successfully.
//   3. `wrangler deploy` / `wrangler versions deploy`, which would publish
//      straight to production, bypassing `main` entirely.
//
// This is a heuristic command-line parser, not a shell. It handles the
// common forms documented in ADR-006 and the 0.1-T4b acceptance criteria; it
// does not parse subshells, backticks, variable expansion, or arbitrarily
// obfuscated quoting. Fail-closed: a command that looks like it belongs to
// one of the three categories above, but that this hook fails to parse
// cleanly, is denied rather than allowed through.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Tokenizing: split a full Bash command into top-level sub-commands (on &&,
// ||, ;, |, respecting quotes), then split each sub-command into words
// (respecting single/double quotes). Good enough for our own git/gh/wrangler
// invocations; not a full shell grammar.
// ---------------------------------------------------------------------------

export function splitTopLevel(command) {
  const parts = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === '&&' || two === '||') {
      parts.push(current);
      current = '';
      i += 1;
      continue;
    }
    if (ch === ';' || ch === '|') {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function tokenize(subcommand) {
  const tokens = [];
  let current = '';
  let quote = null;
  let inToken = false;
  for (let i = 0; i < subcommand.length; i += 1) {
    const ch = subcommand[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (inToken) tokens.push(current);
  return tokens;
}

// ---------------------------------------------------------------------------
// Check 1: git push targeting main
// ---------------------------------------------------------------------------

const GIT_GLOBAL_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);

// Resolve the git subcommand, skipping global options (`-C <path>`,
// `-c k=v`, `--git-dir=<path>`, bare flags like `--no-pager`, ...).
function gitSubcommand(tokens) {
  if (tokens[0] !== 'git') return { subcommand: null, rest: [] };
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    const flag = tokens[i];
    if (GIT_GLOBAL_VALUE_FLAGS.has(flag) && !flag.includes('=')) {
      i += 2; // flag + its value
    } else {
      i += 1; // bare flag, or `--flag=value` form
    }
  }
  return { subcommand: tokens[i] ?? null, rest: tokens.slice(i + 1) };
}

function normalizeRef(ref) {
  return ref.replace(/^refs\/heads\//, '');
}

export function parseGitPushTarget(tokens, context = {}) {
  const { subcommand, rest } = gitSubcommand(tokens);
  if (subcommand !== 'push') return { isPush: false };

  let hasAll = false;
  let hasMirror = false;
  let hasDelete = false;
  const positionals = [];

  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--all') { hasAll = true; continue; }
    if (arg === '--mirror') { hasMirror = true; continue; }
    if (arg === '--delete' || arg === '-d') { hasDelete = true; continue; }
    if (arg.startsWith('-')) continue; // other flags (-f, --force, -u, -v, ...), not needed here
    positionals.push(arg);
  }

  if (hasAll || hasMirror) {
    return { isPush: true, targetsMain: true, reason: hasAll ? '--all' : '--mirror' };
  }

  if (hasDelete) {
    const targetsMain = positionals.some((p) => normalizeRef(p) === 'main');
    return { isPush: true, targetsMain, reason: targetsMain ? '--delete main' : undefined };
  }

  // positionals: [remote?, refspec...]. A bare `git push` or `git push
  // <remote>` with no refspec falls back to the current branch / its
  // upstream, decided by push.default (almost always "simple"/"current").
  const refspecs = positionals.slice(1);

  if (refspecs.length === 0) {
    const { currentBranch, upstreamBranch } = context;
    const targetsMain = currentBranch === 'main' || upstreamBranch === 'main';
    return {
      isPush: true,
      targetsMain,
      reason: targetsMain ? 'bare push while on main (or upstream is main)' : undefined,
    };
  }

  for (const raw of refspecs) {
    const spec = raw.startsWith('+') ? raw.slice(1) : raw;
    const dst = spec.includes(':') ? spec.slice(spec.lastIndexOf(':') + 1) : spec;
    if (normalizeRef(dst) === 'main') {
      return { isPush: true, targetsMain: true, reason: `refspec "${raw}"` };
    }
  }

  return { isPush: true, targetsMain: false };
}

// ---------------------------------------------------------------------------
// Check 2: gh pr merge — base branch + CI status
// ---------------------------------------------------------------------------

function extractFlagValue(args, ...flags) {
  for (let i = 0; i < args.length; i += 1) {
    if (flags.includes(args[i]) && i + 1 < args.length) return args[i + 1];
    for (const flag of flags) {
      if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
    }
  }
  return undefined;
}

export function detectPrMerge(subcommandText, tokens) {
  const isPrMerge = /\bgh\s+pr\s+merge\b/.test(subcommandText);
  const apiMergeMatch = subcommandText.match(
    /\bgh\s+api\b.*?repos\/([^/\s]+)\/([^/\s]+)\/pulls\/(\d+)\/merge/,
  );

  if (!isPrMerge && !apiMergeMatch) return { isMerge: false };

  if (/--admin\b/.test(subcommandText)) {
    return { isMerge: true, blockedByAdmin: true };
  }

  let prRef;
  let repo;

  if (apiMergeMatch) {
    repo = `${apiMergeMatch[1]}/${apiMergeMatch[2]}`;
    prRef = apiMergeMatch[3];
  } else {
    repo = extractFlagValue(tokens, '-R', '--repo');
    const mergeIndex = tokens.findIndex((a) => a === 'merge');
    const candidate = tokens[mergeIndex + 1];
    if (candidate && !candidate.startsWith('-')) prRef = candidate;
  }

  return { isMerge: true, blockedByAdmin: false, prRef, repo };
}

// A single status-check entry from `statusCheckRollup` is either a
// CheckRun (GitHub Actions: status + conclusion) or a StatusContext (legacy
// commit status: state). Returns true if this one entry is "green".
function checkIsGreen(check) {
  if ('conclusion' in check) {
    if (check.status !== 'COMPLETED') return false;
    return ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(check.conclusion);
  }
  if ('state' in check) {
    return check.state === 'SUCCESS';
  }
  return false;
}

export function findFailingChecks(statusCheckRollup) {
  if (!Array.isArray(statusCheckRollup) || statusCheckRollup.length === 0) return [];
  return statusCheckRollup
    .filter((check) => !checkIsGreen(check))
    .map((check) => check.name ?? check.context ?? 'unnamed check');
}

// ---------------------------------------------------------------------------
// Check 3: wrangler deploy
// ---------------------------------------------------------------------------

export function isWranglerDeploy(tokens) {
  const idx = tokens.indexOf('wrangler');
  if (idx === -1) return false;
  const next = tokens[idx + 1];
  const nextNext = tokens[idx + 2];
  if (next === 'deploy') return true;
  if (next === 'versions' && nextNext === 'deploy') return true;
  return false;
}

// `wrangler secret …` and `wrangler versions secret …` set a runtime secret
// directly against the Worker (0.2-T17) — the PO sets these only in the
// Cloudflare dashboard (ADR-006 Safeguards). Deliberately narrower than
// isWranglerDeploy's `wrangler` lookup: `wrangler preview secret put` and
// `wrangler preview base-config secret put` (Preview-only secrets, not
// production) are intentionally left alone — neither form is `secret` or
// `versions secret` immediately after `wrangler`.
export function isWranglerSecretCommand(tokens) {
  const idx = tokens.indexOf('wrangler');
  if (idx === -1) return false;
  const next = tokens[idx + 1];
  const nextNext = tokens[idx + 2];
  if (next === 'secret') return true;
  if (next === 'versions' && nextNext === 'secret') return true;
  return false;
}

// ---------------------------------------------------------------------------
// Hook plumbing
// ---------------------------------------------------------------------------

function readStdin() {
  const chunks = [];
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  return new Promise((resolve) => {
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
  });
}

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
}

function getGitContext() {
  try {
    const currentBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf-8',
    }).trim();
    let upstreamBranch;
    try {
      const upstream = execFileSync(
        'git',
        ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
        { encoding: 'utf-8' },
      ).trim();
      upstreamBranch = upstream.includes('/') ? upstream.split('/').slice(1).join('/') : upstream;
    } catch {
      upstreamBranch = undefined;
    }
    return { currentBranch, upstreamBranch };
  } catch {
    return {};
  }
}

// GH_TEST_STUB exists only so this hook's own test suite can stub `gh` (a
// Node script, run with the same interpreter) without touching PATH; it is
// never set during normal Claude Code use.
function ghView(viewArgs) {
  const stub = process.env.GH_TEST_STUB;
  const output = stub
    ? execFileSync(process.execPath, [stub, ...viewArgs], { encoding: 'utf-8' })
    : execFileSync('gh', viewArgs, { encoding: 'utf-8' });
  return JSON.parse(output);
}

export function evaluateCommand(fullCommand, gitContext = {}) {
  const subcommands = splitTopLevel(fullCommand);

  for (const subcommandText of subcommands) {
    const tokens = tokenize(subcommandText);
    if (tokens.length === 0) continue;

    // --- git push -------------------------------------------------------
    if (tokens[0] === 'git') {
      let pushResult;
      try {
        pushResult = parseGitPushTarget(tokens, gitContext);
      } catch (error) {
        return {
          decision: 'deny',
          reason: `Could not safely parse a git command ("${subcommandText}"): ${
            error instanceof Error ? error.message : String(error)
          }. Blocked for safety.`,
        };
      }
      if (pushResult.isPush && pushResult.targetsMain) {
        return {
          decision: 'deny',
          reason: `"${subcommandText}" pushes to main (${pushResult.reason}). Claude Code may never push to main; only the PO merges release PRs.`,
        };
      }
    }

    // --- gh pr merge ------------------------------------------------------
    if (/\bgh\s+(pr\s+merge|api\b)/.test(subcommandText)) {
      let mergeInfo;
      try {
        mergeInfo = detectPrMerge(subcommandText, tokens);
      } catch (error) {
        return {
          decision: 'deny',
          reason: `Could not safely parse a PR merge command ("${subcommandText}"): ${
            error instanceof Error ? error.message : String(error)
          }. Blocked for safety.`,
        };
      }

      if (mergeInfo.isMerge) {
        if (mergeInfo.blockedByAdmin) {
          return {
            decision: 'deny',
            reason: '`--admin` bypasses required checks and is never allowed for Claude Code.',
          };
        }

        const viewArgs = ['pr', 'view'];
        if (mergeInfo.prRef) viewArgs.push(mergeInfo.prRef);
        if (mergeInfo.repo) viewArgs.push('--repo', mergeInfo.repo);
        viewArgs.push('--json', 'baseRefName,number,statusCheckRollup');

        let result;
        try {
          result = ghView(viewArgs);
        } catch (error) {
          return {
            decision: 'deny',
            reason: `Could not confirm the PR's base branch and CI status (gh ${viewArgs.join(' ')} failed): ${
              error instanceof Error ? error.message : String(error)
            }. Merge blocked for safety.`,
          };
        }

        if (result.baseRefName !== 'dev') {
          return {
            decision: 'deny',
            reason: `PR #${result.number} targets "${result.baseRefName}", not "dev". Claude Code may only merge PRs into dev; the PO merges everything else.`,
          };
        }

        const failing = findFailingChecks(result.statusCheckRollup);
        if (failing.length > 0) {
          return {
            decision: 'deny',
            reason: `PR #${result.number} has status checks that are not green: ${failing.join(', ')}. Merge blocked until CI is green.`,
          };
        }
      }
    }

    // --- wrangler deploy --------------------------------------------------
    if (tokens.includes('wrangler')) {
      let isDeploy;
      try {
        isDeploy = isWranglerDeploy(tokens);
      } catch (error) {
        return {
          decision: 'deny',
          reason: `Could not safely parse a wrangler command ("${subcommandText}"): ${
            error instanceof Error ? error.message : String(error)
          }. Blocked for safety.`,
        };
      }
      if (isDeploy) {
        return {
          decision: 'deny',
          reason: `"${subcommandText}" publishes straight to production. Production is only published by Cloudflare building main; use "wrangler dev" or "wrangler versions upload" instead.`,
        };
      }

      let isSecretCommand;
      try {
        isSecretCommand = isWranglerSecretCommand(tokens);
      } catch (error) {
        return {
          decision: 'deny',
          reason: `Could not safely parse a wrangler command ("${subcommandText}"): ${
            error instanceof Error ? error.message : String(error)
          }. Blocked for safety.`,
        };
      }
      if (isSecretCommand) {
        return {
          decision: 'deny',
          reason: `"${subcommandText}" sets a Worker secret directly. Secrets are set only by the PO in the Cloudflare dashboard (ADR-006 Safeguards); Claude Code never sets, sees or prints them.`,
        };
      }
    }
  }

  return { decision: 'allow' };
}

async function main() {
  const input = JSON.parse(await readStdin());

  if (input.tool_name !== 'Bash') {
    process.exit(0);
  }

  const command = String(input.tool_input?.command ?? '');
  const gitContext = getGitContext();
  const result = evaluateCommand(command, gitContext);

  if (result.decision === 'deny') {
    deny(result.reason);
  }

  process.exit(0);
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main();
}
