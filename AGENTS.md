# Project Bread

## Use Open Pstack on request

For `poteto-mode`, `/poteto-mode`, `$poteto-mode` or `pstack:poteto-mode`, invoke
`$pstack:poteto-mode` from the [pinned upstream plugin](.agents/plugins/marketplace.json).
Resolve other `pstack:<name>` requests the same way. Use Open Pstack 1.23.0
at `7e15f0fd2abed79d0161813eafdce5b42f08a8b9` only. Check the source path before
using a same-named skill. Ignore personal copies and unrelated pstack ports.

In Cloud the setup script links `.agents/skills` and `.agents/agents` to the
external plugin. If the host cannot register plugins, read the requested
`.agents/skills/<name>/SKILL.md` through that link and report the manual fallback.
If missing, follow [setup](docs/open-pstack.md). Report an unavailable dependency
if setup fails. Do not substitute another implementation.

Use only native Codex subagents with the exact project roles below.
Read the plugin's provider-dispatch reference before delegation. Do not
rewrite the project sheet, change efforts or run external providers.
If a requested model is unavailable, report that lane as unavailable.
No different-vendor judge is available. Do not claim an independent vendor verdict.

Keep this block identical to [the project model sheet](.agents/pstack-models.md).

<!-- pstack:models:begin -->
# pstack model configuration
# defaults: 3

Provider-qualified per-role choices. Read the installed pstack provider-dispatch reference before dispatching a configured role. Every documented role remains present. `inherit-parent` and `auto` use the parent model natively and still count as one panel lane.

feature, refactoring: codex:gpt-6.2-sol@xhigh
bug-fix: codex:gpt-6.2-sol@xhigh
perf-issue: codex:gpt-6.2-sol@xhigh
hillclimb: codex:gpt-6.2-sol@xhigh
judgment and prose: codex:gpt-6.3-astra@xhigh
arena runners: codex:gpt-6.3-astra@xhigh, codex:gpt-6.2-sol@xhigh, codex:gpt-6-luna@xhigh
arena cross-judge pool: codex:gpt-6.3-astra@xhigh, codex:gpt-6.2-sol@xhigh, codex:gpt-6-luna@xhigh
swarm workers: codex:gpt-6.2-sol@xhigh
interrogate reviewers: codex:gpt-6.3-astra@xhigh, codex:gpt-6.2-sol@xhigh, codex:gpt-6-luna@xhigh
codex writer sandbox: bounded
<!-- pstack:models:end -->
