import hashlib

from flask import request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from supabase import Client, create_client


class SupabaseExtension:
    """Lazily creates one Supabase client per app so tests can swap it out."""

    def __init__(self):
        self._client = None

    def init_app(self, app):
        app.extensions["supabase"] = self

    def configured(self, app) -> bool:
        return bool(app.config["SUPABASE_URL"] and app.config["SUPABASE_SECRET_KEY"])

    def client(self, app) -> Client:
        if self._client is None:
            self._client = create_client(
                app.config["SUPABASE_URL"], app.config["SUPABASE_SECRET_KEY"]
            )
        return self._client

    def check(self, app):
        """Return (ok, detail, schema_version). Runs trivial queries against the database."""
        if not self.configured(app):
            return False, "not_configured", None
        try:
            client = self.client(app)
            client.table("exercises").select("id").limit(1).execute()
        except Exception as exc:  # network, auth, or missing-table errors
            return False, f"error: {type(exc).__name__}", None
        try:
            rows = client.table("schema_migrations").select("version").order("version", desc=True).limit(1).execute().data
            version = rows[0]["version"] if rows else 0
        except Exception:  # table doesn't exist yet = migrations before 0009
            version = 0
        return True, "connected", version


def rate_limit_key() -> str:
    """Per signed-in account when there's a token (so one clinic behind one IP isn't lumped together),
    otherwise per client IP. The token is hashed so it never sits in memory in the clear."""
    header = request.headers.get("Authorization", "")
    if header.lower().startswith("bearer ") and len(header) > 7:
        return "tok:" + hashlib.sha256(header[7:].encode()).hexdigest()[:32]
    return "ip:" + (get_remote_address() or "unknown")


supabase_ext = SupabaseExtension()
# In-memory counters: fine for Render's single gunicorn worker. With more workers or instances, point
# RATELIMIT_STORAGE_URI at Redis.
limiter = Limiter(key_func=rate_limit_key, storage_uri="memory://", default_limits=[])
