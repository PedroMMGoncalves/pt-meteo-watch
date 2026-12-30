"""Offline tests with synthetic payloads in the shape IPMA served on 2026-12-28.

Run: python -m unittest discover -s tests
"""
import csv
import datetime as dt
import gzip
import http.client
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import archive as a  # noqa: E402

UTC = dt.timezone.utc
T0 = dt.datetime(2026, 12, 30, 0, 47, tzinfo=UTC)


def warning(area="PTO", level="green", start="2026-12-30T00:20:00", text=""):
    return {"text": text, "awarenessTypeName": "Vento", "idAreaAviso": area,
            "startTime": start, "awarenessLevelID": level, "endTime": "2027-01-02T00:00:00"}


def obs(temp=10.0, prec=0.0, wind=2.0):
    return {"temperatura": temp, "humidade": 80.0, "intensidadeVento": wind,
            "intensidadeVentoKM": wind * 3.6, "idDireccVento": 4, "precAcumulada": prec,
            "pressao": -99.0, "radiacao": 0.0}


def window(end, value=obs, stations=("1", "2")):
    """24 hourly records ending at `end`; station 9 is always silent."""
    out = {}
    for h in range(24):
        t = (end - dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:00")
        out[t] = {**{s: value() for s in stations}, "9": None}
    return out


def station_list(lon=-8.6):
    return [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, 41.2]},
             "properties": {"idEstacao": 1, "localEstacao": "Porto"}}]


def source(warnings=None, observations=None, stations=None):
    def get(url):
        for key, payload in (("warnings", warnings), ("observations", observations),
                             ("stations", stations)):
            if url == a.URLS[key]:
                if isinstance(payload, Exception):
                    raise payload
                return payload, "Tue, 29 Dec 2026 00:15:01 GMT"
    return get


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.d = Path(tmp.name)

    def run_it(self, name, now=T0, **src):
        return a.main([name, "--data", str(self.d)], now=now, get=source(**src))

    def runs(self):
        return [r for f in sorted((self.d / "runs").glob("*.csv")) for r in a.read_csv(f)]

    def lines(self):
        return [json.loads(x) for f in sorted((self.d / "warnings").rglob("*.jsonl"))
                for x in f.read_text("utf-8").splitlines()]


class Warnings(Base):
    def test_only_changes_are_stored_and_end_is_recorded(self):
        orange = [warning(), warning("AVR", "orange", text="Rajadas até 90 km/h")]
        self.run_it("warnings", warnings=[warning(), warning("AVR")])
        self.run_it("warnings", warnings=[warning(start="2026-12-30T01:20:00"), warning("AVR")])  # green moves
        self.run_it("warnings", warnings=orange)
        self.run_it("warnings", warnings=orange[::-1])  # order must not matter
        self.run_it("warnings", warnings=[warning(), warning("AVR")])
        self.assertEqual([len(s["warnings"]) for s in self.lines()], [0, 1, 0])
        self.assertEqual(self.lines()[1]["warnings"][0]["text"], "Rajadas até 90 km/h")
        self.assertEqual([r["changed"] for r in self.runs()], ["1", "0", "1", "0", "1"])

    def test_bad_source_fails_loud_and_keeps_state(self):
        self.run_it("warnings", warnings=[warning("AVR", "red")])
        before = (self.d / "warnings/latest.json").read_bytes()
        for bad in ([], {}, [{"text": ""}], [warning(level="purple")], a.SourceError("HTTP 503")):
            self.assertEqual(self.run_it("warnings", warnings=bad), 1)
        self.assertEqual((self.d / "warnings/latest.json").read_bytes(), before)
        self.assertEqual([r["status"] for r in self.runs()], ["ok"] + ["error"] * 5)

    def test_connection_cut_during_download_is_logged(self):
        response = mock.MagicMock()
        response.__enter__.return_value.read.side_effect = http.client.IncompleteRead(b"[")
        with mock.patch("urllib.request.urlopen", return_value=response):
            self.assertEqual(a.main(["warnings", "--data", str(self.d)], now=T0), 1)
        self.assertEqual([r["status"] for r in self.runs()], ["error"])
        self.assertIn("IncompleteRead", self.runs()[0]["message"])


class Stations(Base):
    def go(self, end, **kw):
        now = end.replace(tzinfo=UTC) + dt.timedelta(minutes=50)
        return self.run_it("stations", now=now, observations=window(end, **kw), stations=station_list())

    def test_days_complete_across_runs_and_close_once(self):
        t = dt.datetime(2026, 12, 30, 1)
        for i in range(0, 72, 6):
            self.assertEqual(self.go(t + dt.timedelta(hours=i)), 0)
        with gzip.open(self.d / "stations/2026/2026-12-30.csv.gz", "rt", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 48)  # 24 h x 2 stations, silent one skipped
        self.assertEqual({r["pressao"] for r in rows}, {""})  # sentinel
        self.assertFalse((self.d / "stations/open/2026-12-30.csv").exists())
        daily = a.read_csv(self.d / "daily/2026.csv")
        self.assertEqual([r["date"] for r in daily].count("2026-12-30"), 2)

    def test_two_missed_runs_lose_nothing(self):
        t = dt.datetime(2026, 12, 30, 1)
        self.go(t); self.go(t + dt.timedelta(hours=18))
        self.assertEqual(len(a.read_csv(self.d / "stations/open/2026-12-30.csv")), 2 * 20)

    def test_observations_are_saved_when_the_station_list_fails(self):
        end = dt.datetime(2026, 12, 30, 23)
        for bad in (a.SourceError("HTTP 503"), [], [{"type": "Feature"}]):
            self.assertEqual(self.run_it("stations", observations=window(end), stations=bad), 1)
        self.assertEqual(len(a.read_csv(self.d / "stations/open/2026-12-30.csv")), 48)
        self.assertEqual([(r["status"], r["n_kept"]) for r in self.runs()],
                         [("partial", "48"), ("partial", "0"), ("partial", "0")])
        self.assertIn("HTTP 503", self.runs()[0]["message"])
        self.assertFalse((self.d / "stations/stations.csv").exists())

    def test_revision_is_kept_and_summary_uses_it(self):
        t = dt.datetime(2026, 12, 30, 23)
        self.go(t, stations=("1",))
        self.go(t, stations=("1",), value=lambda: obs(temp=12.0, prec=0.5, wind=9.0))
        rows = a.read_csv(self.d / "stations/open/2026-12-30.csv")
        self.assertEqual(len(rows), 48)
        s = a.summarise("2026-12-30", rows)
        self.assertEqual(s, [("2026-12-30", "1", 24, 12.0, 12.0, 24, 12.0, 24, 9.0)])

    def test_moved_station_gets_new_version(self):
        a.update_station_list(self.d, "2026-12-30", station_list())
        a.update_station_list(self.d, "2026-12-31", station_list())
        a.update_station_list(self.d, "2027-01-01", station_list(lon=-8.7))
        rows = a.read_csv(self.d / "stations/stations.csv")
        self.assertEqual({(r["lon"], r["first_seen"], r["last_seen"]) for r in rows},
                         {("-8.6", "2026-12-30", "2026-12-31"), ("-8.7", "2027-01-01", "2027-01-01")})

    def test_no_reports_or_changed_format_fail(self):
        for bad in ({}, {"2026-12-30T00:00": {"1": None}}, {"30/12/2026": {}},
                    {"2026-12-30T00:00": {"1": {"temperatura": 1}}}):
            self.assertEqual(self.run_it("stations", observations=bad, stations=station_list()), 1)
        self.assertFalse((self.d / "stations").exists())


class Due(Base):
    """GitHub starts scheduled runs late or never, so the script decides what is due."""

    def due(self, minutes, **kw):
        now = T0 + dt.timedelta(minutes=minutes)
        src = {"warnings": [warning()], "observations": window(dt.datetime(2026, 12, 30)),
               "stations": station_list(), **kw}
        before = len(self.runs())
        code = self.run_it("due", now=now, **src)
        return code, [r["dataset"] for r in self.runs()[before:]]

    def test_each_dataset_runs_at_its_own_interval(self):
        self.assertEqual(self.due(0), (0, ["warnings", "stations"]))
        self.assertEqual(self.due(10), (0, []))
        self.assertEqual(self.due(60), (0, ["warnings"]))
        self.assertEqual(self.due(360), (0, ["warnings", "stations"]))

    def test_a_failure_is_tried_again_and_does_not_stop_the_other(self):
        self.assertEqual(self.due(0, warnings=a.SourceError("HTTP 503")), (1, ["warnings", "stations"]))
        self.assertEqual(self.due(10), (0, ["warnings"]))

    def test_the_last_run_is_found_in_the_previous_month(self):
        self.run_it("warnings", now=dt.datetime(2026, 12, 31, 23, 50, tzinfo=UTC), warnings=[warning()])
        now = dt.datetime(2027, 1, 1, 0, 10, tzinfo=UTC)
        self.assertNotIn("warnings", a.due(self.d, now))


if __name__ == "__main__":
    unittest.main()
