"""Seal the inputs, code and tools, then record each slot's import, checks and views once."""

from base64 import b64decode
from datetime import datetime, timezone
from glob import glob
import gzip
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from baseline import digest
from blind_checks import check
from blind_inputs import ANNOTATIONS, INPUTS, SLOTS, TOOLS, Fault, cause, check_slots, folder
from blind_inputs import inventory, layout, read, unknown_claims
from trial import trial

ROOT = TOOLS.parents[1]
FROZEN = "09dbbcf48000163725299611d277b4b19f7b2361"
PRODUCT = ("src", "server", "boards/tools", "pnpm-lock.yaml", "vite.config.ts", "tsconfig.json")
VIEWERS = ("boards/tools/views.ts", "boards/tools/viewPage.ts")
MODULES = "blind blind_checks blind_inputs blind_run blind_score check check_blind inventory rehearse_blind".split()
HARNESS = {*VIEWERS, "boards/tools/blind.ts", "server/preview.test.ts", *(f"boards/tools/{m}.py" for m in MODULES)}
# Every local file that decides a score. Two of them are also product code, which a later fix may change.
RULES = {f"boards/tools/{name}.py" for name in MODULES if name.startswith("blind_") or name == "inventory"}
RULES |= {"boards/tools/baseline.py", "boards/tools/trial.py"}
FLAGS = ("--enable-gpu", "--use-angle=vulkan")
MODULES_IN_USE = """
import json, platform, numpy
from importlib.util import find_spec
from pathlib import Path
native = [find_spec("_pcbnew").origin, *map(str, sorted(Path(numpy.__file__).parent.rglob("*.so")))]
print(json.dumps([platform.python_version(), numpy.__version__, native]))
"""


def save(path, data):
    """Create a file once. Evidence is never overwritten."""
    raw = data if isinstance(data, bytes) else (json.dumps(data, indent=1, sort_keys=True) + "\n").encode()
    with path.open("xb") as file:
        file.write(raw)
    path.chmod(0o444)


def command(*args, **options):
    return subprocess.run(args, capture_output=True, cwd=ROOT, check=True, **options).stdout.decode().strip()


def hashes(names):
    return {name: digest((ROOT / name).read_bytes()) for name in sorted(names)}


def product():
    """Identify the code under test. The harness may change without changing the product."""
    names = set(command("git", "diff", "--name-only", "--no-renames", FROZEN, "--", *PRODUCT).splitlines())
    names |= set(command("git", "ls-files", "--others", "--exclude-standard", "--", *PRODUCT).splitlines())
    tracked = set(command("git", "ls-files", "--", *PRODUCT).splitlines())
    present = hashes(name for name in (tracked | names) - HARNESS if (ROOT / name).exists())
    return dict(base=FROZEN, changed=sorted(names - HARNESS), sha256=digest(json.dumps(present).encode()))


def chrome():
    path = os.environ.get("CHROME") or shutil.which("google-chrome-stable") or shutil.which("chromium")
    if not path:
        raise ValueError("Set CHROME to a Chrome executable")
    return path


def toolchain():
    """Record each tool's version and hash the binaries with every library they load."""
    # The importer's sandbox runs the system Python, whichever one runs this script.
    python, numpy, native = json.loads(command("/usr/bin/python3", "-I", "-c", MODULES_IN_USE))
    programs = [shutil.which(name) for name in ("kicad-cli", "node", "bwrap", "systemd-run")]
    programs += ["/usr/bin/python3", chrome(), *native, *glob("/usr/bin/_pcbnew.kiface")]
    linked = [re.findall(r"(/\S+) \(0x", command("sh", "-c", 'ldd "$1" || true', "sh", name)) for name in programs]
    libraries = {name: digest(Path(name).read_bytes()) for name in {*programs, *sum(linked, [])}}
    # The maintainer can name a list of installed packages with their signatures or hashes.
    packages = os.environ.get("BLIND_PACKAGES")
    return dict(
        kicad=command("kicad-cli", "version"),
        node=command("node", "-v"),
        python=python,
        numpy=numpy,
        bwrap=command("bwrap", "--version"),
        systemd=command("systemd-run", "--version").splitlines()[0],
        chrome=re.search(r"\d+(\.\d+){3}", command(chrome(), "--version"))[0],
        flags=list(FLAGS),
        binaries=[len(libraries), digest(json.dumps(libraries, sort_keys=True).encode())],
        packages=digest(Path(packages).read_bytes()) if packages else None,
        modules=digest((ROOT / "node_modules/.pnpm/lock.yaml").read_bytes()),
    )


def snapshot(root, first=None):
    """Describe everything a run depends on. A replay also names the first run it follows."""
    slots = {}
    for slot in SLOTS:
        pack = folder(root, slot)
        slots[slot] = {n: digest((pack / n).read_bytes()) for n in INPUTS if (pack / n).is_file()}
    code = dict(product=product(), harness=hashes(HARNESS), rules=hashes(RULES), toolchain=toolchain())
    return code | dict(slots=slots, first=first)


def identify(record):
    return digest(json.dumps(record, sort_keys=True).encode())


def seal(root):
    """Return the record to approve and its unknown claims, or raise with every reason to wait."""
    problems, reviews = check_slots(root, SLOTS)
    record = snapshot(root)
    if record["product"]["changed"]:
        problems["product"] = "Differs from the frozen revision: " + ", ".join(record["product"]["changed"])
    if problems:
        raise ValueError("Not ready to seal\n" + "\n".join(f"{k}: {v}" for k, v in problems.items()))
    return record, {slot: claims for slot, review in reviews.items() if (claims := unknown_claims(review))}


def worker(raw):
    run = subprocess.run(["node", TOOLS / "blind.ts"], input=raw, capture_output=True, timeout=90, cwd=ROOT)
    if run.returncode:
        raise subprocess.CalledProcessError(run.returncode, "worker", stderr=run.stderr)
    return json.loads(run.stdout)


def draw(projection, flags=FLAGS):
    """Draw one projection's views. An error here means Chrome never got as far as drawing."""
    # Chrome puts a socket in TMPDIR, whose path must stay short. Everything large goes to the scratch folder.
    options = dict(capture_output=True, timeout=120, cwd=ROOT, env=os.environ | dict(TMPDIR="/tmp"))
    with TemporaryDirectory(prefix="blind-views-", ignore_cleanup_errors=True) as scratch:
        run = subprocess.run(["node", TOOLS / "views.ts", chrome(), scratch, *flags], input=projection, **options)
    if run.returncode:
        raise ValueError("No browser capture: " + run.stderr.decode(errors="replace")[-300:])
    return json.loads(run.stdout)


def isolation():
    """Check two synthetic tenants. Imports use separate processes, and sessions share a stubbed server."""
    def run(name):
        return worker((TOOLS.parent / name / "board.kicad_pcb").read_bytes())[0]["preview"]

    def ids(board):
        return {p["id"] for face in (board, board["back"]) for part in face["parts"] for p in part["pads"]}

    first, other, again = (run(name) for name in ("bme280", "gm702b", "bme280"))
    if not ids(first) or not ids(other) or ids(first) & ids(other) or first != again:
        raise ValueError("One tenant's result reached another")
    command("node_modules/.bin/vp", "test", "run", "server/preview.test.ts", timeout=120)
    return dict(workers="pass", sessions="pass"), json.dumps(first).encode()


def preflight():
    """Prove the tools on retired boards, so a broken setup can't spend a blind slot."""
    if trial(TOOLS.parent / "picodvi-pmod").get("regressions") != {}:
        raise ValueError("The retired board no longer gives its reviewed result")
    result, projection = isolation()
    drawn = draw(projection)
    if drawn["problems"] or len(drawn["views"]) != 6 or any(v["errors"] for v in drawn["views"]):
        raise ValueError("Chrome can't draw a retired board")
    return result


def pending(output):
    """List the stages still to record. A slot that stopped during its import never gets another."""
    if not (output / "started").exists():
        return ["import", "checks", "views"]
    if not (output / "import.json").exists() or "projection" not in read(output / "import.json"):
        return []
    return [stage for stage in ("checks", "views") if not (output / f"{stage}.json").exists()]


def record_import(pack, output, tenants):
    raw = layout(pack / "board.kicad_pcb.gz")
    save(output / "started", datetime.now(timezone.utc).isoformat(timespec="seconds").encode())
    evidence = dict(isolation=tenants)
    try:
        attempts = worker(raw)
        board = attempts[0].pop("preview", None)
        evidence["attempts"] = [{k: v for k, v in a.items() if k != "preview"} for a in attempts]
        if board is not None:
            projection = json.dumps(board, sort_keys=True).encode()
            save(output / "projection.json.gz", gzip.compress(projection, mtime=0))
            evidence["projection"] = digest(projection)
    except (ValueError, subprocess.SubprocessError) as error:
        # A worker that never answers says nothing certain about the product.
        evidence = dict(isolation=tenants, fault=cause(error))
    save(output / "import.json", evidence)


def record_checks(pack, output, projection):
    footprints = inventory(layout(pack / "board.kicad_pcb.gz"))
    evidence = check(json.loads(projection), footprints, read(output / "probes.json"))
    save(output / "checks.json", evidence | dict(projection=digest(projection)))


def record_views(output, projection):
    evidence = draw(projection)
    images = {}
    for view in evidence["views"]:
        name = f"{view['mode']}-{'back' if view['back'] else 'front'}.png"
        image = b64decode(view.pop("png").partition(",")[2])
        (output / name).unlink(missing_ok=True)
        save(output / name, image)
        images[name] = digest(image)
    chrome_version = evidence["chrome"].rpartition("/")[2]
    context = dict(projection=digest(projection), scripts=hashes(VIEWERS), images=images, chrome=chrome_version)
    save(output / "views.json", evidence | context)


def record_slot(pack, output, tenants):
    """Record whatever is missing. A fault in the checks or the browser leaves that stage to retry."""
    stages = pending(output)
    if "import" in stages:
        record_import(pack, output, tenants)
        stages = pending(output)
    if stages:
        projection = gzip.decompress((output / "projection.json.gz").read_bytes())
        if digest(projection) != read(output / "import.json")["projection"]:
            raise ValueError("Recorded projection changed")
    if "checks" in stages:
        record_checks(pack, output, projection)
    if "views" in stages:
        record_views(output, projection)


def records(root, label):
    """Read each slot's copy of the run record, or None where it is unreadable."""
    def record(path):
        try:
            return read(path)
        except ValueError:
            return None

    paths = {slot: folder(root, slot) / "runs" / label / "run.json" for slot in SLOTS}
    return {slot: record(path) for slot, path in paths.items() if path.exists()}


def finished(root, label):
    outputs = [folder(root, slot) / "runs" / label for slot in SLOTS]
    return len(records(root, label)) == len(SLOTS) and not any(pending(output) for output in outputs)


def run(root, label, slots, record):
    """Record the slots under one run record. Return the slots that a fault left incomplete."""
    recorded = records(root, label)
    if any(existing != record for existing in recorded.values()):
        raise ValueError("This run already started with other inputs, code or tools")
    tenants = preflight()
    for slot in slots:
        pack, output = folder(root, slot), folder(root, slot) / "runs" / label
        output.mkdir(parents=True, exist_ok=True)
        for name in ANNOTATIONS:
            if not (output / name).exists():
                save(output / name, (pack / name).read_bytes())
        if slot not in recorded:
            save(output / "run.json", record)
    faults = {}
    for slot in slots:
        output = folder(root, slot) / "runs" / label
        try:
            if any(digest(path.read_bytes()) != record["slots"][slot][name] for name, path in used(root, slot, label)):
                raise ValueError("Inputs changed during the run")
            record_slot(folder(root, slot), output, tenants)
        except (ValueError, KeyError, OSError, EOFError, Fault, subprocess.SubprocessError) as error:
            faults[slot] = cause(error)
        print(slot, faults.get(slot, "recorded"), flush=True)
    return faults


def used(root, slot, label):
    """Name the files a slot was measured with: the pack's source and the run's own annotations."""
    pack = folder(root, slot)
    return [(name, (pack / "runs" / label if name in ANNOTATIONS else pack) / name) for name in INPUTS]


def first(root, approved):
    record, _ = seal(root)
    if identify(record) != approved:
        raise ValueError(f"The approved seal doesn't match. These inputs give {identify(record)}")
    return run(root, "first", SLOTS, record)


def replay(root, label, slots):
    """Record a later run beside a finished first run. It isn't blind and never replaces it."""
    if not finished(root, "first"):
        raise ValueError("A replay needs a finished first run")
    originals = {identify(record) for record in records(root, "first").values()}
    if len(originals) > 1:
        raise ValueError("The first run's records differ")
    return run(root, label, slots, snapshot(root, *originals))
