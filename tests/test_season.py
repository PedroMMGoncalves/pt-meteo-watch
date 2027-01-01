"""Tests of the rain since October, with made-up series."""
import datetime as dt
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
try:
    import build_season as bs
except ImportError:
    bs = None  # needs numpy

TODAY = dt.date(2026, 12, 31)


def rain(factor=lambda year: 1.0, first=2005, skip=()):
    """1 mm every day, times the factor of the season."""
    d, out = dt.date(first, 10, 1), {}
    while d <= TODAY:
        if d not in skip:
            out[d] = factor(d.year if d.month >= 10 else d.year - 1)
        d += dt.timedelta(1)
    return out


@unittest.skipIf(bs is None, "needs numpy")
class Season(unittest.TestCase):
    def row(self, days, today=TODAY, **more):
        r = bs.season(bs.seasons(days, today), bs.first_year(today), **more)
        return r and dict(zip(bs.HEADER[1:], r[0]))

    def test_total_place_and_extremes(self):
        r = self.row(rain(lambda y: {2010: 3.0, 2015: 0.5, 2026: 2.0}.get(y, 1.0)))
        self.assertEqual((r["season"], r["total"], r["median"], r["rank"], r["years"], r["since"]), (2026, "184.0", "92.0", 2, 22, 2005))
        self.assertEqual((r["driest"], r["driest_total"], r["wettest"], r["wettest_total"]), (2015, "46.0", 2010, "276.0"))

    def test_curves(self):
        _, rows = bs.season(bs.seasons(rain(), TODAY), 2026)
        self.assertEqual((len(rows), rows[0][0], rows[-1][0]), (365, "10-01", "09-30"))
        self.assertEqual((rows[91][1], rows[92][1]), ("92.0", ""))

    def test_missing_days(self):
        gap = lambda n: {dt.date(2026, 11, 1) + dt.timedelta(k) for k in range(n)}
        self.assertEqual((self.row(rain(skip=gap(5)))["missing"], self.row(rain(skip=gap(5)))["total"]), (5, "87.0"))
        self.assertIsNone(self.row(rain(skip=gap(6))))
        late = {TODAY - dt.timedelta(k) for k in range(11)}
        self.assertIsNone(self.row(rain(skip=late)))
        self.assertEqual(self.row(rain(skip={dt.date(2012, 1, 1) + dt.timedelta(k) for k in range(12)}))["years"], 21)

    def test_few_years(self):
        self.assertIsNone(self.row(rain(first=2017)))
        self.assertIsNone(self.row(rain(), since=2018))

    def test_leap_day_and_october(self):
        self.assertEqual(bs.PLACE[2, 29], bs.PLACE[2, 28])
        self.assertEqual([d.strftime("%m-%d") for d in bs.DAYS][bs.PLACE[2, 28]], "02-28")
        self.assertEqual((bs.first_year(dt.date(2026, 10, 31)), bs.first_year(dt.date(2026, 11, 1))), (2025, 2026))

    def test_blocked_gauges(self):
        others = [bs.seasons(rain(), TODAY) for _ in range(3)]
        days = rain(lambda y: {2012: 0.2, 2026: 0.1}.get(y, 1.0))
        r = self.row(days, around=others)
        self.assertEqual((r["rank"], r["doubt"], r["left_out"], r["years"]), ("", "low", 1, 21))
        # A dry year in all stations is real
        dry = lambda y: 0.2 if y == 2012 else 1.0
        self.assertEqual(self.row(rain(dry), around=[bs.seasons(rain(dry), TODAY)] * 3)["left_out"], 0)
        # Without neighbours only an almost dry year is left out
        self.assertEqual(self.row(days)["left_out"], 0)
        self.assertEqual(self.row(rain(lambda y: 0.1 if y == 2012 else 1.0))["left_out"], 1)

    def test_blocked_neighbours_do_not_count(self):
        good, bad = bs.seasons(rain(), TODAY), bs.seasons(rain(lambda y: 0.1 if y == 2026 else 1.0), TODAY)
        all_ = {"a": good, "b": good, "c": good, "d": good, "x": bad}
        self.assertEqual(bs.blocked(all_, {k: [o for o in all_ if o != k] for k in all_}, 2026), {"x"})


if __name__ == "__main__":
    unittest.main()
