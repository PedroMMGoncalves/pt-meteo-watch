"""Offline tests of the episodes, the monthly report and the comparisons, on synthetic archives."""
import datetime as dt
import gzip
import json
import random
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import archive as a  # noqa: E402
import compare as c  # noqa: E402
import episodes as ep  # noqa: E402
import report as rp  # noqa: E402

AREAS = ROOT / "site" / "data" / "areas.json"
H = dt.timedelta(hours=1)
T = dt.datetime(2027, 1, 10)
SITES = {"PTO": (-8.4, 41.2), "LSB": (-9.2, 39.0), "AOR": (-25.4, 37.8)}


def w(level, start, end, area="PTO", kind="Precipitação", text="x"):
    return {"idAreaAviso": area, "awarenessTypeName": kind, "awarenessLevelID": level,
            "startTime": f"{start:%Y-%m-%dT%H:%M:%S}", "endTime": f"{end:%Y-%m-%dT%H:%M:%S}", "text": text}


class Archive(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.d = Path(tmp.name)

    def write(self, checks):
        """[(time, warnings)]; None instead of a list is a failed check. Snapshots only on change."""
        last = None
        for t, warnings in checks:
            now = t.replace(tzinfo=dt.timezone.utc)
            if warnings is None:
                a.log_run(self.d, now, "warnings", "error", message="x")
                continue
            if warnings != last:
                path = self.d / f"warnings/{t:%Y}/{t:%Y-%m}.jsonl"
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("a", encoding="utf-8") as f:
                    f.write(json.dumps({"fetched_at": a.iso(now), "source_last_modified": "", "warnings": warnings}, ensure_ascii=False) + "\n")
                last = warnings
            a.log_run(self.d, now, "warnings", "ok")

    def stations(self, first, days, value, sites=("PTO",)):
        """Closed days with one station in each area; value(area, hour from the first day)."""
        ids = {s: str(n + 1) for n, s in enumerate(sites)}
        a.write_atomic(self.d / "stations/stations.csv", a.to_csv(a.STATION_HEADER, [
            (i, f"Station {s}", *SITES[s], "2026-12-28", "2027-12-31") for s, i in ids.items()]))
        for n in range(days):
            day = first + dt.timedelta(days=n)
            rows = [(f"{day:%Y-%m-%d}T{h:02}:00", i, v[0], 80, v[2], 1, v[1], "", 0, "x")
                    for h in range(24) for s, i in ids.items() if (v := value(s, n * 24 + h)) is not None]
            a.write_atomic(self.d / f"stations/{day:%Y}/{day:%Y-%m-%d}.csv.gz", gzip.compress(a.to_csv(a.OBS_HEADER, rows), mtime=0))

    def update(self):
        return ep.update(self.d, AREAS)

    def table(self, month="2027-01", kind=""):
        return a.read_csv(self.d / "episodes" / kind / f"{month}.csv")

    def one(self, month="2027-01"):
        self.update()
        rows = self.table(month)
        self.assertEqual(len(rows), 1, [r["id"] for r in rows])
        return rows[0]


class Follow(Archive):
    def test_present_at_the_first_check_has_only_a_minimum_lead(self):
        self.write([(T, [w("yellow", T + 30 * H, T + 40 * H)])])
        r = self.one()
        self.assertEqual((r["lead_min_h"], r["lead_max_h"], r["not_seen_at"], r["outcome"]), ("30.0", "", "", "open"))
        self.assertEqual(r["id"], "PTO-precipitacao-20270111T0600")

    def test_raise_with_its_own_uncertainty(self):
        self.write([(T, []), (T + H, [w("yellow", T + 30 * H, T + 40 * H)]), (T + 2 * H, None),
                    (T + 6 * H, [w("yellow", T + 30 * H, T + 34 * H), w("orange", T + 34 * H, T + 44 * H)])])
        r = self.one()
        self.assertEqual((r["lead_min_h"], r["lead_max_h"]), ("29.0", "30.0"))
        # The failed check at 2 h saw nothing, so the raise is between 1 h and 6 h
        self.assertEqual((r["max_not_seen_at"], r["max_seen"]), ("2027-01-10T01:00:00Z", "2027-01-10T06:00:00Z"))
        self.assertEqual((r["max_lead_min_h"], r["max_lead_max_h"]), ("28.0", "33.0"))
        self.assertEqual((r["level_first"], r["level_max"], r["raised"], r["versions"]), ("yellow", "orange", "1", "2"))
        self.assertEqual([v["change"] for v in self.table(kind="versions")], ["new", "raised;period", "raised;period"])

    def test_small_shift_is_a_period_change_and_a_jump_is_another_episode(self):
        self.write([(T, []), (T + H, [w("yellow", T + 30 * H, T + 40 * H)]), (T + 2 * H, [w("yellow", T + 33 * H, T + 42 * H)])])
        r = self.one()
        self.assertEqual((r["period_changes"], r["start_first"][11:13], r["start_last"][11:13]), ("1", "06", "09"))
        self.write([(T + 3 * H, [w("yellow", T + 60 * H, T + 70 * H)])])
        self.update()
        self.assertEqual([r["outcome"] for r in self.table()], ["withdrawn", "open"])

    def test_withdrawn_before_and_after_the_start_and_published_again(self):
        x = [w("yellow", T + 5 * H, T + 15 * H)]
        self.write([(T, []), (T + H, x), (T + 2 * H, [])])
        r = self.one()
        self.assertEqual((r["outcome"], r["last_seen"][11:13], r["outcome_seen"][11:13], r["hours_yellow"]), ("withdrawn", "01", "02", "0.0"))
        self.write([(T + 3 * H, x), (T + 8 * H, x), (T + 9 * H, [])])
        r = self.one()
        self.assertEqual((r["outcome"], r["hours_yellow"], r["versions"]), ("withdrawn", "4.0", "2"))
        self.assertEqual([v["change"] for v in self.table(kind="versions")], ["new", "withdrawn", "again", "withdrawn"])

    def test_end_inside_a_gap_is_not_called_withdrawn(self):
        x = [w("yellow", T + 2 * H, T + 10 * H)]
        self.write([(T, x), (T + 6 * H, x), (T + 11 * H, [])])
        r = self.one()
        self.assertEqual((r["outcome"], r["last_seen"][11:13], r["outcome_seen"][11:13]), ("ended", "06", "11"))

    def test_rewritten_start_and_dropped_past_part_are_not_changes(self):
        self.write([(T, [w("yellow", T + H, T + 6 * H), w("orange", T + 6 * H, T + 12 * H)]),
                    (T + 3 * H, [w("yellow", T + 2 * H, T + 6 * H), w("orange", T + 6 * H, T + 12 * H)]),
                    (T + 7 * H, [w("orange", T + 6 * H, T + 12 * H)]), (T + 13 * H, [])])
        r = self.one()
        self.assertEqual((r["versions"], r["outcome"], r["start_last"][11:13]), ("1", "ended", "01"))
        self.assertEqual((r["hours_yellow"], r["hours_orange"]), ("5.0", "6.0"))

    def test_change_while_in_force_keeps_the_part_already_past(self):
        self.write([(T, [w("yellow", T + H, T + 12 * H)]), (T + 6 * H, [w("orange", T + 6 * H, T + 10 * H)]), (T + 11 * H, [])])
        r = self.one()
        self.assertEqual((r["hours_yellow"], r["hours_orange"], r["start_last"][11:13]), ("5.0", "4.0", "01"))

    def test_shortened_to_an_end_already_past(self):
        self.write([(T, [w("yellow", T + H, T + 20 * H)]), (T + 6 * H, [w("yellow", T + H, T + 5 * H)])])
        r = self.one()  # it held until the check that saw the change
        self.assertEqual((r["outcome"], r["end_last"][11:13], r["period_changes"]), ("ended", "06", "1"))

    def test_two_periods_that_become_one_and_one_that_becomes_two(self):
        two = [w("yellow", T + 10 * H, T + 14 * H), w("yellow", T + 20 * H, T + 24 * H)]
        one = [w("yellow", T + 10 * H, T + 24 * H)]
        self.write([(T, two), (T + H, one)])
        self.update()
        rows = self.table()
        self.assertEqual([(r["outcome"], r["merged_into"]) for r in rows], [("open", ""), ("merged", rows[0]["id"])])
        self.write([(T + 2 * H, two), (T + 25 * H, [])])
        self.update()
        self.assertEqual([r["outcome"] for r in self.table()], ["ended", "merged"])
        self.assertEqual(self.table()[0]["hours_yellow"], "8.0")

    def test_text_change_and_areas_and_types_are_separate(self):
        base = [w("yellow", T + 9 * H, T + 12 * H), w("yellow", T + 9 * H, T + 12 * H, "LSB"), w("yellow", T + 9 * H, T + 12 * H, kind="Vento")]
        self.write([(T, base), (T + H, [w("yellow", T + 9 * H, T + 12 * H, text="y"), *base[1:]])])
        self.update()
        self.assertEqual(sorted((r["area"], r["type"], r["text_changes"]) for r in self.table()),
                         [("LSB", "Precipitação", "0"), ("PTO", "Precipitação", "1"), ("PTO", "Vento", "0")])

    def test_year_change_and_same_bytes_when_repeated(self):
        t = dt.datetime(2026, 12, 31, 20)
        self.write([(t, [w("yellow", t + 2 * H, t + 10 * H)]), (t + 5 * H, [w("orange", t + 5 * H, t + 10 * H)]), (t + 11 * H, [])])
        r = self.one("2026-12")
        self.assertEqual((r["hours_yellow"], r["hours_orange"], r["end_last"]), ("3.0", "5.0", "2027-01-01T06:00:00Z"))
        before = {p: p.read_bytes() for p in (self.d / "episodes").rglob("*.*")}
        self.update()
        self.assertEqual(before, {p: p.read_bytes() for p in (self.d / "episodes").rglob("*.*")})

    def test_hours_agree_with_a_direct_reading_of_random_snapshots(self):
        for seed in range(60):
            with self.subTest(seed=seed), tempfile.TemporaryDirectory() as tmp:
                self.d, rnd = Path(tmp), random.Random(seed)
                t, checks = T, []
                for _ in range(40):
                    t += rnd.choice((0.5, 1, 1, 2, 5)) * H
                    warnings = checks[-1][1] if checks and rnd.random() < 0.5 else [
                        w(rnd.choice(("yellow", "orange", "red")), s := T + rnd.randrange(80) * H, s + rnd.randrange(1, 15) * H) for _ in range(rnd.randrange(4))]
                    checks.append((t, warnings))
                self.write(checks)
                direct = {1: 0.0, 2: 0.0, 3: 0.0}
                ends = [x[0] for x in checks[1:]] + [T + 200 * H]
                for n, ((lo, warnings), hi) in enumerate(zip(checks, ends)):
                    q = dt.timedelta(minutes=30)
                    now = T if n == 0 else lo  # a warning in the first check may have begun before it
                    while now < hi:
                        level = max((ep.LEVELS[x["awarenessLevelID"]] for x in warnings if ep.utc(x["startTime"]) <= now < ep.utc(x["endTime"])), default=0)
                        if level:
                            direct[level] += 0.5
                        now += q
                found = ep.follow(*ep.read_archive(self.d))
                got = {n: sum((b - a_) / H for e in found for a_, b, level in ep.in_force(e) if level == n) for n in direct}
                self.assertEqual(got, direct)
                self.assertEqual(len({e.id for e in found}), len(found))


class Stations(Archive):
    def test_hours_of_each_day_count_once_and_stop_at_the_last_check(self):
        rain = [w("yellow", T, T + 30 * H), w("orange", T + 6 * H, T + 9 * H, kind="Vento")]
        self.write([(T - 2 * H, [])] + [(T + k * H, rain) for k in range(-1, 27)])
        ep.update(self.d, AREAS)
        rows = {(r["date"], r["type"]): [float(r[k]) for k in ("yellow", "orange", "red", "unconfirmed")] for r in a.read_csv(self.d / "episodes" / "hours" / "2027-01.csv")}
        self.assertEqual(rows[("2027-01-10", "")], [21, 3, 0, 0])
        self.assertEqual(rows[("2027-01-10", "Precipitação")], [24, 0, 0, 0])
        self.assertEqual(rows[("2027-01-10", "Vento")], [0, 3, 0, 0])
        self.assertEqual(rows[("2027-01-11", "")], [2, 0, 0, 0])  # the last check was at 02:00

    def test_criteria_are_those_of_the_page(self):
        js = (ROOT / "site/js/measured.js").read_text("utf-8")
        self.assertIn(f"RAIN_1H = {list(ep.RAIN_1H)};", js)
        self.assertIn("RAIN_6H = { " + ", ".join(f"{k}: {list(v)}" for k, v in ep.RAIN_6H.items()) + " };", js)
        self.assertIn(f"MEAN_WIND_AZORES = {list(ep.WIND_AZORES)};", js)

    def test_maximum_while_in_force_with_hours_present(self):
        # 50 mm in the hour that ends at the start is not part of the warning
        self.write([(T - H, []), (T, [w("yellow", T + 6 * H, T + 16 * H)]), (T + 17 * H, [])])
        self.stations(T, 1, lambda s, h: None if h == 9 else (10, 50 if h == 6 else 12 if h == 14 else 1, 3))
        self.update()
        m = {r["metric"]: r for r in self.table(kind="measured")}
        self.assertEqual((m["rain_1h"]["value"], m["rain_1h"]["time"][11:13], m["rain_1h"]["level_reached"]), ("12.0", "14", "yellow"))
        self.assertEqual((m["rain_1h"]["hours_present"], m["rain_1h"]["hours_expected"], m["rain_1h"]["stations"]), ("9", "10", "1"))
        self.assertEqual((m["rain_6h"]["value"], m["rain_6h"]["time"][11:13]), ("17.0", "15"))  # hours 10 to 15
        self.assertEqual(m["wind_mean"]["level_reached"], "")  # no criterion for mean wind on the mainland

    def test_island_far_from_every_area_has_none(self):
        a.write_atomic(self.d / "stations/stations.csv", a.to_csv(a.STATION_HEADER, [
            ("1", "Selvagens", -15.87, 30.14, "x", "y"), ("2", "Cabo Carvoeiro", -9.41, 39.36, "x", "y"), ("3", "São Jorge", -28.1, 38.66, "x", "y")]))
        self.assertEqual({k: v["area"] for k, v in ep.station_areas(self.d, AREAS).items()}, {"2": "LRA", "3": "ACE"})


class Report(Archive):
    def month(self, first, days, start=None):
        """Hourly checks from the last day before the month, with one long warning."""
        b = first + dt.timedelta(days=days)
        x = [w("yellow", first - 10 * H, first + 20 * H), w("orange", b - 5 * H, b + 9 * H, "LSB")]
        t, checks = start or first - 12 * H, []
        while t < b + 49 * H:
            checks.append((t, [y for y in x if ep.utc(y["endTime"]) > t]))
            t += H
        return checks

    def run_report(self, what, now):
        return rp.main([what, "--data", str(self.d), "--areas", str(AREAS)], now=now.replace(tzinfo=dt.timezone.utc))

    def test_december_2026_is_refused(self):
        self.write(self.month(dt.datetime(2026, 12, 1), 31, start=dt.datetime(2026, 12, 28, 22, 54)))
        self.assertEqual(self.run_report("2026-12", dt.datetime(2027, 1, 5)), 1)
        self.assertEqual(self.run_report("due", dt.datetime(2027, 1, 5)), 0)
        self.assertFalse((self.d / "reports").exists())

    def test_january_is_made_once_after_its_last_day_is_closed(self):
        jan = dt.datetime(2027, 1, 1)
        self.write([(jan - 48 * H, [])] + [k for k in self.month(jan, 31) if not jan + 50 * H < k[0] < jan + 60 * H])
        self.assertEqual(self.run_report("due", jan + 31 * 24 * H + 2 * H), 0)
        self.assertFalse((self.d / "reports").exists())  # the last day is still open
        self.stations(jan, 31, lambda s, h: None if h < 24 else (h % 24, 1 if h < 48 else 0, 2))
        self.run_report("due", dt.datetime(2027, 2, 2, 1))
        r = json.loads((self.d / "reports/2027-01.json").read_text("utf-8"))
        self.assertEqual([(x["area"], x["hours_yellow"], x["hours_orange"], x["hours_unconfirmed"]) for x in r["warnings"]],
                         [("LSB", 0, 5.0, 0), ("PTO", 20.0, 0, 0)])
        k = r["archive"]
        self.assertEqual((k["hours"], k["longest_gap_h"], k["longest_gap_from"], k["hours_confirmed"]), (744, 10.0, "2027-01-03T02:00:00Z", 737.0))
        self.assertEqual((k["hours_without_data"], k["temp_pct"]), (24, 96.8))
        day = next(x for x in r["extremes"] if x["metric"] == "rain_day")
        self.assertEqual((day["value"], day["time"][:10], day["station"]), (24, "2027-01-02", "Station PTO"))
        made = (self.d / "reports/2027-01.json").read_bytes()
        self.run_report("due", dt.datetime(2027, 2, 2, 2))
        self.assertEqual(made, (self.d / "reports/2027-01.json").read_bytes())

    def test_month_of_the_clock_change_has_all_its_utc_hours_and_no_station_data_does_not_block(self):
        march = dt.datetime(2027, 3, 1)
        self.write([(dt.datetime(2026, 12, 28, 22), [])] + self.month(march, 31))
        self.run_report("2027-03", march + 31 * 24 * H + 5 * 24 * H)
        k = json.loads((self.d / "reports/2027-03.json").read_text("utf-8"))["archive"]
        self.assertEqual((k["hours"], k["hours_without_data"], k["stations"]), (743 + 1, 744, 0))


class Compare(Archive):
    def answer(self, url, offset=2.0):
        self.calls = getattr(self, "calls", 0) + 1
        q = dict(x.split("=") for x in url.split("?")[1].split("&"))
        day, n = q["start_date"], len(q["latitude"].split(","))
        times = [f"{day}T{h:02}:00" for h in range(24)]
        value = {"temperature_2m": 10 + offset, "wind_speed_10m": 7.2, "precipitation": 0.5}
        return [{"hourly": {"time": times, **{v: [value[v.split("_previous")[0]]] * 24 for v in q["hourly"].split(",")}}}] * n, ""

    def run_it(self, get=None):
        return c.main(["--data", str(self.d), "--areas", str(AREAS)], get=get or self.answer)

    def test_reached_without_warning_and_unknown_when_not_checked(self):
        self.write([(T + n * H, []) for n in range(12)] + [(T + 47 * H, [])])
        self.stations(T, 1, lambda s, h: (10, {5: 21, 20: 12}.get(h, 0), 2))
        self.run_it()
        rows = a.read_csv(self.d / "comparison/unwarned-2027.csv")
        self.assertEqual([(r["metric"], r["warning"], r["value"], r["level_reached"]) for r in rows],
                         [("rain_1h", "none", "21.0", "orange"), ("rain_1h", "unknown", "12.0", "yellow")])
        self.run_it()
        self.assertEqual(len(a.read_csv(self.d / "comparison/unwarned-2027.csv")), 2)

    def test_model_errors_start_after_30_days_and_rain_later(self):
        self.write([(T + n * H, []) for n in range(24 * 33)])
        self.stations(T, 31, lambda s, h: (10, 0, 1), sites=("PTO", "AOR"))
        for n in range(12):  # one day in each run
            self.assertEqual(self.run_it(), 0)
        m = json.loads((self.d / "comparison/summary.json").read_text("utf-8"))["model"]
        self.assertEqual((m["temp"]["days"], m["temp"]["results"]), (9, None))  # older than 10 days are not asked again
        path = self.d / "comparison/model-2027.csv"
        rows = a.read_csv(path)
        for n in range(1, 25):
            day = f"{T - dt.timedelta(days=n):%Y-%m-%d}"
            a.append_csv(path, c.ERRORS, [[{**r, "date": day}[k] for k in c.ERRORS] for r in rows[:27]])
        self.run_it()
        m = json.loads((self.d / "comparison/summary.json").read_text("utf-8"))["model"]
        self.assertEqual(m["temp"]["results"][0] | {"n": 0}, {"lead_days": 1, "n": 0, "mean_measured": 10, "bias": 2, "mae": 2, "rmse": 2})
        self.assertEqual((m["wind"]["results"][2]["bias"], m["rain"]["results"], m["rain"]["days_needed"]), (3.6, None, 182))

    def test_a_failed_source_is_tried_again(self):
        self.write([(T + n * H, []) for n in range(48)])
        self.stations(T, 1, lambda s, h: (10, 0, 1))

        def broken(url):
            raise a.SourceError("down")
        self.assertEqual(self.run_it(broken), 1)
        self.assertEqual(self.run_it(), 0)
        self.assertEqual(len(a.read_csv(self.d / "comparison/model-2027.csv")), 27)
        self.assertEqual(self.run_it(broken), 0)  # nothing left to ask

    def test_warnings_table_after_a_season(self):
        x = [w("yellow", T + 5 * H, T + 15 * H), w("orange", T + 5 * H, T + 15 * H, "LSB")]
        self.write([(T - H, []), (T, x), (T + 16 * H, [])])
        self.stations(T, 1, lambda s, h: (10, 11 if h == 9 and s == "PTO" else 0, 2), sites=("PTO", "LSB"))
        found = self.update()
        days = [{"hours_checked": "24", "hours_with_data": "24"}] * 182
        self.assertIsNone(c.warnings_summary(self.d, found, days[1:])["results"])
        r = c.warnings_summary(self.d, found, days)["results"]["precipitacao"]
        self.assertEqual((r["situations"], r["episodes"]["yellow"]["yellow"], r["episodes"]["orange"]["none"]), (1, 1, 1))

    def test_not_seen_needs_enough_hours(self):
        row = {"level_reached": "", "stations_with_data": "1", "hours_present": "7", "hours_expected": "10", "metric": "rain_1h"}
        self.assertEqual(c.verdict([row]), "insufficient")
        self.assertEqual(c.verdict([row | {"hours_present": "8"}]), "none")
        self.assertEqual(c.verdict([row | {"level_reached": "red"}]), "red")
        self.assertEqual(c.verdict([]), "insufficient")


if __name__ == "__main__":
    unittest.main()
