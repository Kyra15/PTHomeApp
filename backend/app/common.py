"""Helpers shared by more than one blueprint (dates, exercise and session rows)."""
from datetime import date, datetime, timezone

EXERCISE_COLUMNS = (
    "id, slug, name, body_area, description, instructions, positioning_tip, sensor_mode, diagram, "
    "default_sets, default_reps, target_angle_deg, return_angle_deg, target_rotation_deg, est_minutes, "
    "difficulty, equipment, tags, accent_color, active, created_by"
)
# One session row of public.exercise_logs, as the patient and clinician views read it.
LOG_COLUMNS = (
    "id, plan_id, exercise_id, local_date, completed, completed_at, reps_completed, sets_completed, "
    "target_sets, target_reps, avg_rom_degrees, form_score, duration_seconds"
)
MANUAL = "manual"  # sensor_mode of a clinician-written activity the patient just checks off

# Every time zone on Earth is within UTC-12 … UTC+14, so a real "today" on any phone or browser is the
# server's UTC date, the day before, or the day after.
TODAY_SLACK_DAYS = 1


def utc_today() -> date:
    return datetime.now(timezone.utc).date()


def parse_date(raw) -> date | None:
    """YYYY-MM-DD → date. Missing → the server's UTC date. Malformed → None (caller returns 400)."""
    if raw is None or raw == "":
        return utc_today()
    try:
        return date.fromisoformat(str(raw))
    except ValueError:
        return None


def parse_today(raw) -> tuple[date | None, str | None]:
    """A date the client claims is ITS today (session logs, check-offs, program start).

    Only the server's UTC date ±1 day is accepted, so nobody can backfill or pre-fill days and
    rewrite streaks, adherence or the roster's Missed flag. Returns (date, error)."""
    day = parse_date(raw)
    if day is None:
        return None, "Dates must look like YYYY-MM-DD."
    if abs((day - utc_today()).days) > TODAY_SLACK_DAYS:
        return None, "That date isn't today. Check the date and time on your device, then try again."
    return day, None


def exercise_public(ex: dict) -> dict:
    return {k: ex.get(k) for k in [c.strip() for c in EXERCISE_COLUMNS.split(",")] if k not in ("active", "created_by")}


def is_manual(ex: dict | None) -> bool:
    return bool(ex) and ex.get("sensor_mode") == MANUAL


def is_library(ex: dict | None) -> bool:
    """A shared library exercise (not someone's private manual activity)."""
    return bool(ex) and ex.get("active") is not False and not ex.get("created_by") and not is_manual(ex)
