from flask import Blueprint, current_app, jsonify

from ..extensions import supabase_ext

bp = Blueprint("health", __name__)


def _report():
    ok, detail, version = supabase_ext.check(current_app)
    expected = current_app.config["EXPECTED_SCHEMA_VERSION"]
    body = {"supabase": detail, "schema_version": version, "expected_schema_version": expected}
    if ok and version is not None and version < expected:
        body["warning"] = (
            f"Database is at migration {version} but this server needs {expected}. "
            "Run the missing files in backend/supabase/migrations/ (in order)."
        )
    return ok, body


@bp.get("/health")
def health():
    """Liveness: 200 whenever the server is up. Reports Supabase status and schema version in the body."""
    _, body = _report()
    return jsonify(status="ok", **body), 200


@bp.get("/health/db")
def health_db():
    """Strict check: 200 only if Supabase is reachable and fully migrated, otherwise 503."""
    ok, body = _report()
    ok = ok and "warning" not in body
    return jsonify(status="ok" if ok else "degraded", **body), (200 if ok else 503)
