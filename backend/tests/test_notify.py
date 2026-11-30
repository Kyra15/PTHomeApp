from types import SimpleNamespace

import httpx

from app import notify

CFG = {"RESEND_API_KEY": "re_test", "EMAIL_FROM": "Kinetic <hi@kinetic.test>", "INVITE_TTL_DAYS": 7}


def send(cfg=CFG, existing=False):
    return notify.send_invite_email(cfg, to="pat@x.com", therapist_name="Dr. Grace Hopper", code="ABCD2345",
                                    link="https://portal.test/invite/ABCD2345", existing_user=existing)


def test_not_configured_skips_sending():
    assert send({**CFG, "RESEND_API_KEY": ""}) == (False, "not_configured")


def test_sends_with_code_link_and_configured_expiry(monkeypatch):
    seen = {}
    monkeypatch.setattr(notify.httpx, "post", lambda url, **kw: seen.update(url=url, **kw) or SimpleNamespace(status_code=200))
    assert send() == (True, None)
    text = seen["json"]["text"]
    assert "ABCD-2345" in text and "https://portal.test/invite/ABCD2345" in text
    assert "expires in 7 days" in text                     # L3: follows INVITE_TTL_DAYS, not a hardcoded 14
    assert seen["headers"]["Authorization"] == "Bearer re_test" and seen["json"]["to"] == ["pat@x.com"]
    send(existing=True)
    assert "You already have the Kinetic app" in seen["json"]["text"]


def test_rejection_and_network_errors_are_reported(monkeypatch):
    monkeypatch.setattr(notify.httpx, "post", lambda url, **kw: SimpleNamespace(
        status_code=403, json=lambda: {"message": "You can only send testing emails to your own address"}))
    ok, reason = send()
    assert not ok and "HTTP 403" in reason and "testing emails" in reason

    def boom(url, **kw):
        raise httpx.ConnectTimeout("slow")
    monkeypatch.setattr(notify.httpx, "post", boom)
    assert send() == (False, "Couldn't reach Resend (ConnectTimeout)")
