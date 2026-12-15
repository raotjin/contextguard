# ContextGuard

Audit and trim context for AI coding agents without sending it anywhere. See which sections cost the most, spot exact repeats, and cut optional material to fit a token budget without changing required text.

In the included handoff, ContextGuard takes **413 → 54 input-text tokens** with `o200k_base`: it preserves the task, constraints, and one useful diagnostic, dropping one repeated stack trace and a 336-token build log. That is 87% fewer tokens for this fixture, not a claim about production usage or billing.

## Try it

Requires Node.js 22+. Install the tagged source from GitHub:

~~~sh
npm install -g https://github.com/raotjin/contextguard/archive/refs/tags/v0.1.0.tar.gz
contextguard audit AGENTS.md --budget 2500
~~~

To reproduce the included fixture from a checkout:

~~~sh
git clone https://github.com/raotjin/contextguard.git
cd contextguard
npm ci --ignore-scripts
node src/cli.js plan examples/context.json --budget 80 --reserve 10 --dedupe
node src/cli.js trim examples/context.json --budget 80 --reserve 10 --dedupe > handoff.txt
~~~

Review the plan first, then use the emitted text as your handoff. Write to a **different path than the input**; shell redirection truncates files before the CLI runs. On Windows PowerShell, use PowerShell 7 or a UTF-8-capable shell when redirecting. Commands run offline after installation.

## Inputs

**Text/Markdown:** Use a filename, or use `-` for stdin. Audit counts all text, ranks ATX-heading sections outside code fences, and reports exact repeated paragraphs (up to 20 findings; line endings are normalized for paragraph matching). Text-only input is always required and never shrinks. To safely trim one of these prompts, split it into labeled segments and mark nonessential sections optional.

**Bundle v1:** In `.json` files, format is auto-selected. For JSON on stdin pass `--format bundle`. Example:

~~~json
{
  "version": 1,
  "segments": [
    { "id": "request", "text": "Add tests without changing the public API." },
    { "id": "test-notes", "file": "notes/test-output.txt", "required": false, "priority": 60 }
  ]
}
~~~

An ID is unique case-insensitively. Provide exactly one of `text` or `file`. Entries are required unless they explicitly set `"required": false`. Priorities are 0–100 (higher is kept first; ties follow input order). File references must be portable relative paths under the bundle's directory, without hidden path components, links, or special files. No directory discovery or recursive imports. A bundle has at most 128 entries, 512 KiB of input JSON and 256 KiB of rendered UTF-8 text including separators. Plain text is capped at 256 KiB.

## Commands

| Command | Behavior |
| --- | --- |
| `audit` | Report total and required cost, section/segment breakdown, oversize sections, and exact repeats. With `--budget`, exit 2 if original text exceeds the usable budget. |
| `plan` | Preview the keep/drop decisions and predicted savings. Requires `--budget`. |
| `trim` | Emit only the resulting prompt to stdout. Requires `--budget`. No output if required text will not fit. |

Use `--reserve` to leave space for the reply, tools, or omitted context. Use `--json` with `audit` and `plan` for line positions, budget status, and segment decisions. Reports omit section text and resource paths but do include user-provided segment IDs. Do not put secrets in IDs. `--threshold` changes the per-section oversize cutoff (default 1024). `--help` lists all flags. Exit codes: **0** success, **1** invalid arguments/input, **2** budget failure, **3** unexpected runtime failure.

### What gets removed

Required text is not edited, even if it repeats. Bundle segments are joined by two newlines and emitted in input order. The planner tries optional entries in descending priority and re-encodes each candidate; if one does not fit, it can still try smaller ones. This is a deterministic greedy selection, not an optimal packing algorithm or relevance classifier.

With `--dedupe`, an optional entry can be skipped if its text exactly matches a required or already kept entry. It does not merge similar text, change code, summarize, or edit the original input. If removing entries would perversely increase the measured count and the original fits, it emits the original instead.

### What the token numbers mean

Counts use the selected [local BPE encoding](https://github.com/niieani/gpt-tokenizer) on the literal assembled text. Choose `o200k_base` (default), `cl100k_base`, or `o200k_harmony` with `--encoding`. Standalone segment costs are useful for ranking but need not sum to the exact combined count. Model-side framing, hidden instructions, loaded tools, history, other providers' tokenizers, caching, and billing are not measured. ContextGuard does not integrate with or alter running coding-agent sessions.

## Development

~~~sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:pack
~~~

The package test installs the tarball offline from the populated npm cache and invokes the executable. CI verifies the same flow on Windows, macOS, and Linux. See the [product brief](docs/PRODUCT.md) and [build prompt](docs/BUILD_PROMPT.md). MIT licensed.
