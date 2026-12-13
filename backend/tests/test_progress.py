"""GET /patient/progress and app/progress.py (F08, specs/001-patient-progress)."""
import copy
from datetime import date, timedelta

import pytest

from app import create_app
from app import progress as prog
from app.config import Config
from tests.fakes import FakeSupabase

FROZEN_TODAY = "2026-11-30"  # a Monday
TODAY = date.fromisoformat(FROZEN_TODAY)
EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]


def ago(n: int) -> str:
    return (TODAY - timedelta(days=n)).isoformat()


def log(ex="ex-sf", day=0, *, plan="pl-a", patient="p1", rom=None, form=None, completed=True, at="13:00", **extra):
    return {
        "id": f"log-{patient}-{ex}-{day}-{at}", "patient_id": patient, "plan_id": plan, "exercise_id": ex,
        "local_date": ago(day), "completed_at": f"{ago(day)}T{at}:00+00:00", "completed": completed,
        "avg_rom_degrees": rom, "form_score": form, "reps_completed": 30, "target_sets": 3, "target_reps": 10,
        "sets_completed": 3, "duration_seconds": 600, **extra,
    }


EXERCISES = {
    "ex-sf": {"id": "ex-sf", "name": "Shoulder Flexion", "sensor_mode": "tilt"},
    "ex-nr": {"id": "ex-nr", "name": "Neck Rotation", "sensor_mode": "rotation"},
    "ex-walk": {"id": "ex-walk", "name": "Evening walk", "sensor_mode": "manual"},
}


# ---------- pure functions ----------
def test_period_starts():
    assert prog.period_start("week", TODAY, [], []) == date(2026, 11, 24)
    assert prog.period_start("month", TODAY, [], []) == date(2026, 11, 1)
    # all: earliest plan start or session, whichever is first
    assert prog.period_start("all", TODAY, [{"start_date": "2026-09-21"}], [{"local_date": "2026-10-01"}]) == date(2026, 9, 21)
    assert prog.period_start("all", TODAY, [{"start_date": "2026-11-01"}], [{"local_date": "2026-10-15"}]) == date(2026, 10, 15)
    # capped at 12 months, never after today, today for a brand-new patient
    assert prog.period_start("all", TODAY, [{"start_date": "2024-01-01"}], []) == TODAY - timedelta(days=364)
    assert prog.period_start("all", TODAY, [{"start_date": "2026-12-05"}], []) == TODAY
    assert prog.period_start("all", TODAY, [], []) == TODAY


def test_buckets_count_back_from_today_and_clip_the_oldest():
    week = prog.buckets(date(2026, 11, 24), TODAY, prog.bucket_days("week", 7))
    assert len(week) == 7 and all(a == b for a, b in week) and week[-1] == (TODAY, TODAY)

    month = prog.buckets(date(2026, 11, 1), TODAY, prog.bucket_days("month", 30))
    assert month == [
        (date(2026, 11, 1), date(2026, 11, 2)), (date(2026, 11, 3), date(2026, 11, 9)),
        (date(2026, 11, 10), date(2026, 11, 16)), (date(2026, 11, 17), date(2026, 11, 23)),
        (date(2026, 11, 24), date(2026, 11, 30)),
    ]
    assert prog.bucket_days("all", 60) == 7 and prog.bucket_days("all", 84) == 7
    long = prog.buckets(TODAY - timedelta(days=299), TODAY, prog.bucket_days("all", 300))
    assert prog.bucket_days("all", 300) == 25 and len(long) == 12
    assert len(prog.buckets(TODAY - timedelta(days=364), TODAY, prog.bucket_days("all", 365))) <= prog.MAX_POINTS
    assert prog.buckets(TODAY, TODAY, 7) == [(TODAY, TODAY)]


def test_rom_trend_rises_and_reports_the_change():
    logs = [log(day=27, rom=95), log(day=20, rom=100), log(day=13, rom=104), log(day=1, rom=110)]
    [t] = prog.rom_trends(logs, EXERCISES, date(2026, 11, 1), TODAY, 7)
    assert t["exercise_name"] == "Shoulder Flexion" and t["measured_sessions"] == 4
    assert t["change_deg"] == 15.0
    assert [p["avg_rom_deg"] for p in t["points"]] == [None, 95.0, 100.0, 104.0, 110.0]


def test_a_break_is_a_gap_not_a_line():
    logs = [log(day=28, rom=90), log(day=1, rom=99)]  # two weeks off in the middle
    [t] = prog.rom_trends(logs, EXERCISES, date(2026, 11, 1), TODAY, 7)
    assert [p["avg_rom_deg"] for p in t["points"]] == [90.0, None, None, None, 99.0]


def test_rom_trend_edge_cases():
    # one measurement: a point but no change; same-day sessions are averaged; order uses time of day
    [t] = prog.rom_trends([log(day=2, rom=80)], EXERCISES, date(2026, 11, 24), TODAY, 1)
    assert t["change_deg"] is None and t["points"][4]["avg_rom_deg"] == 80.0
    same_day = [log(day=0, rom=100, at="18:00"), log(day=0, rom=90, at="08:00")]
    [t] = prog.rom_trends(same_day, EXERCISES, date(2026, 11, 24), TODAY, 1)
    assert t["change_deg"] == 10.0 and t["points"][-1]["avg_rom_deg"] == 95.0
    # manual activities and unmeasured sessions never make a trend
    assert prog.rom_trends([log("ex-walk", rom=None), log(rom=None)], EXERCISES, TODAY, TODAY, 1) == []
    # most-measured exercise first
    logs = [log("ex-nr", day=1, rom=40), log(day=2, rom=90), log(day=3, rom=88), log(day=4, rom=85)]
    assert [t["exercise_name"] for t in prog.rom_trends(logs, EXERCISES, date(2026, 11, 1), TODAY, 7)] == [
        "Shoulder Flexion", "Neck Rotation"]


def test_form_score_average():
    assert prog.form_score_avg([log(form=70), log(day=1, form=90), log("ex-walk", day=2)]) == 80
    assert prog.form_score_avg([log("ex-walk")]) is None


def test_session_rows_newest_first_with_flags():
    rows = prog.session_rows(
        [log(day=3), log(day=0, at="08:00", completed=False), log("ex-walk", day=0, at="09:00", plan="pl-w",
                                                                    target_sets=None, target_reps=None)],
        EXERCISES,
    )
    assert [r["local_date"] for r in rows] == [ago(0), ago(0), ago(3)]
    walk, ended, done = rows
    assert walk["manual"] and walk["target_reps_total"] is None and walk["exercise_name"] == "Evening walk"
    assert ended["completed"] is False and done["completed"] is True and done["target_reps_total"] == 30
    assert prog.session_rows([log(day=0, exercise_id="gone")], {})[0]["exercise_name"] == "Exercise"


# ---------- the route ----------
class Cfg(Config):
    SUPABASE_URL = "https://example.supabase.co"
    SUPABASE_SECRET_KEY = "sb_secret_fake"


@pytest.fixture
def env(monkeypatch):
    db = FakeSupabase()
    monkeypatch.setattr("app.auth.supabase_ext.client", lambda _app: db)
    db.tables["exercises"] = [dict(e) for e in EXERCISES.values()]
    t1 = db.add_user("t1", "therapist", "dr@clinic.com", first="Grace")
    db.add_user("t2", "therapist", "dr2@clinic.com", first="Ada")
    p1 = db.add_user("p1", "patient", "pat@example.com", first="Alex")
    p2 = db.add_user("p2", "patient", "other@example.com")
    db.tables["plans"] = [
        # pl-a every day; pl-b (another clinician) Tue/Wed/Thu → 10 exercises scheduled in the last 7 days
        {"id": "pl-a", "patient_id": "p1", "therapist_id": "t1", "exercise_id": "ex-sf", "days_of_week": EVERY_DAY,
         "start_date": "2026-11-24", "end_date": None, "status": "active", "sort_order": 0, "sets": 3, "reps": 10},
        {"id": "pl-b", "patient_id": "p1", "therapist_id": "t2", "exercise_id": "ex-nr", "days_of_week": [2, 3, 4],
         "start_date": "2026-11-24", "end_date": None, "status": "active", "sort_order": 1, "sets": 2, "reps": 10},
        {"id": "pl-x", "patient_id": "p2", "therapist_id": "t1", "exercise_id": "ex-sf", "days_of_week": EVERY_DAY,
         "start_date": "2026-11-01", "end_date": None, "status": "active", "sort_order": 0, "sets": 3, "reps": 10},
    ]
    db.tables["exercise_logs"] = []
    client = create_app(Cfg).test_client()
    return type("Env", (), dict(db=db, client=client, t1=t1, p1=p1, p2=p2))


def get(env, query="", headers=None):
    return env.client.get(f"/patient/progress?date={FROZEN_TODAY}{query}", headers=env.p1 if headers is None else headers)


def test_requires_a_signed_in_patient(env):
    assert env.client.get("/patient/progress").status_code == 401
    assert get(env, headers=env.t1).status_code == 403
    assert get(env, "&range=year").get_json() == {"error": "range must be week, month or all"}
    assert env.client.get("/patient/progress?date=30/11/2026", headers=env.p1).status_code == 400


def test_new_patient_gets_an_empty_state_not_zeros(env):
    for p in env.db.tables["plans"]:
        p["start_date"] = FROZEN_TODAY  # program assigned this morning
    body = get(env).get_json()
    assert body["has_history"] is False and body["range"] == "month" and body["from"] == "2026-11-01"
    assert body["sessions"] == [] and body["rom_trends"] == [] and body["form_score_avg"] is None
    # nothing done yet, and today isn't over, so adherence is "no data" rather than 0%
    assert body["adherence_pct"] is None


def test_week_adherence_counts_both_clinicians_and_ignores_other_patients(env):
    logs = [log(day=d, rom=90 + d) for d in range(7)] + [log("ex-nr", day=4, plan="pl-b", rom=40)]  # 8 of 10
    logs += [log(day=d, patient="p2", rom=10, form=5, plan="pl-x") for d in range(10)]  # someone else's
    env.db.tables["exercise_logs"] = logs
    body = get(env, "&range=week").get_json()
    assert body["adherence_pct"] == 80 and body["days"] == 7 and body["from"] == "2026-11-24"
    assert body["sessions_total"] == 8 and {s["exercise_name"] for s in body["sessions"]} == {"Shoulder Flexion", "Neck Rotation"}
    assert all(s["id"].startswith("log-p1") for s in body["sessions"])
    assert body["form_score_avg"] is None  # p2's form scores never leak in
    assert len(body["rom_trends"][0]["points"]) == 7


def test_unfinished_today_does_not_lower_adherence(env):
    env.db.tables["exercise_logs"] = [log(day=d) for d in range(1, 7)] + [log("ex-nr", day=d, plan="pl-b") for d in (4, 5, 6)]
    assert get(env, "&range=week").get_json()["adherence_pct"] == 100  # today's pl-a not done yet: not counted


def test_periods_change_what_is_included(env):
    env.db.tables["exercise_logs"] = [log(day=3, form=70, rom=100), log(day=45, form=90, rom=90, plan=None)]
    month = get(env, "&range=month").get_json()
    every = get(env, "&range=all").get_json()
    assert month["sessions_total"] == 1 and month["form_score_avg"] == 70
    assert every["sessions_total"] == 2 and every["form_score_avg"] == 80
    assert every["from"] == ago(45) and every["rom_trends"][0]["change_deg"] == 10.0


def test_session_list_is_capped_and_newest_first(env):
    env.db.tables["exercise_logs"] = [log(day=d % 30, at=f"{8 + d // 30:02d}:00") for d in range(60)]
    body = get(env).get_json()
    assert body["sessions_total"] == 60 and len(body["sessions"]) == prog.MAX_SESSIONS
    dates = [s["local_date"] for s in body["sessions"]]
    assert dates == sorted(dates, reverse=True)


def test_old_history_still_counts_as_history(env):
    env.db.tables["exercise_logs"] = [log(day=400)]
    body = get(env, "&range=all").get_json()
    assert body["has_history"] is True and body["sessions"] == []


def test_viewing_progress_changes_nothing(env):
    env.db.tables["exercise_logs"] = [log(day=1, rom=90, form=80)]
    before = copy.deepcopy(env.db.tables)
    for rng in ("week", "month", "all"):
        assert get(env, f"&range={rng}").status_code == 200
    assert env.db.tables == before and env.db.rpc_calls == []


def test_month_adherence_matches_the_home_screen(env):
    env.db.tables["exercise_logs"] = [log(day=d) for d in (1, 2, 4, 6)] + [log("ex-nr", day=5, plan="pl-b")]
    today = env.client.get(f"/patient/today?date={FROZEN_TODAY}", headers=env.p1).get_json()
    assert get(env).get_json()["adherence_pct"] == today["stats"]["adherence_pct"] == 56  # 5 of 9 (today not over)
