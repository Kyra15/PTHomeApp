"""Exercise library, scheduled delivery and session logging (tasks 1.7, 2.1–2.4, 3.2).

Library (any signed-in patient or therapist):
  GET  /exercises                     ?body_area=Knee&q=bridge — the active library, A→Z
  GET  /exercises/body-areas          distinct body areas with counts (for filter chips)
  GET  /therapist/exercises           same as /exercises, under the CORS-enabled portal prefix

Patient (iPhone app):
  GET  /patient/today?date=YYYY-MM-DD the day's due exercises + dashboard numbers (F03/F04). `date` is
                                      the PHONE's local date; the server falls back to its own UTC date.
  GET  /patient/schedule?date=…       just the exercises due that day (task 2.2's contract)
  GET  /patient/progress?date=…&range=week|month|all
                                      read-only progress for the Progress screen (F08): adherence, average
                                      form score, range-of-motion trend per exercise (gaps stay gaps) and
                                      the session list (newest first, max 50). Default range: month. See
                                      app/progress.py and specs/001-patient-progress/contracts/.
  POST /patient/sessions              save a finished (or ended-early) session to exercise_logs.
                                      Send "client_session_id" (a UUID made on the phone) so a retry
                                      after a dropped connection never saves the session twice.
  POST /patient/manual/<plan_id>      check off (or un-check) a manual activity for a day
      {"local_date": "YYYY-MM-DD", "done": true|false}

A session's or check-off's local_date must be the phone's real today (server UTC date ±1 day): a
patient can't backfill missed days, which would rewrite the streak and what their clinician sees.
"""
import json
import uuid
from datetime import date, timedelta

from flask import Blueprint, g, jsonify, request

from .. import progress as prog
from .. import schedule as sch
from ..auth import display_name, require_role
from ..common import EXERCISE_COLUMNS, LOG_COLUMNS, exercise_public, is_library, is_manual, parse_date, parse_today

bp = Blueprint("program", __name__)

MAX_SESSION_SECONDS = 4 * 60 * 60
MAX_SUMMARY_BYTES = 16_000


# ---------- helpers ----------
def _is_unique_violation(exc: Exception) -> bool:
    text = f"{getattr(exc, 'code', '')} {getattr(exc, 'message', '')} {exc}"
    return "23505" in text or "duplicate key" in text


def _search_library(client, body_area: str | None, q: str | None) -> list[dict]:
    rows = client.table("exercises").select(EXERCISE_COLUMNS).eq("active", True).execute().data or []
    # Manual activities a clinician wrote for one patient are never part of the shared library.
    rows = [r for r in rows if not r.get("created_by") and not is_manual(r)]
    if body_area:
        rows = [r for r in rows if (r.get("body_area") or "").lower() == body_area.strip().lower()]
    if q:
        needle = q.strip().lower()
        rows = [
            r for r in rows
            if needle in " ".join(
                [r.get("name") or "", r.get("body_area") or "", r.get("description") or "", *(r.get("tags") or [])]
            ).lower()
        ]
    return sorted(rows, key=lambda r: (r.get("name") or "").lower())


def _load_program(client, patient_id: str, since: date):
    plans = client.table("plans").select("*").eq("patient_id", patient_id).execute().data or []
    logs = (
        client.table("exercise_logs")
        .select("id, plan_id, exercise_id, local_date, completed, completed_at, reps_completed, avg_rom_degrees")
        .eq("patient_id", patient_id)
        .gte("local_date", since.isoformat())
        .execute()
        .data
        or []
    )
    ex_ids = sorted({p["exercise_id"] for p in plans})
    exercises = {}
    if ex_ids:
        for e in client.table("exercises").select(EXERCISE_COLUMNS).in_("id", ex_ids).execute().data or []:
            exercises[e["id"]] = e
    th_ids = sorted({p["therapist_id"] for p in plans})
    therapists = {}
    if th_ids:
        for t in client.table("users").select("id, first_name, last_name, full_name").in_("id", th_ids).execute().data or []:
            therapists[t["id"]] = display_name(t)
    return plans, logs, exercises, therapists


def _item(plan: dict, exercises: dict, therapists: dict, done: set, attempted: set) -> dict:
    ex = exercises.get(plan["exercise_id"]) or {"id": plan["exercise_id"], "name": "Exercise"}
    return {
        "plan_id": plan["id"],
        "sets": plan["sets"],
        "reps": plan["reps"],
        "therapist_id": plan["therapist_id"],
        "therapist_name": therapists.get(plan["therapist_id"], "Your care team"),
        "done": plan["id"] in done,
        "attempted": plan["id"] in attempted,
        "exercise": exercise_public(ex),
    }


# ---------- library ----------
@bp.get("/exercises")
@bp.get("/therapist/exercises")
@require_role(("patient", "therapist"))
def list_exercises():
    rows = _search_library(g.client, request.args.get("body_area"), request.args.get("q"))
    return jsonify(exercises=[exercise_public(r) for r in rows], count=len(rows))


@bp.get("/exercises/body-areas")
@bp.get("/therapist/exercises/body-areas")
@require_role(("patient", "therapist"))
def list_body_areas():
    counts: dict[str, int] = {}
    for r in _search_library(g.client, None, None):
        counts[r["body_area"]] = counts.get(r["body_area"], 0) + 1
    return jsonify(body_areas=[{"name": k, "count": v} for k, v in sorted(counts.items())])


# ---------- scheduled delivery ----------
@bp.get("/patient/schedule")
@require_role("patient")
def patient_schedule():
    day = parse_date(request.args.get("date"))
    if day is None:
        return jsonify(error="date must be YYYY-MM-DD"), 400
    plans, logs, exercises, therapists = _load_program(g.client, g.profile["id"], day)
    day_logs = [lg for lg in logs if str(lg.get("local_date"))[:10] == day.isoformat()]
    done, attempted = sch.done_plan_ids(day_logs), sch.attempted_plan_ids(day_logs)
    items = [_item(p, exercises, therapists, done, attempted) for p in sch.due_plans(plans, day)]
    return jsonify(date=day.isoformat(), exercises=items)


@bp.get("/patient/today")
@require_role("patient")
def patient_today():
    day = parse_date(request.args.get("date"))
    if day is None:
        return jsonify(error="date must be YYYY-MM-DD"), 400
    since = day - timedelta(days=sch.STREAK_LOOKBACK_DAYS)
    plans, logs, exercises, therapists = _load_program(g.client, g.profile["id"], since)

    day_logs = [lg for lg in logs if str(lg.get("local_date"))[:10] == day.isoformat()]
    done, attempted = sch.done_plan_ids(day_logs), sch.attempted_plan_ids(day_logs)
    due = sch.due_plans(plans, day)
    items = [_item(p, exercises, therapists, done, attempted) for p in due]

    # "Up next": the next scheduled day after today, so a rest day still shows what's coming.
    up_next = None
    for ahead in range(1, 8):
        nxt = sch.due_plans(plans, day + timedelta(days=ahead))
        if nxt:
            up_next = {
                "date": (day + timedelta(days=ahead)).isoformat(),
                "exercises": [_item(p, exercises, therapists, set(), set()) for p in nxt],
            }
            break

    current_streak = sch.streak(plans, logs, day)
    minutes = sum((i["exercise"].get("est_minutes") or 5) for i in items if not i["done"])
    return jsonify(
        date=day.isoformat(),
        status=sch.today_status(plans, due, done, day),
        exercises=items,
        remaining_minutes=minutes,
        up_next=up_next,
        week=sch.week_strip(plans, logs, day),
        streak=current_streak,
        next_milestone=sch.next_milestone(current_streak),
        stats={
            "adherence_pct": sch.adherence_pct(plans, logs, day),
            "rom_change_deg": sch.rom_change(logs, day),
        },
    )


# ---------- progress (F08) ----------
@bp.get("/patient/progress")
@require_role("patient")
def patient_progress():
    """Only ever reads the signed-in patient's own rows, and never writes anything."""
    day = parse_date(request.args.get("date"))
    if day is None:
        return jsonify(error="date must be YYYY-MM-DD"), 400
    rng = request.args.get("range") or prog.DEFAULT_RANGE
    if rng not in prog.RANGES:
        return jsonify(error="range must be week, month or all"), 400

    uid = g.profile["id"]
    plans = g.client.table("plans").select("*").eq("patient_id", uid).execute().data or []
    since = day - timedelta(days=prog.MAX_HISTORY_DAYS - 1)
    logs = (
        g.client.table("exercise_logs").select(LOG_COLUMNS)
        .eq("patient_id", uid).gte("local_date", since.isoformat()).execute().data
        or []
    )
    has_history = bool(logs) or bool(
        g.client.table("exercise_logs").select("id").eq("patient_id", uid).limit(1).execute().data
    )
    ex_ids = sorted({p["exercise_id"] for p in plans} | {lg["exercise_id"] for lg in logs if lg.get("exercise_id")})
    exercises = {}
    if ex_ids:
        for e in g.client.table("exercises").select(EXERCISE_COLUMNS).in_("id", ex_ids).execute().data or []:
            exercises[e["id"]] = e
    return jsonify(has_history=has_history, **prog.summary(rng, day, plans, logs, exercises))


# ---------- session logging ----------
def _int(body, key, lo=0, hi=10_000):
    v = body.get(key)
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
        raise ValueError(key)
    return int(v)


def _num(body, key, lo=0, hi=1000):
    v = body.get(key)
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
        raise ValueError(key)
    return round(float(v), 2)


@bp.post("/patient/sessions")
@require_role("patient")
def save_session():
    body = request.get_json(silent=True) or {}
    uid = g.profile["id"]
    day, err = parse_today(body.get("local_date"))
    if err:
        return jsonify(error=err), 400

    client_session_id = body.get("client_session_id")
    if client_session_id is not None:
        try:
            client_session_id = str(uuid.UUID(str(client_session_id)))
        except ValueError:
            return jsonify(error="client_session_id must be a UUID"), 400
        already = _session_by_client_id(uid, client_session_id)
        if already:  # a retry of an upload that already worked
            return jsonify(session=already, duplicate=True), 200

    plan_id, exercise_id = body.get("plan_id"), None
    if plan_id:
        rows = g.client.table("plans").select("id, patient_id, exercise_id").eq("id", plan_id).limit(1).execute().data
        if not rows or rows[0]["patient_id"] != uid:
            return jsonify(error="That exercise isn't part of your program."), 404
        exercise_id = rows[0]["exercise_id"]
    elif body.get("exercise_slug"):
        rows = (g.client.table("exercises").select("id, sensor_mode, active, created_by")
                .eq("slug", body["exercise_slug"]).limit(1).execute().data)
        if not rows or not is_library(rows[0]):  # free practice is for library exercises only
            return jsonify(error="Unknown exercise."), 404
        exercise_id = rows[0]["id"]
    if not exercise_id:
        return jsonify(error="plan_id or exercise_slug is required"), 400

    summary = body.get("summary") if isinstance(body.get("summary"), dict) else {}
    if len(json.dumps(summary)) > MAX_SUMMARY_BYTES:
        return jsonify(error="summary is too large"), 400
    try:
        row = {
            "patient_id": uid,
            "plan_id": plan_id or None,
            "exercise_id": exercise_id,
            "local_date": day.isoformat(),
            "reps_completed": _int(body, "reps_completed"),
            "sets_completed": _int(body, "sets_completed", hi=100),
            "target_sets": _int(body, "target_sets", lo=1, hi=100),
            "target_reps": _int(body, "target_reps", lo=1, hi=1000),
            "duration_seconds": _int(body, "duration_seconds", hi=MAX_SESSION_SECONDS),
            "avg_rom_degrees": _num(body, "avg_rom_degrees", hi=360),
            "form_score": _num(body, "form_score", hi=100),
            "completed": bool(body.get("completed", True)),
            "summary": summary,
            "client_session_id": client_session_id,
        }
    except ValueError as bad:
        return jsonify(error=f"{bad} is out of range"), 400

    try:
        saved = g.client.table("exercise_logs").insert(row).execute().data[0]
    except Exception as exc:
        # Two copies of the same upload raced each other; the other one won, which is fine.
        if client_session_id and _is_unique_violation(exc):
            already = _session_by_client_id(uid, client_session_id)
            if already:
                return jsonify(session=already, duplicate=True), 200
        raise
    return jsonify(session={"id": saved["id"], "local_date": row["local_date"], "completed": row["completed"]}), 201


def _session_by_client_id(uid: str, client_session_id: str) -> dict | None:
    rows = (
        g.client.table("exercise_logs").select("id, local_date, completed")
        .eq("patient_id", uid).eq("client_session_id", client_session_id).limit(1).execute().data
    )
    if not rows:
        return None
    r = rows[0]
    return {"id": r["id"], "local_date": str(r["local_date"])[:10], "completed": r.get("completed", True)}


@bp.post("/patient/manual/<plan_id>")
@require_role("patient")
def check_manual(plan_id):
    """Tick (done=true) or untick (done=false) a manual activity for the phone's local day."""
    body = request.get_json(silent=True) or {}
    uid = g.profile["id"]
    day, err = parse_today(body.get("local_date"))
    if err:
        return jsonify(error=err), 400
    done = body.get("done", True)
    if not isinstance(done, bool):
        return jsonify(error="done must be true or false"), 400

    rows = g.client.table("plans").select("id, patient_id, exercise_id").eq("id", plan_id).limit(1).execute().data
    if not rows or rows[0]["patient_id"] != uid:
        return jsonify(error="That activity isn't part of your program."), 404
    plan = rows[0]
    ex = (g.client.table("exercises").select("id, sensor_mode").eq("id", plan["exercise_id"]).limit(1).execute().data or [None])[0]
    if not is_manual(ex):
        return jsonify(error="This exercise is tracked with motion sensors. Start it from Today's Program."), 400

    existing = (
        g.client.table("exercise_logs").select("id")
        .eq("patient_id", uid).eq("plan_id", plan_id).eq("local_date", day.isoformat())
        .execute().data
        or []
    )
    if done and not existing:
        try:
            g.client.table("exercise_logs").insert({
                "patient_id": uid,
                "plan_id": plan_id,
                "exercise_id": plan["exercise_id"],
                "local_date": day.isoformat(),
                "completed": True,
                "summary": {"manual": True},
            }).execute()
        except Exception as exc:
            # A second tap got there first (one check-off per plan per day is a unique index). Done is done.
            if not _is_unique_violation(exc):
                raise
    elif not done and existing:
        g.client.table("exercise_logs").delete().in_("id", [r["id"] for r in existing]).execute()
    return jsonify(plan_id=plan_id, local_date=day.isoformat(), done=done)
