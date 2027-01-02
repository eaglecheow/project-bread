"""Run at repo root. Check pinned role settings and optional native discovery."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("--discover", action="store_true", help="query the current Codex app server")
args = parser.parse_args()
project = Path.cwd()
source = json.loads(Path(".agents/plugins/marketplace.json").read_text())["plugins"][0]["source"]
pin = source["sha"]
assert pin == "7e15f0fd2abed79d0161813eafdce5b42f08a8b9"
assert source["url"] == "https://github.com/ericlitman/open-pstack.git"
assert source["path"] == "./plugins/pstack"
assert pin in Path("scripts/setup-open-pstack.sh").read_text()

sheet = Path(".agents/pstack-models.md").read_bytes()
assert hashlib.sha256(sheet).hexdigest() == "8d117b9e6ab6e47b802869edfe6833fbba46073f2191b3e50c9ab4756761a6df"
block = Path("AGENTS.md").read_bytes().split(b"<!-- pstack:models:begin -->\n")[1]
assert block.split(b"<!-- pstack:models:end -->")[0] == sheet
print("Nine project roles, efforts and bounded writer setting match the original sheet.")

plugin = Path(".agents/skills").resolve(strict=True).parent
assert plugin == Path(".agents/agents").resolve(strict=True).parent
assert subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=plugin, text=True).strip() == pin
assert json.loads((plugin/".codex-plugin/plugin.json").read_text())["version"] == "1.23.0"
expected = {"pstack:" + path.parent.name: path for path in (plugin/"skills").glob("*/SKILL.md")}
assert len(expected) == 66
print("Pinned upstream checkout verified:", plugin)

if args.discover:
    server = subprocess.Popen(["codex", "app-server"], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True)

    def request(number, method, params):
        print(json.dumps(dict(id=number, method=method, params=params)), file=server.stdin, flush=True)
        for line in server.stdout:
            response = json.loads(line)
            if response.get("id") == number:
                return response["result"]
        raise RuntimeError("Codex stopped during " + method)

    try:
        request(1, "initialize", {"clientInfo": {"name": "bread-check", "version": "1"}})
        result = request(2, "skills/list", {"cwds": [str(project)], "forceReload": True})["data"][0]
    finally:
        server.terminate()
        server.wait(timeout=10)
    assert not result["errors"], result["errors"]
    matches = [s for s in result["skills"] if s["name"] in expected and s["enabled"]]
    assert len(matches) == len(expected), len(matches)
    assert {s["name"]: Path(s["path"]).resolve() for s in matches} == expected
    print("Codex discovered all 66 enabled pstack selectors from the pinned dependency.")
