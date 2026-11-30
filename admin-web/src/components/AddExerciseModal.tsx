import { useMemo, useState } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import { Modal } from './Modal';
import type { ProgramExercise } from '../lib/api';
import { AREA_ORDER } from '../lib/programDraft';

/** Pick library exercises to add to a patient's program. */
export function AddExerciseModal({
  library,
  chosen,
  onAdd,
  onClose,
}: {
  library: ProgramExercise[] | null;
  chosen: Set<string>;
  onAdd: (ex: ProgramExercise) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<string | null>(null);

  const areas = useMemo(() => {
    const present = new Set((library ?? []).map((r) => r.body_area));
    return AREA_ORDER.filter((a) => present.has(a)).concat([...present].filter((a) => !AREA_ORDER.includes(a)).sort());
  }, [library]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (library ?? [])
      .filter((r) => !area || r.body_area === area)
      .filter((r) => !q || [r.name, r.body_area, r.description ?? '', ...(r.tags ?? [])].join(' ').toLowerCase().includes(q));
  }, [library, query, area]);

  return (
    <Modal title="Add exercises" onClose={onClose} wide>
      <div className="search-input modal-search">
        <Search size={16} />
        <input
          autoFocus
          placeholder="Search by name, body area or tag..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search the exercise library"
        />
      </div>
      <div className="filter-tabs filter-tabs-compact">
        {[null, ...areas].map((a) => (
          <button
            key={a ?? 'all'}
            className={`filter-tab${area === a ? ' filter-tab-active' : ''}`}
            onClick={() => setArea(a)}
          >
            {a ?? 'All'}
          </button>
        ))}
      </div>
      <div className="picker-list">
        {library === null ? <p className="section-sub">Loading library…</p> : null}
        {library && shown.length === 0 ? <p className="section-sub">No exercises match “{query}”.</p> : null}
        {shown.map((ex) => {
          const added = chosen.has(ex.id);
          return (
            <div key={ex.id} className="picker-row">
              <span className="program-swatch" style={{ background: ex.accent_color ?? 'var(--teal)' }} />
              <div className="program-name">
                <div className="program-title">{ex.name}</div>
                <div className="cell-sub">
                  {ex.body_area} · {ex.default_sets} × {ex.default_reps} · ~{ex.est_minutes ?? 5} min ·{' '}
                  {ex.sensor_mode === 'tilt' ? 'tilt' : 'rotation'}
                </div>
              </div>
              <button
                className={added ? 'btn-secondary btn-small' : 'btn-accent btn-small'}
                disabled={added}
                onClick={() => onAdd(ex)}
                aria-label={added ? `${ex.name} added` : `Add ${ex.name}`}
              >
                {added ? <Check size={14} /> : <Plus size={14} />}
                {added ? 'Added' : 'Add'}
              </button>
            </div>
          );
        })}
      </div>
      <div className="modal-actions">
        <button className="btn-primary btn-inline" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
