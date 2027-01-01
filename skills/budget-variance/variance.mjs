// Offline arithmetic for a single pair of pre-aggregated records. No files or connectors.
import { readFileSync } from 'node:fs';

const dimensions = ['tenant', 'entity', 'account', 'period', 'currency', 'basis', 'scale'];

function hold(reason) {
  process.stderr.write(JSON.stringify({ status: 'hold', reason }) + '\n');
  process.exitCode = 2;
}

function present(value) {
  // A lossy shell pipeline can turn two different identifiers into the same placeholder.
  return typeof value === 'string' && value.trim() !== '' && value === value.trim() && !/[?\uFFFD]/u.test(value);
}

// Round a signed ratio to the nearest 0.01 percentage point, ties away from zero.
function percent(delta, budget) {
  if (budget === 0n) return null;
  const base = budget < 0n ? -budget : budget;
  const magnitude = delta < 0n ? -delta : delta;
  const units = (magnitude * 10000n + base / 2n) / base;
  const sign = delta < 0n && units !== 0n ? '-' : '';
  return sign + String(units / 100n) + '.' + String(units % 100n).padStart(2, '0');
}

function compare(rows) {
  if (!Array.isArray(rows) || rows.length !== 2) return hold('Supply exactly two totals.');
  const budget = rows.find(row => row?.kind === 'budget');
  const actual = rows.find(row => row?.kind === 'actual');
  if (!budget || !actual) return hold('Need one budget and one actual.');
  if (!present(budget.version) || budget.approved !== true) return hold('Need an approved budget version.');
  if (!present(budget.id) || !present(actual.id) || budget.id === actual.id) return hold('Need distinct source references.');
  for (const key of dimensions) {
    const value = budget[key];
    const valid = key === 'scale' ? Number.isSafeInteger(value) && value >= 0 : present(value);
    if (!valid || value !== actual[key]) return hold('Missing or incompatible ' + key + '.');
  }
  if (!/^[A-Z]{3}$/.test(budget.currency)) return hold('Expected a three-letter currency code.');
  for (const row of rows) {
    if (typeof row.minor !== 'string' || !/^(0|-?[1-9][0-9]*)$/.test(row.minor)) {
      return hold('Amounts must be signed base-ten integer strings in minor units.');
    }
  }
  const base = BigInt(budget.minor);
  const delta = BigInt(actual.minor) - base;
  const scope = Object.fromEntries(dimensions.map(key => [key, budget[key]]));
  console.log(JSON.stringify({
    status: 'calculated', ...scope, budgetId: budget.id, actualId: actual.id, version: budget.version,
    deltaMinor: String(delta), percent: percent(delta, base),
  }));
}

let rows;
try {
  rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(0)));
} catch {
  hold('Expected a UTF-8 JSON array on standard input.');
}
if (rows !== undefined) compare(rows);
