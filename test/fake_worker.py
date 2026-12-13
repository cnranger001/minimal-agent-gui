"""Offline fixture. Do not execute any model code on the test host."""
import json
from pathlib import Path
from shutil import copyfile
from agent import sandbox


def fixture(code, inputs, output, *, render="", **kwargs):
    output.mkdir(parents=True)
    if not render:
        (output / "index.html").write_text("<h1>Test file</h1>", encoding="utf8")
    else:
        for name in ["desktop", "mobile"]:
            copyfile(Path(__file__).parents[1] / "ui" / "icon.png", output / (name + ".png"))
        (output / "report.json").write_text(json.dumps({
            "images": ["desktop.png", "mobile.png"],
            "issues": ["mobile has horizontal overflow."] if output.parent.name == "v001" else [],
        }))
    return dict(stdout="", stderr="", exit_code=0)


sandbox.execute = fixture
