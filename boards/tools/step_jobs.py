"""Schedule independent KiCad exports inside the offline importer sandbox."""

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile


def run_export(root):
    # KiCad uses temporary paths for instance locks as well as HOME for settings.
    environment = dict(os.environ, HOME=str(root), TMPDIR=str(root), XDG_RUNTIME_DIR=str(root))
    try:
        with subprocess.Popen(
            [sys.executable, "-I", "/steps.py"],
            cwd=root,
            env=environment,
            start_new_session=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ) as child:
            try:
                status = child.wait(timeout=45)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                return None
        if status:
            return None
        return json.loads((root / "mesh.json").read_bytes())[root.name]
    finally:
        shutil.rmtree(root)


def export_models(jobs):
    limit = min(4, len(os.sched_getaffinity(0)))
    pending = set()
    results = {}
    with tempfile.TemporaryDirectory() as folder, ThreadPoolExecutor(max_workers=limit) as pool:
        for name, prepare in jobs:
            # Bound temporary model files as well as live subprocesses. Only the
            # main thread touches pcbnew objects or prepares the next scene.
            if len(pending) >= limit:
                _, pending = wait(pending, return_when=FIRST_COMPLETED)
            root = Path(folder) / name
            root.mkdir(mode=0o700)
            prepare(root)
            results[name] = pool.submit(run_export, root)
            pending.add(results[name])

    return {name: mesh for name, task in results.items() if (mesh := task.result()) is not None}
