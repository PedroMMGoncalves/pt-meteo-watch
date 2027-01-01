"""Offline tests of scripts/snirh.py."""
import datetime as dt
import sys
import tempfile
import re
import shutil
import subprocess
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_history as b
import build_reservoirs as br
import reservoirs as rv
import snirh as s

TODAY = dt.date(2026, 12, 29)
BODY = b"DATA,x\n28/12/2026 00:00,5.0,\n28/12/2026 13:00,-1.5,\n29/12/2026 01:00,6,\n30/12/2026 01:00,9,\n"


def server(data, swap=False, missing=()):
    """A SNIRH made of {(uid, series, date): values}, which answers as the real one: no names of stations,
    and no column for the stations in `missing`."""
    names = {v: k for k, v in b.SERIES.items()}

    def answer(url, *_, **__):
        q = dict(x.split("=") for x in url.split("?")[1].split("&"))
        name, uids = names[q["pars"]], [u for u in q["sites"].split(",") if u not in missing]
        if swap and len(uids) > 1:
            uids = uids[1:] + uids[:1]
        a, z = (dt.datetime.strptime(q[k], "%d/%m/%Y").date() for k in ("tmin", "tmax"))
        lines = ["SNIRH", "", "DATA,", "," + "x,FLAG," * len(uids)]
        for n in range((z - a).days + 1):
            day = a + dt.timedelta(n)
            for h in range(24 if name.endswith("_h") else 1):
                got = [data.get((u, name, day.isoformat()), "").split()[h:h + 1] for u in uids]
                cells = [v[0] if v and v[0] != "-" else "" for v in got]
                if any(cells):
                    lines.append(f"{day:%d/%m/%Y} {h:02}:00," + "".join(f"{c},," for c in cells))
        return "\n".join(lines).encode()
    return answer


def sample(uids, days=10):
    out = {}
    for u in uids:
        for n in range(days):
            day = (TODAY - dt.timedelta(n)).isoformat()
            out[u, "rain", day] = f"{int(u) + n / 10}"
            out[u, "temp_h", day] = " ".join("-" if h == 3 else f"{-int(u) - h / 10}" for h in range(24))
    return out


class Snirh(unittest.TestCase):
    def setUp(self):
        for m in (mock.patch.object(s.time, "sleep"), mock.patch("builtins.print")):
            m.start()
            self.addCleanup(m.stop)

    def read(self, batch, data, stored, **how):
        client = s.Client()
        with mock.patch.object(s, "ask", side_effect=server(data, **how)):
            return s.read_batch(batch, TODAY, stored, client), client.count

    def test_recent_series_every_day_and_stopped_ones_once_a_week(self):
        state = {"1": {"rain": "2026-12-20", "temp_h": "2024-01-01", "other": "2026-12-20"}, "2": {"rain": "2027-05-01"}, "3": {"rain": "2026-08-01"}}
        plans = [s.due(state, TODAY + dt.timedelta(n)) for n in range(7)]
        self.assertTrue(all(sorted(u for b_ in live for u in b_[1]) == ["1", "2"] for live, _ in plans))
        self.assertEqual([x[1] for _, idle in plans for x in idle], [["3"]])
        self.assertEqual(sorted((TODAY - live[0][2]).days for live, _ in plans), [16] * 6 + [54])

    def test_few_requests_and_not_too_long(self):
        state = {str(n): dict.fromkeys(s.SERIES, "2026-12-28") for n in range(200)}
        live, _ = s.due(state, TODAY)
        self.assertLess(len(live), 55)
        for name, uids, start in live:
            self.assertLessEqual(len(uids), s.BATCH)
            self.assertLessEqual(len(uids) * ((TODAY - start).days + 1) * (24 if name.endswith("_h") else 1), s.CELLS)
        old = s.batches("temp_h", [(str(n), TODAY - dt.timedelta(390)) for n in range(20)], TODAY)
        self.assertGreater(len(old), 2)

    def test_one_table_gives_the_values_of_each_station(self):
        data = sample("123")
        for name in ("rain", "temp_h"):
            rows, count = self.read((name, ["1", "2", "3"], TODAY - dt.timedelta(9)), data, data)
            self.assertEqual((rows, count), ({k: v for k, v in data.items() if k[1] == name}, 1))

    def test_a_missing_or_moved_column_never_gives_values_to_another_station(self):
        data = sample("12345")
        right = {k: v for k, v in data.items() if k[1] == "rain"}
        job = ("rain", list("12345"), TODAY - dt.timedelta(9))
        rows, count = self.read(job, data, data, swap=True)
        self.assertEqual(rows, right)
        self.assertGreater(count, 1)
        rows, _ = self.read(job, data, {}, missing=("2",))
        self.assertEqual(rows, {k: v for k, v in right.items() if k[0] != "2"})

    def test_stations_without_values_need_one_request_even_without_columns(self):
        self.assertEqual(self.read(("rain", list("12345"), TODAY), {}, {}, missing=("2", "4")), ({}, 1))

    def test_zeros_and_corrections_are_not_a_moved_column(self):
        self.assertTrue(s.agrees({("1", "rain", "d"): "0"}, {("1", "rain", "d"): "0"}))
        stored = {("1", "rain", str(n)): str(n + 1) for n in range(20)}
        self.assertTrue(s.agrees(stored | {("1", "rain", "3"): "99"}, stored))
        self.assertFalse(s.agrees({k: "7.7" for k in stored}, stored))

    def whole_day(self, answer, state=None):
        listed = [{"uid": str(n), "hourly": True} for n in range(1, 6)]
        with tempfile.TemporaryDirectory() as t, mock.patch.object(s, "ROOT", Path(t)), mock.patch.object(s, "ask", side_effect=answer) as asked, \
                mock.patch.object(s, "read_lists", side_effect=ValueError("x")), mock.patch.object(s, "listed_stations", return_value=listed):
            (Path(t) / "data/snirh/lists").mkdir(parents=True)
            return *s.collect(state or {"1": {"rain": "2026-12-28"}, "2": {"rain": "2026-12-28"}}, TODAY, Path(t), s.Client()), asked.call_count

    def test_a_whole_day(self):
        data = sample("12")
        new, _, _, problem, count = self.whole_day(server(data))
        self.assertEqual(problem, "")
        self.assertEqual(new["2", "rain", "2026-12-29"], "2.0")
        self.assertLess(count, 10)

    def test_a_series_that_comes_back_is_read_from_its_last_value(self):
        data = sample("3", 60)
        state = {"1": {"rain": "2026-12-28"}, "3": {"rain": "2025-01-01"}}
        got = {}
        with mock.patch.object(s, "ask", side_effect=server(data)), mock.patch.object(s, "ROUND", 1):
            client = s.Client()
            back = {}
            s.read_all(s.quiet(state, [{"uid": "3", "hourly": False}], {"3"}, TODAY), TODAY, {}, client, back)
            s.found(back, state, TODAY, client, got)
        self.assertEqual(sum(k[1] == "rain" for k in got), 60)

    def test_stops_at_once_when_the_server_refuses(self):
        new, dams, _, problem, count = self.whole_day(urllib.error.HTTPError("x", 403, "Forbidden", {}, None), {str(n): dict.fromkeys(s.SERIES, "2026-12-28") for n in range(1, 200)})
        self.assertEqual((new, dams, count), ({}, {}, s.REFUSED))
        self.assertIn("refuses", problem)

    def test_never_more_than_the_most_requests_in_a_day(self):
        *_, count = self.whole_day(OSError("time out"), {str(n): dict.fromkeys(s.SERIES, "2026-12-28") for n in range(1, 900)})
        self.assertEqual(count, s.MOST)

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

    def test_quiet_series_are_asked_once_in_30_days_and_new_stations_at_once(self):
        state = {"1": {"rain": "2026-12-20", "tavg": "2020-05-01"}}
        listed = [{"uid": "1", "hourly": False}, {"uid": "2", "hourly": True}]
        got = [(u, n) for d in range(s.ROUND) for n, uids, _ in s.quiet(state, listed, {"1", "2"}, TODAY - dt.timedelta(d)) for u in uids]
        self.assertEqual(len(got), len(set(got)))
        self.assertEqual({j for j in got if j[0] == "1"}, {("1", "tavg"), ("1", "tmin"), ("1", "tmax")})
        self.assertEqual(sum(j[0] == "2" for j in got), len(b.SERIES))
        new = s.quiet(state, listed, {"1"}, TODAY)
        self.assertEqual(sum("2" in uids for _, uids, _ in new), len(b.SERIES))

    def test_lists_are_copied_only_when_a_station_changed(self):
        with tempfile.TemporaryDirectory() as t, mock.patch.object(s, "listed_stations", side_effect=lambda f: (f / "x").read_text().split()[1:]):
            old, fresh = Path(t) / "old", Path(t) / "fresh"
            fresh.mkdir()
            (fresh / "x").write_text("10:00 a b")
            s.new_lists(old, fresh)
            (fresh / "x").write_text("11:00 a b")
            s.new_lists(old, fresh)
            self.assertEqual((old / "x").read_text(), "10:00 a b")
            (fresh / "x").write_text("12:00 a b c")
            s.new_lists(old, fresh)
            self.assertEqual((old / "x").read_text(), "12:00 a b c")
            with mock.patch.object(s, "fetch_lists"), self.assertRaises(ValueError):
                s.read_lists(old, {"a", "b", "c", "d"})


class Reservoirs(unittest.TestCase):
    TABLE = "x\nDATA,a,,b,\n,,FLAG,,FLAG\n28/12/2026 23:00,5.5,,,\n29/12/2026 23:00,6,,70,\n30/12/2026 23:00,7,,80,\n"

    def test_columns_are_of_the_reservoirs_asked_for(self):
        self.assertEqual(rv.parse(self.TABLE, ["1", "2"], TODAY), {("1", "2026-12-28"): "5.5", ("1", "2026-12-29"): "6", ("2", "2026-12-29"): "70"})

    def test_refuses_a_table_with_a_column_missing(self):
        for text, uids in ((self.TABLE, ["1", "2", "3"]), ("error", ["1"]), ("DATA,", ["1"])):
            with self.assertRaises(ValueError):
                rv.parse(text, uids, TODAY)

    def test_latest_value_and_the_one_of_about_7_days_before(self):
        with tempfile.TemporaryDirectory() as t:
            folder = Path(t)
            rv.merge(folder, {("1", "2026-11-30"): "1", ("1", "2026-12-06"): "2", ("2", "2026-12-01"): "9"})
            rv.merge(folder, {("1", "2026-12-07"): "3"})
            self.assertEqual((folder / "latest.csv").read_text().split(), ["uid,date,volume,before_date,before", "1,2026-12-07,3,2026-11-30,1", "2,2026-12-01,9,,"])
            self.assertIn("1,2026-12-06,2", (folder / "2026-12.csv").read_text())

    def test_an_error_does_not_stop_the_other_values(self):
        with mock.patch.object(rv, "download", side_effect=ValueError("1 columns")), mock.patch("builtins.print"):
            self.assertEqual(s.volumes(TODAY, s.Client()), {})

    def test_impossible_values_do_not_make_the_maximum(self):
        days = {dt.date(y, m, d): 100.0 + m for y in range(1990, 2026) for m in range(1, 13) for d in (1, 2, 3)}
        days |= {dt.date(2000, 5, 2): 130.0, dt.date(2001, 5, 2): 90102050.0, dt.date(2002, 5, 2): 0.0}
        good = br.clean(days)
        self.assertEqual(max(good.values()), 112)
        self.assertEqual(len(good), len(days) - 3)
        self.assertEqual(br.usual(good)[0], [101, 101, 101])


class Program(unittest.TestCase):
    """The daily task runs a copy of the scripts, never the clone that follows GitHub."""

    def test_the_copy_has_every_script_it_needs(self):
        scripts = Path(__file__).resolve().parents[1] / "scripts"
        listed = re.search(r"foreach \(\$name_ in ([^)]*)\)", (scripts / "install_snirh.ps1").read_text("utf-8"))[1]
        with tempfile.TemporaryDirectory() as t:
            for name in re.findall(r"\w+", listed):
                shutil.copy(scripts / f"{name}.py", t)

            def run(*args):
                return subprocess.run([sys.executable, "-X", "utf8", str(Path(t) / "snirh.py"), *args], cwd=t, stdin=subprocess.DEVNULL,
                                      capture_output=True, text=True, encoding="utf-8", timeout=30)
            self.assertEqual(run("update").returncode, 2)
            self.assertIn("update CLONE", run().stdout)
            self.assertIn("another folder", run("update", t).stdout)  # not a clone

    def test_the_task_does_not_run_the_clone(self):
        text = (Path(__file__).resolve().parents[1] / "scripts/install_snirh.ps1").read_text("utf-8")
        self.assertIn('$script = Join-Path $program "snirh.py"', text)
        self.assertNotIn("sparse-checkout set scripts", text)


if __name__ == "__main__":
    unittest.main()
