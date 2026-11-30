import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { Logo } from '../components/Logo';
import { formatCode } from '../lib/api';
import type { SignUpInput } from '../lib/api';

const MIN_PASSWORD = 8;

/**
 * Clinician sign-up. The account must confirm its email before it can sign in, and joining an existing
 * office needs that office's join code (code review H1/H2): typing a clinic's name never joins it.
 */
export function SignUpPage() {
  const { session, signUp } = useAuth();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [officeMode, setOfficeMode] = useState<SignUpInput['officeMode']>('join');
  const [officeCode, setOfficeCode] = useState('');
  const [officeName, setOfficeName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ email: string; office: { name: string; join_code: string } | null } | null>(null);

  if (session) return <Navigate to="/" replace />;

  const officeOk =
    officeMode === 'none' ||
    (officeMode === 'join' && officeCode.replace(/[^A-Za-z0-9]/g, '').length === 8) ||
    (officeMode === 'create' && officeName.trim().length > 0);
  const canSubmit =
    firstName.trim().length > 0 && lastName.trim().length > 0 && email.trim().length > 0 &&
    password.length >= MIN_PASSWORD && officeOk && !busy;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await signUp({ firstName, lastName, email, password, officeMode, officeCode, officeName });
    setBusy(false);
    if (res.error) return setError(res.error);
    setDone({ email: email.trim(), office: res.office ?? null });
  }

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <div className="auth-hero-content">
          <div className="logo-row">
            <Logo size={52} />
          </div>
          <h1>
            Kinetic
            <br />
            Clinician Portal
          </h1>
          <p>
            Assign home-exercise programs, monitor real-time motion data, and track adherence
            for every patient on your caseload.
          </p>
        </div>
      </div>
      <div className="auth-form-side">
        {done ? (
          <div className="auth-form" role="status">
            <MailCheck size={40} aria-hidden />
            <h2>Check your email</h2>
            <p className="subtitle">
              We sent a confirmation link to <strong>{done.email}</strong>. Open it, then sign in. (It can take a
              minute to arrive; check spam too.)
            </p>
            {done.office ? (
              <div className="field">
                <label>Your office join code</label>
                <div className="code-box">
                  <span className="code-box-code">{formatCode(done.office.join_code)}</span>
                </div>
                <p className="field-hint">
                  Colleagues at {done.office.name} enter this code when they create their account, so you can transfer
                  patients to each other. You can always find it again on your Patients page.
                </p>
              </div>
            ) : null}
            <Link to="/sign-in" className="btn-primary">
              Go to sign in
            </Link>
          </div>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit}>
            <h2>Create account</h2>
            <p className="subtitle">For licensed physical therapists and care teams.</p>
            {error ? (
              <div className="error-banner" role="alert" aria-live="polite">
                {error}
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="firstName">First name</label>
              <input id="firstName" type="text" autoComplete="given-name" value={firstName}
                onChange={(e) => setFirstName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="lastName">Last name</label>
              <input id="lastName" type="text" autoComplete="family-name" value={lastName}
                onChange={(e) => setLastName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input id="email" type="email" autoComplete="username" placeholder="a.chen@rehabpartners.com"
                value={email} onChange={(e) => setEmail(e.target.value)} required />
              <p className="field-hint">We'll email you a link to confirm it's yours.</p>
            </div>
            <div className="field">
              <label htmlFor="password">Password ({MIN_PASSWORD}+ characters)</label>
              <input id="password" type="password" autoComplete="new-password" value={password}
                onChange={(e) => setPassword(e.target.value)} required minLength={MIN_PASSWORD} />
            </div>
            <fieldset className="field">
              <legend>Your office</legend>
              <label className="radio-row">
                <input type="radio" name="office" checked={officeMode === 'join'} onChange={() => setOfficeMode('join')} />
                Join my clinic's office (I have its code)
              </label>
              <label className="radio-row">
                <input type="radio" name="office" checked={officeMode === 'create'} onChange={() => setOfficeMode('create')} />
                Set up a new office for my clinic
              </label>
              <label className="radio-row">
                <input type="radio" name="office" checked={officeMode === 'none'} onChange={() => setOfficeMode('none')} />
                Skip for now
              </label>
              {officeMode === 'join' ? (
                <>
                  <input id="officeCode" aria-label="Office join code" type="text" placeholder="ABCD-2345" autoComplete="off"
                    value={officeCode} onChange={(e) => setOfficeCode(e.target.value.toUpperCase())} maxLength={9} />
                  <p className="field-hint">A colleague can copy it from their Patients page.</p>
                </>
              ) : null}
              {officeMode === 'create' ? (
                <>
                  <input id="officeName" aria-label="Office or clinic name" type="text" autoComplete="organization"
                    placeholder="Rehab Partners" value={officeName} onChange={(e) => setOfficeName(e.target.value)} />
                  <p className="field-hint">You'll get a join code to share with your colleagues.</p>
                </>
              ) : null}
            </fieldset>
            <button className="btn-primary" type="submit" disabled={!canSubmit}>
              {busy ? 'Creating account…' : 'Create Account'}
            </button>
            <Link to="/sign-in" className="btn-text">
              I already have an account
            </Link>
          </form>
        )}
      </div>
    </div>
  );
}
