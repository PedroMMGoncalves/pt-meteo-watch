"""Offline tests of the rain of 7 and 30 days: the period, gaps and implausible values."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_series as ts  # noqa: E402
import rain  # noqa: E402


class Totals(ts.Files):
    def run_totals(self):
        self.assertEqual(rain.main(["--data", str(self.d)]), 0)
        return {r["idEstacao"]: r for r in self.table("rain.csv")}

    def test_periods_end_at_the_same_hour_and_gaps_are_counted(self):
        # Station 2 is silent for the last 48 h of 40 days, and station 3 for all but the first day
        end = 40 * 24
        self.write(40, lambda i, h: None if (i == "2" and h >= end - 48) or (i == "3" and h >= 24) else (10, 0.5, 2), ("1", "2", "3"))
        rows = self.run_totals()
        self.assertEqual(rows["1"], {"idEstacao": "1", "end": "2027-02-09T23:00", "since": "2027-01-11T00:00",
                                     "rain_7d": "84.0", "hours_7d": "168", "rain_30d": "360.0", "hours_30d": "720"})
        self.assertEqual((rows["2"]["rain_7d"], rows["2"]["hours_7d"], rows["2"]["end"]), ("60.0", "120", "2027-02-09T23:00"))
        self.assertNotIn("3", rows)

    def test_a_short_archive_and_sensor_errors(self):
        self.write(2, lambda i, h: (10, 999 if h == 5 else 1, 2))
        row = self.run_totals()["1"]
        self.assertEqual((row["rain_7d"], row["hours_7d"], row["hours_30d"], row["since"]), ("47.0", "47", "47", "2027-01-01T00:00"))

    def test_no_data_is_a_failure(self):
        self.assertEqual(rain.main(["--data", str(self.d)]), 1)


if __name__ == "__main__":
    unittest.main()
