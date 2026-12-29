"""Offline tests of the quality control, and of the statistics made after it."""
import datetime as dt
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import archive as a  # noqa: E402
import quality as q  # noqa: E402
import series as s  # noqa: E402
import stats  # noqa: E402
from test_series import Files  # noqa: E402

IDS = tuple("123456")
AREAS = Path(__file__).resolve().parents[1] / "site/data/areas.json"


def warm(sid, h):
    """Daily cycle of 10 degrees, a little different at each station."""
    return 10 + int(sid) * 0.3 + 5 * (1 - abs((h % 24) - 12) / 6)


class Tests(unittest.TestCase):
    def flags(self, change=lambda values: None, height=None):
        values = {"temp": {i: {h: warm(i, h) for h in range(-24, 48)} for i in IDS},
                  "wind": {i: {h: 4 + (h % 7) * 0.5 for h in range(-24, 48)} for i in IDS},
                  "rain": {i: dict.fromkeys(range(-24, 48), 0) for i in IDS}}
        change(values)
        near = lambda sid: [i for i in IDS if i != sid]
        return [(h, sid, field, test, action) for h, sid, field, _, test, action, _ in
                q.day_flags(values, near, height or dict.fromkeys(IDS, 0), 0)]

    def test_normal_weather_passes(self):
        self.assertEqual(self.flags(), [])

    def test_a_jump_of_one_hour_is_excluded(self):
        self.assertEqual(self.flags(lambda v: v["temp"]["1"].update({5: 25})), [(5, "1", "temp", "spike", "excluded")])

    def test_a_jump_seen_by_all_stations_is_weather(self):
        self.assertEqual(self.flags(lambda v: [v["temp"][i].update({5: 25}) for i in IDS]), [])

    def test_a_sensor_that_stopped_is_excluded(self):
        got = self.flags(lambda v: v["temp"]["2"].update(dict.fromkeys(range(4, 18), 9)))
        self.assertEqual({(sid, t) for _, sid, _, t, _ in got}, {("2", "stuck")})
        self.assertEqual([h for h, *_ in got], list(range(4, 18)))

    def test_the_same_value_everywhere_is_weather(self):
        self.assertEqual(self.flags(lambda v: [v["temp"][i].update(dict.fromkeys(range(-24, 48), 9)) for i in IDS]), [])

    def test_far_from_the_neighbours(self):
        action = lambda by: {x[4] for x in self.flags(lambda v: v["temp"].update({"3": {h: t + by for h, t in v["temp"]["3"].items()}})) if x[3] == "spatial"}
        self.assertEqual((action(5), action(14), action(25)), (set(), {"suspect"}, {"excluded"}))

    def test_altitude_explains_a_difference(self):
        cold = lambda v: v["temp"].update({"3": {h: t - 13 for h, t in v["temp"]["3"].items()}})
        self.assertTrue(self.flags(cold))
        self.assertEqual(self.flags(cold, {**dict.fromkeys(IDS, 0), "3": 2000}), [])

    def test_gauge_and_wind_that_read_zero_are_only_suspect(self):
        def change(v):
            for i in IDS[1:]:
                v["rain"][i].update({9: 12, 10: 3})
            v["wind"]["1"] = dict.fromkeys(range(-24, 48), 0)
        self.assertEqual([x[1:] for x in self.flags(change)], [("1", "wind", "calm", "suspect"), ("1", "rain", "dry", "suspect")])

    def test_heavy_rain_at_one_station_only(self):
        self.assertEqual(self.flags(lambda v: v["rain"]["4"].update({9: 30})), [(9, "4", "rain", "alone", "suspect")])


class InSeries(Files):
    def value(self, sid, h):
        t = 9 if sid == "2" and 28 <= h < 42 else 80 if sid == "3" and h == 30 else warm(sid, h)
        return t, 0.1 if h % 24 == 5 else 0, 3 + (h % 5)

    def test_excluded_values_are_left_out_and_the_archive_stays(self):
        self.write(3, self.value, IDS)
        before = self.raw_bytes()
        s.update(self.d)
        self.assertEqual(self.raw_bytes(), before)
        rows = self.table("quality/2027-01.csv")
        self.assertEqual({(r["idEstacao"], r["test"]) for r in rows}, {("2", "stuck"), ("3", "range")})
        day = {i: next(r for r in self.table(f"daily/2027/{i}.csv") if r["date"] == "2027-01-02") for i in "123"}
        self.assertEqual((day["1"]["n_temp"], day["2"]["n_temp"], day["3"]["n_temp"]), ("24", "10", "23"))
        self.assertEqual(day["2"]["temp"], "")
        self.assertLess(float(day["3"]["tmax"]), 20)

    def test_statistics_of_day_month_and_year(self):
        self.write(33, lambda sid, h: (warm(sid, h) - (3 if 48 <= h < 72 else 0), 0.1 if h % 24 == 5 else 0, 3 + (h % 5)), IDS)
        s.update(self.d)
        index = stats.update(self.d, AREAS)
        self.assertEqual((len(index["days"]), index["months"], index["years"]), (33, ["2027-01", "2027-02"], ["2027"]))
        self.assertEqual(index["open"], ["2027", "2027-02"])
        month = {r["idEstacao"]: r for r in a.read_csv(self.d / "stats/months/2027-01.csv")}["1"]
        self.assertEqual((month["days_temp"], month["rain"], month["rain_hours"], month["tmin_day"]), ("31", "3.1", "744", "2027-01-03"))
        areas = a.read_csv(self.d / "stats/areas/2027.csv")
        whole = next(r for r in areas if (r["period"], r["area"]) == ("2027-01", "c"))
        self.assertEqual((whole["stations"], whole["n_temp"], whole["rain"], whole["tmin_station"]), ("6", "6", "3.1", "1"))
        year = a.read_csv(self.d / "stats/years/2027.csv")[0]
        self.assertEqual((year["days_temp"], year["rain"], year["tmin"]), ("33", "3.3", month["tmin"]))
        self.assertNotEqual(year["temp"], "")
        files = {p: p.read_bytes() for p in (self.d / "stats").rglob("*.*")}
        self.assertEqual(stats.update(self.d, AREAS), index)
        self.assertEqual({p: p.read_bytes() for p in (self.d / "stats").rglob("*.*")}, files)

    def test_a_month_with_few_days_has_no_mean(self):
        self.write(3, self.value, IDS)
        for p in (self.d / "stations/2027").glob("2027-01-0[12]*"):
            p.unlink()
        a.write_atomic(self.d / "stations/2027/2027-01-20.csv.gz", (self.d / "stations/2027/2027-01-03.csv.gz").read_bytes())
        s.update(self.d)
        stats.update(self.d, AREAS)
        row = a.read_csv(self.d / "stats/months/2027-01.csv")[0]
        self.assertEqual(row["temp"], "")
        self.assertNotEqual(row["tmax"], "")

    def test_newest_hour_of_each_station(self):
        self.write(1, lambda sid, h: None if sid == "4" else (12, "", 1) if h < 20 else ("", "", 1), IDS)
        stats.update(self.d, AREAS)
        rows = {r["idEstacao"]: r for r in a.read_csv(self.d / "stats/stations.csv")}
        self.assertEqual((rows["1"]["any"], rows["1"]["temp"], rows["1"]["rain"]), ("2027-01-01T23:00", "2027-01-01T19:00", ""))
        self.assertEqual((rows["4"]["any"], rows["4"]["listed"]), ("", "1"))


if __name__ == "__main__":
    unittest.main()
