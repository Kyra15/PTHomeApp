"""Clinician sign-up (the portal's "Create account" form).

  POST /admin/therapists
      {"email", "password", "first_name", "last_name",
       "office_code": "ABCD2345"   join an existing office (code from a colleague), OR
       "office_name": "…"}         create a new office (you get its join code), OR neither

Rules that matter (code review H1/H2):
  * The email must be confirmed before the account can do anything. Supabase emails the confirmation
    link; until it's clicked the API answers 403 email_not_confirmed. So nobody can register a real
    clinician's (or a patient's) address and use it.
  * The role is set here on the server; a client can never pick its own role.
  * You only join an existing office with its join code. Typing an office's name never joins it.
  * If any step fails, the half-made account is deleted so the email can be used again.
"""
import logging
import re
import secrets

import httpx
from flask import Blueprint, current_app, jsonify, request

from ..extensions import limiter, supabase_ext

bp = Blueprint("admin", __name__, url_prefix="/admin")
log = logging.getLogger(__name__)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MIN_PASSWORD = 8
GENERIC_FAIL = "We couldn't create your account. Please try again in a minute."
OFFICE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


class SignupError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message, self.status = message, status


def _new_office_code() -> str:
    return "".join(secrets.choice(OFFICE_CODE_ALPHABET) for _ in range(8))


def _clean_code(value) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", value or "").upper()


@bp.post("/therapists")
@limiter.limit("5 per hour; 20 per day")
def create_therapist():
    body = request.get_json(silent=True) or {}
    email = (body.get("email") or "").strip().lower()
    password = body.get("password") or ""
    first_name = (body.get("first_name") or "").strip()[:60]
    last_name = (body.get("last_name") or "").strip()[:60]
    office_code = _clean_code(body.get("office_code"))
    office_name = " ".join((body.get("office_name") or "").split())[:120]

    if not email or not password or not first_name or not last_name:
        return jsonify(error="Please fill in your name, email and password."), 400
    if not EMAIL_RE.match(email) or len(email) > 254:
        return jsonify(error="Enter a valid email address."), 400
    if len(password) < MIN_PASSWORD:
        return jsonify(error=f"Use a password with at least {MIN_PASSWORD} characters."), 400
    if office_code and office_name:
        return jsonify(error="Either join an office with its code or create a new one, not both."), 400

    client = supabase_ext.client(current_app)

    # Decide the office BEFORE creating anything, so a bad code never leaves an account behind.
    office_id = None
    if office_code:
        found = client.table("offices").select("id, name").eq("join_code", office_code).limit(1).execute().data
        if not found:
            return jsonify(error="That office code isn't right. Ask a colleague to copy it from the Patients page."), 400
        office_id = found[0]["id"]
    elif office_name:
        pattern = office_name.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        if client.table("offices").select("id").ilike("name", pattern).limit(1).execute().data:
            return jsonify(
                error=f"An office called “{office_name}” is already on Kinetic. Ask a colleague there for its "
                      "join code (it's on their Patients page), or leave the office blank."
            ), 409

    try:
        user_id = _signup(current_app.config, email, password, first_name, last_name)
    except SignupError as err:
        return jsonify(error=err.message), err.status

    office = None
    try:
        if office_name:
            office = client.table("offices").insert({"name": office_name, "join_code": _new_office_code()}).execute().data[0]
            office_id = office["id"]
        changes = {"role": "therapist", "office_id": office_id} if office_id else {"role": "therapist"}
        client.table("users").update(changes).eq("id", user_id).execute()
    except Exception:
        log.exception("therapist sign-up failed after the auth user was created; rolling back")
        _rollback(client, user_id, office)
        return jsonify(error=GENERIC_FAIL), 500

    return jsonify(
        id=user_id,
        email=email,
        confirmation_required=True,
        office={"name": office["name"], "join_code": office.get("join_code")} if office else None,
    ), 201


def _rollback(client, user_id: str, office: dict | None) -> None:
    try:
        client.auth.admin.delete_user(user_id)
    except Exception:
        log.exception("could not delete half-created user %s", user_id)
    if office:
        try:
            client.table("offices").delete().eq("id", office["id"]).execute()
        except Exception:
            log.exception("could not delete half-created office %s", office["id"])


def _signup(cfg, email: str, password: str, first_name: str, last_name: str) -> str:
    """Create an UNCONFIRMED Supabase user; Supabase emails the confirmation link. Returns the user id.

    Uses the public /auth/v1/signup endpoint (not the shared admin client) so Supabase sends its
    confirmation email and nothing about this user's session leaks into the service-role client."""
    try:
        resp = httpx.post(
            f"{cfg['SUPABASE_URL'].rstrip('/')}/auth/v1/signup",
            params={"redirect_to": f"{cfg['PORTAL_URL']}/sign-in?confirmed=1"},
            headers={"apikey": cfg["SUPABASE_SECRET_KEY"], "Content-Type": "application/json"},
            json={
                "email": email,
                "password": password,
                "data": {"first_name": first_name, "last_name": last_name, "full_name": f"{first_name} {last_name}"},
            },
            timeout=10.0,
        )
    except httpx.HTTPError as exc:
        log.warning("supabase signup unreachable: %s", type(exc).__name__)
        raise SignupError(GENERIC_FAIL, 502) from exc

    data = {}
    try:
        data = resp.json()
    except ValueError:
        pass
    if resp.status_code == 429:
        raise SignupError("Too many sign-ups right now. Please wait a few minutes and try again.", 429)
    if resp.status_code >= 400:
        msg = str(data.get("msg") or data.get("message") or data.get("error_description") or "")
        log.info("supabase signup refused (%s): %s", resp.status_code, msg)
        if "already" in msg.lower():
            raise SignupError("An account with that email already exists. Sign in instead.", 409)
        if "password" in msg.lower():
            raise SignupError(f"Use a stronger password (at least {MIN_PASSWORD} characters, not a common one).")
        raise SignupError(GENERIC_FAIL)

    user = data.get("user") if isinstance(data.get("user"), dict) else data
    if not user.get("id") or user.get("identities") == []:
        # Supabase hides "this email is taken" behind a fake success; an empty identities list gives it away.
        raise SignupError("An account with that email already exists. Sign in instead.", 409)
    if data.get("access_token") or user.get("email_confirmed_at"):
        # "Confirm email" is OFF in Supabase, so the address was never verified. Refuse rather than create
        # an unverified clinician; the fix is one switch in the Supabase dashboard.
        try:
            supabase_ext.client(current_app).auth.admin.delete_user(user["id"])
        except Exception:
            log.exception("could not delete auto-confirmed user")
        log.error("Supabase 'Confirm email' is disabled; clinician sign-up refused")
        raise SignupError(
            "Sign-up is paused: email confirmation is turned off for this Kinetic server. "
            "(Admin: Supabase → Authentication → Sign In / Providers → Email → turn on “Confirm email”.)",
            503,
        )
    return user["id"]
