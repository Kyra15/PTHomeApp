"""Bearer-token auth for the therapist portal and the patient app.

Both clients sign in with Supabase and send `Authorization: Bearer <access token>`. The backend asks
Supabase who the token belongs to (cached briefly, see AUTH_CACHE_SECONDS), then loads the matching
public.users row to check the role. The profile is read fresh every time, so deactivating an account
or changing a role takes effect immediately.
"""
import hashlib
import time
from functools import wraps

from flask import current_app, g, jsonify, request

from .extensions import supabase_ext

PROFILE_COLUMNS = "id, role, active, office_id, first_name, last_name, full_name, email"
STAFF_ROLES = ("therapist",)
_CACHE_MAX = 2000


def _bearer_token():
    header = request.headers.get("Authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip() or None
    return None


def display_name(profile: dict) -> str:
    name = " ".join(p for p in (profile.get("first_name"), profile.get("last_name")) if p)
    return name or profile.get("full_name") or "Your care team"


def email_confirmed(auth_user) -> bool:
    """True once the person clicked the confirmation link Supabase emailed them."""
    return bool(getattr(auth_user, "email_confirmed_at", None) or getattr(auth_user, "confirmed_at", None))


def _auth_user(client, token: str):
    """Who owns this token? Remembered for AUTH_CACHE_SECONDS to save a network round-trip per request."""
    ttl = current_app.config.get("AUTH_CACHE_SECONDS", 0)
    cache = current_app.extensions.setdefault("auth_cache", {})
    key = hashlib.sha256(token.encode()).hexdigest()
    now = time.monotonic()
    hit = cache.get(key)
    if ttl and hit and hit[1] > now:
        return hit[0]
    user = client.auth.get_user(token).user
    if ttl and user is not None:
        if len(cache) >= _CACHE_MAX:
            for k in [k for k, (_, exp) in cache.items() if exp <= now] or list(cache)[: _CACHE_MAX // 2]:
                cache.pop(k, None)
        cache[key] = (user, now + ttl)
    return user


def require_role(role: str | tuple[str, ...]):
    """Decorator: 401 without a valid token, 403 if the account isn't an active `role` (or one of the
    roles, when given a tuple), or is a staff account whose email isn't confirmed yet.

    On success sets g.client (service-role Supabase client), g.auth_user and g.profile.
    """

    allowed = (role,) if isinstance(role, str) else tuple(role)

    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            token = _bearer_token()
            if not token:
                return jsonify(error="unauthorized"), 401
            client = supabase_ext.client(current_app)
            try:
                auth_user = _auth_user(client, token)
            except Exception:
                return jsonify(error="unauthorized"), 401
            if auth_user is None:
                return jsonify(error="unauthorized"), 401
            rows = (
                client.table("users").select(PROFILE_COLUMNS).eq("id", auth_user.id).limit(1).execute().data
            )
            if not rows or rows[0].get("role") not in allowed or rows[0].get("active") is False:
                return jsonify(error="forbidden"), 403
            if rows[0]["role"] in STAFF_ROLES and not email_confirmed(auth_user):
                return jsonify(
                    error="Please confirm your email first: click the link we sent you, then sign in again.",
                    code="email_not_confirmed",
                ), 403
            g.client, g.auth_user, g.profile = client, auth_user, rows[0]
            return fn(*args, **kwargs)

        return wrapper

    return decorator
