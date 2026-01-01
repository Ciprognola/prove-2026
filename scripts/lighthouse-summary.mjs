#!/usr/bin/env node
// Prints a markdown table of Lighthouse category scores from an lhci
// manifest.json (0.2-T9), to the console and, in CI, to the job summary.
import fs from 'node:fs';

const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

function pct(score) {
  return score === undefined || score === null ? '—' : `${Math.round(score * 100)}%`;
}

function tableFor(label, manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const header = `| URL | ${CATEGORIES.map((c) => c).join(' | ')} |`;
  const divider = `| --- | ${CATEGORIES.map(() => '---').join(' | ')} |`;
  const rows = manifest.map((run) => {
    const url = new URL(run.url).pathname;
    const cells = CATEGORIES.map((c) => pct(run.summary[c]));
    return `| ${url} | ${cells.join(' | ')} |`;
  });
  return [`### ${label}`, '', header, divider, ...rows, ''].join('\n');
}

function main() {
  const [label, manifestPath] = process.argv.slice(2);
  if (!label || !manifestPath) {
    console.error('Usage: node scripts/lighthouse-summary.mjs <label> <manifest.json path>');
    process.exitCode = 1;
    return;
  }

  const table = tableFor(label, manifestPath);
  console.log(table);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
  }
}

main();
