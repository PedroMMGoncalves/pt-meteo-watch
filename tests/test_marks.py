"""Tests of the marks of the rain gauges, with made-up series."""
import datetime as dt
import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
try:
    import numpy as np
    import build_marks as bm
except ImportError:
    np = None


@unittest.skipIf(np is None, "needs numpy")
class Marks(unittest.TestCase):
    def setUp(self):
        self.rng = np.random.default_rng(1)

    def gauge(self, factor, noise=0.05):
        """A gauge that follows the reference and measures `factor` of the rain from 2002."""
        ref = self.rng.gamma(2, 40, (44, 12))
        own = ref * np.exp(self.rng.normal(0, noise, ref.shape))
        own[2002 - 1975:] *= factor
        return own, ref

    def test_lost_rain(self):
        own, ref = self.gauge(0.7)
        c = bm.change(own, ref, 1975)
        self.assertAlmostEqual(math.exp(c[0]), 0.7, delta=0.03)
        self.assertEqual((bm.judge([c])[0], int(c[2][0]), int(c[2][-1])), ("less", 2002, 2018))
        self.assertEqual(bm.judge([bm.change(*self.gauge(1), 1975)])[0], "steady")
        self.assertEqual(bm.judge([bm.change(*self.gauge(0.86), 1975)])[0], "unsure")
        self.assertEqual(bm.judge([c, (0.05, 0.05, c[2])])[0], "unsure")  # the references disagree

    def test_too_few_years(self):
        own, ref = self.gauge(0.7)
        own[2005 - 1975:] = np.nan
        self.assertIsNone(bm.change(own, ref, 1975))

    def test_shifted_dates(self):
        n = 366 * 2
        days = [dt.date.fromordinal(bm.DAY0 + k) for k in range(n)]
        halves = np.array([2 * d.year + (d.month > 6) for d in days])
        rain = np.where(self.rng.random(n) < 0.35, self.rng.gamma(1, 12, n), 0)
        around, own = np.sqrt(rain), np.sqrt(rain * self.rng.uniform(0.7, 1.3, n))
        self.assertEqual(bm.shifted(own, around, halves), [])
        late = own.copy()
        k = halves == 2 * 1900 + 1
        late[k] = np.roll(own, 1)[k]
        self.assertEqual([r[:2] for r in bm.shifted(late, around, halves)], [(3801, 1)])
        self.assertEqual({r[1] for r in bm.shifted(np.roll(own, -1), around, halves)}, {-1})

    def test_rain_of_some_days(self):
        rain = np.array([1.0, 2, np.nan, 4, 5, 6])
        np.testing.assert_array_equal(bm.sums(rain, 2), [np.nan, 3, np.nan, np.nan, 9, 11])
        size = dt.date(1990, 10, 1).toordinal() - bm.DAY0
        rain = np.where(self.rng.random(size) < 0.3, self.rng.gamma(1, 12, size), 0)
        cells = bm.longer(rain, 1990)
        self.assertEqual(len(cells) + 1, len(bm.RARE_HEADER))
        row = dict(zip(bm.RARE_HEADER[1:], cells))
        self.assertTrue(row["p10"] < row["d2_p10"] < row["d3_p10"] and row["p50"] < row["d2_p50"] < row["d3_p50"])
        self.assertIsNone(bm.longer(rain[:365 * 20], 1990))

    def test_rare_days(self):
        u = self.rng.random((200, 60))
        x = 50 - 12 * np.log(-np.log(u))
        true = 50 - 12 * math.log(-math.log(1 - 1 / 50))
        self.assertAlmostEqual(float(np.mean(bm.gumbel(x, 50))), true, delta=1.5)
        row = bm.rare("a", dict(zip(range(1950, 2010), x[0])))
        self.assertEqual(row[:4], ("a", 60, 1950, 2010))
        self.assertTrue(row[5] < row[4] < row[6] and row[8] < row[7] < row[9])
        self.assertEqual(row, bm.rare("a", dict(zip(range(1950, 2010), x[0]))))
        self.assertIsNone(bm.rare("a", {y: 50.0 for y in range(29)}))

    def test_highest_needs_a_whole_wet_season(self):
        rain = np.zeros(365 * 4, "f4")
        a = dt.date(1901, 10, 1).toordinal() - bm.DAY0
        rain[a + 40] = 80
        self.assertEqual(bm.highest(rain, 2027)[1901], 80)
        rain[a:a + 15] = np.nan
        self.assertNotIn(1901, bm.highest(rain, 2027))


if __name__ == "__main__":
    unittest.main()
