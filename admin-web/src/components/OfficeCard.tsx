import { useEffect, useState } from 'react';
import { Building2, Check, Copy } from 'lucide-react';
import { formatCode, listColleagues } from '../lib/api';
import type { Office } from '../lib/api';

/**
 * Your office and its join code. Colleagues enter the code when they create their account; that's the
 * only way to join an office (code review H2), so they appear as transfer targets for each other.
 */
export function OfficeCard() {
  const [office, setOffice] = useState<Office | null>(null);
  const [count, setCount] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listColleagues().then(({ data }) => {
      if (cancelled || !data) return;
      setOffice(data.office);
      setCount(data.colleagues.length);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!office?.join_code) return null;
  const code = formatCode(office.join_code);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked: the code is on screen */
    }
  }

  return (
    <section className="stat-card office-card" aria-label="Your office">
      <Building2 size={22} aria-hidden />
      <div>
        <div className="name">{office.name ?? 'Your office'}</div>
        <div className="cell-sub">
          {count === 0 ? 'Just you so far.' : `${count} colleague${count === 1 ? '' : 's'}.`} New colleagues enter this code
          when they create their account.
        </div>
      </div>
      <div className="code-box">
        <span className="code-box-code">{code}</span>
        <button className="btn-secondary" onClick={copy}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? 'Copied' : 'Copy code'}
        </button>
      </div>
    </section>
  );
}
