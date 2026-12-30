"""Tests of the climate normals, with made-up series."""
import calendar
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_climate as bc


def series(first, last, **other):
    """Rain equal to the number of the month and 10 °C, with every day measured."""
    return [{"period": f"{y}-{m:02}", "rain": str(m), "temp": "10", "tmin": "5", "tmax": "15", "doubt": "",
             "days_rain": str(calendar.monthrange(y, m)[1]), "days_temp": str(calendar.monthrange(y, m)[1]), **other}
            for y in range(first, last + 1) for m in range(1, 13)]


class Climate(unittest.TestCase):
    def test_mean_and_year(self):
        rows = bc.normals("a", series(1981, 2010))
        self.assertEqual({r[1] for r in rows}, {"1981-2010"})
        rain = next(r for r in rows if r[2] == "rain")
        self.assertEqual((rain[3], rain[5], rain[16], rain[17]), (30, "1.0", "12.0", "78"))
        self.assertEqual(next(r for r in rows if r[2] == "temp")[17], "10.0")

    def test_needs_24_years_in_every_month(self):
        self.assertTrue(bc.normals("a", series(1981, 2004)))
        rows = series(1981, 2004)
        rows[5]["rain"] = ""
        self.assertNotIn("rain", {r[2] for r in bc.normals("a", rows)})

    def test_incomplete_and_doubtful_months_do_not_count(self):
        self.assertEqual(bc.normals("a", series(1981, 2010, days_rain="27", days_temp="22")), [])
        self.assertEqual({r[2] for r in bc.normals("a", series(1981, 2010, days_rain="27", days_temp="26"))}, {"temp", "tmin", "tmax"})
        self.assertEqual({r[2] for r in bc.normals("a", series(1981, 2010, doubt="2"))}, {"temp", "tmin", "tmax"})
        self.assertEqual({r[2] for r in bc.normals("a", series(1981, 2010, doubt="temp tmax"))}, {"rain", "tmin"})
        self.assertEqual({r[2] for r in bc.normals("a", series(1981, 2010, tmin="20"))}, {"rain", "temp"})

    def test_gauges_that_lost_rain(self):
        doubt = lambda state: {(r[1], r[2]): r[4] for r in bc.normals("a", series(1961, 2010), state)}
        self.assertEqual(doubt("less")[("1981-2010", "rain")], "loss")
        self.assertEqual(doubt("less")[("1971-2000", "rain")], "")
        self.assertEqual(doubt("less")[("1981-2010", "temp")], "")
        self.assertEqual(doubt("steady")[("1981-2010", "rain")], "")
        self.assertEqual([bc.state_of(i, {"snirh-1": "steady"}) for i in ("snirh-1", "snirh-2", "ipma-535")], ["steady", "unsure", ""])


if __name__ == "__main__":
    unittest.main()
