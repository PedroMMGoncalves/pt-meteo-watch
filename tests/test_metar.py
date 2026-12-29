"""Offline tests of the aerodrome reports: reading the wind, gaps, repeats and failures."""
import datetime as dt
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import metar as mt  # noqa: E402
from archive import read_csv  # noqa: E402

NOW = dt.datetime(2026, 12, 29, 14, 10, tzinfo=dt.timezone.utc)


def report(raw, at=NOW):
    return {"rawOb": raw, "obsTime": int(at.timestamp())}


class Reading(unittest.TestCase):
    def test_wind_and_gust(self):
        for raw, expected in {
            "METAR LPMA 271930Z 02017G28KT 9999 18/14 Q1025": (20, 17, 28),
            "METAR LPPT 291400Z VRB05G22KT CAVOK 15/10 Q1024 NOSIG": ("VRB", 5, 22),
            "METAR LPFR 291400Z 13006KT 9999 SCT020 16/11 Q1024": (130, 6, ""),
            "METAR LPFR 291400Z 00000KT CAVOK 16/11 Q1024": (0, 0, ""),
            "METAR LPPI 291400Z /////KT //// 16/11 Q1024": ("", "", ""),
            "METAR LPPI 291400Z 27099GP99KT 2000 16/11 Q0980": (270, 99, 99),
            "METAR LPPI 291400Z AUTO 16/11 Q1024": ("", "", ""),
        }.items():
            self.assertEqual(mt.wind(raw), expected, raw)

    def test_gust_of_a_trend_is_a_forecast(self):
        self.assertEqual(mt.wind("METAR LPPT 291400Z 18020KT 9999 13/11 Q0996 TEMPO 18035G50KT"), (180, 20, ""))
        self.assertEqual(mt.wind("METAR LPPI 291400Z 16/11 Q1024 BECMG 18035G50KT"), ("", "", ""))

    def test_time_across_midnight_and_month(self):
        at = dt.datetime(2027, 1, 1, 0, 5, tzinfo=dt.timezone.utc)
        self.assertEqual(mt.row("SPECI LPMA 312350Z 02030G45KT 9999 18/14 Q1005=", at, "awc")[:6],
                         ("2026-12-31T23:50", "LPMA", "SPECI", 20, 30, 45))
        with self.assertRaises(ValueError):
            mt.row("METAR LPMA 152350Z 02030G45KT 9999", at, "awc")


class Storing(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.d = Path(tmp.name)

    def rows(self, day="2026-12-29"):
        return read_csv(self.d / "metar" / day[:4] / f"{day}.csv")

    def test_a_second_run_adds_only_what_is_new(self):
        first = [report("METAR LPPT 291330Z 06006KT CAVOK 15/10 Q1024")]
        answers = [first, first + [report("SPECI LPPT 291345Z 06016G28KT CAVOK 15/10 Q1024")]]
        for a in answers:
            self.assertEqual(mt.update(self.d, NOW, lambda url: json.dumps(a if "LPPT" in url else []).encode()), [])
        self.assertEqual([(r["time"], r["type"], r["gust_kt"]) for r in self.rows()],
                         [("2026-12-29T13:30", "METAR", ""), ("2026-12-29T13:45", "SPECI", "28")])

    def test_the_other_source_does_not_repeat_a_report(self):
        mt.store(self.d, [mt.row("METAR LPPT 291330Z 06006KT CAVOK 15/10 Q1024", NOW, "awc")])
        table = "station,valid,metar\nLPPT,2026-12-29 13:30,LPPT 291330Z 06006KT CAVOK 15/10 Q1024\nLPPT,2026-12-29 14:00,LPPT 291400Z 06010G21KT CAVOK\n"
        self.assertEqual(mt.past(self.d, "LPPT", "2026-12-29T13:00", "2026-12-29T14:00", lambda url: table.encode()), 1)
        self.assertEqual([r["source"] for r in self.rows()], ["awc", "iem"])
        with self.assertRaises(ValueError):
            mt.past(self.d, "LPPT", "a", "b", lambda url: b"ERROR: slow down")

    def test_a_failed_part_is_reported_and_asked_again(self):
        def get(url):
            if "LPPT" in url:
                raise OSError("timeout")
            return json.dumps([report("METAR LPAZ 291330Z 06006KT CAVOK 15/10 Q1024")] if "LPAZ" in url else []).encode()
        self.assertEqual(len(mt.update(self.d, NOW, get)), 1)
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual(read_csv(self.d / "runs" / "2026-12.csv")[0]["status"], "partial")
        later = NOW + dt.timedelta(hours=1)
        self.assertEqual(mt.hours_due(self.d, later), mt.FIRST)  # no run without problems yet
        self.assertEqual(mt.update(self.d, later, lambda url: json.dumps([report("METAR LPPT 291330Z 06006KT CAVOK")]).encode()), [])
        self.assertEqual(mt.hours_due(self.d, later + dt.timedelta(hours=5)), 7)
        self.assertEqual(mt.hours_due(self.d, later + dt.timedelta(days=9)), mt.LONGEST)

    def test_silence_or_a_cut_answer_is_not_a_success(self):
        self.assertEqual(mt.main(["--data", str(self.d)], NOW, lambda url: b"[]"), 1)
        self.assertEqual(mt.main(["--data", str(self.d)], NOW, lambda url: b""), 1)
        many = [report("METAR LPPT 291330Z 06006KT CAVOK")] * mt.ROWS_MAX
        self.assertTrue(any("cut" in p for p in mt.update(self.d, NOW, lambda url: json.dumps(many).encode())))

    def test_days_have_the_highest_gust_and_never_a_zero_for_none(self):
        line = lambda t, raw: mt.row(f"METAR {raw}", dt.datetime.fromisoformat(t), "awc")
        mt.store(self.d, [line("2026-12-28T10:00", "LPPT 281000Z 18020G35KT CAVOK"), line("2026-12-28T11:00", "LPPT 281100Z 18025G48KT CAVOK"),
                          line("2026-12-28T10:00", "LPFR 281000Z 18006KT CAVOK"), line("2026-12-29T10:00", "LPFR 291000Z 18007KT CAVOK")])
        mt.summarise(self.d)
        path = self.d / "metar" / "days.csv"
        rows = {(r["date"], r["station"]): r for r in read_csv(path)}
        self.assertEqual([rows["2026-12-28", "LPPT"][k] for k in ("wind_kt", "gust_kt", "gust_time", "reports")], ["25", "48", "11:00", "2"])
        self.assertEqual([rows["2026-12-28", "LPFR"][k] for k in ("gust_kt", "gust_time")], ["", ""])
        # A late report changes its own day, and an older day without news stays
        mt.store(self.d, [line("2026-12-28T12:00", "LPPT 281200Z 18025G50KT CAVOK")])
        mt.summarise(self.d)
        rows = {(r["date"], r["station"]): r for r in read_csv(path)}
        self.assertEqual((rows["2026-12-28", "LPPT"]["gust_kt"], rows["2026-12-29", "LPFR"]["wind_kt"], len(rows)), ("50", "7", 3))

    def test_the_page_has_the_same_aerodromes(self):
        page = (ROOT / "site/js/metar.js").read_text("utf-8")
        self.assertEqual(sorted(set(re.findall(r"\b(LP[A-Z]{2}): \[", page))), sorted(mt.STATIONS))


if __name__ == "__main__":
    unittest.main()
