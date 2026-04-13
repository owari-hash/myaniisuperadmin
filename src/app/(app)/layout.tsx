"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuthStore } from "@/stores/authStore";
import { api } from "@/lib/api";

export default function AppGroupLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);

  useEffect(() => {
    if (!accessToken) {
      router.replace("/login");
    }
  }, [accessToken, router]);

  async function logout() {
    const { accessToken: at, refreshToken } = useAuthStore.getState();
    if (at) {
      try {
        await api.logout(at, refreshToken);
      } catch {
        /* ignore */
      }
    }
    clearSession();
    router.replace("/login");
  }

  if (!accessToken) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas-bg text-slate-400">
        Checking authentication…
      </div>
    );
  }

  const nav = [
    { href: "/canvas", label: "Canvas" },
    { href: "/admin", label: "Admin" },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-canvas-bg">
      <header className="flex items-center justify-between border-b border-canvas-border bg-canvas-panel/80 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-6">
          <span className="text-sm font-semibold text-white">Superadmin</span>
          <nav className="flex gap-1">
            {nav.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-md px-3 py-1.5 text-sm ${
                    active ? "bg-slate-800 text-white" : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span>{user?.email}</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-md border border-canvas-border px-2 py-1 text-slate-200 hover:bg-slate-800"
          >
            Log out
          </button>
        </div>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}
