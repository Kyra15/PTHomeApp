from app import create_app
from app.config import Config
from app.extensions import supabase_ext


class NoSupabase(Config):
    SUPABASE_URL = ""
    SUPABASE_SECRET_KEY = ""


def test_health_returns_200_without_supabase():
    client = create_app(NoSupabase).test_client()
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["status"] == "ok" and body["supabase"] == "not_configured"


def test_health_db_503_when_not_configured():
    client = create_app(NoSupabase).test_client()
    assert client.get("/health/db").status_code == 503


def test_health_db_200_when_supabase_ok_and_migrated(monkeypatch):
    monkeypatch.setattr(supabase_ext, "check", lambda app: (True, "connected", 9))
    resp = create_app(NoSupabase).test_client().get("/health/db")
    assert resp.status_code == 200
    assert resp.get_json()["supabase"] == "connected" and resp.get_json()["schema_version"] == 9


def test_health_warns_when_a_migration_is_missing(monkeypatch):
    """M11: a database that's behind the code says so instead of failing in confusing ways later."""
    monkeypatch.setattr(supabase_ext, "check", lambda app: (True, "connected", 8))
    client = create_app(NoSupabase).test_client()
    assert "migration 8" in client.get("/health").get_json()["warning"]
    assert client.get("/health/db").status_code == 503


def test_oversized_requests_are_rejected():
    client = create_app(NoSupabase).test_client()
    assert client.post("/admin/therapists", data="x" * 300_000, content_type="application/json").status_code == 413


def test_check_reports_schema_version():
    from tests.fakes import FakeSupabase

    class Configured(Config):
        SUPABASE_URL = "https://example.supabase.co"
        SUPABASE_SECRET_KEY = "sb_secret_fake"

    app = create_app(Configured)
    db = FakeSupabase()
    db.tables["schema_migrations"] = [{"version": 8}, {"version": 9}]
    original = supabase_ext._client
    supabase_ext._client = db
    try:
        assert supabase_ext.check(app) == (True, "connected", 9)
        del db.tables["schema_migrations"]
        db.tables["schema_migrations"] = []
        assert supabase_ext.check(app) == (True, "connected", 0)
    finally:
        supabase_ext._client = original
