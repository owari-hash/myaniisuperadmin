"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { useProjectStore } from "@/stores/projectStore";

export default function LoginPage() {
  const router = useRouter();
  const setSession = useAuthStore((s) => s.setSession);
  const setProject = useProjectStore((s) => s.setSelectedProjectName);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(email, password);
      const me = await api.me(res.accessToken);
      setSession(res.accessToken, res.refreshToken, me.user);
      const first = me.user.projects?.[0]?.projectName;
      if (first) setProject(first);
      router.replace("/canvas");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-canvas-bg via-[#0d141c] to-black px-4">
      <div className="w-full max-w-md rounded-2xl border border-canvas-border bg-canvas-panel/90 p-8 shadow-2xl backdrop-blur">
        <h1 className="text-2xl font-semibold tracking-tight text-white">CMS Superadmin</h1>
        <p className="mt-1 text-sm text-slate-400">Sign in to manage projects and the component canvas.</p>
        <form className="mt-8 space-y-4" onSubmit={onSubmit}>
          <div>
            <label className="block text-xs font-medium uppercase tracking-wide text-slate-500">Email</label>
            <input
              className="mt-1 w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none ring-canvas-accent focus:ring-2"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium uppercase tracking-wide text-slate-500">Password</label>
            <input
              className="mt-1 w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none ring-canvas-accent focus:ring-2"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error ? <p className="text-sm text-red-400">{error}</p> : null}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-sky-500 py-2.5 text-sm font-medium text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="mt-6 text-center text-xs text-slate-500">
          <Link href="/canvas" className="text-sky-400 hover:underline">
            Canvas
          </Link>
          {" · "}
          <Link href="/admin" className="text-sky-400 hover:underline">
            Admin
          </Link>
        </p>
      </div>
    </div>
  );
}
