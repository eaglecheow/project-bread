# Open Pstack for Project Bread

Bread uses [Open Pstack 1.23.0](https://github.com/ericlitman/open-pstack/tree/7e15f0fd2abed79d0161813eafdce5b42f08a8b9)
at commit `7e15f0fd2abed79d0161813eafdce5b42f08a8b9`. The upstream
checkout carries its [licenses and notices](https://github.com/ericlitman/open-pstack/blob/7e15f0fd2abed79d0161813eafdce5b42f08a8b9/NOTICE.md).
Bread owns only the project model sheet, installation settings and checks.
Keep this out of the app build, release workflow and deployment.

## Cloud setup

Before switching the default branch, verify that the managed environment
can fetch the public upstream under its existing Git policy. On the setup-only
commit or with the reviewed helper available, run the following in Bash.

```bash
cd /workspace/project-bread
bash scripts/setup-open-pstack.sh /workspace/.bread-tools --prepare-only
```

This fetches a detached checkout once and leaves the existing skills alone.
If the environment denies the fetch, keep the old default branch and report
the missing access. Do not add credentials or broaden network access.

On the migration branch and after cutover, append the following to the existing
install script after the Wrangler and Bun steps. Use the same commands on
cached checkouts after switching branches if the host supports maintenance.

```bash
cd /workspace/project-bread
bash scripts/setup-open-pstack.sh /workspace/.bread-tools
python3 scripts/check-open-pstack.py
```

If setup runs on main before the task branch is selected, prepare the cache
first and run the linking step on the target branch before discovery.
Keep the existing parent AGENTS.md creation guard. Its Bread instruction
should defer to /workspace/project-bread/AGENTS.md for the pinned dependency
and project roles. Leave other instructions, start skill and secrets alone.

The helper uses Git and Bash on Linux. It links the two ignored paths
`.agents/skills` and `.agents/agents` into the external plugin, without
writing to CODEX_HOME. With no directory argument it keeps the checkout
in this worktree's Git metadata. The links aren't tracked or shipped.
A changed cache or existing unmanaged directory stops installation.
After a pin change, remove only the two generated links after inspecting
their targets and run setup again.

## Native plugin clients

The [repo marketplace](../.agents/plugins/marketplace.json) uses the
[Git subdirectory format](https://developers.openai.com/plugins/build/plugins).
Trusted repo config requests enablement. A cold CLI can report “plugin is
not installed” and show zero entries until installation. To test the
marketplace independently, use a **fresh checkout without generated links**
and a disposable Codex home in a subshell.

```bash
(
  export CODEX_HOME="$(mktemp -d)"
  codex plugin marketplace add "$PWD"
  codex plugin add pstack@project-bread
  codex plugin list
)
```

This isolated test does not sign in or change a personal installation.
Clients with a native install can use the plugin directly. Cloud setup
instead exposes the same upstream distribution through project discovery.
A missing cache warning for the marketplace can coexist with working
project skills. Check the resolved paths before choosing a source.

## Confirm the migration

From a fresh task on the branch, inspect the client skill catalog for
`pstack:poteto-mode` and `pstack:arena`. Invoke each explicitly on a synthetic
read-only task. Confirm that the source points to the pinned external checkout
and that the project model sheet is unchanged. Record a manual file read as
a fallback, never as proof of automatic discovery. If Codex CLI is available,
verify the linked route independently of personal plugins with

```bash
CODEX_HOME="$(mktemp -d)" python3 scripts/check-open-pstack.py --discover
```

The command checks all 66 names and resolved paths through app-server
skills/list. It does not run a model. The default check verifies the
project role digest, identical AGENTS.md block, release and checkout.
Use only native Codex lanes. A cross-vendor judge is unavailable.

## Rollback

Keep the setup-only commit as the preflight point. To roll back a cutover,
disable the new environment step first. In existing worktrees, verify
the generated symlink targets and unlink just those two symlinks. Revert
the migration commit to restore the original tracked distribution.
A clean checkout of the previous main also restores the original behavior.
