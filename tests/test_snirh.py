"""Offline tests of scripts/snirh.py."""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_history as b
import snirh as s

TODAY = dt.date(2026, 12, 29)
BODY = b"DATA,x\n28/12/2026 00:00,5.0,\n28/12/2026 13:00,-1.5,\n29/12/2026 01:00,6,\n30/12/2026 01:00,9,\n"


class Snirh(unittest.TestCase):
    def test_asks_only_for_active_series_from_their_last_value(self):
        state = {"1": {"rain": "2026-12-20", "temp_h": "2024-01-01", "other": "2026-12-20"}, "2": {"rain": "2027-05-01"}}
        self.assertEqual(s.due(state, TODAY), [("1", "rain", dt.date(2026, 11, 5)), ("2", "rain", dt.date(2026, 11, 14))])

    def test_hours_of_a_day_in_one_row_without_future_days(self):
        r = s.rows_of("1", "temp_h", BODY, TODAY)
        self.assertEqual(sorted(k[2] for k in r), ["2026-12-28", "2026-12-29"])
        self.assertEqual(r["1", "temp_h", "2026-12-28"].split()[13], "-1.5")
        self.assertEqual(len(r["1", "temp_h", "2026-12-29"].split()), 24)

    def test_new_values_replace_old_ones_and_nothing_is_deleted(self):
        with tempfile.TemporaryDirectory() as t:
            folder, a, c = Path(t), ("1", "rain", "2026-11-30"), ("1", "rain", "2026-12-01")
            self.assertEqual(s.merge(folder, {a: "1.0", c: "2.0"}), 2)
            self.assertEqual(s.merge(folder, {c: "3.0"}), 1)
            self.assertEqual(s.merge(folder, {c: "3.0"}), 0)
            self.assertIn("1,rain,2026-12-01,3.0", (folder / "2026-12.csv").read_text())
            self.assertIn("1,rain,2026-11-30,1.0", (folder / "2026-11.csv").read_text())

    def test_the_history_reads_what_was_sent(self):
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t)
            s.merge(raw / "updates", s.rows_of("1", "temp_h", BODY, TODAY) | {("1", "rain", "2026-12-28"): "4.2"})
            day = dt.date(2026, 12, 28).toordinal()
            self.assertEqual(b.values(raw, "1", "temp_h"), {day * 24: 5.0, day * 24 + 13: -1.5, day * 24 + 25: 6.0})
            self.assertEqual(b.values(raw, "1", "rain"), {day: 4.2})

    def test_stops_when_most_requests_fail(self):
        with mock.patch.object(s, "ask", side_effect=OSError("403")), mock.patch("builtins.print"), self.assertRaises(RuntimeError):
            s.download({"1": {"rain": "2026-12-20"}}, TODAY)


if __name__ == "__main__":
    unittest.main()
