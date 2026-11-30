import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from '../lib/supabase';
import { provisionTherapist } from '../lib/api';
import type { SignUpInput, SignUpResult } from '../lib/api';

type Result = { error: string | null };

// Clinician sign-up is open (no organization code). The backend creates the Supabase user and sets
// its role to 'therapist' server-side. See src/lib/api.ts.
interface AuthValue {
  session: Session | null;
  loading: boolean;
  firstName: string | null;
  signIn: (email: string, password: string) => Promise<Result>;
  /** Creates the account; it can sign in once the emailed confirmation link is clicked. */
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);
const OFFLINE = "We couldn't reach the server. Check your connection and try again.";
// Shown both for a wrong password AND for a deactivated account, so neither case reveals
// whether the account exists or its status (F02 edge cases).
const BLOCKED_OR_WRONG = 'Incorrect email or password, or this account is not active. Contact your administrator if you believe this is an error.';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  // Reject anyone who isn't an active therapist, even if their Supabase credentials are valid
  // (e.g. a patient account, or a therapist who was deactivated after their last sign-in).
  // Filter by id explicitly: RLS also lets a therapist read their patients' rows, so an unfiltered
  // `.single()` fails (and signed the therapist out) as soon as they had a linked patient.
  const rejectIfNotActiveTherapist = useCallback(async (): Promise<string | null> => {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      await supabase.auth.signOut();
      return BLOCKED_OR_WRONG;
    }
    const { data, error } = await supabase.from('users').select('role, active').eq('id', auth.user.id).maybeSingle();
    if (error || !data || data.role !== 'therapist' || data.active === false) {
      await supabase.auth.signOut();
      return BLOCKED_OR_WRONG;
    }
    return null;
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (data.session) {
        const blocked = await rejectIfNotActiveTherapist();
        if (blocked) {
          setSession(null);
          setLoading(false);
          return;
        }
      }
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => sub.subscription.unsubscribe();
  }, [rejectIfNotActiveTherapist]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<Result> => {
      if (!supabaseConfigured) return { error: 'The portal is not connected to the server yet.' };
      try {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) {
          if (error.message.toLowerCase().includes('network') || error.message.toLowerCase().includes('fetch')) {
            return { error: OFFLINE };
          }
          if (error.message.toLowerCase().includes('not confirmed')) {
            return { error: 'Please confirm your email first: open the link we emailed you, then sign in.' };
          }
          // Covers "invalid login credentials" and any other auth error with one generic message.
          return { error: BLOCKED_OR_WRONG };
        }
        const blocked = await rejectIfNotActiveTherapist();
        if (blocked) return { error: blocked };
        return { error: null };
      } catch {
        return { error: OFFLINE };
      }
    },
    [rejectIfNotActiveTherapist],
  );

  const signUp = useCallback((input: SignUpInput): Promise<SignUpResult> => provisionTherapist(input), []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const firstName = (session?.user.user_metadata?.first_name as string | undefined) ?? null;

  const value = useMemo(
    () => ({ session, loading, firstName, signIn, signUp, signOut }),
    [session, loading, firstName, signIn, signUp, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// The provider and its hook belong together; a hook export doesn't affect fast refresh in practice.
// eslint-disable-next-line react/only-export-components
export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
