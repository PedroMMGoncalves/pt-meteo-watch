"""Offline tests of the derived series: gaps, completeness and recovery after missed runs."""
import datetime as dt
import gzip
import math
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import archive as a  # noqa: E402
import series as s  # noqa: E402
from test_archive import UTC, Base, obs, station_list, window  # noqa: E402

START = dt.date(2027, 1, 1)


class Files(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.d = Path(tmp.name)

    def write(self, days, value, stations=("1",)):
        """Closed days; value(station, hour) gives (temp, rain, wind), or None without a record."""
        a.write_atomic(self.d / "stations/stations.csv", a.to_csv(a.STATION_HEADER, [
            (i, f"S{i}", -8 + 0.05 * k, 41, "2027-01-01", "2027-01-01") for k, i in enumerate(stations)]))
        for n in range(days):
            day = START + dt.timedelta(days=n)
            rows = [(f"{day}T{h:02}:00", i, v[0], 80, v[2], 1, v[1], "", 0, "x")
                    for h in range(24) for i in stations if (v := value(i, n * 24 + h)) is not None]
            a.write_atomic(self.d / f"stations/{day:%Y}/{day}.csv.gz", gzip.compress(a.to_csv(a.OBS_HEADER, rows), mtime=0))

    def table(self, path):
        return a.read_csv(self.d / "series" / path)

    def raw_bytes(self):
        return {p: p.read_bytes() for p in (self.d / "stations").rglob("*.*")}


class Filling(Files):
    def test_three_hours_are_interpolated_and_marked_but_rain_is_not(self):
        self.write(1, lambda i, h: None if h in (5, 6, 7) else (h, 1, 2))
        before = self.raw_bytes()
        s.update(self.d)
        filled = self.table("filled/2027-01.csv")
        self.assertEqual([(r["time"][11:13], r["value"], r["method"]) for r in filled if r["variable"] == "temp"],
                         [("05", "5.0", "interpolated"), ("06", "6.0", "interpolated"), ("07", "7.0", "interpolated")])
        self.assertEqual({r["variable"] for r in filled}, {"temp", "wind"})
        row = self.table("daily/2027/1.csv")[0]
        self.assertEqual((row["temp"], row["n_temp"], row["filled_temp"], row["rain"], row["n_rain"]), ("11.5", "21", "3", "21.0", "21"))
        self.assertEqual(self.raw_bytes(), before)

    def test_four_hours_without_neighbours_stay_empty(self):
        self.write(1, lambda i, h: None if 5 <= h < 9 else (h, 0, 2))
        s.update(self.d)
        self.assertEqual(self.table("filled/2027-01.csv"), [])
        row = self.table("daily/2027/1.csv")[0]
        self.assertEqual((row["temp"], row["tmin"], row["wind"], row["n_temp"]), ("", "", "", "20"))

    def test_a_gap_at_the_edge_of_the_archive_is_not_extended(self):
        self.write(1, lambda i, h: None if h >= 22 else (h, 0, 2))
        s.update(self.d)
        self.assertEqual(self.table("filled/2027-01.csv"), [])

    def test_a_gap_across_midnight_uses_both_days(self):
        self.write(2, lambda i, h: None if h in (23, 24) else (h, 0, 2))
        s.update(self.d)
        self.assertEqual([r["value"] for r in self.table("filled/2027-01.csv") if r["variable"] == "temp"], ["23.0", "24.0"])

    def test_implausible_values_count_as_missing(self):
        self.write(1, lambda i, h: (99 if h == 5 else 10, 0, 2))
        s.update(self.d)
        row = self.table("daily/2027/1.csv")[0]
        self.assertEqual((row["tmax"], row["n_temp"], row["filled_temp"]), ("10.0", "23", "1"))

    @staticmethod
    def weather(i, h):
        return 12 + 5 * math.sin(h / 24 * 2 * math.pi) + 3 * math.sin(h / 60) + int(i)  # constant difference

    def neighbours(self, days, noise=0.0):
        gap = range(days * 24 - 40, days * 24 - 34)
        self.write(days, lambda i, h: None if i == "1" and h in gap
                   else (round(self.weather(i, h) + (noise * (-1) ** h if i == "1" else 0), 2), 0, 2), "1234")
        s.update(self.d)
        return [r for r in self.table("filled/2027-01.csv") if r["variable"] == "temp"]

    def test_six_hours_come_from_neighbours_after_enough_days(self):
        found = self.neighbours(14)
        self.assertEqual({r["method"] for r in found}, {"neighbours"})
        self.assertEqual(len(found), 6)
        self.assertGreaterEqual(int(found[0]["hours_in_common"]), s.OVERLAP)
        for r in found:
            h = s.first_hour(r["time"][:10]) + int(r["time"][11:13]) - s.first_hour(START.isoformat())
            self.assertAlmostEqual(float(r["value"]), self.weather("1", h), delta=0.1)

    def test_neighbours_need_overlap_and_a_small_error(self):
        self.assertEqual(self.neighbours(8), [])
        self.assertEqual(self.neighbours(14, noise=3.0), [])


class Periods(Files):
    def test_month_and_year_need_enough_days(self):
        # January misses 4 days in a row, February 5, the rest is complete
        out = {*range(5, 9), *range(40, 45)}
        self.write(366, lambda i, h: None if h // 24 in out else (10 + h // 24 % 2, 0.1, 2))
        s.update(self.d)
        rows = {r["period"]: r for r in self.table("periods/1.csv")}
        self.assertEqual(len(rows), 13)  # 12 months and the year; January 2028 is not finished
        self.assertNotEqual(rows["2027-01"]["temp"], "")
        self.assertEqual((rows["2027-02"]["temp"], rows["2027-02"]["days_temp"]), ("", "23"))
        self.assertEqual(rows["2027"]["temp"], "")
        self.assertEqual((rows["2027-01"]["rain"], rows["2027-01"]["n_rain"]), ("64.8", "648"))

    def test_running_again_or_rebuilding_changes_nothing(self):
        self.write(33, lambda i, h: None if h % 50 == 7 else (10, 0, 2))
        self.assertEqual(len(s.update(self.d)), 33)
        first = {p: p.read_bytes() for p in (self.d / "series").rglob("*.csv")}
        self.assertEqual(s.update(self.d), [])
        s.update(self.d, everything=True)
        self.assertEqual({p: p.read_bytes() for p in (self.d / "series").rglob("*.csv")}, first)


class Recovery(Base):
    def go(self, end):
        self.assertEqual(self.run_it("stations", now=end.replace(tzinfo=UTC) + dt.timedelta(minutes=50),
                                     observations=window(end), stations=station_list()), 0)

    def lost(self, hours_between_runs):
        t = dt.datetime(2027, 1, 1, 10)
        self.go(t)
        for i in range(4):
            self.go(t + dt.timedelta(hours=hours_between_runs + 12 * i))
        s.update(self.d)
        return {r["date"]: int(r["hours_without_data"]) for r in a.read_csv(self.d / "series/days.csv")}

    def test_a_day_without_runs_is_recovered(self):
        self.assertEqual(self.lost(24)["2027-01-01"], 0)

    def test_hours_lost_after_more_than_a_day_are_counted(self):
        lost = self.lost(27)
        self.assertEqual(lost["2027-01-01"], 3)
        self.assertEqual(lost["2027-01-02"], 0)


if __name__ == "__main__":
    unittest.main()
