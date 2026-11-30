import type { ReactNode } from 'react';
import { Sidebar } from './Sidebar';

interface Props {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Kinetic isn't set up for real protected health information yet (no BAA-covered hosting, audit log or
 * data-deletion flow; see docs/compliance.md), so every page says so. Set VITE_DEMO_NOTICE=false to hide
 * it once that work is done.
 */
const DEMO_NOTICE = import.meta.env.VITE_DEMO_NOTICE !== 'false';

/** Sidebar + top bar + content shell used by every signed-in clinician-portal page. */
export function AppShell({ title, subtitle, actions, children }: Props) {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        {DEMO_NOTICE ? (
          <div className="demo-banner" role="note">
            Pilot version: use demo accounts only. Don't enter real patient health information yet.
          </div>
        ) : null}
        <header className="app-topbar">
          <div>
            <h1>{title}</h1>
            {subtitle ? <p className="app-topbar-subtitle">{subtitle}</p> : null}
          </div>
          {actions ? <div className="app-topbar-actions">{actions}</div> : null}
        </header>
        <div className="app-content">{children}</div>
      </div>
    </div>
  );
}
