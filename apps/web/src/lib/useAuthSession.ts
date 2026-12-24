"use client";

/**
 * Reactive auth session: resolves the current user once on mount, then
 * follows Supabase sign-in/sign-out events. `ready` stays false until the
 * first resolution so pages can distinguish "checking" from "signed out".
 */

import { useEffect, useState } from "react";
import { getSupabase, type AuthUser } from "./supabase";

export type AuthSession = {
  user: AuthUser | null;
  ready: boolean;
};

export function useAuthSession(): AuthSession {
  const [state, setState] = useState<AuthSession>({ user: null, ready: false });

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setState({ user: null, ready: true });
      return;
    }

    let alive = true;

    supabase.auth.getUser().then(({ data }) => {
      if (!alive) return;
      setState({
        user: data.user ? { id: data.user.id, email: data.user.email ?? undefined } : null,
        ready: true,
      });
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      setState({
        user: session?.user
          ? { id: session.user.id, email: session.user.email ?? undefined }
          : null,
        ready: true,
      });
    });

    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return state;
}
