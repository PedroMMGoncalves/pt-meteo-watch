"""Offline tests of the warnings of Spain and the burnt areas."""
import contextlib
import datetime as dt
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import burnt  # noqa: E402
import spain  # noqa: E402

NOW = dt.datetime(2026, 12, 29, 14, 0, tzinfo=dt.timezone.utc)
ZONES = {"ES850", "ES200"}


def message(name, zones, level, start, end, sent="2026-12-29T10:00:00+00:00", kind="1; Wind", references="", status="Actual", msg="Alert"):
    number = {"green": 1, "yellow": 2, "orange": 3, "red": 4}.get(level, 9)
    info = {"language": "es-ES", "onset": start, "expires": end,
            "area": [{"areaDesc": z, "geocode": [{"valueName": "EMMA_ID", "value": z}]} for z in zones],
            "parameter": [{"valueName": "awareness_level", "value": f"{number}; {level}; X"}, {"valueName": "awareness_type", "value": kind}]}
    return {"alert": {"identifier": name, "status": status, "msgType": msg, "sent": sent, "references": references, "info": [{**info, "language": "en-GB"}, info]}}


GREEN = message("g", ["ES850", "ES200", "ES001"], "green", "2026-12-31T00:00:00+01:00", "2026-12-31T23:59:59+01:00", "2026-12-28T22:00:00+00:00")


def feed(*messages):
    return {"warnings": [GREEN, *messages]}


class Spain(unittest.TestCase):
    def read(self, *messages):
        return spain.read(feed(*messages), ZONES, NOW)[1]

    def test_times_are_utc_and_other_zones_are_left_out(self):
        until, rows = spain.read(feed(message("a", ["ES850", "ES001"], "orange", "2026-12-31T03:00:00+01:00", "2026-12-31T23:59:59+01:00")), ZONES, NOW)
        self.assertEqual([(r["zone"], r["type"], r["level"], r["start"], r["end"]) for r in rows],
                         [("ES850", 1, "orange", "2026-12-31T02:00:00Z", "2026-12-31T22:59:59Z")])
        self.assertEqual(spain.iso(until), "2026-12-31T22:59:59Z")

    def test_replaced_cancelled_test_and_finished_messages_are_left_out(self):
        period = ("2026-12-30T00:00:00+01:00", "2026-12-30T09:59:59+01:00")
        old = message("old", ["ES850"], "red", *period)
        new = message("new", ["ES850"], "yellow", *period, references="http://www.aemet.es,old,2026-12-29T10:00:00+00:00")
        self.assertEqual([r["level"] for r in self.read(old, new)], ["yellow"])
        self.assertEqual(self.read(old, message("c", ["ES850"], "red", *period, references="x,old,y", msg="Cancel")), [])
        self.assertEqual(self.read(message("t", ["ES850"], "red", *period, status="Test")), [])
        self.assertEqual(self.read(message("p", ["ES850"], "red", "2026-12-29T01:00:00+01:00", "2026-12-29T09:59:59+01:00")), [])

    def test_newer_green_message_ends_a_warning_of_the_same_phenomenon(self):
        period = ("2026-12-31T00:00:00+01:00", "2026-12-31T09:59:59+01:00")
        first = message("a", ["ES850"], "yellow", *period, sent="2026-12-28T10:00:00+00:00")
        self.assertEqual(self.read(first), [])
        fog = message("a", ["ES850"], "yellow", *period, sent="2026-12-28T10:00:00+00:00", kind="4; Fog")
        self.assertEqual(len(self.read(fog)), 1)

    def test_unreadable_feed_is_an_error_and_keeps_the_file(self):
        bad = [{"warnings": []}, {}, feed(message("a", ["ES850"], "purple", "2026-12-30T00:00:00+01:00", "2026-12-30T09:00:00+01:00")), {"warnings": [message("g", ["ES850"], "green", "2026-12-30T00:00:00+01:00", "2026-12-30T09:00:00+01:00")]}]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "spain", "latest.json")
            path.parent.mkdir()
            path.write_text('{"read_at": "2026-12-29T10:00Z"}', "utf-8")
            for payload in bad:
                with contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(spain.main(["--data", folder], NOW, lambda p=payload: p), 1)
            self.assertEqual(path.read_text("utf-8"), '{"read_at": "2026-12-29T10:00Z"}')

    def test_not_read_again_within_the_hour(self):
        zones = [f["properties"]["code"] for f in json.loads(spain.ZONES.read_text("utf-8"))["features"]]
        payload = {"warnings": [message("g", zones, "green", "2026-12-31T00:00:00+01:00", "2026-12-31T23:59:59+01:00")]}
        calls = []
        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()):
            for minutes in (0, 30, 60):
                self.assertEqual(spain.main(["--data", folder], NOW + dt.timedelta(minutes=minutes), lambda: calls.append(1) or payload), 0)
            saved = json.loads(Path(folder, "spain", "latest.json").read_text("utf-8"))
        self.assertEqual((len(calls), saved["warnings"], saved["read_at"]), (2, [], "2026-12-29T15:00Z"))


def square(x, y, size, steps=20):
    side = [i * size / steps for i in range(steps)]
    ring = [[x + d, y] for d in side] + [[x + size, y + d] for d in side] + [[x + size - d, y + size] for d in side] + [[x, y + size - d] for d in side]
    return ring + [ring[0]]


def fire(number, ha, geometry, date="2026-08-01 12:00:00"):
    return {"properties": {"id": str(number), "FIREDATE": date, "AREA_HA": str(ha), "COMMUNE": "Sítio", "COUNTRY": "PT"}, "geometry": geometry}


def answer(*features):
    return {"numberMatched": len(features), "features": list(features)}


class Burnt(unittest.TestCase):
    def test_outline_is_simplified_and_keeps_its_corners(self):
        ring = burnt.outline({"type": "Polygon", "coordinates": [square(-8, 40, 0.02)]})
        self.assertEqual(sorted(map(tuple, ring[0])), [(40.0, -8.0), (40.0, -7.98), (40.02, -8.0), (40.02, -7.98)])

    def test_area_of_a_ring(self):
        self.assertAlmostEqual(burnt.hectares(square(-8, 40, 0.01)), 95, delta=1)

    def test_small_fires_are_left_out_and_collections_are_read(self):
        shape = {"type": "Polygon", "coordinates": [square(-8, 40, 0.02), square(-7.995, 40.005, 0.005), square(-7.9899, 40.012, 0.0005)]}
        mixed = {"type": "GeometryCollection", "geometries": [shape, {"type": "LineString", "coordinates": [[-8, 40], [-7, 41]]}]}
        fires = burnt.read(answer(fire(7, 300, mixed), fire(3, 9, shape), fire(5, 10, shape), fire(6, 50, None)))
        self.assertEqual([(f["id"], f["ha"], f["date"], len(f["rings"])) for f in fires], [(5, 10, "2026-08-01", 2), (7, 300, "2026-08-01", 2)])

    def test_incomplete_answer_is_an_error(self):
        for payload in ({"numberMatched": 0, "features": []}, {**answer(fire(1, 20, None)), "numberMatched": 2}):
            with self.assertRaises(ValueError):
                burnt.read(payload)

    def test_file_is_written_once_a_day(self):
        shape, calls = {"type": "Polygon", "coordinates": [square(-8, 40, 0.02)]}, []
        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()):
            for hours in (0, 5, 24):
                burnt.main(["--data", folder], NOW + dt.timedelta(hours=hours), lambda since: calls.append(str(since)) or answer(fire(1, 90, shape)))
            text = Path(folder, "burnt", "latest.json").read_text("utf-8")
        self.assertEqual(calls, ["2025-12-29", "2025-12-30"])
        self.assertEqual((json.loads(text)["fires"][0]["place"], text.count("\n")), ("Sítio", 3))


if __name__ == "__main__":
    unittest.main()
