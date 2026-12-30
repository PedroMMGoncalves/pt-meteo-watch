"""Tests of the residents by municipality, without network."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import population  # noqa: E402
from archive import read_csv  # noqa: E402

TOWNS = [t["code"] for t in json.loads(population.TOWNS.read_text("utf-8"))]


def answer(year, codes=TOWNS, value="35000"):
    rows = [{"geocod": "PT", "valor": "1"}, {"geocod": "111", "valor": "2"}] + [{"geocod": f"11{i % 10}{c}", "valor": value} for i, c in enumerate(codes)]
    return json.dumps([{"Dados": {str(year): rows}}]).encode()


class Population(unittest.TestCase):
    def run_with(self, get):
        with tempfile.TemporaryDirectory() as d:
            code = population.main(["--data", d], get)
            return code, read_csv(Path(d) / "population.csv")

    def test_every_municipality_is_stored_with_its_year(self):
        code, rows = self.run_with(lambda url: answer(url.split("S7A")[1][:4]))
        self.assertEqual((code, len(rows), rows[0]["residents"]), (0, 308, "35000"))

    def test_the_year_before_is_used_when_the_last_is_not_published(self):
        asked = []

        def get(url):
            asked.append(int(url.split("S7A")[1][:4]))
            return answer(asked[-1]) if len(asked) == 2 else b'[{"Sucesso": {}}]'
        code, rows = self.run_with(get)
        self.assertEqual((code, int(rows[0]["year"])), (0, asked[0] - 1))

    def test_a_missing_municipality_or_a_strange_total_stores_nothing(self):
        for bad in ({"codes": TOWNS[1:]}, {"value": "5"}):
            self.assertEqual(self.run_with(lambda url, bad=bad: answer(url.split("S7A")[1][:4], **bad)), (1, []))


if __name__ == "__main__":
    unittest.main()
