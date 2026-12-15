# ContextGuard: product brief

ContextGuard helps developers and agent maintainers see which parts of an assembled prompt use the most tokens, then build a smaller version without guessing which instructions are safe to delete.

| Need | Workflow |
| --- | --- |
| Understand a costly prompt | Audit a UTF-8 prompt or tagged bundle to see totals, largest sections, and exact repeats. |
| Fit a prompt into a handoff budget | Mark supporting material optional, assign priorities, reserve space and review the plan before emitting text. |
| Prevent regressions | Run an audit with a token budget in CI; use structured output and stable exit codes. |
| Debug an impossible budget | See what the required context costs and lower optional scope or revise the source explicitly. |

The initial audience is developers preparing agent handoffs, tool output, and repeatable prompt bundles. AgentHub installs skills; AgentSync synchronizes configuration; ContextGuard checks what you actually choose to put into a prompt.

## First release

Local Node CLI, plain text/Markdown and versioned JSON input, real local BPE tokenization, audit/plan/trim, reproducible example, and Windows/macOS/Linux CI. Standard output defaults to reports except for trim. Files and stdin are explicit: no recursive scanning, telemetry, account, model request, transcript interception, or configuration changes.

Any unmarked content is required. Only opted-in exact deduplication and optional budget selection may remove content. Findings identify exact repetition and size, not truth or relevance. Prompt counts exclude framing and server-side context not present in the input. No claims about real billing or cache savings.

## Later releases

Possible additions: read-only native transcript adapters with documented format versions and support tests, quality/cost comparisons against user-provided baselines, and interactive review for large bundles. Measure usefulness by reduced input tokens for the same task and preserved answer quality; collect no telemetry by default.
