# Contract: `GET /patient/progress`

Patient app → Flask API. Read-only.

## Request

```
GET /patient/progress?date=2026-11-30&range=month
Authorization: Bearer <patient access token>
```

| Param | Required | Values |
|---|---|---|
| `date` | no | The phone's local date, `YYYY-MM-DD`. Defaults to the server's UTC date. |
| `range` | no | `week`, `month` (default), `all` |

## Responses

| Status | When | Body |
|---|---|---|
| 200 | OK | see below |
| 400 | bad `date` or `range` | `{"error": "date must be YYYY-MM-DD"}` / `{"error": "range must be week, month or all"}` |
| 401 | no or invalid token | `{"error": "unauthorized"}` |
| 403 | signed in, but not an active patient (e.g. a therapist) | `{"error": "forbidden"}` |

### 200 body

```json
{
  "date": "2026-11-30",
  "range": "month",
  "from": "2026-11-01",
  "days": 30,
  "has_history": true,
  "adherence_pct": 80,
  "form_score_avg": 78,
  "rom_trends": [
    {
      "exercise_id": "…",
      "exercise_name": "Shoulder Flexion",
      "measured_sessions": 9,
      "change_deg": 12.5,
      "points": [
        {"start": "2026-11-01", "end": "2026-11-02", "avg_rom_deg": null},
        {"start": "2026-11-03", "end": "2026-11-09", "avg_rom_deg": 96.0},
        {"start": "2026-11-10", "end": "2026-11-16", "avg_rom_deg": 101.3},
        {"start": "2026-11-17", "end": "2026-11-23", "avg_rom_deg": null},
        {"start": "2026-11-24", "end": "2026-11-30", "avg_rom_deg": 108.5}
      ]
    }
  ],
  "sessions": [
    {
      "id": "…",
      "local_date": "2026-11-30",
      "completed_at": "2026-11-30T13:14:00+00:00",
      "exercise_name": "Shoulder Flexion",
      "duration_seconds": 1020,
      "reps_completed": 30,
      "target_reps_total": 30,
      "completed": true,
      "manual": false
    }
  ],
  "sessions_total": 14
}
```

`adherence_pct`, `form_score_avg`, `change_deg` and `avg_rom_deg` may be `null` (nothing to calculate).
`sessions` holds at most 50 rows; `sessions_total` is the number in the period.
