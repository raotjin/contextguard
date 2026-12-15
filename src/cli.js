#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { audit, InputError, loadInput, plan } from './core.js';

const HELP = 'Usage: contextguard <audit|plan|trim> <file|-> [options]\n\n' +
  '  audit   Count tokens and flag large sections or exact repeats.\n' +
  '  plan    Explain what a trimmed prompt would keep or drop.\n' +
  '  trim    Emit the planned prompt, or fail with no prompt if required text will not fit.\n\n' +
  '  --format <text|bundle>    Default: .json files use bundle; other files and stdin use text.\n' +
  '  --encoding <name>       o200k_base (default), cl100k_base, or o200k_harmony.\n' +
  '  --budget <tokens>       Total budget (required for plan/trim).\n' +
  '  --reserve <tokens>      Leave this many tokens unused (default: 0).\n' +
  '  --threshold <tokens>    Flag segments at or above this size (default: 1024).\n' +
  '  --dedupe                Drop exact optional copies (plan/trim only).\n' +
  '  --json                  Emit a structured report (audit/plan only).\n' +
  '  --help, --version       Print usage or version.\n\n' +
  'Exit codes: 0 success, 1 usage/input error, 2 budget failure, 3 unexpected error.\n';

const encodings = new Map([
  ['o200k_base', () => import('gpt-tokenizer/encoding/o200k_base')],
  ['cl100k_base', () => import('gpt-tokenizer/encoding/cl100k_base')],
  ['o200k_harmony', () => import('gpt-tokenizer/encoding/o200k_harmony')]
]);

function positive(value, name, min = 1) {
  if (!/^(?:0|[1-9]\d*)$/.test(value) || Number(value) < min || Number(value) > 10_000_000) {
    throw new InputError(name + ' must be an integer from ' + min + ' to 10000000.');
  }
  return Number(value);
}

function printReport(report, json) {
  if (json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    return;
  }
  const lines = [
    'Context: ' + report.tokens + ' tokens (' + report.encoding + '); required: ' + report.requiredTokens,
    ...(report.inputBudget === undefined ? [] : ['Input budget: ' + report.inputBudget + ' (' + report.reserve + ' reserved)'])
  ];
  if (report.possible === false) lines.push('Required context alone exceeds the input budget.');
  if (report.possible === true) lines.push('Output: ' + report.outputTokens + ' tokens; net saved: ' + report.savedTokens);
  lines.push('');
  for (const segment of [...report.segments].sort((a, b) => b.tokens - a.tokens)) {
    const location = segment.lines ? ' (lines ' + segment.lines.join('–') + ')' : '';
    lines.push(segment.tokens + '\t' + segment.id + location + '\t' +
      (segment.decision ?? (segment.required ? 'required' : 'optional')));
  }
  if (report.findings.oversized.length) lines.push('', 'Large sections: ' + report.findings.oversized.join(', '));
  for (const repeat of report.findings.exactRepeats) {
    lines.push('Exact repeats (' + repeat.tokensPerCopy + ' tokens per copy): ' + repeat.ids.join(', '));
  }
  for (const repeat of report.findings.repeatedParagraphs ?? []) {
    lines.push('Repeated paragraph starts at lines ' + repeat.startLines.join(', ') +
      ' (' + repeat.tokensPerCopy + ' tokens per copy)');
  }
  process.stdout.write(lines.join('\n') + '\n');
}

async function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      format: { type: 'string' }, encoding: { type: 'string', default: 'o200k_base' },
      budget: { type: 'string' }, reserve: { type: 'string' }, threshold: { type: 'string' },
      dedupe: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean' }
    }
  });
  if (values.help || args.length === 0) { process.stdout.write(HELP); return 0; }
  if (values.version) {
    process.stdout.write(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version + '\n');
    return 0;
  }
  const [command, file] = positionals;
  if (!['audit', 'plan', 'trim'].includes(command) || positionals.length !== 2) {
    throw new InputError('Expected audit, plan or trim followed by one input file or "-".');
  }
  const format = values.format ?? (/\.json$/i.test(file) ? 'bundle' : 'text');
  if (!['text', 'bundle'].includes(format)) throw new InputError('Choose text or bundle for --format.');
  if (!encodings.has(values.encoding)) throw new InputError('Unsupported token encoding. See --help.');
  if (values.dedupe && command === 'audit') throw new InputError('--dedupe is only supported by plan and trim.');
  if (values.json && command === 'trim') throw new InputError('Use plan --json for a report; trim emits only prompt text.');
  const total = values.budget === undefined ? undefined : positive(values.budget, '--budget');
  const reserve = values.reserve === undefined ? 0 : positive(values.reserve, '--reserve', 0);
  if (total === undefined && (command !== 'audit' || values.reserve !== undefined)) {
    throw new InputError('Specify --budget for plan, trim or reserve.');
  }
  if (total !== undefined && reserve >= total) throw new InputError('--reserve must be smaller than --budget.');
  const threshold = positive(values.threshold ?? '1024', '--threshold');
  const input = await loadInput(file, process.stdin, format);
  const { countTokens } = await encodings.get(values.encoding)();
  const literal = new Set();
  const count = text => countTokens(text, { allowedSpecial: literal, disallowedSpecial: literal });
  const result = {
    version: 1,
    encoding: values.encoding,
    format,
    reserve,
    ...audit(input, count, total === undefined ? undefined : total - reserve, threshold)
  };
  if (command === 'audit') {
    printReport(result, values.json);
    return result.overBudget ? 2 : 0;
  }
  const planned = plan(input, result, count, values.dedupe);
  if (command === 'plan') {
    printReport(planned.report, values.json);
  } else if (planned.report.possible) {
    process.stdout.write(planned.text);
  } else {
    process.stderr.write('contextguard: Required context needs ' + result.requiredTokens +
      ' tokens, but the input budget is ' + result.inputBudget + '. No prompt emitted.\n');
  }
  return planned.report.possible ? 0 : 2;
}

process.stdout.on('error', error => {
  if (error.code === 'EPIPE') process.exit(0);
  process.stderr.write('contextguard: Could not write output.\n');
  process.exitCode = 3;
});

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const argumentError = typeof error.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS_');
  const inputError = error instanceof InputError || argumentError;
  process.stderr.write('contextguard: ' + (argumentError ? 'Invalid flags; see --help.' :
    inputError ? error.message : 'Unexpected failure.') + '\n');
  process.exitCode = inputError ? 1 : 3;
}
