"""Offline tests of scripts/build_history.py."""
import datetime as dt
import gzip
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_history as b

D = dt.date(2010, 1, 1).toordinal()


class Hours(unittest.TestCase):
    def test_spike_stuck_and_impossible(self):
        s = {h: 10 + h % 5 for h in range(60)}
        s[20], s[40] = 30, 80
        self.assertEqual(b.test_hours(s, "temp"), {20: "spike", 40: "range"})
        s = {h: 7.0 if h < 12 else h for h in range(24)}
        self.assertEqual(set(b.test_hours(s, "temp")), set(range(12)))

    def test_calm_wind_is_accepted_for_less_than_three_days(self):
        self.assertEqual(b.test_hours(dict.fromkeys(range(71), 0.0), "wind"), {})
        self.assertEqual(len(b.test_hours(dict.fromkeys(range(72), 0.0), "wind")), 72)
        self.assertEqual(len(b.test_hours(dict.fromkeys(range(12), 3.1), "wind")), 12)

    def test_broken_maximum_wind_also_removes_the_mean(self):
        mean = {h: 2 + h % 3 for h in range(40)}
        most = {h: v * 2 + 0.1 * (h % 4) for h, v in mean.items()}
        self.assertEqual(b.test_wind(mean, most), ({}, {}))
        most |= {3: 40.4, 9: 40.4, 15: 40.4, 21: 40.4, 27: 28.0, 30: 1.0}
        bad, worst = b.test_wind(mean, most)
        self.assertEqual(bad, dict.fromkeys((3, 9, 15, 21), "code"))
        self.assertEqual(worst, bad | {27: "factor", 30: "order"})
        self.assertEqual(b.test_wind({1: 12.0}, {1: 41.0}), ({}, {}))

    def test_a_gap_ends_a_run(self):
        self.assertEqual(b.test_hours({h: 3.1 for h in range(20) if h != 10}, "wind"), {})

    def test_a_day_needs_18_hours(self):
        self.assertEqual(list(b.by_day({h: 1 for h in range(24 + 17)}, {})), [0])


class Files(unittest.TestCase):
    def test_reads_a_station_and_prefers_hourly_values(self):
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t)

            def put(name, lines):
                text = "SNIRH\n\nDATA,\n,Valor,FLAG,\n" + "".join(f"{x},,\n" for x in lines) + "\nDados obtidos\n"
                (raw / f"1_{name}.gz").write_bytes(gzip.compress(text.encode("latin-1")))
            put("rain", ["01/01/2010 09:00,3.5", "02/01/2010 09:00,900"])
            put("tmin", ["01/01/2010 09:00,2", "02/01/2010 09:00,9"])
            put("tmax", ["01/01/2010 09:00,12", "02/01/2010 09:00,1"])
            put("temp_h", [f"01/01/2010 {h:02}:00,{h}" for h in range(24)])
            days, flags = b.station_days(raw, "1")
        self.assertEqual(days[D], {"rain": 3.5, "tmin": 0, "tmax": 23, "temp": 11.5})
        self.assertEqual({(f[0], f[4]) for f in flags}, {("rain", "range"), ("temp", "order")})

    def test_names(self):
        self.assertEqual(b.title("ALBUFEIRA DO ALQUEVA (MOURÃO)"), "Albufeira do Alqueva (Mourão)")


class Compare(unittest.TestCase):
    def test_far_from_neighbours_corrected_by_altitude(self):
        near = [({D: {"temp": 10.0}}, 0.0)] * 3
        self.assertEqual(b.compare({D: {"temp": 0.0}}, near, 1000.0), [])  # 3.5 °C expected there
        self.assertEqual(b.compare({D: {"temp": 25.0}}, near, 0.0)[0][4], "spatial")
        self.assertEqual(b.compare({D: {"temp": 25.0}}, near[:2], 0.0), [])
        self.assertEqual(b.compare({D: {"temp": 25.0}}, near, None), [])

    def test_month_without_rain_among_wet_neighbours(self):
        dry, wet = ({D + i: {"rain": v} for i in range(31)} for v in (0.0, 3.0))
        self.assertEqual(b.compare(dry, [(wet, 0.0)] * 3, 0.0), [("rain", D, D + 30, 31, "dry", "excluded")])
        self.assertEqual(b.compare(dry, [(dry, 0.0)] * 3, 0.0), [])

    def test_a_strong_wind_alone(self):
        near = [({D: {"wind_max": 8.0}}, 0.0)] * 3
        self.assertEqual(b.compare({D: {"wind_max": 35.0}}, near, 0.0)[0][:1], ("wind_max",))
        self.assertEqual(b.compare({D: {"wind_max": 35.0}}, [*near, ({D + 1: {"wind_max": 15.0}}, 0.0)], 0.0), [])

    def test_a_year_has_one_place_for_each_day(self):
        got = b.year_rows("snirh-1", {D - 1: {"rain": 3.0}, D: {"rain": 0.0, "temp": 5.0}, D + 364: {"tmax": 9.5}})
        self.assertEqual([(y, [r[1] for r in rows]) for y, rows in got.items()], [(2009, ["rain"]), (2010, ["rain", "tmax"])])
        self.assertEqual(got[2009][0][2].split()[-1], "3")
        v = got[2010][0][2].split()
        self.assertEqual((len(v), v[0], v[1]), (365, "0", "-"))
        self.assertEqual(got[2010][1][2].split()[-1], "9.5")

    def test_last_day_of_each_variable_for_the_map(self):
        days = {D - 40: {"temp": 5.0}, D - 2: {"rain": 3.0, "wind_max": 9.0}, D: {"wind_max": 12.0}, D + 1: {"rain": 9.0}}
        self.assertEqual(b.recent(days, D), {"rain": "3", "rain_day": "2009-12-30", "wind_max": "12", "wind_max_day": "2010-01-01"})

    def test_a_great_rain_alone(self):
        near = [({D + i: {"rain": 1.0} for i in (-1, 0, 1)}, 0.0)] * 3
        self.assertEqual(b.compare({D: {"rain": 150.0}}, near, 0.0)[0][4], "alone")
        self.assertEqual(b.compare({D: {"rain": 90.0}}, near, 0.0), [("rain", D, D, 1, "far", "suspect")])
        self.assertEqual(b.compare({D: {"rain": 50.0}}, near, 0.0), [])

    def test_doubtful_rain_is_marked_and_stays(self):
        around = [{D + i: {"rain": 20.0} for i in range(40)} for _ in range(4)]
        near = [(o, 0.0) for o in around]
        normal = {D + i: {"rain": 22.0} for i in range(40)}
        self.assertEqual(b.compare(normal, near, 0.0), [])
        self.assertEqual(b.compare(normal | {D + 9: {"rain": 298.0}}, near, 0.0), [("rain", D + 9, D + 9, 1, "far", "suspect")])
        # A gauge that counts too much for days, one that is always wetter, and a blocked one
        self.assertEqual({r[4:] for r in b.compare(normal | {D + i: {"rain": 90.0} for i in range(9, 14)}, near, 0.0)}, {("far", "suspect")})
        self.assertEqual(b.compare({D + i: {"rain": 90.0} for i in range(40)}, near, 0.0), [])
        self.assertEqual(b.compare(normal | {D + i: {"rain": 0.5} for i in range(9, 16)}, near, 0.0), [("rain", D + 9, D + 15, 7, "low", "suspect")])
        self.assertEqual(b.doubtful(normal | {D + 9: {"rain": 298.0}}, around[:2]), {})

    def test_a_gauge_that_fails_for_months(self):
        rain = lambda mm: {D + i: {"rain": mm if i % 5 == 0 else 0.0} for i in range(365)}
        near = [rain(12.0), rain(14.0), rain(13.0), rain(0.0)]  # one of the neighbours failed too
        self.assertEqual(b.doubtful(rain(12.0), near), {})
        broken = rain(12.0) | {D + i: {"rain": 0.2 if i % 5 == 0 else 0.0} for i in range(59, 212)}  # March to July
        got = b.doubtful(broken, near)
        self.assertEqual((set(got.values()), min(got), max(got)), ({"long"}, D + 59, D + 211))

    def test_a_month_without_rain_when_most_neighbours_failed_too(self):
        first = dt.date(2000, 1, 1).toordinal()
        def gauge(factor, fails=()):  # 90 mm in each month, for 12 years
            return b.by_month({first + i: (0.0 if (d := dt.date.fromordinal(first + i)).isoformat()[:7] in fails else 90 * factor if d.day == 5 else 0.0) for i in range(4383)})
        broken = gauge(1, ("2010-11",))
        good = [gauge(1.5), gauge(0.8)]
        got = b.empty_months(broken, [broken, broken, broken, *good])
        self.assertEqual((len(got), dt.date.fromordinal(min(got)).isoformat()), (30, "2010-11-01"))
        self.assertEqual(b.empty_months(broken, [broken, broken, good[0]]), set())  # one is not enough
        self.assertEqual(b.empty_months(good[0], [broken, *good]), set())

    def test_temperature_and_wind_far_from_the_neighbours(self):
        near = [({D + i: {"tmax": 17.0 + k, "wind_max": 9.0} for i in range(60)}, 100.0) for k in range(4)]
        own = {D + i: {"tmax": 18.0, "wind_max": 9.0} for i in range(60)}
        self.assertEqual(b.far_sensors(own, near, 100.0), [])
        own[D + 5] = {"tmax": 47.2, "wind_max": 49.8}
        own[D + 9] = {"tmax": 18.0, "wind_max": 26.0}   # less, but soon after
        own[D + 50] = {"tmax": 27.0, "wind_max": 26.0}  # a strong gust can be of one station
        self.assertEqual(b.far_sensors(own, near, 100.0), [("tmax", D + 5), ("wind_max", D + 5), ("wind_max", D + 9)])
        doubt = {"tmax": {D + 5}}
        self.assertEqual(b.facts(own, [], doubt)["tmax"], "27")
        self.assertIn("47.2?", b.year_rows("x", own, doubt)[2010][1][2])
        self.assertEqual(b.day_rows(own, doubt)[5][-1], "tmax")

    def test_doubtful_rain_makes_no_record(self):
        days = {D: {"rain": 298.0}, D + 1: {"rain": 40.0}}
        self.assertEqual(b.facts(days, [], {"rain": {D}})["rain_max"], "40")
        self.assertEqual([r[1] for r in b.day_rows(days, {"rain": {D}})], ["298", "40"])
        self.assertEqual([r[-1] for r in b.day_rows(days, {"rain": {D}})], ["rain", ""])
        self.assertEqual([(r[0], r[1], r[-1]) for r in b.summary(days, None, {"rain": {D}})], [("2010-01", "338", 1), ("2010", "338", 1)])
        self.assertTrue(b.year_rows("x", days, {"rain": {D}})[2010][0][2].startswith("298? 40 -"))

    def test_unusual_for_the_month(self):
        days = {D + 365 * y + i: {"tmin": 5 + i % 4, "tmax": 15 + i % 6} for y in range(4) for i in range(28)}
        days[D + 3]["tmax"] = 45
        self.assertEqual(b.unusual(days), [D + 3])


class Peaks(unittest.TestCase):
    def test_one_day_far_from_both_sides(self):
        days = {D: {"tmax": 24}, D + 1: {"tmax": 45}, D + 2: {"tmax": 25}, D + 3: {"tmax": 40}, D + 4: {"tmax": 41}}
        self.assertEqual(b.peaks(days), [D + 1])


class Others(unittest.TestCase):
    def test_evapotranspiration_of_the_manual(self):
        # FAO-56, example 8: 20 degrees south on 3 September, 32.2 MJ; example 20: 5.0 mm
        self.assertAlmostEqual(b.extraterrestrial(-20, dt.date(2015, 9, 3).toordinal()), 32.2, delta=0.1)
        self.assertAlmostEqual(b.hargreaves(14.8, 26.6, 40.55), 5.0, delta=0.1)

    def test_radiation_units_and_physical_limit(self):
        with tempfile.TemporaryDirectory() as t:
            text = "DATA,\n" + "".join(f"{i + 1:02}/07/2010 09:00,{v},,\n" for i, v in enumerate((7000, 18554)))
            (Path(t) / "1_radiation.gz").write_bytes(gzip.compress(text.encode()))
            days = {}
            flags = b.other_days(Path(t), {"uid": "1", "lat": 39.0}, days)
        self.assertEqual([r["radiation"] for r in days.values()], [25.2])
        self.assertEqual(flags[0][4], "range")

    def test_counts_need_nearly_all_the_days(self):
        days = {D + i: {"rain": 60.0 if i == 100 else 0.0, "tmin": -1 if i < 5 else 21, "tmax": 36} for i in range(365)}
        self.assertEqual(b.counts(days), [(2010, 365, 1, 1, 1, 264, 365, 5, 360, 365)])
        self.assertEqual(b.counts({d: r for d, r in days.items() if d < D + 300}), [])


class Summary(unittest.TestCase):
    def test_months_and_years(self):
        days = {D + i: {"rain": 1.0, "temp": 10.0, "tmin": 5.0, "tmax": 15.0} for i in range(365) if not 0 <= i < 12}
        rows = {r[0]: r for r in b.summary(days)}
        self.assertEqual(rows["2010-01"][1:4], ("19", 19, ""))  # 12 missing days: no mean
        self.assertEqual(rows["2010-02"][1:7], ("28", 28, "10", "5", "15", 28))
        self.assertEqual(rows["2010"][1:4], ("353", 353, ""))


if __name__ == "__main__":
    unittest.main()
