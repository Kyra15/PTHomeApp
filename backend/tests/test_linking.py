from datetime import datetime, timedelta, timezone

import pytest

from app import create_app
from app.config import Config
from tests.fakes import FakeSupabase


class Cfg(Config):
    SUPABASE_URL = "https://example.supabase.co"
    SUPABASE_SECRET_KEY = "sb_secret_fake"
    RESEND_API_KEY = ""          # no email provider in tests
    PORTAL_URL = "https://portal.test"


@pytest.fixture
def env(monkeypatch):
    db = FakeSupabase()
    monkeypatch.setattr("app.auth.supabase_ext.client", lambda _app: db)
    sent = {"email": []}
    monkeypatch.setattr("app.routes.linking.send_invite_email", lambda cfg, **kw: sent["email"].append(kw) or (True, None))
    client = create_app(Cfg).test_client()
    t1 = db.add_user("t1", "therapist", "dr.one@clinic.com", office="o1", first="Grace", last="Hopper")
    t2 = db.add_user("t2", "therapist", "dr.two@clinic.com", office="o1", first="Alan", last="Turing")
    t3 = db.add_user("t3", "therapist", "dr.three@other.com", office="o2", first="Ada", last="Lovelace")
    return SimpleNamespaceEnv(db, client, sent, t1, t2, t3)


class SimpleNamespaceEnv:
    def __init__(self, db, client, sent, t1, t2, t3):
        self.db, self.client, self.sent, self.t1, self.t2, self.t3 = db, client, sent, t1, t2, t3


def invite(env, email="pat@example.com", headers=None, **extra):
    return env.client.post("/therapist/invitations", json={"email": email, **extra}, headers=headers or env.t1)


# ---------- auth ----------
def test_requires_token_and_role(env):
    assert env.client.get("/therapist/invitations").status_code == 401
    pat = env.db.add_user("p1", "patient", "pat@example.com")
    assert env.client.get("/therapist/invitations", headers=pat).status_code == 403
    assert env.client.get("/patient/invitations", headers=env.t1).status_code == 403
    assert env.client.get("/therapist/invitations", headers={"Authorization": "Bearer nope"}).status_code == 401


# ---------- creating invitations ----------
def test_invite_new_patient_sends_email(env):
    resp = invite(env, "New.Patient@Example.com", patient_name="Pat")
    body = resp.get_json()
    assert resp.status_code == 201
    assert body["invitation"]["email"] == "new.patient@example.com"      # normalised
    assert body["invitation"]["display_status"] == "pending"
    assert body["email_sent"] is True and "push_sent" not in body
    assert len(body["invitation"]["code"]) == 8
    assert env.sent["email"][0]["link"] == f"https://portal.test/invite/{body['invitation']['code']}"


def test_invite_existing_patient_shows_in_app_but_response_reveals_nothing(env):
    """L7: the response is identical whether or not the email already has an account."""
    env.db.add_user("p1", "patient", "pat@example.com")
    existing = invite(env).get_json()
    fresh = invite(env, "nobody@example.com").get_json()
    assert set(existing) == set(fresh) and set(existing["invitation"]) == set(fresh["invitation"])
    assert "existing_patient" not in existing and "existing_patient" not in existing["invitation"]
    assert env.db.tables["invitations"][0]["patient_id"] == "p1"   # still shows on their home screen
    assert env.sent["email"][0]["existing_user"] is True             # and the email wording fits


def test_invite_validations(env):
    assert invite(env, "not-an-email").status_code == 400
    staff = invite(env, "dr.two@clinic.com")                                   # staff email: looks like any
    assert staff.status_code == 201 and env.db.tables["invitations"][0]["patient_id"] is None  # invite, can't be used
    assert invite(env).status_code == 201
    dup = invite(env)
    assert dup.status_code == 409                                              # already pending


def test_reinvite_after_expiry_retires_old_invite(env):
    first = invite(env).get_json()["invitation"]
    env.db.tables["invitations"][0]["expires_at"] = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    assert env.client.get("/therapist/invitations", headers=env.t1).get_json()["invitations"][0]["display_status"] == "expired"
    assert invite(env).status_code == 201
    statuses = sorted(i["status"] for i in env.db.tables["invitations"])
    assert statuses == ["pending", "revoked"] and first["id"] != env.db.tables["invitations"][1]["id"]


def test_cannot_invite_patient_already_on_caseload(env):
    env.db.add_user("p1", "patient", "pat@example.com")
    env.db.tables["care_links"] = [{"id": "l", "therapist_id": "t1", "patient_id": "p1", "status": "active"}]
    assert invite(env).status_code == 409


def test_list_is_scoped_to_therapist_and_resend_revoke(env):
    inv = invite(env).get_json()["invitation"]
    assert env.client.get("/therapist/invitations", headers=env.t2).get_json()["invitations"] == []
    assert env.client.post(f"/therapist/invitations/{inv['id']}/resend", headers=env.t2).status_code == 404
    assert env.client.post(f"/therapist/invitations/{inv['id']}/resend", headers=env.t1).status_code == 200
    assert len(env.sent["email"]) == 2
    assert env.client.post(f"/therapist/invitations/{inv['id']}/revoke", headers=env.t1).status_code == 200
    assert env.client.post(f"/therapist/invitations/{inv['id']}/revoke", headers=env.t1).status_code == 409
    assert env.client.post(f"/therapist/invitations/{inv['id']}/resend", headers=env.t1).status_code == 409


# ---------- patient accepting ----------
def test_accept_by_code_links_patient_and_shows_activated(env):
    code = invite(env).get_json()["invitation"]["code"]
    pat = env.db.add_user("p1", "patient", "pat@example.com")
    resp = env.client.post("/patient/invitations/accept", json={"code": code.lower()[:4] + "-" + code[4:]}, headers=pat)
    assert resp.status_code == 200 and resp.get_json()["therapist_name"] == "Grace Hopper"
    assert env.db.tables["care_links"][0]["therapist_id"] == "t1"
    assert env.client.get("/therapist/invitations", headers=env.t1).get_json()["invitations"][0]["display_status"] == "accepted"
    again = env.client.post("/patient/invitations/accept", json={"code": code}, headers=pat)
    assert again.status_code == 404                                            # one-time use


def test_unconfirmed_email_cannot_accept(env):
    code = invite(env).get_json()["invitation"]["code"]
    pat = env.db.add_user("p1", "patient", "pat@example.com", confirmed=False)
    resp = env.client.post("/patient/invitations/accept", json={"code": code}, headers=pat)
    assert resp.status_code == 403 and resp.get_json()["code"] == "email_not_confirmed"
    assert env.client.get("/patient/invitations", headers=pat).get_json() == {"invitations": [], "email_confirmed": False}
    assert "care_links" not in env.db.tables or env.db.tables["care_links"] == []


def test_code_only_works_for_the_invited_email(env):
    code = invite(env).get_json()["invitation"]["code"]
    other = env.db.add_user("p2", "patient", "someone.else@example.com")
    resp = env.client.post("/patient/invitations/accept", json={"code": code}, headers=other)
    assert resp.status_code == 404
    assert env.db.tables["invitations"][0]["status"] == "pending"


def test_expired_code_rejected(env):
    code = invite(env).get_json()["invitation"]["code"]
    env.db.tables["invitations"][0]["expires_at"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    pat = env.db.add_user("p1", "patient", "pat@example.com")
    assert env.client.post("/patient/invitations/accept", json={"code": code}, headers=pat).status_code == 404


def test_in_app_invitation_accept_and_decline(env):
    env.db.add_user("p1", "patient", "pat@example.com")
    pat = {"Authorization": "Bearer tok-p1"}
    first = invite(env).get_json()["invitation"]
    second = invite(env, headers=env.t2).get_json()["invitation"]
    listed = env.client.get("/patient/invitations", headers=pat).get_json()["invitations"]
    assert {i["therapist_name"] for i in listed} == {"Grace Hopper", "Alan Turing"}
    assert env.client.post(f"/patient/invitations/{first['id']}/accept", headers=pat).status_code == 200
    assert env.client.post(f"/patient/invitations/{second['id']}/decline", headers=pat).status_code == 200
    assert [i["display_status"] for i in env.client.get("/therapist/invitations", headers=env.t2).get_json()["invitations"]] == ["declined"]
    assert env.client.get("/patient/invitations", headers=pat).get_json()["invitations"] == []


def test_multiple_doctors_can_link_to_one_patient(env):
    pat = env.db.add_user("p1", "patient", "pat@example.com")
    for hdr in (env.t1, env.t2):
        code = invite(env, headers=hdr).get_json()["invitation"]["code"]
        assert env.client.post("/patient/invitations/accept", json={"code": code}, headers=pat).status_code == 200
    assert sorted(lg["therapist_id"] for lg in env.db.tables["care_links"]) == ["t1", "t2"]


def test_link_failure_rolls_claim_back(env):
    code = invite(env).get_json()["invitation"]["code"]
    pat = env.db.add_user("p1", "patient", "pat@example.com")
    env.db.fail_insert = "care_links"
    assert env.client.post("/patient/invitations/accept", json={"code": code}, headers=pat).status_code == 500
    assert env.db.tables["invitations"][0]["status"] == "pending"


# ---------- transfer ----------
def test_colleagues_only_same_office(env):
    env.db.tables["offices"] = [{"id": "o1", "name": "Sunrise PT", "join_code": "ABCD2345"}]
    body = env.client.get("/therapist/colleagues", headers=env.t1).get_json()
    assert [c["name"] for c in body["colleagues"]] == ["Alan Turing"]
    assert body["office"] == {"id": "o1", "name": "Sunrise PT", "join_code": "ABCD2345"}  # members see the code


def test_transfer_calls_rpc(env):
    env.db.add_user("p1", "patient", "pat@example.com")
    resp = env.client.post("/therapist/patients/p1/transfer", json={"to_therapist_id": "t2"}, headers=env.t1)
    assert resp.status_code == 200
    assert env.db.rpc_calls == [("transfer_patient", {"p_patient": "p1", "p_from": "t1", "p_to": "t2"})]


def test_transfer_surfaces_business_rule_errors(env):
    env.db.rpc_error = "{'message': 'transfer_error: both therapists must be active members of the same office'}"
    resp = env.client.post("/therapist/patients/p1/transfer", json={"to_therapist_id": "t3"}, headers=env.t1)
    assert resp.status_code == 400 and "same office" in resp.get_json()["error"]
    assert env.client.post("/therapist/patients/p1/transfer", json={}, headers=env.t1).status_code == 400


# ---------- hardening ----------
def test_unconfirmed_clinician_is_locked_out(env):
    """H1: a staff account can't use the API until its email is confirmed."""
    h = env.db.add_user("t9", "therapist", "new.dr@clinic.com", confirmed=False)
    r = env.client.get("/therapist/invitations", headers=h)
    assert r.status_code == 403 and r.get_json()["code"] == "email_not_confirmed"


def test_invites_and_codes_are_rate_limited(monkeypatch):
    """M8: sending invites (real email) and guessing codes are throttled per account."""
    from tests.fakes import FakeSupabase

    class Limited(Cfg):
        RATELIMIT_ENABLED = True

    db = FakeSupabase()
    monkeypatch.setattr("app.auth.supabase_ext.client", lambda _app: db)
    monkeypatch.setattr("app.routes.linking.send_invite_email", lambda cfg, **kw: (True, None))
    client = create_app(Limited).test_client()
    t1 = db.add_user("t1", "therapist", "dr@clinic.com")
    codes = [client.post("/therapist/invitations", json={"email": f"p{i}@x.com"}, headers=t1).status_code for i in range(31)]
    assert codes[:30] == [201] * 30 and codes[30] == 429
    pat = db.add_user("p1", "patient", "pat@x.com")
    guesses = [client.post("/patient/invitations/accept", json={"code": "AAAA2222"}, headers=pat).status_code for _ in range(11)]
    assert guesses[:10] == [404] * 10 and guesses[10] == 429


def test_auth_lookups_are_cached(monkeypatch):
    """M12: repeated requests with the same token don't re-ask Supabase Auth every time."""
    from tests.fakes import FakeSupabase

    class Cached(Cfg):
        AUTH_CACHE_SECONDS = 60

    db = FakeSupabase()
    monkeypatch.setattr("app.auth.supabase_ext.client", lambda _app: db)
    client = create_app(Cached).test_client()
    t1 = db.add_user("t1", "therapist", "dr@clinic.com")
    for _ in range(3):
        assert client.get("/therapist/invitations", headers=t1).status_code == 200
    assert db.get_user_calls == 1
    db.tables["users"][0]["active"] = False   # the profile is still read fresh: deactivation is instant
    assert client.get("/therapist/invitations", headers=t1).status_code == 403
