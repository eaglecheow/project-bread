#!/usr/bin/env bash
# Run from the Bread checkout. No global Codex configuration or API key.
set -euo pipefail
pin=7e15f0fd2abed79d0161813eafdce5b42f08a8b9
url=https://github.com/ericlitman/open-pstack.git
cache=${1:-"$(git rev-parse --absolute-git-dir)/bread-tools"}
case "$cache" in /*) ;; *) echo "Use an absolute cache directory" >&2; exit 2 ;; esac
checkout="$cache/open-pstack-$pin"
plugin="$checkout/plugins/pstack"
if [[ ! -e "$checkout" ]]; then
  mkdir -p "$cache"
  temp=$(mktemp -d "$cache/.open-pstack.XXXXXXXX")
  trap 'rm -rf "$temp"' EXIT
  git init -q "$temp"
  GIT_TERMINAL_PROMPT=0 git -C "$temp" fetch -q --no-tags --depth 1 "$url" "$pin"
  git -C "$temp" checkout -q --detach "$pin"
  mv -Tn "$temp" "$checkout"
fi
[[ -d "$checkout/.git" && ! -L "$checkout" ]]
[[ $(git -C "$checkout" rev-parse HEAD) == "$pin" ]]
git -C "$checkout" diff --quiet HEAD -- || { echo "Modified Open Pstack checkout" >&2; exit 1; }
if [[ -n $(git -C "$checkout" ls-files --others --exclude-standard -- plugins/pstack) ]]; then
  echo "Unexpected files in cached plugin. Use a clean cache." >&2
  exit 1
fi
[[ -f "$plugin/.codex-plugin/plugin.json" && -f "$plugin/skills/poteto-mode/SKILL.md" ]]
echo "Open Pstack ready at $plugin"
if [[ ${2:-} == --prepare-only ]]; then exit 0; fi
[[ -f .agents/pstack-models.md && ! -L .agents ]]
for name in skills agents; do
  target=".agents/$name"
  if [[ -L "$target" && $(readlink "$target") == "$plugin/$name" ]]; then continue; fi
  if [[ -e "$target" || -L "$target" ]]; then
    echo "Existing $target left untouched. Use --prepare-only before migration." >&2
    exit 1
  fi
done
for name in skills agents; do
  [[ -L ".agents/$name" ]] || ln -s "$plugin/$name" ".agents/$name"
done
