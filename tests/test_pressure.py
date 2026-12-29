"""Tests of the pressure file, with invented values and without network."""
import contextlib
import datetime as dt
import gzip
import io
import re
import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import pressure as p  # noqa: E402

UTC, HOUR = dt.timezone.utc, dt.timedelta(hours=1)
RUN = dt.datetime(2026, 12, 29, 6, tzinfo=UTC)
NOW = dt.datetime(2026, 12, 29, 10, 20, tzinfo=UTC)
GRID = {"west": -9.625, "south": 38.625, "dx": 1.0, "dy": 1.0, "width": 3, "height": 2}


def values(t, run):
    """Six values, from south to north, that differ for every time and run."""
    base = 1000 + (t - RUN) / HOUR / 10 + (run - RUN) / HOUR
    return [base + 0.33 * i for i in range(6)]


def tiff(field):
    """GeoTIFF of 3 x 2 cells in tiles of 2 x 2, as sent by GeoServer."""
    tags = [(256, 3, [3]), (257, 3, [2]), (258, 3, [64]), (259, 3, [1]), (322, 3, [2]), (323, 3, [2]), (324, 4, [512, 544]),
            (34264, 12, [1, 0, 0, -10, 0, -1, 0, 40, 0, 0, 0, 0, 0, 0, 0, 1])]
    out, free = bytearray(1024), 200
    struct.pack_into(">2sHIH", out, 0, b"MM", 42, 8, len(tags))
    for i, (tag, kind, items) in enumerate(tags):
        data = struct.pack(f">{len(items)}{ {3: 'H', 4: 'I', 12: 'd'}[kind]}", *items)
        struct.pack_into(">HHI", out, 10 + 12 * i, tag, kind, len(items))
        at = 18 + 12 * i
        if len(data) > 4:
            struct.pack_into(">I", out, at, free)
            at, free = free, free + len(data)
        out[at:at + len(data)] = data
    for i, v in enumerate(field):
        x, y = i % 3, 1 - i // 3  # rows of the image go from north to south
        struct.pack_into(">d", out, [512, 544][x // 2] + (y * 2 + x % 2) * 8, v)
    return bytes(out)


class Source:
    """Stands for DWD: `newest` run, whose values reach only `until`."""
    def __init__(self, newest=RUN, until=dt.timedelta(days=9)):
        self.newest, self.until, self.asked = newest, until, []

    def __call__(self, url):
        if "GetCapabilities" in url:
            return f'<Dimension name="REFERENCE_TIME" default="{self.newest:%Y-%m-%dT%H:%M:%S}.000Z">'.encode()
        t, run = (dt.datetime.fromisoformat(re.search(name + r"\(%22(.+?)%22", url)[1]) for name in ("=time", "REFERENCE_TIME"))
        self.asked.append((t, run))
        if t < run or run > self.newest or (run == self.newest and t - run > self.until):
            return b'<?xml version="1.0"?><ows:ExceptionReport/>'
        return tiff(values(t, run))


def unpack(data):
    """Independent reading of the file, with the additions written out."""
    import json
    line, body = gzip.decompress(data).split(b"\n", 1)
    head, w, n = json.loads(line), 3, 6
    d = struct.unpack(f"<{len(body) // 2}h", body)
    fields = []
    for k in range(len(d) // n):
        change = []
        for i in range(n):
            change.append(d[k * n + i] + (change[i - 1] if i % w else change[i - w] if i else 0))
        fields.append([c + (round(fields[-1][i] * 10) if k else 0) for i, c in enumerate(change)])
        fields[-1] = [v / 10 for v in fields[-1]]
    return head, fields


class PressureFile(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "pressure.gz"

    def run_main(self, get, now=NOW):
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(out):
            return p.main([str(self.path)], now, get)

    def test_grid_and_order_of_the_values(self):
        grid, field = p.read_tiff(tiff([1000, 1001, 1002, 1010, 1011, 1012]))
        self.assertEqual(grid, GRID)
        self.assertEqual(field, [1000, 1001, 1002, 1010, 1011, 1012])
        for bad in (b"<?xml", b"", tiff([1e9] * 6)):
            with self.assertRaises(ValueError):
                p.read_tiff(bad)

    def test_all_times_and_the_newest_run_that_had_started(self):
        self.assertEqual(self.run_main(Source()), 0)
        head, fields = unpack(self.path.read_bytes())
        self.assertEqual((head["run"], head["start"]), ("2026-12-29T06:00Z", "2026-12-28T18:00Z"))
        self.assertEqual(head["runs"][:5], ["2026-12-28T18:00Z"] * 2 + ["2026-12-29T00:00Z"] * 2 + ["2026-12-29T06:00Z"])
        times = [RUN + (3 * i - 12) * HOUR for i in range(len(fields))]
        self.assertEqual(times[-1], RUN + p.AHEAD)
        for t, run, field in zip(times, head["runs"], fields):
            for a, b in zip(field, values(t, dt.datetime.fromisoformat(run))):
                self.assertLessEqual(abs(a - b), 0.05 + 1e-9)

    def test_a_stored_run_is_not_read_again(self):
        self.run_main(Source())
        before = self.path.read_bytes()
        for now in (NOW, NOW + 5 * HOUR):
            source = Source()
            self.assertEqual(self.run_main(source, now), 0)
            self.assertEqual(source.asked, [])
        self.assertEqual(self.path.read_bytes(), before)
        self.run_main(Source(RUN + 6 * HOUR), NOW + 6 * HOUR)
        self.assertEqual(p.stored_run(self.path), RUN + 6 * HOUR)

    def test_a_run_that_is_still_arriving_waits(self):
        source = Source(until=48 * HOUR)
        self.assertEqual(self.run_main(source), 0)
        self.assertEqual(p.stored_run(self.path), RUN - 6 * HOUR)
        source.asked.clear()
        self.assertEqual(self.run_main(source), 0)
        self.assertEqual(len(source.asked), 1)  # only its last step

    def test_a_failure_keeps_the_file(self):
        self.run_main(Source())
        before = self.path.read_bytes()

        def broken(url):
            raise OSError("no answer")
        self.assertEqual(self.run_main(broken, NOW + 6 * HOUR), 1)
        self.assertEqual(self.path.read_bytes(), before)

    def test_a_damaged_file_is_replaced(self):
        self.run_main(Source())
        whole = self.path.read_bytes()
        for bad in (b"", b"text", whole[:-20], gzip.compress(b"{}\n")):
            self.path.write_bytes(bad)
            self.assertIsNone(p.stored_run(self.path))
            self.assertEqual(self.run_main(Source()), 0)
            self.assertEqual(self.path.read_bytes(), whole)

    def test_example_read_by_the_page(self):
        """tests/pressure.gz, which the tests of the page read, is what this script writes."""
        data = p.pack(GRID, RUN, RUN - 3 * HOUR, [RUN - 6 * HOUR, RUN, RUN], [values(RUN + 3 * i * HOUR, RUN) for i in (-1, 0, 1)])
        example = (Path(__file__).parent / "pressure.gz").read_bytes()
        self.assertEqual(gzip.decompress(data), gzip.decompress(example))


if __name__ == "__main__":
    unittest.main()
