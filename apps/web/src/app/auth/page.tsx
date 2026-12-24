"use client";

/**
 * Email + password auth for Classroom AI.
 *
 * One form, two modes (sign in / create account). Honest states throughout:
 * validation errors, Supabase errors in plain language, and the
 * email-confirmation step this project requires before first sign-in.
 */

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { safeNextPath } from "@/lib/authz";
import {
  devAuthBypass,
  signInWithEmail,
  signOut,
  signUpWithEmail,
  supabaseEnabled,
} from "@/lib/supabase";
import { useAuthSession } from "@/lib/useAuthSession";
import ThemeToggle from "@/components/ThemeToggle";

type Mode = "signin" | "signup";
type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "error"; message: string }
  | { kind: "confirm"; message: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `useSearchParams` must sit under a Suspense boundary to keep `next build` happy. */
export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh items-center justify-center">
          <p className="text-sm" style={{ color: "var(--text-mute)" }}>
            Loading…
          </p>
        </main>
      }
    >
      <AuthForm />
    </Suspense>
  );
}

function AuthForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const { user, ready } = useAuthSession();

  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const emailError = touched && !EMAIL_RE.test(email.trim()) ? "Enter a valid email address." : null;
  const passwordError =
    touched && password.length < 6 ? "Passwords need at least 6 characters." : null;

  // already signed in (or keyless dev mode): skip the form
  useEffect(() => {
    if (!ready) return;
    if (user || (!supabaseEnabled && devAuthBypass)) router.replace(next);
  }, [ready, user, next, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!EMAIL_RE.test(email.trim()) || password.length < 6) return;

    setStatus({ kind: "busy" });
    const result =
      mode === "signin"
        ? await signInWithEmail(email.trim(), password)
        : await signUpWithEmail(email.trim(), password);

    if (!result.ok) {
      setStatus({ kind: "error", message: result.error });
      return;
    }
    if (result.needsConfirmation) {
      setStatus({
        kind: "confirm",
        message:
          "Almost there — check your inbox for a confirmation link, then sign in with this account.",
      });
      setMode("signin");
      return;
    }
    router.replace(next);
  }

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setStatus({ kind: "idle" });
    setTouched(false);
  }

  if (!supabaseEnabled && !devAuthBypass) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6">
        <h1 className="display text-3xl">Sign in</h1>
        <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
          Authentication is not configured on this deployment. Set{" "}
          <span className="mono">NEXT_PUBLIC_SUPABASE_URL</span> and{" "}
          <span className="mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</span> in{" "}
          <span className="mono">apps/web/.env.local</span>, or enable the local
          development bypass.
        </p>
        <Link href="/" className="btn mt-6 self-start">
          Back to rooms
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-10">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <p className="label" style={{ marginBottom: "0.4rem" }}>
            Cambridge IGCSE · 0606 · 0620 · 0625
          </p>
          <h1 className="display text-3xl leading-tight">
            {mode === "signin" ? "Welcome back" : "Create your account"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
            {mode === "signin"
              ? "Your lessons, mistakes and progress follow you across devices."
              : "One account keeps your academic record private and portable."}
          </p>
        </div>
        <ThemeToggle />
      </div>

      <form className="panel flex flex-col gap-4 p-6" onSubmit={submit} noValidate>
        <div>
          <label className="label" htmlFor="auth-email">
            Email
          </label>
          <input
            id="auth-email"
            className="field mt-1.5"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? "auth-email-error" : undefined}
            required
          />
          {emailError && (
            <p id="auth-email-error" className="mt-1 text-xs" style={{ color: "var(--bad)" }} role="alert">
              {emailError}
            </p>
          )}
        </div>

        <div>
          <label className="label" htmlFor="auth-password">
            Password
          </label>
          <input
            id="auth-password"
            className="field mt-1.5"
            type="password"
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            placeholder="At least 6 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? "auth-password-error" : undefined}
            required
          />
          {passwordError && (
            <p
              id="auth-password-error"
              className="mt-1 text-xs"
              style={{ color: "var(--bad)" }}
              role="alert"
            >
              {passwordError}
            </p>
          )}
        </div>

        {status.kind === "error" && (
          <p className="text-sm" style={{ color: "var(--bad)" }} role="alert">
            {status.message}
          </p>
        )}
        {status.kind === "confirm" && (
          <p className="text-sm" style={{ color: "var(--warn)" }} role="status">
            {status.message}
          </p>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          style={{ padding: "0.65rem 1.2rem" }}
          disabled={status.kind === "busy"}
        >
          {status.kind === "busy"
            ? "Working…"
            : mode === "signin"
              ? "Sign in"
              : "Create account"}
        </button>

        <p className="text-xs" style={{ color: "var(--text-mute)" }}>
          {mode === "signin" ? (
            <>
              New here?{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                style={{ color: "var(--accent)" }}
                onClick={() => switchMode("signup")}
              >
                Create an account
              </button>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                style={{ color: "var(--accent)" }}
                onClick={() => switchMode("signin")}
              >
                Sign in
              </button>
            </>
          )}
        </p>
      </form>

      <div className="mt-5 flex items-center justify-between gap-3">
        <Link href="/" className="text-xs underline underline-offset-2" style={{ color: "var(--text-mute)" }}>
          Back to rooms
        </Link>
        {user && (
          <button
            type="button"
            className="text-xs underline underline-offset-2"
            style={{ color: "var(--text-mute)" }}
            onClick={async () => {
              await signOut();
              setStatus({ kind: "idle" });
            }}
          >
            Sign out {user.email ? `(${user.email})` : ""}
          </button>
        )}
      </div>
    </main>
  );
}
