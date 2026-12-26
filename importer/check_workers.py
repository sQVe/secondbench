"""Offline STEP scheduling must preserve the order and isolation of individual exports."""

import json
import signal
import subprocess
import tempfile
from pathlib import Path
from threading import Barrier, get_ident
import unittest
from unittest.mock import patch

from step_jobs import export_models, run_export


class WorkerTest(unittest.TestCase):
    def test_bounded_exports(self):
        main = get_ident()
        barrier = Barrier(4, timeout=5)
        prepared = []
        active = []
        completed = []

        def prepare(root):
            prepared.append(get_ident())
            active.append(len(list(root.parent.iterdir())))

        def finish(root):
            barrier.wait()
            completed.append(root)
            root.rmdir()
            return None if root.name == "M1" else root.name

        jobs = [(f"M{i}", prepare) for i in range(8)]
        with patch("step_jobs.os.sched_getaffinity", return_value=set(range(12))), \
             patch("step_jobs.run_export", side_effect=finish):
            meshes = export_models(jobs)
        self.assertEqual(list(meshes), [name for name, _ in jobs if name != "M1"])
        self.assertEqual(prepared, [main] * 8)
        self.assertEqual(max(active), 4)
        self.assertEqual(len(set(completed)), 8)
        self.assertFalse(any(path.exists() for path in completed))

    def test_worker_directories(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / "M0"
            root.mkdir()
            (root / "mesh.json").write_text(json.dumps({"M0": "mesh"}))
            with patch("step_jobs.subprocess.Popen") as runner:
                runner.return_value.__enter__.return_value.wait.return_value = 0
                result = run_export(root)
            args = runner.call_args.kwargs
            self.assertEqual(result, "mesh")
            self.assertEqual(args["cwd"], root)
            for key in ("HOME", "TMPDIR", "XDG_RUNTIME_DIR"):
                self.assertEqual(args["env"][key], str(root))
            self.assertFalse(root.exists())

    def test_timeout_cleans_up_only_the_failed_export(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / "M2"
            root.mkdir()
            with patch("step_jobs.subprocess.Popen") as runner, patch("step_jobs.os.killpg") as kill:
                child = runner.return_value.__enter__.return_value
                child.wait.side_effect = subprocess.TimeoutExpired("export", 45)
                result = run_export(root)
            self.assertTrue(runner.call_args.kwargs["start_new_session"])
            kill.assert_called_once_with(child.pid, signal.SIGKILL)
            self.assertIsNone(result)
            self.assertFalse(root.exists())
