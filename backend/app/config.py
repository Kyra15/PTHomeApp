import os


class Config:
    SUPABASE_URL = os.environ.get("SUPABASE_URL", "")
    # Server-side only. Use a Supabase *secret* key (sb_secret_...). The legacy
    # service_role key also works if your project still has one. Never ship this
    # key to the iOS app or admin-web.
    SUPABASE_SECRET_KEY = os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get(
        "SUPABASE_SERVICE_ROLE_KEY", ""
    )
    # Transactional email (https://resend.com). HTTPS API on purpose: Render's free tier blocks outbound
    # SMTP. If RESEND_API_KEY is unset the invite is still created and the portal shows the code so the
    # therapist can share it manually.
    RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
    EMAIL_FROM = os.environ.get("EMAIL_FROM", "Kinetic <onboarding@resend.dev>")

    # Public URL of the admin-web portal. Invite emails link to {PORTAL_URL}/invite/<code>, a page that
    # opens the app (kinetic://invite/<code>) or shows the code to type in. Clinician confirmation
    # emails send people back to {PORTAL_URL}/sign-in.
    PORTAL_URL = os.environ.get("PORTAL_URL", "http://localhost:5173").rstrip("/")

    INVITE_TTL_DAYS = int(os.environ.get("INVITE_TTL_DAYS", "14"))

    # Comma-separated list of origins allowed to call /admin/* and /therapist/* from a browser
    # (admin-web's dev server and deployed URL).
    CORS_ORIGINS = [
        o.strip()
        for o in os.environ.get("CORS_ORIGINS", "http://localhost:5173").split(",")
        if o.strip()
    ]

    # The newest migration in backend/supabase/migrations/. /health warns when the database is behind.
    EXPECTED_SCHEMA_VERSION = 9

    # Seconds a verified access token is remembered, so each request doesn't re-ask Supabase Auth.
    # A signed-out token keeps working for at most this long. 0 turns the cache off.
    AUTH_CACHE_SECONDS = int(os.environ.get("AUTH_CACHE_SECONDS", "60"))

    # Reject request bodies over 256 KB (a session summary is a few KB).
    MAX_CONTENT_LENGTH = 256 * 1024

    RATELIMIT_ENABLED = os.environ.get("RATELIMIT_ENABLED", "true").lower() != "false"
    RATELIMIT_STORAGE_URI = os.environ.get("RATELIMIT_STORAGE_URI", "memory://")
    RATELIMIT_HEADERS_ENABLED = True
