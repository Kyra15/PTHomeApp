# Data Model: Patient Progress Screen

Nothing new is stored. Progress is calculated on each request from existing tables.

## Existing tables read

| Table | Columns used | Filter |
|---|---|---|
| `plans` | `id, patient_id, exercise_id, days_of_week, start_date, end_date, status, sort_order, created_at` | `patient_id = caller` |
| `exercise_logs` | `LOG_COLUMNS` (`id, plan_id, exercise_id, local_date, completed, completed_at, reps_completed, sets_completed, target_sets, target_reps, avg_rom_degrees, form_score, duration_seconds`) | `patient_id = caller`, `local_date ≥ today − 364` |
| `exercises` | `id, name, sensor_mode, …` (`EXERCISE_COLUMNS`) | ids that appear in the caller's plans and logs |

## Calculated objects

### Period

| Field | Rule |
|---|---|
| `range` | `week` \| `month` \| `all` (default `month`) |
| `from` | week: today − 6; month: today − 29; all: earliest plan `start_date` or log `local_date`, not before today − 364, not after today |
| `days` | `today − from + 1` |
| `bucket_days` | week: 1; month: 7; all: 7, or `ceil(days / 12)` when that would give more than 12 buckets |

### Trend point

`{start, end, avg_rom_deg}`: buckets counted back from today, each `bucket_days` long, the oldest clipped at
`from`. `avg_rom_deg` = mean `avg_rom_degrees` of the exercise's measured sessions in the bucket, 1 decimal, or
`null` (a gap).

### ROM trend (one per motion-tracked exercise with ≥ 1 measured session in the period)

`{exercise_id, exercise_name, measured_sessions, change_deg, points[]}`. `change_deg` = last − first measured
value ordered by (`local_date`, `completed_at`), 1 decimal, `null` if `measured_sessions < 2`. Sorted by
`measured_sessions` desc, then name.

### Session row

`{id, local_date, completed_at, exercise_name, duration_seconds, reps_completed, target_reps_total, completed,
manual}`; `target_reps_total` = `target_sets × target_reps` or `null`. Newest first, max 50.

### Summary numbers

- `adherence_pct`: `schedule.adherence_pct(plans, logs, today, window=days)`; `null` when nothing was scheduled.
- `form_score_avg`: mean of non-null `form_score` in the period, rounded to an integer; `null` if none.
- `has_history`: the patient has at least one `exercise_logs` row ever.

## Validation rules

- `range` must be one of the three values, else 400.
- `date` must be `YYYY-MM-DD` (the phone's local date), else 400; missing → server's UTC date.
- Only rows with `patient_id = caller` are ever read.
