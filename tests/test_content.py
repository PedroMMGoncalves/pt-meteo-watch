"""Tests of the checks of the content. Run: python -m unittest discover -s tests"""
import datetime as dt
import struct
import sys
import tempfile
import unittest
import urllib.error
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import check  # noqa: E402
import content  # noqa: E402
from archive import append_csv, read_csv  # noqa: E402

NOW = dt.datetime(2027, 1, 10, 19, 10, tzinfo=dt.timezone.utc)
STATIONS = ("time", "idEstacao", "temperatura", "humidade", "intensidadeVento", "idDireccVento", "precAcumulada", "pressao", "radiacao", "fetched_at")
W, H = 750, 1166


def png(rain=(), form=(8, 3, 0, 0, 0)):
    """Image like those of IPMA: 0 is clear, 1 weaker than 0.1 mm/h, 2 rain, 3 the coastline."""
    lines = [bytearray(W + 1) for _ in range(H)]
    for x, y, v in rain:
        lines[y][x + 1] = v
    part = lambda kind, body: struct.pack(">I4s", len(body), kind) + body + b"\0\0\0\0"
    return (b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", W, H, *form)) + part(b"PLTE", bytes([9, 9, 9, 0, 64, 253, 0, 150, 60, 0, 0, 0]))
            + part(b"tRNS", b"\0") + part(b"IDAT", zlib.compress(b"".join(map(bytes, lines)))))


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = Path(t.name)
        self.at = {f"s{i}": (-8.6 + i * 0.3, 41.0) for i in range(4)}
        append_csv(self.d / "stations/stations.csv", ("idEstacao", "name", "lon", "lat", "first_seen", "last_seen"),
                   [(s, s, *at, "", "") for s, at in self.at.items()])

    def rain(self, time, values):
        append_csv(self.d / f"stations/open/{time[:10]}.csv", STATIONS, [(time, s, 10, 80, 5, 1, v, "", "", "") for s, v in values.items()])


class Content(Base):
    def test_rain_of_the_image_at_the_gauges(self):
        box = content.AREAS["por"][1]
        x, y = content.pixel(*self.at["s0"], box, W, H)
        x1, y1 = content.pixel(*self.at["s1"], box, W, H)
        x2, y2 = content.pixel(*self.at["s2"], box, W, H)
        self.assertEqual(content.seen(png([(x + 1, y, 2), (x1, y1, 1), (x2, y2, 3)]), "por", self.at), {"s0"})
        with self.assertRaises(ValueError):
            content.seen(png(form=(8, 6, 0, 0, 0)), "por", self.at)

    def test_each_hour_with_rain_is_compared_once(self):
        self.rain("2027-01-10T17:00", dict.fromkeys(self.at, 1.2))
        self.rain("2027-01-10T16:00", {"s0": 3, "s1": 0.2})  # too few gauges
        asked, image = [], png([(*content.pixel(*self.at["s0"], content.AREAS["por"][1], W, H), 2)])
        get = lambda url: asked.append(url) or image
        rows, errors = content.radar_rows(self.d, NOW, get)
        self.assertEqual((rows, errors), ([("2027-01-10T17:00", "radar_por", 1, 4, "s1 s2 s3")], []))
        self.assertEqual((len(asked), min(asked)[-19:-4], max(asked)[-19:-4]), (12, "2027-01-10T1605", "2027-01-10T1700"))
        append_csv(self.d / "checks/2027-01.csv", content.HEADER, rows)
        self.assertEqual(content.radar_rows(self.d, NOW, get), ([], []))

    def test_an_hour_without_images_is_not_a_failure_of_the_radar(self):
        self.rain("2027-01-10T17:00", dict.fromkeys(self.at, 1.2))
        def get(url):
            raise urllib.error.HTTPError(url, 404, "", {}, None)
        self.assertEqual(content.radar_rows(self.d, NOW, get)[0], [("2027-01-10T17:00", "radar_por", "", 4, "0 of 12 images")])

    def test_old_images_and_silence_are_told(self):
        def get(url):
            if "mtg_fd/frp" in url:
                raise OSError("no answer")
            if url.endswith(".png"):
                if "/azo/" in url:
                    raise urllib.error.HTTPError(url, 404, "", {}, None)
                return b""
            t = NOW - dt.timedelta(hours=5 if "li_afa" in url else 1)
            return f'<Dimension name="time" default="{t:%Y-%m-%dT%H:%M:%S}Z"/><Dimension name="REFERENCE_TIME" default="{t:%Y-%m-%dT%H:%M:%S}Z"/>'.encode()
        row = content.images(NOW, get)
        self.assertEqual((row[2], set(row[4].split())), (3, {"mtg_fd:li_afa=300", "mtg_fd:frp=none", "radar_azo=none"}))


class Judge(Base):
    def checks(self, *rows):
        append_csv(self.d / "checks/2027-01.csv", content.HEADER, rows)

    def test_nothing_measured(self):
        self.assertEqual(check.content(self.d, NOW), ["checks: last measured never"])

    def test_an_image_must_be_late_twice(self):
        self.checks(("2027-01-10T17:10", "images", 1, 17, "a=200"), ("2027-01-10T18:10", "images", 2, 17, "a=260 b=none"))
        self.assertEqual(check.content(self.d, NOW), ["images: a, newest one 260 min old"])

    def test_the_radar_must_miss_rain_twice(self):
        ok = ("2027-01-10T18:10", "images", 0, 17, "")
        self.checks(ok, ("2027-01-10T10:00", "radar_por", 11, 12, ""), ("2027-01-10T11:00", "radar_por", 4, 12, ""))
        self.assertEqual(check.content(self.d, NOW), [])
        self.checks(("2027-01-10T12:00", "radar_por", 3, 6, ""), ("2027-01-10T13:00", "radar_por", 1, 6, ""), ("2027-01-10T14:00", "radar_por", "", 6, "0 of 12 images"))
        self.assertEqual(check.content(self.d, NOW), ["rain: the radar (IPMA, mainland) shows 4 of 12 and 4 of 12 values of rain of the gauges, until 2027-01-10T13:00"])

    def test_a_radar_that_left_the_composite(self):
        first = dt.datetime(2027, 1, 8)
        rows = [((first + dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M"), "ptfar ptlis" if h < 30 else "ptfar", "") for h in range(36)]
        self.checks(("2027-01-10T18:10", "images", 0, 17, ""))
        append_csv(self.d / "radar/2027-01-hours.csv", ("time", "pt_radars", "no_radar"), rows[:35])
        self.assertEqual(check.content(self.d, NOW), [])
        append_csv(self.d / "radar/2027-01-hours.csv", (), rows[35:])
        self.assertEqual(check.content(self.d, NOW), ["radars: ptlis is not in the European composite since 2027-01-09T05:00"])

    def test_fewer_values_of_one_variable(self):
        self.checks(("2027-01-10T18:10", "images", 0, 17, ""))
        for h in range(18):
            for i in range(10):
                append_csv(self.d / "stations/open/2027-01-10.csv", STATIONS, [(f"2027-01-10T{h:02}:00", i, 10, 80, "" if h > 11 and i > 5 else 5, 1, 0, "", "", "")])
        self.assertEqual(check.content(self.d, NOW), ["stations: intensidadeVento in 6 stations until 2027-01-10T17:00, usually 10"])

    def test_nothing_is_sent_on_trial(self):
        import contextlib
        import io
        for now, sent in ((check.TRIAL - dt.timedelta(hours=1), ""), (check.TRIAL, "- checks: last measured never")):
            with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()):
                check.main(["--data", str(self.d), "--content"], now)
            self.assertEqual(out.getvalue(), sent)


if __name__ == "__main__":
    unittest.main()
