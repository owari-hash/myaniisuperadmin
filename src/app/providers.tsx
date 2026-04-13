"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: 1 },
    },
  });
}

function AuthBootstrap({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await useAuthStore.persist.rehydrate();
      const { refreshToken, accessToken, setSession, clearSession } = useAuthStore.getState();
      if (refreshToken && !accessToken) {
        try {
          const tokens = await api.refresh(refreshToken);
          const me = await api.me(tokens.accessToken);
          if (!cancelled) {
            setSession(tokens.accessToken, tokens.refreshToken, me.user);
          }
        } catch {
          if (!cancelled) clearSession();
        }
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas-bg text-slate-300">
        Loading session…
      </div>
    );
  }

  return <>{children}</>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(makeClient);

  return (
    <QueryClientProvider client={client}>
      <AuthBootstrap>{children}</AuthBootstrap>
    </QueryClientProvider>
  );
}
