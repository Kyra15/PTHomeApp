"""Clinician sign-up (code review H1 + H2): verified email, office join codes, rollback."""
from types import SimpleNamespace

import pytest

from app import create_app
from app.config import Config
from tests.fakes import FakeSupabase


class Cfg(Config):
    SUPABASE_URL = "https://example.supabase.co"
    SUPABASE_SECRET_KEY = "sb_secret_fake"
    PORTAL_URL = "https://portal.test"


GOOD = {"email": "Grace@Example.com", "password": "correct horse", "first_name": "Grace", "last_name": "Hopper"}


def supabase_says(status=200, **body):
    return SimpleNamespace(status_code=status, json=lambda: body)


@pytest.fixture
def env(monkeypatch):
    db = FakeSupabase()
    monkeypatch.setattr("app.routes.admin.supabase_ext.client", lambda _app: db)
    calls = []
    reply = {"resp": supabase_says(id="u1", identities=[{"id": "i"}], email_confirmed_at=None)}

    def fake_post(url, **kw):
        calls.append((url, kw))
        if isinstance(reply["resp"], Exception):
            raise reply["resp"]
        if reply["resp"].status_code < 400 and reply["resp"].json().get("id") == "u1":
            db.tables.setdefault("users", []).append({"id": "u1", "role": "patient", "email": kw["json"]["email"]})
        return reply["resp"]

    monkeypatch.setattr("app.routes.admin.httpx.post", fake_post)
    return SimpleNamespace(db=db, calls=calls, reply=reply, client=create_app(Cfg).test_client())


def post(env, **overrides):
    return env.client.post("/admin/therapists", json={**GOOD, **overrides})


def test_validation():
    client = create_app(Cfg).test_client()
    assert client.post("/admin/therapists", json={}).status_code == 400
    assert client.post("/admin/therapists", json={**GOOD, "email": "nope"}).status_code == 400
    assert client.post("/admin/therapists", json={**GOOD, "password": "short"}).status_code == 400
    both = client.post("/admin/therapists", json={**GOOD, "office_code": "ABCD2345", "office_name": "X"})
    assert both.status_code == 400


def test_signup_creates_unconfirmed_therapist(env):
    r = post(env)
    assert r.status_code == 201
    assert r.get_json() == {"id": "u1", "email": "grace@example.com", "confirmation_required": True, "office": None}
    url, kw = env.calls[0]
    assert url == "https://example.supabase.co/auth/v1/signup"              # Supabase emails the link
    assert kw["params"]["redirect_to"] == "https://portal.test/sign-in?confirmed=1"
    assert kw["json"]["data"]["first_name"] == "Grace"
    assert env.db.tables["users"][0]["role"] == "therapist"


def test_new_office_gets_a_join_code(env):
    r = post(env, office_name="  Sunrise   PT ").get_json()
    office = env.db.tables["offices"][0]
    assert office["name"] == "Sunrise PT" and len(office["join_code"]) == 8
    assert r["office"] == {"name": "Sunrise PT", "join_code": office["join_code"]}
    assert env.db.tables["users"][0]["office_id"] == office["id"]


def test_typing_an_existing_office_name_does_not_join_it(env):
    env.db.tables["offices"] = [{"id": "o1", "name": "Sunrise PT", "join_code": "ABCD2345"}]
    r = post(env, office_name="sunrise pt")
    assert r.status_code == 409 and "join code" in r.get_json()["error"]
    assert env.calls == []                                                   # no account was created


def test_join_existing_office_with_code(env):
    env.db.tables["offices"] = [{"id": "o1", "name": "Sunrise PT", "join_code": "ABCD2345"}]
    assert post(env, office_code="abcd-2345").status_code == 201
    assert env.db.tables["users"][0]["office_id"] == "o1"
    bad = post(env, office_code="ZZZZ9999")
    assert bad.status_code == 400 and "office code" in bad.get_json()["error"]


def test_existing_email_is_reported_without_details(env):
    env.reply["resp"] = supabase_says(id="fake", identities=[])              # Supabase's disguised "taken"
    r = post(env)
    assert r.status_code == 409 and "already exists" in r.get_json()["error"]
    env.reply["resp"] = supabase_says(422, msg="User already registered")
    assert post(env).status_code == 409


def test_supabase_errors_are_not_leaked(env):
    env.reply["resp"] = supabase_says(500, msg="internal: relation auth.users xyz")
    r = post(env)
    assert r.status_code == 400 and "relation" not in r.get_json()["error"]
    env.reply["resp"] = supabase_says(429, msg="email rate limit exceeded")
    assert post(env).status_code == 429
    import httpx
    env.reply["resp"] = httpx.ConnectError("down")
    assert post(env).status_code == 502


def test_refuses_when_confirm_email_is_off(env):
    """If Supabase auto-confirms, the address was never verified: delete the user and say how to fix it."""
    env.reply["resp"] = supabase_says(access_token="t", user={"id": "u2", "identities": [{}], "email_confirmed_at": "now"})
    r = post(env)
    assert r.status_code == 503 and "Confirm email" in r.get_json()["error"]
    assert env.db.deleted_users == ["u2"]


def test_rolls_back_when_promotion_fails(env, monkeypatch):
    real = env.db.table

    def broken(name):
        q = real(name)
        if name == "users":
            q.update = lambda row: (_ for _ in ()).throw(RuntimeError("db down"))
        return q
    env.db.table = broken
    r = post(env, office_name="New Clinic")
    assert r.status_code == 500 and "db down" not in r.get_json()["error"]
    assert env.db.deleted_users == ["u1"] and env.db.tables["offices"] == []


def test_signup_is_rate_limited(env, monkeypatch):
    class Limited(Cfg):
        RATELIMIT_ENABLED = True
    client = create_app(Limited).test_client()
    codes = [client.post("/admin/therapists", json={**GOOD, "email": f"d{i}@x.com"}).status_code for i in range(6)]
    assert codes[5] == 429
