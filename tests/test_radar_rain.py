"""Tests of the radar totals at the stations, with a drawn composite and without network."""
import datetime as dt
import math
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import radar_rain as r  # noqa: E402

HOUR = dt.datetime(2026, 12, 29, 13, tzinfo=dt.timezone.utc)
NOW = HOUR + dt.timedelta(minutes=30)
NAN, NONE = math.nan, -9999000.0
LISBON = (289558.9, 3686742.0)  # metres, by PROJ 9 with the definition in the file
STATIONS = {"1": (-9.14, 38.72), "2": (-8.61, 41.15), "3": (-7.9, 37.02), "4": (-7.5, 40.3), "5": (-6.8, 41.8)}


def composite(hour, pixels, undetect="nan", size=1900):
    """A file with one tile, the one of the mainland. Other pixels have no echo."""
    tile = bytearray(struct.pack("<ff", NAN, 0.5) * r.TILE ** 2)
    for (i, j), v in pixels.items():
        struct.pack_into("<f", tile, (j % r.TILE * r.TILE + i % r.TILE) * 8, v)
    tile, start = zlib.compress(bytes(tile)), hour - dt.timedelta(hours=1)
    items = {"prodname": "OPERA NIMBUS 1-hour accumulation composite", "undetect": undetect,
             "startdate": f"{start:%Y%m%d}", "starttime": f"{start:%H%M%S}", "enddate": f"{hour:%Y%m%d}",
             "endtime": f"{hour:%H%M%S}", "nodes": "'esbad','ptfar','ptlis'"}
    meta = "".join(f'<Item name="{k}" sample="0">{v}</Item>' for k, v in items.items()).encode() + b"\0"
    tags = [(256, "H", [size]), (257, "H", [2200]), (258, "H", [32, 32]), (259, "H", [8]), (277, "H", [2]),
            (284, "H", [1]), (322, "H", [512]), (323, "H", [512]), (324, "I", [0] * 12 + [r.HEAD] + [0] * 7),
            (325, "I", [0] * 12 + [len(tile)] + [0] * 7), (339, "H", [3, 3]), (33550, "d", [2000, 2000, 0]),
            (33922, "d", [0] * 6), (34736, "d", [55, 10, 1950000, -2100000, 298.257, 6378137, 0]), (42112, "s", meta)]
    entries, extra, at = b"", b"", 8 + 2 + 12 * len(tags) + 4
    for key, code, v in tags:
        raw = v if code == "s" else struct.pack(f"<{len(v)}{code}", *v)
        place = raw.ljust(4, b"\0") if len(raw) <= 4 else struct.pack("<I", at + len(extra))
        extra += raw if len(raw) > 4 else b""
        entries += struct.pack("<HHI", key, {"s": 2, "H": 3, "I": 4, "d": 12}[code], len(v)) + place
    head = b"II*\0" + struct.pack("<IH", 8, len(tags)) + entries + bytes(4) + extra
    return head.ljust(r.HEAD, b"\0") + tile


def pixel(sid):
    return tuple(int(v // r.PIXEL) for v in r.project(*STATIONS[sid]))


class Store:
    """The store of the composites. `files` maps an hour to a file."""

    def __init__(self, files):
        self.files, self.reads = files, 0

    def __call__(self, url, start=None, size=0):
        if start is None:
            day = next(d for d in ("2026/12/27", "2026/12/28", "2026/12/29") if d.replace("/", "%2F") in url or d in url)
            keys = "".join(f"<Contents><Key>{day}/OPERA/COMP/OPERA@{h:%Y%m%dT%H%M}@0@ACRR.tiff</Key>"
                           f"<LastModified>{h:%Y-%m-%dT%H}:12:45.000Z</LastModified></Contents>"
                           for h in self.files if f"{h:%Y/%m/%d}" == day)
            return f"<ListBucketResult>{keys}<IsTruncated>false</IsTruncated></ListBucketResult>".encode()
        self.reads += 1
        hour = next(h for h in self.files if f"{h:%Y%m%dT%H%M}" in url)
        return self.files[hour][start:start + size]


class Radar(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        (self.data / "stations").mkdir()
        rows = [f"{s},x,{lon},{lat},2026-12-28,2026-12-29" for s, (lon, lat) in STATIONS.items()]
        rows.append("9,Island,-25.7,37.7,2026-12-28,2026-12-29")
        (self.data / "stations" / "stations.csv").write_text(
            "idEstacao,name,lon,lat,first_seen,last_seen\n" + "\n".join(rows) + "\n", "utf-8")

    def run_at(self, store, now=NOW, *more):
        return r.main(["--data", str(self.data), *more], now, store)

    def table(self, name):
        return r.read_csv(self.data / "radar" / name)

    def test_projection(self):
        x, y = r.project(10, 55)
        self.assertAlmostEqual(x, 1950000, 3)
        self.assertAlmostEqual(y, 2100000, 3)
        x, y = r.project(-9.14, 38.72)
        self.assertAlmostEqual(x, LISBON[0], 0)
        self.assertAlmostEqual(y, LISBON[1], 0)

    def test_dry_wet_hidden_and_impossible_are_different(self):
        i, j = pixel("4")
        store = Store({HOUR: composite(HOUR, {pixel("1"): 2.5, pixel("2"): NONE, pixel("3"): 210.0, (i + 1, j): 0.4})})
        self.assertEqual(self.run_at(store), 0)
        self.assertEqual([tuple(x.values()) for x in self.table("2026-12.csv")],
                         [("2026-12-29T13:00", "1", "2.50", "2.50", "0.50"), ("2026-12-29T13:00", "4", "0.00", "0.40", "0.50")])
        (hour,) = self.table("2026-12-hours.csv")
        self.assertEqual((hour["n_stations"], hour["n_wet"], hour["no_radar"], hour["rejected"]), ("5", "2", "2", "3:210.00"))
        self.assertEqual((hour["pt_radars"], hour["es_radars"]), ("ptfar ptlis", "1"))
        # Station 5 is in neither list: it was looked at and had no echo.

    def test_dry_hour_is_recorded_and_a_missing_hour_is_not(self):
        before = HOUR - dt.timedelta(hours=2)
        self.run_at(Store({h: composite(h, {}) for h in (before, HOUR)}))
        self.assertEqual([x["time"] for x in self.table("2026-12-hours.csv")], ["2026-12-29T11:00", "2026-12-29T13:00"])
        self.assertEqual(self.table("2026-12.csv"), [])

    def test_second_run_adds_nothing_and_late_hours_are_recovered(self):
        files = {HOUR: composite(HOUR, {pixel("1"): 1.0})}
        store = Store(files)
        self.run_at(store, NOW, "--force")
        kept = [p.read_bytes() for p in sorted((self.data / "radar").iterdir())]
        self.run_at(store, NOW, "--force")
        self.assertEqual(store.reads, 2)
        self.assertEqual(kept, [p.read_bytes() for p in sorted((self.data / "radar").iterdir())])
        early = HOUR - dt.timedelta(hours=20)
        files[early] = composite(early, {})
        self.run_at(store)  # not due before 6 h
        self.assertEqual(len(self.table("2026-12-hours.csv")), 1)
        self.run_at(store, HOUR + dt.timedelta(hours=6))
        self.assertEqual(len(self.table("2026-12-hours.csv")), 2)

    def test_hour_interrupted_between_the_two_files_is_not_repeated(self):
        store = Store({HOUR: composite(HOUR, {pixel("1"): 1.0})})
        self.run_at(store)
        (self.data / "radar" / "2026-12-hours.csv").unlink()
        self.run_at(store)
        self.assertEqual(len(self.table("2026-12.csv")), 1)
        self.assertEqual(len(self.table("2026-12-hours.csv")), 1)

    def test_another_format_is_refused_and_does_not_stop_the_other_hours(self):
        before = HOUR - dt.timedelta(hours=1)
        for bad in (composite(before, {}, undetect="0"), composite(before, {}, size=3800), composite(HOUR, {}), b"no"):
            with self.subTest(len(bad)):
                (self.data / "radar" / "2026-12-hours.csv").unlink(missing_ok=True)
                self.assertEqual(self.run_at(Store({before: bad, HOUR: composite(HOUR, {})}), NOW, "--force"), 1)
                self.assertEqual([x["time"] for x in self.table("2026-12-hours.csv")], ["2026-12-29T13:00"])


if __name__ == "__main__":
    unittest.main()
