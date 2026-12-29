"""Tests of the extraction of fronts, with drawn shapes and without network."""
import datetime as dt
import struct
import sys
import unittest
import zlib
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

    def test_line_and_symbols_of_a_front(self):
        front = box(0, 20, 80, 23) | box(20, 23, 29, 30) | box(55, 23, 64, 30)
        ((line, marks),) = f.trace(front, 2, 8, 16)
        self.assertTrue(all(19 <= y <= 24 for _, y in line))
        self.assertGreater(abs(line[0][0] - line[-1][0]), 75)
        self.assertEqual(sorted(round(m[0][0] / 5) * 5 for m in marks), [25, 60])
        # Both point down on the chart, to the south, whatever the direction of the line.
        (one,) = f.describe(front, f.to_geo, 2, 8, 16)
        self.assertTrue(all(abs(s[2] - 180) < 12 for s in one["symbols"]))

    def test_pieces_in_line_are_joined_and_others_are_not(self):
        first, second = [(x, 0) for x in range(20)], [(x, 1) for x in range(30, 50)]
        self.assertEqual(len(f.join([first, second[::-1]], 16)), 1)
        self.assertEqual(len(f.join([first, [(25, y) for y in range(5, 30)]], 16)), 2)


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
        def fail(url, known):
            raise OSError("no network")
        old = [{"valid": v, "published": "2026-12-28T04:00Z", "hours": 24, "lines": {}} for v in ("2026-12-27T00:00Z", "2026-12-30T00:00Z")]
        charts, errors = f.update(old, dt.datetime(2026, 12, 29, tzinfo=UTC), fail)
        self.assertEqual([c["valid"] for c in charts], ["2026-12-30T00:00Z"])
        self.assertEqual(len(errors), 5)


class Analysis(unittest.TestCase):
    def test_png_with_every_filter(self):
        rows = [bytes((x * 7 + y * 31 + c * 50) & 255 for x in range(6) for c in range(3)) for y in range(5)]
        packed, above = b"", bytes(18)
        for kind, row in enumerate(rows):
            packed += bytes((kind,))
            for i, v in enumerate(row):
                a, b, c = row[i - 3] if i > 2 else 0, above[i], above[i - 3] if i > 2 else 0
                paeth = min((a, b, c), key=lambda q: abs(a + b - c - q))
                packed += bytes(((v - (0, a, b, (a + b) // 2, paeth)[kind]) & 255,))
            above = row
        chunks = ((b"IHDR", struct.pack(">IIBBBBB", 6, 5, 8, 2, 0, 0, 0)), (b"IDAT", zlib.compress(packed)), (b"IEND", b""))
        data = b"\x89PNG\r\n\x1a\n" + b"".join(struct.pack(">I", len(d)) + n + d + bytes(4) for n, d in chunks)
        self.assertEqual(f.read_png(data), (6, 5, 3, rows))

    def test_colours_and_projection(self):
        colours = ((0, 0, 255), (255, 0, 0), (238, 130, 238), (133, 146, 163), (200, 200, 200), (0, 0, 0))
        self.assertEqual([f.analysis_kind(*c) for c in colours], [f.COLD, f.WARM, f.OCCLUDED, 0, 0, 0])
        for place in ((-9.1, 38.7), (-25.7, 37.7), (10, 60)):
            lat, lon = f.analysis_geo(*f.analysis_xy(*place))
            self.assertEqual((lon, lat), place)
        with self.assertRaises(f.ChartError):
            f.check_analysis(lambda x, y: (133, 146, 163))  # no land where it should be

    def test_time_of_an_analysis_that_is_late(self):
        for hour, minute, valid in ((8, 31, 6), (10, 40, 6), (0, 5, 18), (12, 50, 6), (13, 30, 12)):
            self.assertEqual(f.analysis_time(dt.datetime(2026, 12, 29, hour, minute, tzinfo=UTC)).hour, valid)

    def test_known_charts_are_not_read_again(self):
        old = [{"valid": "2026-12-29T06:00Z", "published": "2026-12-29T08:31Z", "hours": 0, "lines": {}}]
        def get(url, known):
            if url == f.ANALYSIS_URL:
                self.assertEqual(known, {"2026-12-29T08:31Z"})
            return None, dt.datetime(2026, 12, 29, tzinfo=UTC)
        self.assertEqual(f.update(old, dt.datetime(2026, 12, 29, 13, tzinfo=UTC), get), (old, []))


if __name__ == "__main__":
    unittest.main()
