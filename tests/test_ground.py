"""Tests of the rain and ground by municipality, and of the notices, without network."""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ground  # noqa: E402
import notices  # noqa: E402
from archive import SourceError, read_csv  # noqa: E402

NOW = dt.datetime(2026, 12, 30, 4, 40, tzinfo=dt.timezone.utc)


def weather(url, value=1.0, hole=None, n=99):
    places = url.split("latitude=")[1].split("&")[0].count(",") + 1
    start = dt.datetime.fromisoformat(url.split("start_hour=")[1][:16])
    rain = [None if i == hole else value for i in range(n)]
    return [{"hourly": {"time": [f"{start + dt.timedelta(hours=i):%Y-%m-%dT%H:%M}" for i in range(n)], "precipitation": rain}} for _ in range(places)], ""


class Ground(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        (self.data / "municipal").mkdir()
        (self.data / "burnt").mkdir()
        days = [f"2026-12-{d}" for d in range(20, 30)]
        lines = [f"{d},1010,10,12,{850 if d == '2026-12-21' else 5},,," for d in days]
        (self.data / "municipal" / "2026-12.csv").write_text("date,code,rain,rain_max,rate_max,tmin,tmean,tmax\n" + "\n".join(lines) + "\n", "utf-8")
        # A square of about 2 km near Marinha Grande, and one in Spain
        square = lambda y, x: [[[y, x], [y, x + .02], [y + .02, x + .02], [y + .02, x]]]
        (self.data / "burnt" / "latest.json").write_text(json.dumps({"since": "2025-12-29", "fires": [
            {"country": "PT", "ha": 400, "rings": square(39.76, -8.95)}, {"country": "ES", "ha": 900, "rings": square(41.5, -6.0)}]}), "utf-8")

    def run_with(self, get):
        code = ground.main(["--data", str(self.data)], NOW, get)
        path = self.data / "ground" / "latest.json"
        return code, json.loads(path.read_text("utf-8")) if path.exists() else None

    def test_facts_of_a_municipality(self):
        code, out = self.run_with(lambda url: weather(url))
        town = out["towns"]["1010"]
        self.assertEqual((code, len(out["towns"]), out["from"], out["fallen_to"]), (0, 278, "2026-12-30T03:00:00Z", "2026-12-29"))
        self.assertEqual((town["rain"][0], len(town["rain"]), town["d7"], town["n7"], town["n30"]), (3.0, 33, 70, 7, 10))
        self.assertEqual((town.get("x7"), town["x30"]), (None, 1))  # the broken gauge was 9 days ago
        self.assertEqual(sum(t.get("burnt", 0) for t in out["towns"].values()), 400)

    def test_an_hour_without_value_is_not_zero(self):
        self.assertIsNone(self.run_with(lambda url: weather(url, hole=4))[1]["towns"]["1010"]["rain"][1])

    def test_a_short_or_empty_answer_stores_nothing(self):
        for bad in (lambda url: weather(url, n=50), lambda url: weather(url, value=None), lambda url: ([], "")):
            self.assertEqual(self.run_with(bad), (1, None))

    def test_holes_of_a_perimeter_are_outside(self):
        rings = [[(0, 0), (4, 0), (4, 4), (0, 4)], [(1, 1), (3, 1), (3, 3), (1, 3)]]
        self.assertEqual([ground.inside(.5, .5, rings), ground.inside(2, 2, rings), ground.inside(5, 2, rings)], [True, False, False])


def item(path, day, title, quote='"'):
    return f"""<div class="box-avisos"><div onclick="window.location.href='/pt/avisos-a-populacao/{path}/'"><div class="Tipo">Ativo</div>
      <div class="fs-14">{day}</div><p class="card-title"></p><p class={quote}h3-style mt-0">{title}</p></div></div>"""


class Notices(unittest.TestCase):
    PAGE = item("aviso-23", "18.12.2026", "Aviso 23 | Agita&#xE7;&#xE3;o Mar&#xED;tima, Precipita&#xE7;&#xE3;o, Queda de Neve e ", "") + item("aviso-22", "20.11.2026", "Aviso 22 | Chuva persistente")

    FEED = """<rss><channel><title>SRPCBA</title><item><title>Comunicado Sismológico 47/2026</title>
        <link>https://www.prociv.azores.gov.pt/alertas/ver.php?id=3647</link><pubDate>Mon, 28 Dec 2026 19:39:00 +0000</pubDate></item></channel></rss>"""
    POSTS = json.dumps([{"date": "2026-12-28T18:24:53", "title": {"rendered": "Concurso externo"}, "link": "https://procivmadeira.pt/a/", "categories": [15]},
                        {"date": "2026-08-08T14:25:00", "title": {"rendered": "Tempo quente &#8211; Medidas preventivas"}, "link": "https://procivmadeira.pt/b/", "categories": [15]}])

    TOWNS = {"santacruz": ("Município de Santa Cruz — Avisos da Proteção Civil", "https://www.cm-santacruz.pt", ["Depressão BRUNA"]),
             "funchal": ("Funchal", "https://www.funchal.pt", ["Noite do Mercado", "Aviso de trânsito", "Câmara alerta para o mau tempo"]),
             "portosanto": ("Município", "https://cm-portosanto.pt", ["Oficina de Natal"])}

    def town(self, name):
        title, host, items = self.TOWNS[name]
        return f"<rss><channel><title>{title}</title>" + "".join(
            f"<item><title>{t}</title><link>{host}/{i}/</link><pubDate>Mon, 28 Dec 2026 10:00:00 +0000</pubDate></item>" for i, t in enumerate(items)) + "</channel></rss>"

    def answer(self, url):
        for name in self.TOWNS:
            if name in url:
                return self.town(name)
        return self.FEED if "azores" in url else self.POSTS if "madeira" in url else self.PAGE

    def test_list(self):
        first, second = notices.listed(self.PAGE)
        self.assertEqual(first, ("2026-12-18", "Aviso 23 | Agitação Marítima, Precipitação, Queda de Neve e…", "https://prociv.gov.pt/pt/avisos-a-populacao/aviso-23/"))
        self.assertEqual(second[1], "Aviso 22 | Chuva persistente")

    def test_a_refused_page_is_an_error(self):
        with self.assertRaises(SourceError):
            notices.listed("<title>Request Rejected</title>")

    def test_a_notice_is_stored_once_and_a_failure_keeps_the_last(self):
        with tempfile.TemporaryDirectory() as d:
            codes = [notices.main(["--data", d, "--force"], NOW, self.answer) for _ in range(2)]
            codes.append(notices.main(["--data", d, "--force"], NOW, lambda url: "refused"))
            self.assertEqual(codes, [0, 0, 1])
            self.assertEqual(len(read_csv(Path(d) / "notices" / "notices.csv")), 6)
            self.assertEqual(len(json.loads((Path(d) / "notices" / "latest.json").read_text("utf-8"))["notices"]), 2)
            self.assertEqual(json.loads((Path(d) / "notices" / "latest-a.json").read_text("utf-8"))["notices"][0]["title"], "Comunicado Sismológico 47/2026")
            self.assertEqual(notices.main(["--data", d], NOW + dt.timedelta(hours=1), self.fail), 0)  # none is due

    def test_one_source_that_fails_does_not_stop_the_others(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(notices.main(["--data", d, "--force"], NOW, lambda url: "refused" if url == notices.LIST else self.answer(url)), 1)
            self.assertEqual({p.name for p in (Path(d) / "notices").glob("*.json")}, {"latest-a.json", "latest-m.json", "latest-m-santacruz.json", "latest-m-funchal.json", "latest-m-portosanto.json"})

    def test_municipalities(self):
        self.assertEqual(notices.santa_cruz(self.town("santacruz")), [("2026-12-28", "Depressão BRUNA", "https://www.cm-santacruz.pt/0/")])
        self.assertEqual([n[1] for n in notices.funchal(self.town("funchal"))], ["Câmara alerta para o mau tempo"])
        self.assertEqual(notices.porto_santo(self.town("portosanto")), [])
        with self.assertRaises(SourceError):
            notices.santa_cruz(self.town("funchal"))

    def test_a_notice_of_a_municipality_stays_after_it_leaves_the_feed(self):
        with tempfile.TemporaryDirectory() as d:
            later = lambda url: self.town("funchal").replace("Câmara alerta para o mau tempo", "Exposição") if "funchal" in url else self.answer(url)
            for get in (self.answer, later):
                notices.main(["--data", d, "--force"], NOW, get)
            last = json.loads((Path(d) / "notices" / "latest-m-funchal.json").read_text("utf-8"))["notices"]
            self.assertEqual([n["title"] for n in last], ["Câmara alerta para o mau tempo"])

    def test_islands(self):
        self.assertEqual(notices.azores(self.FEED), [("2026-12-28", "Comunicado Sismológico 47/2026", "https://www.prociv.azores.gov.pt/alertas/ver.php?id=3647")])
        self.assertEqual(notices.azores("<title>SRPCBA</title></rss>"), [])
        self.assertEqual([n[1] for n in notices.madeira(self.POSTS)], ["Tempo quente – Medidas preventivas"])
        for read, page in ((notices.azores, "<html>"), (notices.madeira, "[]"), (notices.azores, self.FEED.replace("www.prociv", "example"))):
            with self.assertRaises(SourceError):
                read(page)


if __name__ == "__main__":
    unittest.main()
