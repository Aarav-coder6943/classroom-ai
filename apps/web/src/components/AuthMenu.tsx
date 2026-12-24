"use client";

/**
 * Header account control: shows "Sign in" when nobody is authenticated and the
 * signed-in email with a sign-out action otherwise. In keyless local dev it
 * shows the dev-bypass state so the header never lies about who is "signed in".
 */

import Link from "next/link";
import { devAuthBypass, signOut, supabaseEnabled } from "@/lib/supabase";
import { useAuthSession } from "@/lib/useAuthSession";

export default function AuthMenu() {
  const { user, ready } = useAuthSession();

  if (!supabaseEnabled) {
    if (!devAuthBypass) return null;
    return (
      <span className="chip" title="Local development bypass — no real account">
        dev session
      </span>
    );
  }

  if (!ready) {
    return (
      <span className="chip" aria-hidden>
        …
      </span>
    );
  }

  if (!user) {
    return (
      <Link href="/auth" className="btn" style={{ padding: "0.35rem 0.85rem", fontSize: "0.8rem" }}>
        Sign in
      </Link>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="chip" title={user.email ?? user.id}>
        {user.email ?? "signed in"}
      </span>
      <button
        type="button"
        className="btn"
        style={{ padding: "0.35rem 0.85rem", fontSize: "0.8rem" }}
        onClick={() => void signOut()}
      >
        Sign out
      </button>
    </div>
  );
}
