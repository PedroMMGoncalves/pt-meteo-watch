import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import basins  # noqa: E402

NOW = dt.datetime(2027, 1, 2, 10, 20, tzinfo=dt.timezone.utc)
LIST = json.loads(basins.INDEX.read_text("utf-8"))["list"]


def answer(url, mm=1.0, hole=None):
    n = url.split("latitude=")[1].split("&")[0].count(",") + 1
    times = [f"{NOW.replace(minute=0) + dt.timedelta(hours=k):%Y-%m-%dT%H:00}" for k in range(1, 121)]
    values = [None if k == hole else mm for k in range(120)]
    return json.loads(json.dumps([{"hourly": {"time": times, "precipitation": values}}] * n)), None


class Basins(unittest.TestCase):
    def test_most_rain_in_a_row(self):
        hours = [0.0] * 120
        hours[30] = hours[40] = 10.0
        self.assertEqual(basins.most(hours, 24), [20.0, 17])
        self.assertEqual(basins.most([1.0] * 24, 24), [24.0, 0])
        self.assertIsNone(basins.most([1.0] * 20, 24))

    def test_hour_without_value_is_not_zero(self):
        self.assertEqual(basins.mean([[1.0, None], [3.0, 2.0]]), [2.0, None])
        self.assertIsNone(basins.most([1.0] * 12 + [None] + [1.0] * 12, 24))

    def test_file(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(basins.main(["--data", d], NOW, answer), 0)
            out = json.loads((Path(d) / "basins" / "latest.json").read_text("utf-8"))
            self.assertEqual(set(out["basins"]), {b["key"] for b in LIST})
            self.assertEqual(out["basins"]["leca"], {"h24": [24.0, 0], "h48": [48.0, 0], "h72": [72.0, 0]})
            # not asked again at once, but asked again 3 h later
            self.assertEqual(basins.main(["--data", d], NOW + dt.timedelta(hours=1), lambda u: self.fail("asked")), 0)
            self.assertEqual(basins.main(["--data", d], NOW + dt.timedelta(hours=3), lambda u: ([], None)), 1)
            self.assertEqual(json.loads((Path(d) / "basins" / "latest.json").read_text("utf-8")), out)

    def test_no_values_is_an_error(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(basins.main(["--data", d], NOW, lambda u: answer(u, None)), 1)
            self.assertFalse((Path(d) / "basins" / "latest.json").exists())

    def test_index(self):
        for b in LIST:
            self.assertIn(b["group"], ("shared", "national", "coast", "madeira", "azores"))
            south, north, west, east, least = {"madeira": (32.6, 32.9, -17.3, -16.6, 3), "azores": (36.9, 39.8, -31.3, -25, 1)}.get(b["group"], (36.8, 43.6, -9.6, -1, 4))
            self.assertTrue(least <= len(b["at"]) <= 25)
            for lat, lon in b["at"]:
                self.assertTrue(south < lat < north and west < lon < east)
            for ten, fifty in b.get("rare", {"days": []})["days"]:
                self.assertLess(ten, fifty)


if __name__ == "__main__":
    unittest.main()
