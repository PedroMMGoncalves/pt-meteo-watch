"""Tests of the recent extremes and of the heat and cold waves, with made-up series."""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_extremes as be

DAY = dt.timedelta(1)


def every(first, last, value=lambda d: 20.0):
    d, out = dt.date(first, 1, 1), {}
    while d.year <= last:
        out[d] = value(d)
        d += DAY
    return out


class Rare(unittest.TestCase):
    today = dt.date(2026, 12, 31)
    limits = {"p10": "60", "p50": "100", "d2_p10": "80", "d2_p50": "130", "d3_p10": "", "d3_p50": ""}

    def test_rarest_then_shortest(self):
        days = every(2026, 2026, lambda d: 0.0) | {dt.date(2026, 12, 20): 70.0, dt.date(2026, 12, 21): 20.0}
        self.assertEqual(be.rare(days, self.limits, self.today), (1, "2026-12-20", "2026-12-20", "70", 10, "60"))
        days[dt.date(2026, 12, 21)] = 65.0
        self.assertEqual(be.rare(days, self.limits, self.today), (2, "2026-12-20", "2026-12-21", "135", 50, "130"))

    def test_nothing(self):
        days = every(2026, 2026, lambda d: 0.0) | {dt.date(2026, 11, 20): 200.0, dt.date(2026, 12, 20): 45.0, dt.date(2026, 12, 22): 45.0}
        self.assertIsNone(be.rare(days, self.limits, self.today))
        self.assertIsNone(be.rare(days, {}, self.today))


class Ranks(unittest.TestCase):
    today = dt.date(2026, 12, 31)

    def test_place_in_the_same_month(self):
        days = every(2010, 2026, lambda d: 0.0) | {dt.date(2012, 12, 3): 40.0, dt.date(2015, 7, 3): 90.0, dt.date(2026, 12, 17): 30.0}
        self.assertEqual(be.ranks(days, 1, self.today)[0][:1], (dt.date(2026, 12, 2),))  # ties share the third place
        self.assertIn((dt.date(2026, 12, 17), 30.0, 2, 17, 2010), be.ranks(days, 1, self.today))

    def test_lowest_and_first_year(self):
        days = every(1990, 2026, lambda d: 5.0) | {dt.date(1995, 12, 3): -9.0, dt.date(2026, 12, 20): -3.0}
        at = lambda since: next(r for r in be.ranks(days, -1, self.today, since) if r[0].day == 20)
        self.assertEqual(at(0)[2:], (2, 37, 1990))
        self.assertEqual(at(2002)[2:], (1, 25, 2002))

    def test_few_years_and_old_values(self):
        self.assertEqual(be.ranks(every(2018, 2026), 1, self.today), [])
        self.assertEqual(be.ranks(every(2000, 2020), 1, self.today), [])


class Waves(unittest.TestCase):
    def hot(self, n, above=6.0, gap=None):
        days = every(1991, 2022)
        days |= {dt.date(2022, 7, 10) + k * DAY: 20 + above for k in range(n)}
        if gap is not None:
            del days[dt.date(2022, 7, 10) + gap * DAY]
        return be.waves(days, 1)[1]

    def test_six_days_more_than_five_degrees(self):
        self.assertEqual(self.hot(5), [])
        self.assertEqual(self.hot(6), [(dt.date(2022, 7, 10), dt.date(2022, 7, 15), 6, 26.0, dt.date(2022, 7, 10))])
        self.assertEqual(self.hot(8, above=5.0), [], "the limit itself does not count")

    def test_a_missing_day_ends_it(self):
        self.assertEqual(self.hot(10, gap=5), [])
        self.assertEqual(self.hot(13, gap=6)[0][2], 6)

    def test_cold_and_years_needed(self):
        days = every(2006, 2020) | {dt.date(2009, 1, 1) + k * DAY: 10.0 for k in range(7)}
        years, found = be.waves(days, -1)
        self.assertEqual((years, found[0][2]), (15, 7))
        self.assertEqual(be.waves(every(2007, 2020), -1), (14, []))


class Files(unittest.TestCase):
    def test_doubts_and_loss(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "days").mkdir()
            lines = ["date,rain,temp,tmin,tmax,wind,wind_max,humidity,radiation,evaporation,doubt"]
            for d in every(1995, 2026):
                rain = {dt.date(1996, 12, 5): 99, dt.date(2026, 12, 20): 50, dt.date(2026, 12, 21): 80}.get(d, 0)
                lines.append(f"{d},{rain},,,,,,,,,{'rain' if d == dt.date(2026, 12, 21) else ''}")
            (out / "days" / "snirh-1.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
            for state, rank in (("less", "1"), ("steady", "2")):
                (out / "loss.csv").write_text(f"id,state,change,from,to,years,references\nsnirh-1,{state},-20,2002,2016,9,1\n", encoding="utf-8")
                be.build(out, dt.date(2026, 12, 31))
                rows = be.read_csv(out / "ranks.csv")
                self.assertEqual([(r["date"], r["variable"], r["rank"]) for r in rows], [("2026-12-20", "rain", rank)])
            self.assertEqual(be.read_csv(out / "waves-base.csv"), [])


if __name__ == "__main__":
    unittest.main()
