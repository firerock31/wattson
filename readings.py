"""Leave out battery readings that cannot be real.

Rivian's cloud sometimes answers a poll with an impossible reading, such
as 0% and 0 mi between two normal readings a couple of minutes either
side. The charge detector would turn the jump back up into a large
"DC fast" session at home. The readings stay stored as
Rivian sent them; everything that reads them for trips, charging, drain,
charts and the current battery level skips them with drop_glitches().

A reading is left out when:
- it is a one-off spike: at least GLITCH_JUMP points away from the
  readings on both sides (in the same direction), while those two agree
  within GLITCH_AGREE, all within GLITCH_WINDOW_S. A battery cannot
  empty and refill, or fill and empty, between two polls.
- it is zeroed (0% with no range) between, or after, readings well above
  zero within GLITCH_WINDOW_S. This also covers several zeroed polls in
  a row, and a zeroed latest reading before the next poll confirms it.
  Zeroed latest readings that go on for GLITCH_TRAIL_S are believed: a
  battery that really ran down keeps reading 0%.
Real charging and driving move steadily from poll to poll, so they are
never one-off spikes.
"""
from __future__ import annotations

GLITCH_JUMP = 10.0          # % points away from each neighbour
GLITCH_AGREE = 5.0          # % points the two neighbours may differ by
GLITCH_WINDOW_S = 30 * 60   # neighbours must be this close in time
GLITCH_TRAIL_S = 10 * 60    # zeroed latest readings this long are believed


def _zeroed(s: dict) -> bool:
    return s.get("soc") == 0 and not s.get("range_mi")


def glitch_indexes(snaps: list[dict]) -> set[int]:
    """Indexes (into snaps, oldest first) of readings to leave out."""
    soc = [(i, s["soc"], s["ts"]) for i, s in enumerate(snaps)
           if s.get("soc") is not None]
    bad: set[int] = set()
    # Zeroed runs: compare with the nearest non-zeroed readings around them.
    k = 0
    while k < len(soc):
        if not _zeroed(snaps[soc[k][0]]):
            k += 1
            continue
        end = k
        while end + 1 < len(soc) and _zeroed(snaps[soc[end + 1][0]]):
            end += 1
        before = soc[k - 1] if k else None
        after = soc[end + 1] if end + 1 < len(soc) else None
        near_before = (before is not None and before[1] >= GLITCH_JUMP
                       and soc[k][2] - before[2] <= GLITCH_WINDOW_S)
        if after is None:
            # The latest readings, with nothing after them yet.
            ok = near_before and soc[end][2] - soc[k][2] < GLITCH_TRAIL_S
        else:
            ok = (near_before and after[1] >= GLITCH_JUMP
                  and after[2] - soc[end][2] <= GLITCH_WINDOW_S
                  and abs(before[1] - after[1]) <= GLITCH_AGREE)
        if ok:
            bad.update(soc[j][0] for j in range(k, end + 1))
        k = end + 1
    # One-off spikes in either direction.
    for k in range(1, len(soc) - 1):
        (_, pv, pt), (i, v, t), (_, nv, nt) = soc[k - 1], soc[k], soc[k + 1]
        if i in bad or t - pt > GLITCH_WINDOW_S or nt - t > GLITCH_WINDOW_S:
            continue
        if (abs(v - pv) >= GLITCH_JUMP and abs(v - nv) >= GLITCH_JUMP
                and abs(pv - nv) <= GLITCH_AGREE and (v - pv) * (v - nv) > 0):
            bad.add(i)
    return bad


def drop_glitches(snaps: list[dict]) -> list[dict]:
    """snaps (oldest first) without the readings that cannot be real."""
    bad = glitch_indexes(snaps)
    return [s for i, s in enumerate(snaps) if i not in bad] if bad else snaps


def latest_reading(recent: list[dict]) -> dict | None:
    """The newest believable reading from a few recent ones (any order)."""
    kept = drop_glitches(sorted(recent, key=lambda s: s["ts"]))
    return kept[-1] if kept else None
