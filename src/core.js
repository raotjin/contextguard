import fs from 'node:fs/promises';
import path from 'node:path';

export const MAX_BYTES = 256 * 1024;
const MAX_INPUT_BYTES = 512 * 1024;
const MAX_SEGMENTS = 128;
const EOL = '\n\n';
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const has = (obj, key) => Object.hasOwn(obj, key);

export class InputError extends Error {}

function assert(ok, message) {
  if (!ok) throw new InputError(message);
}

export async function* boundedFile(file, limit) {
  let handle;
  try {
    assert((await fs.lstat(file)).isFile(), 'Input must be a regular file.');
    handle = await fs.open(file, 'r');
    const info = await handle.stat();
    assert(info.isFile() && info.size <= limit, 'Input is not a regular file or is too large.');
    yield* handle.createReadStream({ autoClose: false });
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('Could not read the selected input file.');
  } finally {
    await handle?.close();
  }
}

async function readUtf8(chunks, limit) {
  const buffers = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    assert(size <= limit, 'Input exceeds the byte limit.');
    buffers.push(chunk);
  }
  try {
    return decoder.decode(Buffer.concat(buffers, size));
  } catch {
    throw new InputError('Input must be valid UTF-8.');
  }
}

function markdownSegments(text) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const starts = [0];
  let fence = null;
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/\r?\n$/, '');
    const mark = /^ {0,3}([~]{3,}|[\x60]{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
    } else if (mark && (mark[1][0] === '~' || !mark[2].includes('\x60'))) {
      fence = mark[1];
    } else if (index && starts.length < MAX_SEGMENTS && /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) {
      starts.push(index);
    }
  }
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? lines.length;
    return {
      id: 'section-' + (index + 1),
      text: lines.slice(start, end).join(''),
      required: true,
      priority: 0,
      ...(lines.length ? { lines: [start + 1, end] } : {})
    };
  });
}

function record(value, allowed, label) {
  assert(value && typeof value === 'object' && !Array.isArray(value), label + ' must be an object.');
  assert(Object.keys(value).every(key => allowed.includes(key)), label + ' contains unknown fields.');
}

async function readResource(input, resource, limit, label) {
  assert(input !== '-', label + ': file references require a bundle on disk.');
  assert(typeof resource === 'string' && resource.length <= 240, label + ': invalid file reference.');
  const parts = resource.split('/');
  assert(parts.every(part => /^[a-z0-9_][a-z0-9_.-]*$/i.test(part) &&
    !part.endsWith('.') && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)),
  label + ': use a relative, portable path without hidden components or traversal.');
  let current;
  try {
    current = path.dirname(await fs.realpath(input));
    for (const [i, part] of parts.entries()) {
      current = path.join(current, part);
      const info = await fs.lstat(current);
      assert(!info.isSymbolicLink() && (i === parts.length - 1 ? info.isFile() : info.isDirectory()),
        label + ': file references must not cross links or use special files.');
    }
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(label + ': could not locate the referenced file.');
  }
  return readUtf8(boundedFile(current, limit), limit);
}

async function parseBundle(raw, input) {
  let value;
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new InputError('Bundle is not valid JSON.');
  }
  record(value, ['version', 'segments'], 'Bundle');
  assert(value.version === 1, 'Expected bundle version 1.');
  assert(Array.isArray(value.segments) && value.segments.length >= 1 && value.segments.length <= MAX_SEGMENTS,
    'Bundle must have 1–128 segments.');
  const ids = new Set();
  const segments = [];
  let total = 0;
  for (const [index, segment] of value.segments.entries()) {
    const label = 'Segment ' + (index + 1);
    record(segment, ['id', 'text', 'file', 'required', 'priority'], label);
    assert(typeof segment.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(segment.id),
      label + ': id must be 1–64 portable identifier characters.');
    const id = segment.id.toLowerCase();
    assert(!ids.has(id), label + ': duplicate id, ignoring case.');
    ids.add(id);
    assert(!has(segment, 'required') || typeof segment.required === 'boolean', label + ': required must be boolean.');
    const priority = has(segment, 'priority') ? segment.priority : 0;
    assert(Number.isInteger(priority) && priority >= 0 && priority <= 100, label + ': priority must be 0–100.');
    assert(has(segment, 'text') !== has(segment, 'file'), label + ': supply exactly one of text or file.');
    const body = has(segment, 'text') ? segment.text : await readResource(input, segment.file, MAX_BYTES - total, label);
    assert(typeof body === 'string' && body.isWellFormed(), label + ': text must be valid Unicode.');
    assert(body.trim().length > 0, label + ': text cannot be blank.');
    total += Buffer.byteLength(body) + (index === 0 ? 0 : EOL.length);
    assert(total <= MAX_BYTES, 'Combined prompt exceeds the byte limit.');
    segments.push({ id: segment.id, text: body, required: segment.required !== false, priority });
  }
  return segments;
}

export async function loadInput(input, stdin, format) {
  const limit = format === 'bundle' ? MAX_INPUT_BYTES : MAX_BYTES;
  const raw = await readUtf8(input === '-' ? stdin : boundedFile(input, limit), limit);
  if (format === 'bundle') return { segments: await parseBundle(raw, input), separator: EOL };
  return { segments: markdownSegments(raw), separator: '', raw };
}

function render(input, kept) {
  return input.segments.filter((_, index) => !kept || kept.has(index)).map(segment => segment.text).join(input.separator);
}

function groups(segments) {
  const byText = new Map();
  segments.forEach((segment, index) => {
    if (!segment.text.trim()) return;
    if (!byText.has(segment.text)) byText.set(segment.text, []);
    byText.get(segment.text).push(index);
  });
  return [...byText.values()].filter(group => group.length > 1);
}

function repeatedParagraphs(raw, count) {
  const found = new Map();
  let start = 1;
  let block = [];
  const save = () => {
    const body = block.join('\n');
    if (body.length < 24) return;
    if (!found.has(body)) found.set(body, []);
    found.get(body).push(start);
  };
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) {
      save();
      block = [];
    } else {
      if (!block.length) start = index + 1;
      block.push(line);
    }
  }
  save();
  return [...found.entries()].filter(([, lines]) => lines.length > 1)
    .map(([body, startLines]) => ({ startLines, tokensPerCopy: count(body) }))
    .sort((a, b) => b.tokensPerCopy * (b.startLines.length - 1) - a.tokensPerCopy * (a.startLines.length - 1))
    .slice(0, 20);
}

export function audit(input, count, budget, threshold) {
  const segments = input.segments.map(({ text, ...meta }) => ({ ...meta, tokens: count(text) }));
  const tokens = count(render(input));
  return {
    tokens,
    requiredTokens: count(render(input, new Set(segments.flatMap((s, i) => s.required ? [i] : [])))),
    ...(budget === undefined ? {} : { inputBudget: budget, overBudget: tokens > budget }),
    segments,
    findings: {
      ...(input.raw === undefined ? {} : { repeatedParagraphs: repeatedParagraphs(input.raw, count) }),
      oversized: segments.filter(s => s.tokens >= threshold).sort((a, b) => b.tokens - a.tokens).map(s => s.id),
      exactRepeats: groups(input.segments).map(group => ({
        ids: group.map(index => segments[index].id),
        tokensPerCopy: segments[group[0]].tokens
      }))
    }
  };
}

export function plan(input, report, count, dedupe) {
  const { segments } = input;
  const kept = new Set(segments.flatMap((s, i) => s.required ? [i] : []));
  const order = segments.map((_, i) => i).filter(i => !segments[i].required)
    .sort((a, b) => segments[b].priority - segments[a].priority || a - b);
  const known = dedupe ? new Set(segments.filter(s => s.required).map(s => s.text)) : null;
  const decisions = segments.map(s => s.required ? 'required' : 'blocked');
  const possible = report.requiredTokens <= report.inputBudget;
  let text = render(input, kept);
  let tokens = report.requiredTokens;
  if (possible) {
    for (const i of order) {
      const body = segments[i].text;
      if (known?.has(body)) {
        decisions[i] = 'exact-repeat';
        continue;
      }
      kept.add(i);
      const candidate = render(input, kept);
      const size = count(candidate);
      if (size > report.inputBudget) {
        kept.delete(i);
        decisions[i] = 'budget';
        continue;
      }
      decisions[i] = 'optional-kept';
      known?.add(body);
      text = candidate;
      tokens = size;
    }
    if (report.tokens <= report.inputBudget && (report.tokens < tokens || (!dedupe && report.tokens === tokens))) {
      text = render(input);
      tokens = report.tokens;
      order.forEach(i => { decisions[i] = 'optional-kept'; });
    }
  }
  return {
    text: possible ? text : null,
    report: {
      ...report,
      possible,
      outputTokens: possible ? tokens : null,
      savedTokens: possible ? report.tokens - tokens : null,
      segments: report.segments.map((s, i) => ({ ...s, decision: decisions[i] }))
    }
  };
}
