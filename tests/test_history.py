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

    def test_a_great_rain_alone(self):
        near = [({D + i: {"rain": 1.0} for i in (-1, 0, 1)}, 0.0)] * 3
        self.assertEqual(b.compare({D: {"rain": 150.0}}, near, 0.0)[0][4], "alone")
        self.assertEqual(b.compare({D: {"rain": 90.0}}, near, 0.0), [])

    def test_unusual_for_the_month(self):
        days = {D + 365 * y + i: {"tmin": 5 + i % 4, "tmax": 15 + i % 6} for y in range(4) for i in range(28)}
        days[D + 3]["tmax"] = 48
        self.assertEqual(b.unusual(days), [D + 3])


class Summary(unittest.TestCase):
    def test_months_and_years(self):
        days = {D + i: {"rain": 1.0, "temp": 10.0, "tmin": 5.0, "tmax": 15.0} for i in range(365) if not 0 <= i < 12}
        rows = {r[0]: r for r in b.summary(days)}
        self.assertEqual(rows["2010-01"][1:4], ("19", 19, ""))  # 12 missing days: no mean
        self.assertEqual(rows["2010-02"][1:7], ("28", 28, "10", "5", "15", 28))
        self.assertEqual(rows["2010"][1:4], ("353", 353, ""))


if __name__ == "__main__":
    unittest.main()
