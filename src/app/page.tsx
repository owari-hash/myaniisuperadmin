"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/stores/authStore";

export default function HomePage() {
  const router = useRouter();
  const accessToken = useAuthStore((s) => s.accessToken);

  useEffect(() => {
    if (accessToken) {
      router.replace("/canvas");
    } else {
      router.replace("/login");
    }
  }, [accessToken, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas-bg text-slate-400">
      Redirecting…
    </div>
  );
}
