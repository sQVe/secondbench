"""Read where a candidate layout's footprints lie, and tell a bad or heavy layout from a broken machine.

This file runs twice: imported by curate.py, and as the program inside the sandbox that starts the inventory.
"""

import json
import math
import os
from pathlib import Path
import subprocess
import sys

# The inventory's own exit code for a layout it refuses.
REFUSED = 3
HEAVY = 44
# The inventory stops itself at 30 seconds of processor time.
CPU = 29
# A machine that needs this long for so little work is stuck.
WALL = 300
# In mm. Far more than KiCad can store, and small enough to calculate with.
FARTHEST = 1e6


class Refused(Exception):
    """The layout's content can't be read."""


class Heavy(Exception):
    """The layout needs more time or memory than the inventory may use."""


def attempt(raw):
    """Read a layout once. Only the fixed exit codes say anything about the layout."""
    sandbox = "bwrap --unshare-all --clearenv --die-with-parent --new-session --ro-bind /usr/lib /usr/lib"
    sandbox += " --ro-bind-try /usr/lib64 /usr/lib64 --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64"
    sandbox += " --proc /proc --ro-bind /usr/bin/python3 /usr/bin/python3"
    here = Path(__file__).resolve()
    binds = ["--ro-bind", here, "/reader.py", "--ro-bind", here.with_name("inventory.py"), "/inventory.py"]
    command = [*sandbox.split(), *binds, "/usr/bin/python3", "-B", "-I", "/reader.py"]
    try:
        run = subprocess.run(command, input=raw, capture_output=True, timeout=WALL)
    except (OSError, subprocess.TimeoutExpired) as error:
        sys.exit(f"The layout reader could not run: {type(error).__name__}")
    if run.returncode == REFUSED:
        raise Refused
    if run.returncode == HEAVY:
        raise Heavy
    if run.returncode:
        sys.exit(f"The layout reader broke down with exit code {run.returncode}. Repair the machine and run the step again")
    found = json.loads(run.stdout)
    if not all(isinstance(f["package"], str) and math.hypot(f["x"], f["y"]) < FARTHEST for f in found):
        raise Refused
    return found


def footprints(raw):
    """Read a layout. One that hits a limit gets a second try, and nothing else may run beside it."""
    try:
        return attempt(raw)
    except Heavy:
        return attempt(raw)


def inside():
    """Run the inventory and see whether it ended at one of its own limits."""
    with subprocess.Popen(["/usr/bin/python3", "-B", "-I", "/inventory.py"], stderr=subprocess.PIPE) as child:
        fault = child.stderr.read()
        _, status, used = os.wait4(child.pid, 0)
        child.returncode = code = os.waitstatus_to_exitcode(status)
    full = code == 1 and fault.rstrip().rpartition(b"\n")[2] == b"MemoryError"
    slow = code < 0 and used.ru_utime + used.ru_stime > CPU
    sys.exit(HEAVY if full or slow else 1 if code < 0 else code)


if __name__ == "__main__":
    inside()
