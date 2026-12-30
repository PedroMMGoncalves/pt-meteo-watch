"""Tests of the archives of forecasts and of values by municipality, without network."""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecasts  # noqa: E402
import municipal  # noqa: E402
from archive import read_csv  # noqa: E402

NOW = dt.datetime(2026, 12, 30, 4, tzinfo=dt.timezone.utc)
HOUR = dt.timedelta(hours=1)


def source(at="Wed, 30 Dec 2026 03:31:03 GMT", t=14, places=30, broken=None):
    def get(url):
        day = int(url[-6])
        if broken is not None and f"{'sea' if 'sea' in url else 'city'}{day}" == broken:
            raise TimeoutError("slow")
        return {"forecastDate": f"2027-01-0{day + 1}", "data": [{"globalIdLocal": 100 + i, "tMax": t if i == 0 else 9, "waveHighMax": "2.0", "tMin": None} for i in range(places)]}, at
    return get


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)

    def run_it(self, module, get, now=NOW, *more):
        return module.main(["--data", str(self.data), *more], now, get)

    def status(self):
        return [r["status"] for r in read_csv(self.data / "runs" / "2026-12.csv")]


class Forecasts(Case):
    def test_only_changes_are_added(self):
        self.assertEqual(self.run_it(forecasts, source()), 0)
        cities = lambda: read_csv(self.data / "forecasts" / "cities-2026-12.csv")
        self.assertEqual((len(cities()), cities()[0]["tMax"], cities()[0]["tMin"]), (90, "14", ""))
        self.run_it(forecasts, source("Wed, 30 Dec 2026 10:00:00 GMT", 15), NOW + 6 * HOUR)
        self.assertEqual([(r["published"], r["id"], r["tMax"]) for r in cities()[90:]], [("2026-12-30T10:00:00Z", "100", "15")] * 3)

    def test_a_new_month_still_knows_the_last_forecast(self):
        self.run_it(forecasts, source())
        self.run_it(forecasts, source("Fri, 01 Jan 2027 03:00:00 GMT"), NOW + 48 * HOUR)
        self.assertFalse((self.data / "forecasts" / "cities-2027-01.csv").exists())

    def test_waits_between_readings(self):
        self.run_it(forecasts, source())
        self.assertEqual(self.run_it(forecasts, lambda url: self.fail("read too early"), NOW + 2 * HOUR), 0)

    def test_one_slow_file_does_not_lose_the_others(self):
        self.assertEqual(self.run_it(forecasts, source(broken="city1")), 1)
        self.assertEqual(len(read_csv(self.data / "forecasts" / "cities-2026-12.csv")), 60)
        self.assertEqual(self.status(), ["partial"])

    def test_a_short_file_is_an_error(self):
        self.assertEqual(self.run_it(forecasts, source(places=3)), 1)
        self.assertEqual(self.status(), ["error"])


def table(url, days=("2026-12-27", "2026-12-28"), value="1.50", n=278):
    names = [c for k, columns in municipal.FILES.items() if k in url for c in columns.values()]
    return "\n".join([",".join(["time", "zname", "zid", *names])] + [",".join([f"{d} 00:00:00+00:00", "Águeda", f"{101 + i:04d}", *[value] * 3]) for d in days for i in range(n)]).encode()


class Municipal(Case):
    path = property(lambda self: self.data / "municipal" / "2026-12.csv")

    def test_days_are_joined_and_revised(self):
        self.assertEqual(self.run_it(municipal, table), 0)
        rows = read_csv(self.path)
        self.assertEqual((len(rows), rows[0]["code"], rows[0]["rain"], rows[0]["tmax"]), (556, "0101", "1.50", "1.50"))
        self.run_it(municipal, lambda url: table(url, ("2026-12-28", "2026-12-29"), "2.00"), NOW + 12 * HOUR)
        rows = read_csv(self.path)
        self.assertEqual([rows[i]["rain"] for i in (0, 278, 556)], ["1.50", "2.00", "2.00"])  # the 27th left the source and stays
        before = self.path.read_bytes()
        self.run_it(municipal, lambda url: table(url, ("2026-12-28",), ""), NOW + 24 * HOUR)
        self.assertEqual(self.path.read_bytes(), before)  # a blank never replaces a value

    def test_one_missing_file_keeps_the_other(self):
        def get(url):
            if "temperature" in url:
                raise TimeoutError("slow")
            return table(url)
        self.assertEqual(self.run_it(municipal, get), 1)
        self.assertEqual((read_csv(self.path)[0]["rain"], read_csv(self.path)[0]["tmax"]), ("1.50", ""))
        self.run_it(municipal, table, NOW + HOUR)  # partial does not count as a reading
        self.assertEqual(read_csv(self.path)[0]["tmax"], "1.50")

    def test_an_incomplete_or_strange_file_is_refused(self):
        self.assertEqual(self.run_it(municipal, lambda url: table(url, n=100)), 1)
        self.assertEqual(self.run_it(municipal, lambda url: table(url, value="x")), 1)
        self.assertFalse(self.path.exists())


if __name__ == "__main__":
    unittest.main()
