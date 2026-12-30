# Project Bread

## Use pstack on request

When a prompt asks for `poteto-mode`, `/poteto-mode`, `$poteto-mode`, or
`pstack:poteto-mode`, read and follow [the project skill](.agents/skills/poteto-mode/SKILL.md).
Use this repository's copy throughout the task, including when a personal
skill has the same name. Resolve other `pstack:<name>` requests to
`.agents/skills/<name>/SKILL.md` relative to this repository.

This is [Open Pstack 1.23.0](https://github.com/ericlitman/open-pstack/tree/7e15f0fd2abed79d0161813eafdce5b42f08a8b9).
Its skills, worker briefs, and [licenses](.agents/NOTICE.md) live in `.agents/`.
Use native Codex subagents with the project roles below. They need no
application credentials. If a workflow requires a different provider
for judging, report that the judge is unavailable.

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
