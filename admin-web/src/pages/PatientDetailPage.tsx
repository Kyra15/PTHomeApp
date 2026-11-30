import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CalendarCheck,
  Check,
  ClipboardCheck,
  Flame,
  Pencil,
  Plus,
  RotateCw,
  TrendingUp,
  Trash2,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { StatCard } from '../components/StatCard';
import { StatusPill } from '../components/StatusPill';
import {
  DAY_LETTERS,
  DAY_NAMES,
  formatDays,
  formatShortDate,
  getPatientProgram,
  isManualExercise,
  listLibrary,
  savePatientProgram,
} from '../lib/api';
import type { PatientProgram, ProgramExercise } from '../lib/api';
import { AddExerciseModal } from '../components/AddExerciseModal';
import { ManualActivityModal } from '../components/ManualActivityModal';
import { clamp, EVERY_DAY, itemName, MAX_REPS, MAX_SETS, nextKey, sameDraft, toDraft, toInput } from '../lib/programDraft';
import type { DraftItem, ManualFields } from '../lib/programDraft';

/**
 * Patient Detail & Program editor (Flow 6 / F10, F12). Shows the patient's stats and recent sessions,
 * and lets the signed-in clinician build their program from the exercise library: sets, reps and which
 * days of the week, reorder, remove, then Save. Saving replaces only THIS clinician's prescriptions —
 * other clinicians' exercises for the same patient are shown read-only.
 */
export function PatientDetailPage() {
  const { patientId = '' } = useParams();
  const [data, setData] = useState<PatientProgram | null>(null);
  const [draft, setDraft] = useState<DraftItem[]>([]);
  const [library, setLibrary] = useState<ProgramExercise[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  // index of the manual activity being edited, or 'new' while adding one
  const [editingManual, setEditingManual] = useState<number | 'new' | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPatientProgram(patientId).then(({ data: d, error: e }) => {
      if (cancelled) return;
      if (e || !d) {
        setError(e ?? "Couldn't load this patient.");
        return;
      }
      setData(d);
      setDraft(toDraft(d));
    });
    listLibrary().then(({ data: d }) => !cancelled && setLibrary(d?.exercises ?? []));
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  const dirty = data ? !sameDraft(draft, toDraft(data)) : false;

  // Warn before closing the tab with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const [todayDow] = useState(() => new Date().getDay());
  const dueToday = draft.filter((i) => i.days.includes(todayDow)).length;
  const draftMinutes = draft.reduce((m, i) => m + (i.exercise?.est_minutes ?? 5), 0);

  function update(index: number, change: Partial<DraftItem>) {
    setNotice(null);
    setDraft((d) => d.map((item, i) => (i === index ? { ...item, ...change } : item)));
  }

  function toggleDay(index: number, day: number) {
    const days = draft[index].days;
    update(index, { days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort() });
  }

  function move(index: number, by: -1 | 1) {
    setNotice(null);
    setDraft((d) => {
      const next = d.slice();
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item);
      return next;
    });
  }

  function remove(index: number) {
    setNotice(null);
    setDraft((d) => d.filter((_, i) => i !== index));
  }

  function add(ex: ProgramExercise) {
    setNotice(null);
    setDraft((d) => [
      ...d,
      {
        key: ex.id,
        exercise: ex,
        manual: null,
        sets: ex.default_sets,
        reps: ex.default_reps,
        // New exercises follow the schedule of the last one added, or every day for a new program.
        days: d.length ? [...d[d.length - 1].days] : [...EVERY_DAY],
      },
    ]);
  }

  function saveManual(fields: ManualFields) {
    if (editingManual === 'new') {
      setNotice(null);
      setDraft((d) => [
        ...d,
        {
          key: nextKey(),
          exercise: null,
          manual: fields,
          sets: 1,
          reps: 1,
          days: d.length ? [...d[d.length - 1].days] : [...EVERY_DAY],
        },
      ]);
    } else if (editingManual !== null) {
      update(editingManual, { manual: fields });
    }
    setEditingManual(null);
  }

  const validation = useMemo(() => {
    if (draft.length === 0) return 'Add at least one exercise or activity before saving.';
    const noDays = draft.find((i) => i.days.length === 0);
    if (noDays) return `Pick at least one day for ${itemName(noDays)}.`;
    if (draft.some((i) => i.manual && !i.manual.name.trim())) return 'Give every manual activity a name.';
    return null;
  }, [draft]);

  async function save() {
    if (validation) {
      setError(validation);
      return;
    }
    setSaving(true);
    setError(null);
    const { data: d, error: e } = await savePatientProgram(
      patientId,
      draft.map(toInput),
    );
    setSaving(false);
    if (e || !d) {
      setError(e ?? 'Could not save the program.');
      return;
    }
    setData(d);
    setDraft(toDraft(d));
    const first = d.patient.name.split(' ')[0];
    setNotice(
      d.today.length
        ? `Program saved. ${first} will see ${d.today.length} exercise${d.today.length === 1 ? '' : 's'} in the app today.`
        : `Program saved. Nothing is scheduled today — ${first}'s next exercises appear on their next scheduled day.`,
    );
  }

  if (error && !data) {
    return (
      <AppShell title="Patient" subtitle="">
        <div className="error-banner" role="alert">
          {error}
        </div>
        <Link to="/patients" className="btn-secondary">
          <ArrowLeft size={14} /> Back to patients
        </Link>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell title="Patient" subtitle="Loading…">
        <p style={{ color: 'var(--text-secondary)' }}>Loading patient…</p>
      </AppShell>
    );
  }

  const { stats } = data;
  return (
    <AppShell
      title={data.patient.name}
      subtitle={data.patient.email ?? undefined}
      actions={
        <>
          <Link to="/patients" className="btn-secondary">
            <ArrowLeft size={14} />
            All patients
          </Link>
          {dirty ? (
            <button className="btn-secondary" onClick={() => setDraft(toDraft(data))} disabled={saving}>
              Discard changes
            </button>
          ) : null}
          <button className="btn-accent" onClick={save} disabled={!dirty || saving}>
            <Check size={16} />
            {saving ? 'Saving…' : 'Save program'}
          </button>
        </>
      }
    >
      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="notice-banner" role="status">
          {notice}
        </div>
      ) : null}

      <div className="stat-grid">
        <StatCard
          icon={TrendingUp}
          value={stats.adherence_pct === null ? '—' : `${stats.adherence_pct}%`}
          label="Adherence (30 days)"
          tone="accent"
        />
        <StatCard icon={Flame} value={String(stats.streak)} label="Day streak" />
        <StatCard icon={CalendarCheck} value={formatShortDate(stats.last_session_date)} label="Last session" />
        <div className="stat-card">
          <Activity size={20} strokeWidth={2} />
          <div className="stat-card-pill">
            <StatusPill status={stats.status} />
          </div>
          <div className="stat-card-label">Status</div>
        </div>
      </div>

      <section className="section-card">
        <div className="section-head">
          <div>
            <h2>Exercise program</h2>
            <p className="section-sub">
              {draft.length === 0
                ? 'No exercises yet.'
                : `${draft.length} exercise${draft.length === 1 ? '' : 's'} · ~${draftMinutes} min per full session · ${dueToday} due today (${DAY_NAMES[todayDow]})`}
            </p>
          </div>
          <div className="row-actions">
            <button className="btn-secondary" onClick={() => setEditingManual('new')}>
              <ClipboardCheck size={15} />
              Add manual activity
            </button>
            <button className="btn-secondary" onClick={() => setAdding(true)}>
              <Plus size={15} />
              Add exercise
            </button>
          </div>
        </div>

        {draft.length === 0 ? (
          <div className="program-empty">
            <p>Build {data.patient.name.split(' ')[0]}'s home program from the motion-tracked exercise library.</p>
            <div className="row-actions" style={{ justifyContent: 'center' }}>
              <button className="btn-accent" onClick={() => setAdding(true)}>
                <Plus size={16} />
                Add the first exercise
              </button>
              <button className="btn-secondary" onClick={() => setEditingManual('new')}>
                <ClipboardCheck size={16} />
                Add a manual activity
              </button>
            </div>
          </div>
        ) : (
          <ol className="program-list">
            {draft.map((item, i) => {
              const name = itemName(item);
              const ex = item.exercise;
              return (
                <li key={item.key} className={`program-row${item.manual ? ' program-row-manual' : ''}`}>
                  <span
                    className="program-swatch"
                    style={{ background: item.manual ? 'var(--accent)' : (ex?.accent_color ?? 'var(--teal)') }}
                  />
                  <div className="program-name">
                    <div className="program-title">
                      {name}
                      {item.days.includes(todayDow) ? <span className="pill pill-success pill-tiny">Today</span> : null}
                    </div>
                    <div className="cell-sub">
                      {item.manual ? (
                        <>
                          <ClipboardCheck size={12} /> Manual activity · patient checks it off · {formatDays(item.days)}
                        </>
                      ) : (
                        <>
                          {ex?.sensor_mode === 'tilt' ? <Activity size={12} /> : <RotateCw size={12} />} {ex?.body_area} ·{' '}
                          {ex?.sensor_mode === 'tilt' ? 'tilt tracked' : 'rotation tracked'} · {formatDays(item.days)}
                        </>
                      )}
                    </div>
                    {item.manual?.instructions ? <div className="manual-notes">{item.manual.instructions}</div> : null}
                  </div>

                  {item.manual ? (
                    <button type="button" className="btn-secondary btn-small" onClick={() => setEditingManual(i)}>
                      <Pencil size={14} />
                      Edit
                    </button>
                  ) : (
                    <>
                      <label className="num-field">
                        <span>Sets</span>
                        <input
                          type="number"
                          min={1}
                          max={MAX_SETS}
                          value={item.sets}
                          aria-label={`${name} sets`}
                          onChange={(e) => update(i, { sets: clamp(Number(e.target.value) || 1, 1, MAX_SETS) })}
                        />
                      </label>
                      <span className="times">×</span>
                      <label className="num-field">
                        <span>Reps</span>
                        <input
                          type="number"
                          min={1}
                          max={MAX_REPS}
                          value={item.reps}
                          aria-label={`${name} reps`}
                          onChange={(e) => update(i, { reps: clamp(Number(e.target.value) || 1, 1, MAX_REPS) })}
                        />
                      </label>
                    </>
                  )}

                  <div className="day-toggles" role="group" aria-label={`${name} days`}>
                    {DAY_LETTERS.map((letter, d) => (
                      <button
                        key={d}
                        type="button"
                        className={`day-toggle${item.days.includes(d) ? ' day-toggle-on' : ''}`}
                        aria-pressed={item.days.includes(d)}
                        aria-label={DAY_NAMES[d]}
                        title={DAY_NAMES[d]}
                        onClick={() => toggleDay(i, d)}
                      >
                        {letter}
                      </button>
                    ))}
                  </div>

                  <div className="row-actions">
                    <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                      <ArrowUp size={15} />
                    </button>
                    <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === draft.length - 1} aria-label="Move down">
                      <ArrowDown size={15} />
                    </button>
                    <button className="icon-btn icon-btn-danger" onClick={() => remove(i)} aria-label={`Remove ${name}`}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {dirty ? <p className="section-foot">Unsaved changes. They apply from today once you save.</p> : null}
      </section>

      {data.other_programs.length ? (
        <section className="section-card">
          <div className="section-head">
            <div>
              <h2>From other clinicians</h2>
              <p className="section-sub">Read-only — prescribed by the patient's other care-team members.</p>
            </div>
          </div>
          <ul className="simple-list">
            {data.other_programs.map((p) => (
              <li key={p.plan_id}>
                <strong>{p.exercise.name}</strong> ·{' '}
                {isManualExercise(p.exercise) ? 'manual check-off' : `${p.sets} × ${p.reps}`} · {formatDays(p.days_of_week)}
                <span className="cell-sub"> — {p.therapist_name}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="section-card">
        <div className="section-head">
          <div>
            <h2>Recent sessions</h2>
            <p className="section-sub">Recorded by the patient's iPhone during each exercise, plus manual activities they checked off.</p>
          </div>
        </div>
        {data.recent_sessions.length === 0 ? (
          <p className="section-sub">No sessions yet. They'll show up here as soon as the patient finishes an exercise.</p>
        ) : (
          <table className="patient-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Exercise</th>
                <th>Reps</th>
                <th>Avg. range</th>
                <th title="0–100: same direction every rep, steady speed">Form</th>
                <th>Time</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {data.recent_sessions.map((s) => (
                <tr key={s.id}>
                  <td>{formatShortDate(s.local_date)}</td>
                  <td>{s.exercise_name}</td>
                  <td>
                    {s.manual ? '—' : (s.reps_completed ?? '—')}
                    {!s.manual && s.target_reps_total ? ` / ${s.target_reps_total}` : ''}
                  </td>
                  <td>{s.avg_rom_degrees === null ? '—' : `${Math.round(s.avg_rom_degrees)}°`}</td>
                  <td>{s.form_score === null || s.form_score === undefined ? '—' : `${Math.round(s.form_score)}`}</td>
                  <td>{s.duration_seconds === null ? '—' : `${Math.floor(s.duration_seconds / 60)}:${String(s.duration_seconds % 60).padStart(2, '0')}`}</td>
                  <td>
                    <span className={`pill ${s.completed ? 'pill-success' : 'pill-warning'}`}>
                      {s.manual ? 'Checked off' : s.completed ? 'Completed' : 'Ended early'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {adding ? (
        <AddExerciseModal
          library={library}
          chosen={new Set(draft.flatMap((i) => (i.exercise && !i.manual ? [i.exercise.id] : [])))}
          onAdd={add}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {editingManual !== null ? (
        <ManualActivityModal
          initial={editingManual === 'new' ? null : draft[editingManual]?.manual ?? null}
          patientFirstName={data.patient.name.split(' ')[0]}
          onSave={saveManual}
          onClose={() => setEditingManual(null)}
        />
      ) : null}
    </AppShell>
  );
}
