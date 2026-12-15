# Build prompt

**Target:** ChatGPT Dot working directly on the repository.

> **Goal:** Ship ContextGuard v0.1.0, an offline CLI that measures prompt text and produces a smaller, budgeted prompt while keeping required text intact.
>
> **Context:** This is a new repository. ContextGuard complements AgentHub and AgentSync; it does not install skills or rewrite agent settings. Use plain UTF-8 text or a v1 ordered bundle with explicit required and optional segments.
>
> **Constraints:** Run as Dot, not through another coding agent. Use Node 22+ and local BPE tokenization with explicit encoding. Report exact repeated blocks and ranked costs without leaking text in audit reports. Preserve verbatim required content and original segment order; trim only optional segments. Provide deterministic priority selection, optional exact deduplication, and a response reserve. Refuse an impossible budget and emit no partial prompt. Reject invalid or oversized input, unsafe file references, and unsupported options. Do not send prompt data anywhere or claim that text tokens equal billed tokens.
>
> **Actions:** Add the CLI, product docs, examples, tests, and three-platform GitHub Actions. Run local verification plus a packaged-executable smoke test. Push the reviewed first version and version tag to the user's GitHub account. Do not publish to npm.
>
> **Done:** Tests cover exact token counts, audit privacy, stable optional choices, required preservation including duplicates, impossible budgets, exact-repeat opt-in, safe path handling, and Windows/macOS/Linux CI. The README shows a measurable before/after on the included fixture and explains limitations.
>
> **Output:** Link the source, product brief, build prompt, and CI. Report measured savings on the fixture and distinguish that from unmeasured production savings.

This prompt is for an agentic tool with real system access. Review the scope locks, forbidden actions, and stop conditions before pasting. Confirm file paths, directories, and permissions match the actual project.
