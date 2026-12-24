/**
 * Pure auth helpers — kept free of Supabase imports so they can be unit
 * tested in the plain-node test environment.
 */

/** Supabase error strings are clear but technical; keep them honest and readable. */
export function humaniseAuthError(message: string): string {
  const map: Record<string, string> = {
    "Invalid login credentials": "That email and password combination was not recognised.",
    "Email not confirmed": "Confirm your email first — check your inbox for the link.",
    "User already registered": "An account with that email already exists — sign in instead.",
    "Password should be at least 6 characters": "Use a password of at least 6 characters.",
    "Signup is disabled": "Sign-ups are disabled on this deployment.",
    "Rate limit exceeded": "Too many attempts — wait a moment and try again.",
  };
  return map[message] ?? message;
}

export type AuthGateDecision =
  /** Session still resolving — show a neutral checking state. */
  | "wait"
  /** Signed in (or keyless local dev) — render the app. */
  | "allow"
  /** Supabase is configured but nobody is signed in. */
  | "redirect-signin"
  /** No Supabase and no dev bypass: authentication cannot work here. */
  | "unavailable";

/**
 * Single source of truth for whether a protected page may render.
 *
 * Supabase configuration always wins over the dev bypass: once a real
 * project is wired up, the app uses real accounts even if the bypass
 * flag is still set, so records never silently land in a fake session.
 */
export function resolveAuthGate(input: {
  supabaseEnabled: boolean;
  devAuthBypass: boolean;
  ready: boolean;
  userId: string | null;
}): AuthGateDecision {
  if (!input.ready) return "wait";
  if (input.supabaseEnabled) return input.userId ? "allow" : "redirect-signin";
  if (input.devAuthBypass) return "allow";
  return "unavailable";
}

/**
 * Only internal paths may be used as a post-sign-in redirect, so a crafted
 * `?next=https://evil.example` cannot turn the auth page into an open redirect.
 */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw;
}
