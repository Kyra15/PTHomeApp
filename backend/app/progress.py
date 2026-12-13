"""A patient's progress over a period (feature F08, specs/001-patient-progress).

Pure functions over plain dicts, like schedule.py, so they can be tested without a database. The route that
uses them is GET /patient/progress in routes/program.py.

Rules (see specs/001-patient-progress/data-model.md):
  * Periods: week = the last 7 days, month = the last 30 days, all = from the earliest plan start or session
    date, never more than MAX_HISTORY_DAYS back. Days are the patient's own calendar days (`local_date`).
  * Adherence reuses schedule.adherence_pct with the period as its window, so the home screen's 30-day number
    and Progress → Month always agree.
  * The range-of-motion trend is one line per motion-tracked exercise, grouped into buckets counted back from
    today (1 day for week, 7 days otherwise, longer for long histories so there are never more than
    MAX_POINTS). A bucket with no measurements is None: a gap, never a made-up value.
"""
from __future__ import annotations

import math
from datetime import date, timedelta

from . import schedule as sch

RANGES = {"week": 7, "month": 30, "all": None}
DEFAULT_RANGE = "month"
MAX_HISTORY_DAYS = 365
MAX_POINTS = 12
MAX_SESSIONS = 50


def _day(value) -> date | None:
    if value is None or value == "":
        return None
    return value if isinstance(value, date) else date.fromisoformat(str(value)[:10])


def period_start(rng: str, today: date, plans: list[dict], logs: list[dict]) -> date:
    """First day of the period (inclusive). For "all": the earliest plan start or session, capped at
    MAX_HISTORY_DAYS and never after today (a brand-new patient's period is just today)."""
    if RANGES[rng]:
        return today - timedelta(days=RANGES[rng] - 1)
    oldest_allowed = today - timedelta(days=MAX_HISTORY_DAYS - 1)
    days = [d for d in (_day(p.get("start_date")) for p in plans) if d] + [
        d for d in (_day(lg.get("local_date")) for lg in logs) if d
    ]
    first = min(days, default=today)
    return min(max(first, oldest_allowed), today)


def bucket_days(rng: str, days: int) -> int:
    if rng == "week":
        return 1
    return max(7, math.ceil(days / MAX_POINTS))


def buckets(start: date, today: date, size: int) -> list[tuple[date, date]]:
    """(first, last) day pairs, oldest first. Counted back from today so the newest bucket is complete;
    the oldest one is cut off at `start`."""
    out = []
    end = today
    while end >= start:
        first = max(start, end - timedelta(days=size - 1))
        out.append((first, end))
        end = first - timedelta(days=1)
    return out[::-1]


def in_period(logs: list[dict], start: date, today: date) -> list[dict]:
    return [lg for lg in logs if (d := _day(lg.get("local_date"))) and start <= d <= today]


def _order_key(lg: dict) -> tuple[str, str, str]:
    return (str(lg.get("local_date") or "")[:10], str(lg.get("completed_at") or ""), str(lg.get("id") or ""))


def session_rows(logs: list[dict], exercises: dict, limit: int = MAX_SESSIONS) -> list[dict]:
    """The period's sessions, newest first, for the list on the Progress screen."""
    rows = []
    for lg in sorted(logs, key=_order_key, reverse=True)[:limit]:
        ex = exercises.get(lg.get("exercise_id")) or {}
        target = (lg.get("target_sets") or 0) * (lg.get("target_reps") or 0)
        rows.append({
            "id": lg.get("id"),
            "local_date": str(lg.get("local_date") or "")[:10],
            "completed_at": lg.get("completed_at"),
            "exercise_name": ex.get("name") or "Exercise",
            "duration_seconds": lg.get("duration_seconds"),
            "reps_completed": lg.get("reps_completed"),
            "target_reps_total": target or None,
            "completed": lg.get("completed", True) is not False,
            "manual": ex.get("sensor_mode") == "manual",
        })
    return rows


def rom_trends(logs: list[dict], exercises: dict, start: date, today: date, size: int) -> list[dict]:
    """One trend per exercise that has range-of-motion measurements in the period."""
    spans = buckets(start, today, size)
    by_ex: dict[str, list[dict]] = {}
    for lg in in_period(logs, start, today):
        if lg.get("avg_rom_degrees") is None:
            continue
        ex = exercises.get(lg.get("exercise_id")) or {}
        if ex.get("sensor_mode") == "manual":
            continue
        by_ex.setdefault(str(lg.get("exercise_id")), []).append(lg)

    trends = []
    for ex_id, rows in by_ex.items():
        rows.sort(key=_order_key)
        points = []
        for first, last in spans:
            vals = [float(r["avg_rom_degrees"]) for r in rows if first <= _day(r["local_date"]) <= last]
            points.append({
                "start": first.isoformat(),
                "end": last.isoformat(),
                "avg_rom_deg": round(sum(vals) / len(vals), 1) if vals else None,
            })
        change = float(rows[-1]["avg_rom_degrees"]) - float(rows[0]["avg_rom_degrees"]) if len(rows) >= 2 else None
        trends.append({
            "exercise_id": ex_id,
            "exercise_name": (exercises.get(ex_id) or {}).get("name") or "Exercise",
            "measured_sessions": len(rows),
            "change_deg": round(change, 1) if change is not None else None,
            "points": points,
        })
    return sorted(trends, key=lambda t: (-t["measured_sessions"], t["exercise_name"].lower()))


def form_score_avg(logs: list[dict]) -> int | None:
    scores = [float(lg["form_score"]) for lg in logs if lg.get("form_score") is not None]
    return round(sum(scores) / len(scores)) if scores else None


def summary(rng: str, today: date, plans: list[dict], logs: list[dict], exercises: dict) -> dict:
    """Everything the Progress screen shows for one period. `logs` must reach back to the period start."""
    start = period_start(rng, today, plans, logs)
    days = (today - start).days + 1
    period_logs = in_period(logs, start, today)
    return {
        "date": today.isoformat(),
        "range": rng,
        "from": start.isoformat(),
        "days": days,
        "adherence_pct": sch.adherence_pct(plans, logs, today, window=days),
        "form_score_avg": form_score_avg(period_logs),
        "rom_trends": rom_trends(period_logs, exercises, start, today, bucket_days(rng, days)),
        "sessions": session_rows(period_logs, exercises),
        "sessions_total": len(period_logs),
    }
