"""Offline tests of the archive of occurrences."""
import datetime as dt
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import occurrences as oc
from archive import SourceError, read_csv

T = dt.datetime(2026, 12, 31, 23, 10, tzinfo=dt.timezone.utc)


def record(number, code=1101, name="1101 - Cheia", town="Sertã"):
    return {"attributes": {"Numero": number, "CodNatureza": code, "Natureza": name, "Concelho": town, "DataOcorrencia": 1798542780000}}


class Occurrences(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)

    def read(self, hours, payload):
        def get(url):
            self.url = url
            if isinstance(payload, Exception):
                raise payload
            return payload, ""
        return oc.main(["--data", str(self.data)], now=T + dt.timedelta(hours=hours), get=get)

    def events(self):
        return [(r["event"], r["number"], r["municipality"]) for p in sorted((self.data / "occurrences").glob("*.csv")) for r in read_csv(p)]

    def test_open_change_and_close_across_the_year(self):
        self.read(0, {"features": [record("1"), record("2")]})
        self.read(0.5, {"features": [record("1"), record("2")]})
        self.assertEqual(len(self.events()), 2)
        self.read(1, {"features": [record("1", town="Mação")]})
        self.assertEqual(self.events()[2:], [("changed", "1", "Mação"), ("closed", "2", "Sertã")])
        self.read(2, {"features": []})
        self.assertEqual(self.events()[4:], [("closed", "1", "Mação")])
        self.assertEqual(sorted(p.name for p in (self.data / "occurrences").iterdir()), ["2026-12.csv", "2027-01.csv"])

    def test_a_failed_or_incomplete_reading_closes_nothing(self):
        self.read(0, {"features": [record("1")]})
        for bad in (SourceError("HTTP 503"), {"error": {}}, {"features": [], "exceededTransferLimit": True}, {"features": [record("", town="")]}):
            self.assertEqual(self.read(1, bad), 1)
        self.assertEqual(self.events(), [("open", "1", "Sertã")])

    def test_no_place_is_asked_for_and_the_types_are_those_of_the_page(self):
        self.read(0, {"features": []})
        self.assertIn("returnGeometry=false", self.url)
        self.assertIsNone(re.search("Endereco|Localidade|Latitude|Longitude", self.url))
        kinds = (ROOT / "site/js/occurrences.js").read_text("utf-8").split("export const KINDS", 1)[1].split("};", 1)[0]
        self.assertEqual(sorted(map(int, re.findall(r"(\d{4}): /", kinds))), sorted(oc.CODES))


if __name__ == "__main__":
    unittest.main()
