import { useState } from 'react';
import { Check } from 'lucide-react';
import { Modal } from './Modal';
import { MANUAL_INSTRUCTIONS_MAX, MANUAL_NAME_MAX } from '../lib/api';
import type { ManualFields } from '../lib/programDraft';

/**
 * Add or edit a manual activity: anything the app can't motion-track (a walk, a stretch with a band,
 * icing). The patient sees it in Today's Program and just ticks it off.
 */
export function ManualActivityModal({
  initial,
  patientFirstName,
  onSave,
  onClose,
}: {
  initial: ManualFields | null;
  patientFirstName: string;
  onSave: (fields: ManualFields) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [instructions, setInstructions] = useState(initial?.instructions ?? '');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({ name: name.trim(), instructions: instructions.trim() });
  }

  return (
    <Modal title={initial ? 'Edit manual activity' : 'Add a manual activity'} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="modal-text">
          For anything the app doesn't track with motion sensors. {patientFirstName} will see it in Today's Program and
          check it off once it's done.
        </p>
        <div className="field">
          <label htmlFor="manual-name">Activity</label>
          <input
            id="manual-name"
            required
            autoFocus
            maxLength={MANUAL_NAME_MAX}
            placeholder="e.g. Walk for 10 minutes"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="manual-instructions">Instructions (optional)</label>
          <textarea
            id="manual-instructions"
            rows={4}
            maxLength={MANUAL_INSTRUCTIONS_MAX}
            placeholder="e.g. Green band, 3 sets of 12. Keep your elbows close to your sides."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
          <div className="field-hint">
            {instructions.length}/{MANUAL_INSTRUCTIONS_MAX}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-accent" disabled={!name.trim()}>
            <Check size={15} />
            {initial ? 'Update activity' : 'Add activity'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
