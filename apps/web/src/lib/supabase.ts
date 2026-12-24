import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { humaniseAuthError } from "./authz";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** True when a real Supabase project is configured for this build. */
export const supabaseEnabled = Boolean(url && anonKey);

/**
 * Local development only — mirrors DEV_AUTH_BYPASS on the backend.
 * When neither Supabase nor the bypass is configured, authentication is
 * unavailable and the UI must say so instead of pretending to be signed in.
 */
export const devAuthBypass = process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === "1";

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!supabaseEnabled) return null;
  if (!client) client = createBrowserClient(url, anonKey);
  return client;
}

/** Bearer token for the FastAPI side: Supabase JWT, or "dev" in bypass mode. */
export async function getSessionToken(): Promise<string> {
  const supabase = getSupabase();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) return data.session.access_token;
    return "";
  }
  return devAuthBypass ? "dev" : "";
}

export type AuthUser = { id: string; email?: string };

export async function getCurrentUser(): Promise<AuthUser | null> {
  const supabase = getSupabase();
  if (supabase) {
    const { data } = await supabase.auth.getUser();
    if (data.user) return { id: data.user.id, email: data.user.email ?? undefined };
    return null;
  }
  return devAuthBypass ? { id: "dev-student", email: undefined } : null;
}

// ---------------------------------------------------------------------------
// Email + password auth (Supabase Auth)
// ---------------------------------------------------------------------------

export type AuthOutcome =
  | { ok: true; needsConfirmation?: boolean }
  | { ok: false; error: string };

/** Sign in with email + password. */
export async function signInWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: "Authentication is not configured on this deployment." };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error: humaniseAuthError(error.message) };
  return { ok: true };
}

/**
 * Create an account. Returns `needsConfirmation` when the project requires
 * email confirmation before the first sign-in (Supabase default).
 */
export async function signUpWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: "Authentication is not configured on this deployment." };
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return { ok: false, error: humaniseAuthError(error.message) };
  if (data.session) return { ok: true };
  return { ok: true, needsConfirmation: true };
}

export async function signOut(): Promise<void> {
  const supabase = getSupabase();
  if (supabase) await supabase.auth.signOut();
}
