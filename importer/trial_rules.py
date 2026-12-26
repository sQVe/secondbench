"""What the development trial and the blind evaluation both score with. It loads no script that measures a board."""

from collections import Counter
import hashlib
import math

SIZE_TOLERANCE = 0.20


def digest(data):
    return hashlib.sha256(data).hexdigest()


def lead_rows(angles):
    # Normalize rotation, but don't count two adjacent rows as opposite sides.
    directions = Counter(round(angle / (math.pi / 2)) % 4 for angle in angles)
    if len(directions) == 2 and max(directions) - min(directions) != 2:
        return []
    return sorted(directions.values())
