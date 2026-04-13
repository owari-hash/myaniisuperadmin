"use client";

import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, getApiBaseUrl } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { useProjectStore } from "@/stores/projectStore";

export default function AdminPage() {
  const accessToken = useAuthStore((s) => s.accessToken)!;
  const selected = useProjectStore((s) => s.selectedProjectName);
  const setProject = useProjectStore((s) => s.setSelectedProjectName);
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [deleteName, setDeleteName] = useState(selected || "");

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.listProjects(accessToken),
    enabled: !!accessToken,
  });

  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: () => api.listUsers(accessToken),
    enabled: !!accessToken,
  });

  const generateMut = useMutation({
    mutationFn: (projectName: string) => api.generateProject(accessToken, projectName),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects"] }),
  });

  const deleteMut = useMutation({
    mutationFn: (projectName: string) => api.deleteProject(accessToken, projectName),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      if (selected === deleteName) setProject(null);
    },
  });

  function onGenerate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    generateMut.mutate(name.trim());
  }

  function onDelete(e: FormEvent) {
    e.preventDefault();
    if (!deleteName.trim()) return;
    if (!window.confirm(`Delete project "${deleteName}"? This cannot be undone.`)) return;
    deleteMut.mutate(deleteName.trim());
  }

  const base = getApiBaseUrl();
  const docPaths = [
    { label: "Auth login", path: "/core/auth/login", method: "POST" },
    { label: "Auth refresh", path: "/core/auth/refresh", method: "POST" },
    { label: "Auth me", path: "/core/auth/me", method: "GET" },
    { label: "Projects list", path: "/core/projects", method: "GET" },
    { label: "Projects generate", path: "/core/projects/generate", method: "POST" },
    { label: "Content-admin blocks", path: "/content-admin/blocks", method: "GET" },
    { label: "Content-admin blocks tree", path: "/content-admin/blocks/tree", method: "GET" },
    { label: "Content-admin component-types", path: "/content-admin/component-types", method: "GET" },
    { label: "Content-admin text merge", path: "/content-admin/blocks/:instanceId/text", method: "POST" },
    { label: "Core components", path: "/core/components", method: "GET" },
    { label: "Core component canvas-layout", path: "/core/components/:instanceId/canvas-layout", method: "PATCH" },
    { label: "Core components tree", path: "/core/components/tree", method: "GET" },
    { label: "Designs by project", path: "/core/designs/:name", method: "GET" },
    { label: "Users (superadmin)", path: "/core/users", method: "GET" },
    { label: "Permissions", path: "/core/permissions", method: "GET" },
    { label: "Infra servers", path: "/infrastructure/servers", method: "GET" },
    { label: "Infra domains", path: "/infrastructure/domains", method: "GET" },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-10 px-4 py-8">
      <div>
        <h1 className="text-2xl font-semibold text-white">Admin</h1>
        <p className="mt-1 text-sm text-slate-400">Generate or remove sites and browse API surface.</p>
      </div>

      <section className="grid gap-8 md:grid-cols-2">
        <div className="rounded-xl border border-canvas-border bg-canvas-panel p-6">
          <h2 className="text-lg font-medium text-white">Generate project</h2>
          <p className="mt-1 text-xs text-slate-500">POST {base}/core/projects/generate (superadmin)</p>
          <form className="mt-4 space-y-3" onSubmit={onGenerate}>
            <input
              className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm"
              placeholder="project name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="submit"
              disabled={generateMut.isPending}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {generateMut.isPending ? "Generating…" : "Generate"}
            </button>
            {generateMut.isError ? (
              <p className="text-sm text-red-400">{(generateMut.error as Error).message}</p>
            ) : null}
            {generateMut.isSuccess ? (
              <p className="text-sm text-emerald-400">Created {generateMut.data.project?.name ?? name}</p>
            ) : null}
          </form>
        </div>

        <div className="rounded-xl border border-canvas-border bg-canvas-panel p-6">
          <h2 className="text-lg font-medium text-white">Delete project</h2>
          <p className="mt-1 text-xs text-slate-500">DELETE {base}/core/projects/:name (superadmin)</p>
          <form className="mt-4 space-y-3" onSubmit={onDelete}>
            <input
              className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm"
              placeholder="project name"
              value={deleteName}
              onChange={(e) => setDeleteName(e.target.value)}
            />
            <button
              type="submit"
              disabled={deleteMut.isPending}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-50"
            >
              {deleteMut.isPending ? "Deleting…" : "Delete"}
            </button>
            {deleteMut.isError ? (
              <p className="text-sm text-red-400">{(deleteMut.error as Error).message}</p>
            ) : null}
          </form>
        </div>
      </section>

      <section className="rounded-xl border border-canvas-border bg-canvas-panel p-6">
        <h2 className="text-lg font-medium text-white">Projects</h2>
        <ul className="mt-4 max-h-64 space-y-2 overflow-auto text-sm">
          {(projectsQuery.data?.projects ?? []).map((p) => (
            <li
              key={String(p.name)}
              className="flex items-center justify-between rounded-lg border border-canvas-border/60 bg-canvas-bg/50 px-3 py-2"
            >
              <span className="font-mono text-slate-200">{String(p.name)}</span>
              <button
                type="button"
                className="text-xs text-sky-400 hover:underline"
                onClick={() => setProject(String(p.name))}
              >
                Select for canvas
              </button>
            </li>
          ))}
        </ul>
        {projectsQuery.isLoading ? <p className="mt-2 text-xs text-slate-500">Loading…</p> : null}
        {projectsQuery.isError ? (
          <p className="mt-2 text-xs text-red-400">{(projectsQuery.error as Error).message}</p>
        ) : null}
      </section>

      <section className="rounded-xl border border-canvas-border bg-canvas-panel p-6">
        <h2 className="text-lg font-medium text-white">Users</h2>
        <p className="mt-1 text-xs text-slate-500">GET {base}/core/users (superadmin)</p>
        <ul className="mt-3 max-h-48 space-y-1 overflow-auto text-sm">
          {(usersQuery.data?.users ?? []).map((u) => (
            <li key={String(u.email)} className="flex justify-between rounded border border-canvas-border/50 bg-canvas-bg/40 px-2 py-1 font-mono text-slate-300">
              <span>{String(u.email)}</span>
              <span className="text-slate-500">{String(u.role ?? "")}</span>
            </li>
          ))}
        </ul>
        {usersQuery.isLoading ? <p className="mt-2 text-xs text-slate-500">Loading users…</p> : null}
        {usersQuery.isError ? (
          <p className="mt-2 text-xs text-red-400">{(usersQuery.error as Error).message}</p>
        ) : null}
      </section>

      <section className="rounded-xl border border-canvas-border bg-canvas-panel p-6">
        <h2 className="text-lg font-medium text-white">API v2 paths</h2>
        <p className="mt-1 text-sm text-slate-400">
          Base URL: <code className="rounded bg-canvas-bg px-1 py-0.5 text-sky-300">{base}</code>
          . Project-scoped routes need <code className="text-sky-300">Authorization: Bearer …</code> and{" "}
          <code className="text-sky-300">x-project-id</code>.
        </p>
        <ul className="mt-4 divide-y divide-canvas-border text-sm">
          {docPaths.map((d) => (
            <li key={d.path} className="flex flex-wrap items-center gap-2 py-2">
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-amber-200">{d.method}</span>
              <span className="font-mono text-slate-300">
                {base}
                {d.path}
              </span>
              <span className="text-slate-500">— {d.label}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
