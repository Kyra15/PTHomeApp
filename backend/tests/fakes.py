"""Tiny in-memory stand-in for the supabase-py client: just enough chainable query API
(select/insert/update/upsert/delete/eq/ilike/order/limit/execute, rpc, auth.get_user) for route tests."""
import itertools
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

_ids = itertools.count(1)


class Query:
    def __init__(self, db, name):
        self.db, self.name = db, name
        self.op, self.payload, self.filters, self._order, self._limit, self._on_conflict = "select", None, [], None, None, None

    def select(self, *_a, **_k): return self
    def insert(self, row): self.op, self.payload = "insert", row; return self
    def update(self, row): self.op, self.payload = "update", row; return self
    def delete(self): self.op = "delete"; return self
    def upsert(self, row, on_conflict=None): self.op, self.payload, self._on_conflict = "upsert", row, on_conflict; return self
    def eq(self, col, val): self.filters.append(("eq", col, val)); return self
    def ilike(self, col, val): self.filters.append(("ilike", col, val)); return self
    def gte(self, col, val): self.filters.append(("gte", col, val)); return self
    def in_(self, col, vals): self.filters.append(("in", col, list(vals))); return self
    def order(self, col, desc=False): self._order = (col, desc); return self
    def limit(self, n): self._limit = n; return self

    def _match(self, row):
        for kind, col, val in self.filters:
            if kind == "eq" and row.get(col) != val:
                return False
            if kind == "gte" and not (row.get(col) is not None and str(row.get(col)) >= str(val)):
                return False
            if kind == "in" and row.get(col) not in val:
                return False
            if kind == "ilike" and str(row.get(col, "")).lower() != str(val).replace("\\", "").lower():
                return False
        return True

    def execute(self):
        rows = self.db.tables.setdefault(self.name, [])
        if self.op == "insert":
            row = {"id": str(uuid.uuid4()), "status": "active" if self.name == "care_links" else None, **self.payload}
            row = {k: v for k, v in row.items() if v is not None or k in self.payload}
            row.setdefault("created_at", f"2026-10-12T00:00:{next(_ids):02d}+00:00")
            if self.name == "care_links" and any(
                r["therapist_id"] == row["therapist_id"] and r["patient_id"] == row["patient_id"] and r["status"] == "active"
                for r in rows
            ):
                raise RuntimeError("duplicate key value violates unique constraint")
            if self.db.fail_insert == self.name:
                raise RuntimeError("boom")
            self.db._check_unique(self.name, row, rows)
            rows.append(row)
            return SimpleNamespace(data=[dict(row)])
        if self.op == "upsert":
            for r in rows:
                if r.get(self._on_conflict) == self.payload.get(self._on_conflict):
                    r.update(self.payload)
                    return SimpleNamespace(data=[dict(r)])
            rows.append({"id": str(uuid.uuid4()), **self.payload})
            return SimpleNamespace(data=[dict(rows[-1])])
        matched = [r for r in rows if self._match(r)]
        if self.op == "delete":
            self.db.tables[self.name] = [r for r in rows if not self._match(r)]
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self.op == "update":
            for r in matched:
                r.update(self.payload)
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self._order:
            matched.sort(key=lambda r: r.get(self._order[0]) or "", reverse=self._order[1])
        if self._limit:
            matched = matched[: self._limit]
        return SimpleNamespace(data=[dict(r) for r in matched])


class Rpc:
    def __init__(self, db, name, params): self.db, self.name, self.params = db, name, params
    def execute(self):
        self.db.rpc_calls.append((self.name, self.params))
        if self.db.rpc_error:
            raise Exception(self.db.rpc_error)
        if self.name == "save_program":
            self.db._save_program(**self.params)
        return SimpleNamespace(data=None)


class FakeSupabase:
    def __init__(self):
        self.tables, self.rpc_calls, self.rpc_error, self.fail_insert = {}, [], None, None
        self.fail_rpc_after_ops = False
        self.tokens = {}  # bearer token -> auth user
        self.deleted_users = []
        self.get_user_calls = 0
        self.auth = SimpleNamespace(get_user=self._get_user,
                                    admin=SimpleNamespace(delete_user=self.deleted_users.append))

    # Mirrors the unique indexes from migration 0009 (and raises like PostgREST does).
    def _check_unique(self, table, row, rows):
        if table != "exercise_logs":
            return
        dup = RuntimeError("duplicate key value violates unique constraint (23505)")
        if row.get("client_session_id") and any(r.get("client_session_id") == row["client_session_id"] for r in rows):
            raise dup
        if (row.get("summary") or {}).get("manual") and any(
            (r.get("summary") or {}).get("manual") and r.get("plan_id") == row.get("plan_id")
            and r.get("local_date") == row.get("local_date") for r in rows
        ):
            raise dup

    # Same effect as the save_program() SQL function in migration 0009 (all-or-nothing).
    def _save_program(self, p_patient, p_therapist, p_ops):
        links = self.tables.get("care_links", [])
        if not any(lg["therapist_id"] == p_therapist and lg["patient_id"] == p_patient and lg["status"] == "active" for lg in links):
            raise Exception("program_error: that patient isn't on your caseload")
        if self.fail_rpc_after_ops:
            raise Exception("connection reset")  # nothing below runs: the transaction rolled back
        ex, plans = self.tables.setdefault("exercises", []), self.tables.setdefault("plans", [])
        for r in p_ops.get("exercise_inserts", []):
            ex.append({"slug": r["slug"], "name": r["name"], "description": r["description"], "instructions": r["instructions"],
                       "id": r["id"], "body_area": "Custom", "sensor_mode": "manual", "diagram": "dial", "default_sets": 1,
                       "default_reps": 1, "est_minutes": 5, "equipment": "none", "tags": [], "created_by": p_therapist,
                       "active": True})
        for r in p_ops.get("exercise_updates", []):
            for e in ex:
                if e["id"] == r["id"] and e.get("created_by") == p_therapist:
                    e.update(name=r["name"], description=r["description"], instructions=r["instructions"])
        for r in p_ops.get("plan_updates", []):
            for p in plans:
                if p["id"] == r["id"] and p["patient_id"] == p_patient and p["therapist_id"] == p_therapist:
                    p.update({k: r[k] for k in ("sets", "reps", "days_of_week", "sort_order")}, status="active", end_date=None)
        for r in p_ops.get("plan_inserts", []):
            plans.append({"id": str(uuid.uuid4()), "patient_id": p_patient, "therapist_id": p_therapist,
                          "exercise_id": r["exercise_id"], "sets": r["sets"], "reps": r["reps"],
                          "days_of_week": r["days_of_week"], "sort_order": r["sort_order"],
                          "start_date": p_ops["start_date"], "end_date": None, "status": "active",
                          "created_at": f"2026-10-12T00:01:{next(_ids):02d}+00:00"})
        end = (date.fromisoformat(p_ops["start_date"]) - timedelta(days=1)).isoformat()
        for p in plans:
            if p["id"] in p_ops.get("plan_ends", []) and p["therapist_id"] == p_therapist:
                p["end_date"] = end

    def _get_user(self, token):
        self.get_user_calls += 1
        if token not in self.tokens:
            raise Exception("invalid jwt")
        return SimpleNamespace(user=self.tokens[token])

    def table(self, name): return Query(self, name)
    def rpc(self, name, params): return Rpc(self, name, params)

    # ---- fixtures ----
    def add_user(self, uid, role, email, *, confirmed=True, office=None, first="Test", last=None, token=None):
        self.tables.setdefault("users", []).append({
            "id": uid, "role": role, "active": True, "office_id": office, "email": email,
            "first_name": first, "last_name": last, "full_name": None,
        })
        self.tokens[token or f"tok-{uid}"] = SimpleNamespace(
            id=uid, email=email, email_confirmed_at="2026-10-01T00:00:00Z" if confirmed else None
        )
        return {"Authorization": f"Bearer {token or f'tok-{uid}'}"}
