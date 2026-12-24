"use client";

/**
 * Gate for protected pages (/classroom, /exam).
 *
 * While the session resolves it renders a neutral checking state — the
 * children (and their WebSockets) do not mount until access is decided,
 * so an unauthenticated visitor never opens a doomed socket.
 */

import Link from "next/link";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { resolveAuthGate } from "@/lib/authz";
import { devAuthBypass, supabaseEnabled } from "@/lib/supabase";
import { useAuthSession } from "@/lib/useAuthSession";

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuthSession();
  const decision = resolveAuthGate({
    supabaseEnabled,
    devAuthBypass,
    ready,
    userId: user?.id ?? null,
  });
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (decision === "redirect-signin") {
      const next = encodeURIComponent(pathname ?? "/");
      router.replace(`/auth?next=${next}`);
    }
  }, [decision, pathname, router]);

  if (decision === "wait") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="display text-xl">Classroom AI</p>
        <p className="text-sm" style={{ color: "var(--text-mute)" }}>
          Checking your session…
        </p>
      </main>
    );
  }

  if (decision === "redirect-signin") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm" style={{ color: "var(--text-soft)" }}>
          Sign in to continue to <span className="mono">{pathname}</span>.
        </p>
        <Link href={`/auth?next=${encodeURIComponent(pathname ?? "/")}`} className="btn btn-primary">
          Go to sign in
        </Link>
      </main>
    );
  }

  if (decision === "unavailable") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="display text-xl">Authentication unavailable</p>
        <p className="max-w-md text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
          This deployment has neither a Supabase project nor the local development
          bypass configured, so private student records cannot be protected.
          Set <span className="mono">NEXT_PUBLIC_SUPABASE_URL</span> and{" "}
          <span className="mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</span>, or enable{" "}
          <span className="mono">NEXT_PUBLIC_DEV_AUTH_BYPASS=1</span> for a local demo.
        </p>
        <Link href="/" className="btn">
          Back to rooms
        </Link>
      </main>
    );
  }

  return <>{children}</>;
}
