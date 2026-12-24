"""Seal the inputs, code and tools, then record each slot's import, checks and views once."""

from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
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

from blind_inputs import ANNOTATIONS, INPUTS, ODD, SLOTS, TOOLS, Fault, cause, check_slots, folder
from blind_inputs import inventory, layout, read
from blind_limits import limits
from trial_rules import digest

ROOT = TOOLS.parents[1]
# A file can't name the commit that holds it, so a tag marks the frozen commit. The seal records its SHA.
FROZEN = "second-trial-frozen"
PRODUCT = ("src", "server", "boards/tools", "package.json", "pnpm-lock.yaml", "vite.config.ts", "tsconfig.json")
VIEWERS = ("boards/tools/views.ts", "boards/tools/viewPage.ts")
MODULES = "blind blind_checks blind_inputs blind_limits blind_run blind_score check check_blind inventory".split()
MODULES += ["rehearse_blind"]
HARNESS = {*VIEWERS, "boards/tools/blind.ts", "server/preview.test.ts", *(f"boards/tools/{m}.py" for m in MODULES)}
# Every local file that decides a score. Some are also product code, which a later fix may change.
RULES = {f"boards/tools/{name}.py" for name in MODULES if name.startswith("blind_") or name == "inventory"}
RULES |= {f"boards/tools/{name}" for name in ("audit.ts", "baseline.py", "curate_rules.py", "measure.ts")}
RULES |= {f"boards/tools/{name}" for name in ("trial.py", "trial_rules.py")}
# A repair may change only what makes a check or a view. Everything else also decides an import or a score.
REPAIRABLE = {f"boards/tools/{name}" for name in ("audit.ts", "baseline.py", "blind_checks.py", "measure.ts")}
REPAIRABLE |= {*VIEWERS}
FLAGS = ("--enable-gpu", "--use-angle=vulkan")
MODULES_IN_USE = """
import json, platform, sysconfig, numpy
from importlib.util import find_spec
from pathlib import Path
library = Path(numpy.__file__).parent
native = [find_spec("_pcbnew").origin, *map(str, sorted(library.rglob("*.so")))]
code = [find_spec("pcbnew").origin, sysconfig.get_path("stdlib"), str(library)]
print(json.dumps([platform.python_version(), numpy.__version__, native, code]))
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
    """Identify the importer and the renderer. `tools` lists changed files that only measure them."""
    try:
        base = command("git", "rev-parse", "--verify", f"refs/tags/{FROZEN}^{{commit}}")
    except subprocess.CalledProcessError as error:
        raise ValueError(f"No tag {FROZEN} marks the frozen commit") from error
    names = set(command("git", "diff", "--name-only", "--no-renames", base, "--", *PRODUCT).splitlines())
    names |= set(command("git", "ls-files", "--others", "--exclude-standard", "--", *PRODUCT).splitlines())
    tracked = set(command("git", "ls-files", "--", *PRODUCT).splitlines())
    measuring = HARNESS | RULES
    present = hashes(name for name in (tracked | names) - measuring if (ROOT / name).exists())
    changed, tools = sorted(names - measuring), sorted(names & measuring)
    return dict(base=base, changed=changed, tools=tools, sha256=digest(json.dumps(present).encode()))


def chrome():
    path = os.environ.get("CHROME") or shutil.which("google-chrome-stable") or shutil.which("chromium")
    if not path:
        raise ValueError("Set CHROME to a Chrome executable")
    return path


def contents(top, skip=lambda name: False):
    """Hash every file and link in a folder, except the entries to skip at its top."""
    def walk(folder):
        for entry in os.scandir(folder):
            if folder == top and skip(entry.name):
                continue
            if entry.is_dir(follow_symlinks=False):
                yield from walk(entry.path)
            else:
                yield entry.path, entry.is_symlink()

    def identity(item):
        path, link = item
        return os.path.relpath(path, top), os.readlink(path) if link else digest(Path(path).read_bytes())

    with ThreadPoolExecutor() as pool:
        return digest(json.dumps(sorted(pool.map(identity, walk(top)))).encode())


def installed(modules):
    """Hash the installed dependencies. A lockfile only says what should be there."""
    # Caches and the package manager's own notes also sit at the top, under dotted names.
    return contents(modules, lambda name: name.startswith(".") and name not in (".bin", ".pnpm"))


def browser_files():
    folder = Path(chrome()).resolve().parent
    if not (folder / "resources.pak").is_file():
        raise ValueError("Set CHROME to the Chrome executable that lies beside its resource files")
    return contents(folder)


def packages(needed, root=Path("/")):
    """Check the installed files against the listed Arch packages, and return the list's digest."""
    listing = os.environ.get("BLIND_PACKAGES")
    if not listing:
        raise ValueError("Set BLIND_PACKAGES to the list of installed packages with their SHA-256")
    lines, covered = Path(listing).read_bytes(), set()

    def plain(text):
        return re.sub(r"\\(\d{3})", lambda code: chr(int(code[1], 8)), text)

    def check(line):
        wanted, archive = line.split(maxsplit=1)
        if digest(Path(archive).read_bytes()) != wanted:
            raise ValueError(f"Package differs from the list: {archive}")
        described = subprocess.run(["bsdtar", "-xOf", archive, ".MTREE"], capture_output=True, check=True).stdout
        for entry in gzip.decompress(described).decode().splitlines():
            name, *rest = entry.split(" ")
            facts = dict(fact.split("=", 1) for fact in rest if "=" in fact)
            if not name.startswith("./usr/") or not {"sha256digest", "link"} & facts.keys():
                continue
            path = root / plain(name[2:])
            if "link" in facts:
                sound = path.is_symlink() and os.readlink(path) == plain(facts["link"])
            else:
                sound = path.is_file() and digest(path.read_bytes()) == facts["sha256digest"]
            if not sound:
                raise ValueError(f"Installed file differs from its package: {path}")
            covered.add(str(path))

    with ThreadPoolExecutor() as pool:
        list(pool.map(check, lines.decode().splitlines()))
    if needed not in covered:
        raise ValueError(f"No listed package holds {needed}")
    return digest(lines)


def toolchain():
    """Record each tool's version and hash the binaries with every library they load."""
    # The importer's sandbox runs the system Python, whichever one runs this script.
    python, numpy, native, code = json.loads(command("/usr/bin/python3", "-I", "-c", MODULES_IN_USE))
    programs = [shutil.which(name) for name in ("kicad-cli", "node", "bwrap", "systemd-run")]
    programs += ["/usr/bin/python3", chrome(), *native, *glob("/usr/bin/_pcbnew.kiface")]
    linked = [re.findall(r"(/\S+) \(0x", command("sh", "-c", 'ldd "$1" || true', "sh", name)) for name in programs]
    libraries = {name: digest(Path(name).read_bytes()) for name in {*programs, *sum(linked, [])}}
    # Packages installed for this Python alone aren't used, except for numpy and KiCad's own.
    python_code = [
        contents(path, lambda name: name == "site-packages") if Path(path).is_dir() else digest(Path(path).read_bytes())
        for path in code
    ]
    return dict(
        kicad=command("kicad-cli", "version"),
        node=command("node", "-v"),
        python=python,
        numpy=numpy,
        bwrap=command("bwrap", "--version"),
        systemd=command("systemd-run", "--version").splitlines()[0],
        pythonCode=python_code,
        chrome=re.search(r"\d+(\.\d+){3}", command(chrome(), "--version"))[0],
        flags=list(FLAGS),
        binaries=[len(libraries), digest(json.dumps(libraries, sort_keys=True).encode())],
        browserFiles=browser_files(),
        packages=packages(shutil.which("kicad-cli")),
        modules=installed(ROOT / "node_modules"),
    )


def snapshot(root, first=None):
    """Describe everything a run depends on. A replay also names the first run it follows."""
    slots = {}
    for slot in SLOTS:
        pack = folder(root, slot)
        slots[slot] = {n: digest((pack / n).read_bytes()) for n in INPUTS if (pack / n).is_file()}
    code = dict(product=product(), harness=hashes(HARNESS), rules=hashes(RULES), toolchain=toolchain(), limits=limits())
    return code | dict(slots=slots, first=first)


def identify(record):
    return digest(json.dumps(record, sort_keys=True).encode())


def seal(root):
    """Return the record to approve and what the reference withholds, or raise with every reason to wait."""
    problems, reviews = check_slots(root, SLOTS)
    record = snapshot(root)
    if changed := record["product"]["changed"] + record["product"]["tools"]:
        problems["code"] = "Differs from the frozen revision: " + ", ".join(changed)
    if problems:
        raise ValueError("Not ready to seal\n" + "\n".join(f"{k}: {v}" for k, v in problems.items()))
    shown = ("counts", "optional", "dropped", "leftOut")
    return record, {slot: {key: review[key] for key in shown} for slot, review in reviews.items()}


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
    # This loads the measuring scripts, which the scorer never may.
    import blind_checks
    from trial import trial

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


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def import_fault(output):
    """Say why an import gave no answer. It is never repeated, so every run and score reports it."""
    if not (output / "import.json").exists():
        return "The run stopped during this import" if (output / "started").exists() else None
    return read(output / "import.json").get("fault")


def record_import(pack, output, tenants):
    raw = layout(pack / "board.kicad_pcb.gz")
    save(output / "started", dict(at=now(), isolation=tenants))
    evidence = dict(isolation=tenants)
    try:
        attempts = worker(raw)
        board = attempts[0].pop("preview", None)
        evidence["attempts"] = [{k: v for k, v in a.items() if k != "preview"} for a in attempts]
        if board is not None:
            projection = json.dumps(board, sort_keys=True).encode()
            save(output / "projection.json.gz", gzip.compress(projection, mtime=0))
            evidence["projection"] = digest(projection)
    except (*ODD, subprocess.SubprocessError) as error:
        evidence = dict(isolation=tenants, fault=cause(error))
    save(output / "import.json", evidence)


def record_checks(pack, output, projection):
    from blind_checks import check

    footprints = inventory(layout(pack / "board.kicad_pcb.gz"))
    evidence = check(json.loads(projection), footprints, read(output / "probes.json"))
    save(output / "checks.json", evidence | dict(projection=digest(projection)))


def picture(view):
    return f"{view['mode']}-{'back' if view['back'] else 'front'}.png"


def record_views(output, projection):
    evidence = draw(projection)
    images = {}
    for view in evidence["views"]:
        name = picture(view)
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


def evidence(root, label, leave=lambda slot, name: False):
    """Identify every file that a run has recorded so far."""
    return identify({
        str(path.relative_to(root)): digest(path.read_bytes())
        for slot in records(root, label)
        for path in sorted((folder(root, slot) / "runs" / label).iterdir())
        if not leave(slot, path.name)
    })


def kept(root, filled):
    """Identify what the first run left behind, without the files that its repair adds."""
    def added(slot, name):
        stages = filled.get(slot, ())
        pictured = "views" in stages and name.endswith(".png")
        return name.startswith("repair") or pictured or name in {f"{stage}.json" for stage in stages}

    return evidence(root, "first", added)


def original_run(root):
    """Return the first run's record. Nothing may follow it before each slot has used up its one import."""
    found = list(records(root, "first").values())
    outputs = [folder(root, slot) / "runs/first" for slot in SLOTS]
    if len(found) < len(SLOTS) or any("import" in pending(output) for output in outputs):
        raise ValueError("The first run still has imports to make")
    if any(record != found[0] for record in found):
        raise ValueError("The first run's records differ")
    return found[0]


def repaired(original, record):
    """Return the old and new digest of each changed tool, or raise if anything else changed."""
    parts = dict(slots="an input or a reference", toolchain="an installed tool", limits="a limit, family or group")
    changed = [text for key, text in parts.items() if original[key] != record[key]]
    if original["product"]["sha256"] != record["product"]["sha256"]:
        changed.append("the importer or the renderer")
    before, after = (run["harness"] | run["rules"] for run in (original, record))
    names = sorted(before.keys() | after.keys())
    tools = {name: [before.get(name), after.get(name)] for name in names if before.get(name) != after.get(name)}
    changed += sorted(tools.keys() - REPAIRABLE)
    if changed:
        raise ValueError("A repair can't change " + ", ".join(changed))
    if not tools:
        raise ValueError("No tool changed, so there is nothing to repair")
    return tools


def tool_faults(root, label):
    """List each tool fault that a run recorded. An import that gave no answer is in its own record."""
    found = {slot: sorted((folder(root, slot) / "runs" / label).glob("*fault-*.json")) for slot in SLOTS}
    return {slot: [read(path) for path in paths] for slot, paths in found.items() if paths}


def repair_record(root):
    """Return the one repair of the first run, or None."""
    paths = [folder(root, slot) / "runs/first/repair.json" for slot in SLOTS]
    found = [read(path) for path in paths if path.exists()]
    if any(record != found[0] for record in found):
        raise ValueError("The repair's records differ")
    return found[0] if found else None


def run(root, label, slots, record):
    """Record the slots under one run record. Return the slots with a fault in the harness."""
    recorded = records(root, label)
    if label == "first" and repair_record(root):
        raise ValueError("The first run was repaired, so it can't go on with the old tools")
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
    return record_all(root, label, slots, record, tenants)


def record_all(root, label, slots, record, tenants):
    faults = {}
    for slot in slots:
        output = folder(root, slot) / "runs" / label
        try:
            if any(digest(path.read_bytes()) != record["slots"][slot][name] for name, path in used(root, slot, label)):
                raise ValueError("Inputs changed during the run")
            record_slot(folder(root, slot), output, tenants)
            if fault := import_fault(output):
                faults[slot] = fault
        except (*ODD, Fault, subprocess.SubprocessError) as error:
            faults[slot] = cause(error)
            stage = next(iter(pending(output)), "inputs")
            kind = "repair-fault" if (output / "repair.json").exists() else "fault"
            number = len(list(output.glob(f"{kind}-*.json"))) + 1
            save(output / f"{kind}-{number}.json", dict(at=now(), stage=stage, fault=faults[slot]))
        print(slot, faults.get(slot, "recorded"), flush=True)
    return faults


def used(root, slot, label):
    """Name the files a slot was measured with: the pack's source and the run's own annotations."""
    pack = folder(root, slot)
    return [(name, (pack / "runs" / label if name in ANNOTATIONS else pack) / name) for name in INPUTS]


def start_notice(record):
    """Give the text to publish before the first run, so that a second one can't pass for it."""
    return "\n".join((
        "Publish this text before the first run:",
        "  Secondbench, second blind trial: start. The one first run begins under this seal.",
        f"  Seal: {identify(record)}",
        f"  Frozen commit: {record['product']['base']}",
    ))


def end_notice(root, label, approved, faults):
    """Give the text to publish after a run, so that a later edit to its evidence shows."""
    left = [slot for slot in SLOTS if pending(folder(root, slot) / "runs" / label)]
    state = f"unfinished, {len(left)} slots left" if left else "end"
    state += ", repaired" if label == "first" and repair_record(root) else ""
    return "\n".join((
        "Publish this text now:",
        f"  Secondbench, second blind trial: {state}. Run: {label}.",
        f"  Seal: {approved}",
        f"  Evidence: {evidence(root, label)}",
        f"  Slots with a fault: {', '.join(faults) or 'none'}",
    ))


def first(root, approved):
    # It would let the importer estimate the outline of a layout that a first run must record as refused.
    os.environ.pop("ESTIMATE_OUTLINE_SHA256", None)
    record, _ = seal(root)
    if identify(record) != approved:
        raise ValueError(f"The approved seal doesn't match. These inputs give {identify(record)}")
    print("This run was started before. It goes on." if records(root, "first") else start_notice(record), flush=True)
    faults = run(root, "first", SLOTS, record)
    print(end_notice(root, "first", approved, faults))
    return faults


def repair_notice(approved, evidence_digest, tools):
    """Give the text to publish before a repair, so that a second one can't replace a bad first one."""
    return "\n".join((
        "Publish this text before the repair measures anything:",
        "  Secondbench, second blind trial: start of the one repair.",
        f"  Seal: {approved}",
        f"  Evidence of the first run: {evidence_digest}",
        *(f"  {name}: {after}" for name, (_, after) in tools.items()),
    ))


def repair(root, approved, known, published=False):
    """Fill the checks and views that the first run lacks, once, with repaired tools. Nothing recorded changes."""
    original = original_run(root)
    if identify(original) != approved:
        raise ValueError("The first run carries another seal")
    current = snapshot(root, approved)
    tools, started = repaired(original, current), repair_record(root)
    outputs = {slot: folder(root, slot) / "runs/first" for slot in SLOTS}
    missing = {slot: stages for slot, output in outputs.items() if (stages := pending(output))}
    if not missing:
        raise ValueError("The first run has every check and view, so there is nothing to repair")
    if started and started["tools"] != tools:
        raise ValueError("The first run was already repaired once, with other tools")
    record = started or dict(
        run=current, tools=tools, evidence=evidence(root, "first"), kept=kept(root, missing), filled=missing,
        faults=tool_faults(root, "first"),
    )
    if record["evidence"] != known or record["kept"] != kept(root, record["filled"]):
        raise ValueError("The first run's files differ from its published evidence")
    if any(set(stages) - set(record["filled"].get(slot, ())) for slot, stages in missing.items()):
        raise ValueError("A file has gone missing since the repair began")
    print(repair_notice(approved, known, tools), flush=True)
    if not published:
        print("Nothing was measured. Run it again with --published once the text is out.")
        return {}
    tenants = preflight()
    for output in outputs.values():
        if not (output / "repair.json").exists():
            save(output / "repair.json", record)
    faults = record_all(root, "first", list(missing), original, tenants)
    print(end_notice(root, "first", approved, faults))
    return faults


def replay(root, label, slots):
    """Record a later run beside the first run. It isn't blind and never replaces it."""
    return run(root, label, slots, snapshot(root, identify(original_run(root))))
