"""Shared test setup.

* A test module can set FROZEN_TODAY = "YYYY-MM-DD" to pin the server's "today" (session dates and
  program start dates must be within a day of it).
* Rate limiting and the auth cache are off by default; tests that check them turn them on.
"""
from datetime import date

import pytest

from app.config import Config

Config.RATELIMIT_ENABLED = False
Config.AUTH_CACHE_SECONDS = 0


@pytest.fixture(autouse=True)
def _frozen_today(request, monkeypatch):
    frozen = getattr(request.module, "FROZEN_TODAY", None)
    if frozen:
        monkeypatch.setattr("app.common.utc_today", lambda: date.fromisoformat(frozen))
