"""Tests of the history of fronts, warning criteria and fire risk, without network."""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import archive  # noqa: E402
import keep as k  # noqa: E402

NOW = dt.datetime(2026, 12, 29, 14, 11, tzinfo=dt.timezone.utc)
HOUR = dt.timedelta(hours=1)

ROWS = "".join(f"<tr><td>Lugar {i}</td><td>1</td><td>2</td><td>3</td></tr>" for i in range(80))
PAGE = f"""<html><div>Notícias de hoje</div><h2 class='x'>Critérios de Emissão dos Avisos Meteorológicos</h2>
<h3>Critérios para Portugal Continental</h3><table><tr><th>Aviso</th><th colspan="2">Limites</th><th>Notas</th></tr>
<tr><td rowspan="2">Agitação Marítima</td><td>80 a 150</td><td>&gt; 350 **</td><td>costa&nbsp;ocidental</td></tr>
<tr><td>30 a 50</td><td>&gt; 120</td><td>Algarve</td></tr>
<tr><td colspan="4">** valor diminui</td></tr></table><p>Madeira</p><p>Açores: Rajada, Temperatura Máxima</p>
<table>{ROWS}</table><!-- END CENTRAL & RIGHT CONTENT --><script>var s = 27;</script>"""


def fire(day="2026-12-29", run="2026-12-28", classes=(1, 2, 5)):
    codes = ("0101", "0102", "1824", "9999")
    return json.dumps({"dataPrev": day, "dataRun": run, "fileDate": f"{day} 09:35:02",
                       "local": {c: {"data": {"rcm": v}} for c, v in zip(codes, classes)}}).encode()


def chart(published, valid="2026-12-30T00:00Z", hours=24):
    line = [[40 + i / 1000, -20 + i / 10] for i in range(50)]
    return {"valid": valid, "published": published, "hours": hours,
            "lines": {"1": [{"line": line, "symbols": [[40.0123, -18.4567, 166]]}], "2": [], "3": []}}


class Folder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)

    def run_it(self, dataset, get=None, now=NOW, *more):
        return k.main([dataset, "--data", str(self.data), *more], now, get)


class Fronts(Folder):
    def put(self, *charts):
        (self.data / "fronts.json").write_text(json.dumps({"charts": charts}), "utf-8")

    def test_each_chart_is_kept_once(self):
        a, b = chart("2026-12-31T18:00Z"), chart("2027-01-01T06:00Z", hours=0)
        self.put(a)
        self.run_it("fronts")
        self.put(a, b)
        self.run_it("fronts")
        self.run_it("fronts")
        self.assertEqual([(p.name, len(p.read_text("utf-8").splitlines())) for p in sorted((self.data / "fronts").iterdir())],
                         [("2026-12.jsonl", 1), ("2027-01.jsonl", 1)])

    def test_new_forecast_for_the_same_time_is_another_chart(self):
        self.put(chart("2026-12-28T06:00Z", hours=48))
        self.run_it("fronts")
        self.put(chart("2026-12-29T06:00Z"))
        self.run_it("fronts")
        self.assertEqual(len((self.data / "fronts" / "2026-12.jsonl").read_text("utf-8").splitlines()), 2)

    def test_thin_keeps_corners(self):
        line = [[0, i / 10] for i in range(11)] + [[i / 10, 1] for i in range(1, 11)]
        self.assertEqual(k.thin(line), [[0, 0], [0, 1], [1, 1]])
        ring = [[0, 0], [1, 0], [1, 1], [0, 0]]
        self.assertEqual(k.thin(ring), ring)
        self.assertEqual(k.compact(chart("x"))["lines"]["1"], [{"line": [[40, -20], [40.05, -15.1]], "symbols": [[40.01, -18.46, 166]]}])

    def test_no_file_yet(self):
        self.assertEqual(self.run_it("fronts"), 0)


class Criteria(Folder):
    def versions(self):
        return sorted(p.name for p in (self.data / "criteria").glob("*"))

    def test_text_of_the_tables(self):
        text = k.criteria_text(PAGE)
        self.assertIn("Aviso | Limites | Limites | Notas\n"
                      "Agitação Marítima | 80 a 150 | > 350 ** | costa ocidental\n"
                      "Agitação Marítima | 30 a 50 | > 120 | Algarve\n"
                      "** valor diminui |  |  | \n", text)
        self.assertNotIn("Notícias", text)
        self.assertNotIn("var s", text)

    def test_new_version_only_when_the_criteria_change(self):
        self.run_it("criteria", lambda url: PAGE.encode())
        other_news = PAGE.replace("Notícias de hoje", "Outras").replace("s = 27", "s = 51")
        self.run_it("criteria", lambda url: other_news.encode(), NOW + 24 * HOUR)
        self.assertEqual(self.versions(), ["2026-12-29T1411Z.txt"])
        self.run_it("criteria", lambda url: PAGE.replace("80 a 150", "90 a 150").encode(), NOW + 48 * HOUR)
        self.assertEqual(self.versions(), ["2026-12-29T1411Z.txt", "2026-12-31T1411Z.txt"])
        self.assertIn("Retrieved: 2026-12-29T14:11:00Z", (self.data / "criteria" / self.versions()[0]).read_text("utf-8"))

    def test_incomplete_page_is_refused_and_logged(self):
        for page in ("<html>Manutenção</html>", PAGE.replace("Açores", ""), PAGE.replace(ROWS, "")):
            self.assertEqual(self.run_it("criteria", lambda url: page.encode()), 1)
        self.assertFalse((self.data / "criteria").exists())
        self.assertEqual({r["status"] for r in archive.read_csv(self.data / "runs" / "2026-12.csv")}, {"error"})


class Fire(Folder):
    def rows(self, name="2026.csv"):
        return archive.read_csv(self.data / "fire" / name)

    def test_one_row_per_day_and_a_row_for_a_revision(self):
        self.run_it("fire", lambda url: fire())
        self.run_it("fire", lambda url: fire(), NOW + 6 * HOUR)
        self.assertEqual((len(self.rows()), len(self.rows("tomorrow-2026.csv"))), (1, 1))
        self.assertEqual((self.rows()[0]["date"], self.rows()[0]["fetched_at"], self.rows()[0]["1824"]),
                         ("2026-12-29", "2026-12-29T14:11:00Z", "5"))
        self.run_it("fire", lambda url: fire(classes=(1, 3, 5)), NOW + 7 * HOUR, "--force")
        self.run_it("fire", lambda url: fire("2026-12-30", "2026-12-29"), NOW + 24 * HOUR)
        self.assertEqual([(r["date"], r["0102"]) for r in self.rows()],
                         [("2026-12-29", "2"), ("2026-12-29", "3"), ("2026-12-30", "2")])

    def test_municipalities_that_change(self):
        self.run_it("fire", lambda url: fire())
        self.run_it("fire", lambda url: fire("2026-12-30", classes=(1, 2)), NOW, "--force")
        self.assertEqual(self.rows()[1]["1824"], "")  # not published: blank
        for _ in range(2):
            self.run_it("fire", lambda url: fire("2026-12-31", classes=(1, 2, 3, 4)), NOW, "--force")
        self.assertEqual((len(self.rows()), len(self.rows("2026-2.csv"))), (2, 1))

    def test_not_due_and_unknown_class(self):
        self.assertEqual(self.run_it("fire", lambda url: fire(classes=(1, 2, 0))), 1)
        self.run_it("fire", lambda url: fire())  # an error does not count as a reading
        self.assertEqual(len(self.rows()), 1)
        self.run_it("fire", lambda url: self.fail("read too early"), NOW + 5 * HOUR)

    def test_log_does_not_change_what_is_due_for_the_warnings(self):
        self.run_it("fire", lambda url: fire())
        self.assertEqual(archive.due(self.data, NOW), ["warnings", "stations"])


if __name__ == "__main__":
    unittest.main()
