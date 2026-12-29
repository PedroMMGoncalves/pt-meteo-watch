"""Offline tests of scripts/build_completed.py (needs numpy)."""
import csv
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
try:
    import numpy as np
    import build_completed as c
except ImportError:
    np = None

YEARS = 40


@unittest.skipIf(np is None, "numpy is not installed")
class Completed(unittest.TestCase):
    def series(self, rain=False):
        rng = np.random.default_rng(1)
        common = rng.gamma(2, 40, (YEARS, 12)) if rain else 12 + rng.normal(0, 2, (YEARS, 12))
        noise = lambda s: rng.normal(1, s, common.shape) if rain else rng.normal(0, s, common.shape)
        x = np.array([common * k * noise(0.05) if rain else common + k + noise(0.3) for k in (0.5, 1, 2)])
        return common, x

    def test_difference_and_ratio_recover_a_hidden_year(self):
        for rain in (False, True):
            y, x = self.series(rain)
            train = np.ones(YEARS, bool)
            train[10] = False
            for name, v in c.predict(y[:, 0], x[:, :, 0], train, ~train, rain).items():
                self.assertLess(abs(v[10] - y[10, 0]), 0.15 * y[10, 0] if rain else 1, name)

    def test_no_estimate_with_few_years_or_low_correlation(self):
        y, x = self.series()
        few = np.arange(YEARS) < 9
        self.assertTrue(np.isnan(c.predict(y[:, 0], x[:, :, 0], few, ~few, False)["weighted"]).all())
        other = np.random.default_rng(2).normal(0, 2, x.shape)
        self.assertTrue(np.isnan(c.predict(y[:, 0], other[:, :, 0], np.ones(YEARS, bool), few, False)["simple"]).all())

    def test_a_station_that_moved_is_not_used(self):
        y, x = self.series()
        x[0, 20:] += 2
        self.assertGreater(c.snht(c.yearly(y, x[0], False)), c.BREAK)
        self.assertLess(c.snht(c.yearly(y, x[1], False)), c.BREAK)
        self.assertEqual(c.one((y, x, False))["near"], [1, 2])

    def test_humidity_through_the_vapour_pressure(self):
        self.assertAlmostEqual(float(c.saturation(np.array(20.0))), 2.338, places=3)
        temp, x = self.series()
        other = np.random.default_rng(4).normal(0, 5, temp.shape)
        humidity = np.clip(70 + other, 5, 100)
        vapour = humidity / 100 * c.saturation(temp)
        gap = humidity.copy()
        gap[20], temp_gap = np.nan, temp.copy()
        temp_gap[20] = np.nan
        near = np.array([vapour * k for k in (0.95, 1.0, 1.05)])
        v, t = c.one((gap / 100 * c.saturation(temp_gap), near, False)), c.one((temp_gap, x, False))
        f = c.through_vapour(gap, temp_gap, v, t)
        self.assertTrue(f["best"].startswith("vapour "))
        self.assertGreater(f["tested"][f["best"]][3], 0.7)
        self.assertLess(np.abs(f["values"][20] - humidity[20]).max(), 6)
        self.assertTrue(np.isnan(np.delete(f["values"], 20, 0)).all())
        self.assertIsNone(c.through_vapour(gap, temp_gap, v, None)["best"])

    def test_drought_index(self):
        for a, x, p in ((1, 1, 0.632121), (2.5, 1.2, 0.208526), (3, 9, 0.993768)):
            self.assertAlmostEqual(c.gamma_cdf(a, x), p, places=5)
        rain = np.random.default_rng(3).gamma(2, 40, 12 * 60)
        v = c.spi(rain, 3)
        self.assertTrue(np.isnan(v[:2]).all())
        self.assertLess(abs(np.nanmean(v)), 0.05)
        self.assertLess(abs(np.nanstd(v) - 1), 0.05)
        rain[100] = np.nan
        self.assertEqual(int(np.isnan(c.spi(rain, 3)[2:]).sum()), 3)
        self.assertTrue(np.isnan(c.spi(rain[:12 * 20], 1)).all())

    def test_files_mark_estimates_and_keep_measured_values(self):
        y, x = self.series(True)
        with tempfile.TemporaryDirectory() as t:
            f = Path(t)
            (f / "months").mkdir()
            (f / "stations.csv").write_text("id,lat,lon\n" + "".join(f"s{i},{40 + i / 50},-8\n" for i in range(4)))
            for i, s in enumerate((y, *x)):
                rows = [f"{1950 + a}-{m + 1:02},{s[a, m]:.1f},{c.size(1950 + a, m + 1)},,,,0,,0" for a in range(YEARS) for m in range(12) if (i, a) != (0, 20)]
                if i == 0:
                    rows.append("1970-01,900,20,,,,0,,0")  # incomplete month: the estimate cannot be lower
                (f / f"months/s{i}.csv").write_text("period,rain,days_rain,temp,tmin,tmax,days_temp,wind,days_wind\n" + "\n".join(rows))
            c.run(f, False)
            with (f / "completed/s0.csv").open() as h:
                got = {r["period"]: r for r in csv.DictReader(h)}
        self.assertEqual((got["1969-05"]["rain"], got["1969-05"]["rain_estimated"]), (f"{y[19, 4]:.1f}", "0"))
        self.assertEqual((got["1970-01"]["rain"], got["1970-01"]["rain_estimated"]), ("900.0", "1"))
        self.assertLess(abs(float(got["1970-05"]["rain"]) - y[20, 4]), 0.2 * y[20, 4])
        self.assertEqual(got["1970-05"]["temp"], "")


if __name__ == "__main__":
    unittest.main()
