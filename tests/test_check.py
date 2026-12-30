"""Tests of the daily check and of records that would stop the archive. Run: python -m unittest discover -s tests"""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import archive  # noqa: E402
import check  # noqa: E402
import occurrences  # noqa: E402

NOW = dt.datetime(2027, 1, 10, 12, tzinfo=dt.timezone.utc)


def warning(area="FAR", level="red", end="2027-01-11T18:00:00"):
    return {"text": "", "awarenessTypeName": "Vento", "idAreaAviso": area, "startTime": "2027-01-10T18:00:00", "awarenessLevelID": level, "endTime": end}


class Archive(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = Path(t.name)

    def run_with(self, payload, hours=0):
        return archive.main(["warnings", "--data", str(self.d)], NOW + dt.timedelta(hours=hours), lambda url: (payload, ""))

    def test_a_warning_without_a_time_is_not_stored(self):
        for bad in (None, "2026-12-31 18h", ""):
            self.assertEqual(self.run_with([warning(end=bad)]), 1)
        self.assertFalse((self.d / "warnings").exists())

    def test_an_incomplete_list_does_not_withdraw_a_warning(self):
        self.assertEqual(self.run_with([warning(), warning("PTO", "green")]), 0)
        self.assertEqual(self.run_with([warning("PTO", "green")], 1), 1)
        self.assertEqual(self.run_with([warning(level="green")], 2), 0)  # a true withdrawal
        self.assertEqual(json.loads((self.d / "warnings/latest.json").read_text("utf-8"))["warnings"], [])

    def test_an_area_can_leave_after_its_warning(self):
        self.run_with([warning(), warning("PTO", "green")])
        self.assertEqual(self.run_with([warning("PTO", "green")], 48), 0)

    def test_a_station_without_position_is_left_out(self):
        place = lambda sid, at: {"geometry": {"coordinates": at}, "properties": {"idEstacao": sid, "localEstacao": "x"}}
        archive.update_station_list(self.d, "2027-01-10", [place(1, [None, None]), place(2, [-8.1, 40])])
        self.assertEqual([r["idEstacao"] for r in archive.read_csv(self.d / "stations/stations.csv")], ["2"])

    def test_an_incomplete_occurrence_does_not_stop_the_others(self):
        one = lambda n, town="Faro": {"attributes": {"Numero": str(n), "CodNatureza": 3101, "Natureza": "X - Y", "Concelho": town, "DataOcorrencia": 1767000000000}}
        old = occurrences.parse({"features": [one(1), one(2)]})
        self.assertEqual(sorted(occurrences.parse({"features": [one(1, None), one(3, None), one(4)]}, old)), ["1", "4"])

    def test_occurrences_in_pages(self):
        one = lambda n: {"attributes": {"Numero": str(n), "CodNatureza": 3101, "Natureza": "X - Y", "Concelho": "Faro", "DataOcorrencia": 1767000000000}}
        def get(url):
            first = url.endswith("resultOffset=0")
            return {"features": [one(1 if first else 2)], "exceededTransferLimit": first}, ""
        self.assertEqual(occurrences.main(["--data", str(self.d)], NOW, get), 0)
        self.assertEqual(sorted(occurrences.still_open(self.d / "occurrences")), ["1", "2"])


class Check(unittest.TestCase):
    def test_says_what_stopped(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            for name in check.RUNS:
                archive.log_run(d, NOW, name, "ok", "Sun, 10 Jan 2027 10:00:00 GMT")
            for name in check.TABLES:
                archive.append_csv(d / name, ("date",), [("2027-01-08",)])
            for name, (key, _) in check.FILES.items():
                (d / name).parent.mkdir(parents=True, exist_ok=True)
                content = {"charts": [{key: "2027-01-10T08:00Z"}]} if name == "fronts.json" else {key: "2027-01-10T08:00:00Z"}
                (d / name).write_text(json.dumps(content), encoding="utf-8")
            self.assertEqual(check.problems(d, NOW), [])
            later = check.problems(d, NOW + dt.timedelta(days=10))
            self.assertEqual(len(later), len(check.RUNS) + 1 + len(check.TABLES) + len(check.FILES))
            archive.log_run(d, NOW + dt.timedelta(hours=13), "warnings", "error")
            self.assertEqual(len(check.problems(d, NOW + dt.timedelta(hours=13))), 2)  # the readings and the episodes

    def test_the_real_archive_can_be_read(self):
        root = Path(__file__).resolve().parents[1] / "data"
        self.assertIsInstance(check.problems(root, dt.datetime.now(dt.timezone.utc)), list)


if __name__ == "__main__":
    unittest.main()
