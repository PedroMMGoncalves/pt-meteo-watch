"""Tests of the extraction of fronts, with drawn shapes and without network."""
import datetime as dt
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fronts as f  # noqa: E402

UTC = dt.timezone.utc


def box(x0, y0, x1, y1):
    return {(x, y) for x in range(x0, x1) for y in range(y0, y1)}


class Shapes(unittest.TestCase):
    def test_front_is_kept_and_track_and_letter_are_not(self):
        front = box(0, 0, 80, 2) | box(30, 0, 42, 10)      # thin line with a symbol
        track = box(0, 40, 80, 43) | box(76, 38, 82, 45)   # thicker line with a head
        letter = box(100, 0, 105, 20) | box(100, 15, 115, 20)
        kept = f.fronts({f.WARM: front | track | letter})[f.WARM]
        self.assertEqual(kept, front)

    def test_track_across_a_front_is_removed(self):
        front = box(0, 20, 80, 22) | box(10, 20, 22, 30)
        kept = f.fronts({f.WARM: front | box(50, 0, 53, 60)})[f.WARM]
        self.assertTrue(all(18 <= y <= 30 for _, y in kept))

    def test_outline_is_closed_around_the_shape(self):
        cells = box(5, 5, 15, 15)
        (ring,) = f.outlines(lambda x, y: float((x, y) in cells), cells)
        xs = [p[0] for p in ring]
        self.assertEqual((min(xs), max(xs)), (4.5, 14.5))


class Chart(unittest.TestCase):
    def test_projection_matches_the_printed_lines(self):
        for x, lon in zip(f.COLUMNS, (-90, -80, -70, -50, 0)):
            self.assertAlmostEqual(f.to_geo(x, 0)[1], lon, delta=0.1)
        for y, lat in zip(f.ROWS, (60, 50, 30)):
            self.assertAlmostEqual(f.to_geo(0, y)[0], lat, delta=0.1)

    def test_validity_from_the_printed_hour_and_the_publication(self):
        at = dt.datetime(2026, 12, 28, 19, 43, tzinfo=UTC)
        self.assertEqual(f.valid_time(at, 72, 12), dt.datetime(2026, 12, 31, 12, tzinfo=UTC))
        at = dt.datetime(2026, 12, 29, 1, 0, tzinfo=UTC)  # published after midnight
        self.assertEqual(f.valid_time(at, 24, 12), dt.datetime(2026, 12, 29, 12, tzinfo=UTC))

    def test_a_failure_keeps_the_charts_and_drops_the_old_ones(self):
        def fail(url):
            raise OSError("no network")
        old = [{"valid": v, "published": "2026-12-28T04:00Z", "hours": 24, "fronts": {}} for v in ("2026-12-27T00:00Z", "2026-12-30T00:00Z")]
        charts, errors = f.update(old, dt.datetime(2026, 12, 29, tzinfo=UTC), fail)
        self.assertEqual([c["valid"] for c in charts], ["2026-12-30T00:00Z"])
        self.assertEqual(len(errors), 4)


if __name__ == "__main__":
    unittest.main()
