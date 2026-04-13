"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CMSPage, type WebsiteDesign, type ComponentInstance } from "@cms-builder/core";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { useProjectStore } from "@/stores/projectStore";
import { collectTreeNodes, flattenTree } from "@/lib/tree";
import type { TreeNode } from "@/lib/api";
import { layoutWithDagre } from "@/lib/dagreLayout";

const nodeTypes = {
  component: ComponentFlowNode,
};

/** HTML5 drag types for palette → preview and preview block moves */
const MIME_PALETTE = "application/x-cms-superadmin-type";
const MIME_MOVE = "application/x-cms-superadmin-move";
/** 1 = full-size live template; coordinates match saved `_canvas` px */
const PREVIEW_SCALE = 1;

function clientToPreviewCanvasCoords(
  clientX: number,
  clientY: number,
  scrollEl: HTMLElement,
  scale: number,
): { x: number; y: number } {
  const rect = scrollEl.getBoundingClientRect();
  const x = (clientX - rect.left + scrollEl.scrollLeft) / scale;
  const y = (clientY - rect.top + scrollEl.scrollTop) / scale;
  return { x, y };
}

function previewDropKind(dt: DataTransfer): "palette" | "move" | null {
  const types = Array.from(dt.types || []);
  if (types.includes(MIME_PALETTE)) return "palette";
  if (types.includes(MIME_MOVE)) return "move";
  return null;
}

function ComponentFlowNode({ data, selected }: NodeProps) {
  return (
    <div
      className={`min-w-[200px] rounded-lg border px-3 py-2 shadow-xl transition-colors ${
        selected ? "border-sky-400 bg-slate-900" : "border-slate-600 bg-canvas-panel"
      }`}
    >
      <Handle type="target" position={Position.Top} className="!bg-sky-400" />
      <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-300">
        {String(data.componentType ?? "")}
      </div>
      <div className="mt-1 font-mono text-[10px] text-slate-400 break-all">{String(data.instanceId ?? "")}</div>
      <Handle type="source" position={Position.Bottom} className="!bg-sky-400" />
    </div>
  );
}

function snapValue(v: number, grid: number) {
  return Math.round(v / grid) * grid;
}

function treeToGraph(roots: TreeNode[]): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  let i = 0;
  function visit(node: TreeNode, parentId: string | null, edgeSlot: string | null = null) {
    const props = (node.props || {}) as Record<string, unknown>;
    const c = props._canvas as { x?: number; y?: number; w?: number; h?: number } | undefined;
    const x = typeof c?.x === "number" ? c.x : (i % 4) * 240;
    const y = typeof c?.y === "number" ? c.y : Math.floor(i / 4) * 120;
    i += 1;
    nodes.push({
      id: node.instanceId,
      type: "component",
      position: { x, y },
      data: {
        instanceId: node.instanceId,
        componentType: node.componentType,
        pageRoute: node.pageRoute,
        props,
        raw: node,
      },
    });
    if (parentId) {
      edges.push({
        id: `${parentId}->${node.instanceId}`,
        source: parentId,
        target: node.instanceId,
        label: edgeSlot || "default",
        labelStyle: { fill: "#94a3b8", fontSize: 10 },
      });
    }
    for (const slot of node.children || []) {
      const slotName = slot.slot || "default";
      for (const child of slot.components || []) {
        visit(child, node.instanceId, slotName);
      }
    }
  }
  for (const r of roots || []) visit(r, null);
  return { nodes, edges };
}

function incomingParent(edges: Edge[], id: string): string | null {
  const e = edges.find((x) => x.target === id);
  return e ? e.source : null;
}

function CanvasInner() {
  const accessToken = useAuthStore((s) => s.accessToken)!;
  const selectedProject = useProjectStore((s) => s.selectedProjectName);
  const setSelectedProject = useProjectStore((s) => s.setSelectedProjectName);
  const qc = useQueryClient();
  const { fitView } = useReactFlow();

  const [pageRoute, setPageRoute] = useState("/");
  const [showGrid, setShowGrid] = useState(true);
  const [showRulers, setShowRulers] = useState(false);
  const [snap, setSnap] = useState(true);
  const [reparentSlot, setReparentSlot] = useState("default");
  const [primaryColor, setPrimaryColor] = useState("#3b82f6");
  const [secondaryColor, setSecondaryColor] = useState("#1f2937");
  const [pageBackground, setPageBackground] = useState("");
  const [fontFamily, setFontFamily] = useState("Inter");
  const [siteDarkMode, setSiteDarkMode] = useState(true);
  const [inspectOrder, setInspectOrder] = useState("");
  const [inspectTitle, setInspectTitle] = useState("");
  const [inspectSubtitle, setInspectSubtitle] = useState("");
  const [inspectTextColor, setInspectTextColor] = useState("");
  const [inspectFontSize, setInspectFontSize] = useState("");
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const [previewDragOver, setPreviewDragOver] = useState(false);
  const [showStructureGraph, setShowStructureGraph] = useState(false);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const grid = 24;

  const projectsQuery = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.listProjects(accessToken),
    enabled: !!accessToken,
  });

  useEffect(() => {
    const list = projectsQuery.data?.projects ?? [];
    if (!selectedProject && list.length > 0) {
      setSelectedProject(String(list[0].name));
    }
  }, [projectsQuery.data?.projects, selectedProject, setSelectedProject]);

  const treeQuery = useQuery({
    queryKey: ["blocks-tree", selectedProject, pageRoute],
    queryFn: () => api.contentAdminBlocksTree(accessToken, selectedProject!, pageRoute),
    enabled: !!accessToken && !!selectedProject && !!pageRoute,
  });

  const typesQuery = useQuery({
    queryKey: ["component-types", selectedProject],
    queryFn: () => api.contentAdminComponentTypes(accessToken, selectedProject!),
    enabled: !!accessToken && !!selectedProject,
  });

  const designQuery = useQuery({
    queryKey: ["design", selectedProject],
    queryFn: () => api.getDesign(accessToken, selectedProject!),
    enabled: !!selectedProject,
  });

  const routesQuery = useQuery({
    queryKey: ["block-routes", selectedProject],
    queryFn: async () => {
      const data = await api.contentAdminBlocks(accessToken, selectedProject!);
      const set = new Set<string>();
      for (const c of data.components || []) {
        if (c.pageRoute) set.add(String(c.pageRoute));
      }
      return [...set].sort((a, b) => a.localeCompare(b));
    },
    enabled: !!accessToken && !!selectedProject,
  });

  useEffect(() => {
    const theme = designQuery.data?.design?.theme;
    if (!theme || typeof theme !== "object") return;
    if (typeof theme.primaryColor === "string" && theme.primaryColor.trim()) {
      setPrimaryColor(theme.primaryColor.trim());
    }
    if (typeof theme.secondaryColor === "string" && theme.secondaryColor.trim()) {
      setSecondaryColor(theme.secondaryColor.trim());
    }
    if (typeof theme.fontFamily === "string" && theme.fontFamily.trim()) {
      setFontFamily(theme.fontFamily.trim());
    }
    if (typeof theme.pageBackground === "string") {
      setPageBackground(theme.pageBackground);
    }
    if (typeof theme.darkMode === "boolean") {
      setSiteDarkMode(theme.darkMode);
    }
  }, [
    designQuery.data?.design?.updatedAt,
    designQuery.data?.design?.projectName,
    selectedProject,
  ]);

  const designPatchMut = useMutation({
    mutationFn: () =>
      api.patchDesign(accessToken, selectedProject!, selectedProject!, {
        "theme.primaryColor": primaryColor,
        "theme.secondaryColor": secondaryColor,
        "theme.fontFamily": fontFamily,
        "theme.darkMode": siteDarkMode,
        "theme.pageBackground": pageBackground.trim(),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["design", selectedProject] });
    },
  });

  const initial = useMemo(() => treeToGraph(treeQuery.data?.components ?? []), [treeQuery.data?.components]);
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);

  useEffect(() => {
    const g = treeToGraph(treeQuery.data?.components ?? []);
    setNodes(g.nodes);
    setEdges(g.edges);
    requestAnimationFrame(() => fitView({ padding: 0.2 }));
  }, [treeQuery.data?.components, setNodes, setEdges, fitView]);

  const createMut = useMutation({
    mutationFn: (body: Parameters<typeof api.createComponent>[2]) =>
      api.createComponent(accessToken, selectedProject!, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }),
  });

  const deleteMut = useMutation({
    mutationFn: (instanceId: string) => api.deleteComponent(accessToken, selectedProject!, instanceId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }),
  });

  const reorderMut = useMutation({
    mutationFn: (instances: Array<{ instanceId: string; order: number }>) =>
      api.reorderComponents(accessToken, selectedProject!, instances),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }),
  });

  const patchOrderMut = useMutation({
    mutationFn: (args: { instanceId: string; order: number }) =>
      api.patchComponent(accessToken, selectedProject!, args.instanceId, { order: args.order }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }),
  });

  const textFieldsMut = useMutation({
    mutationFn: (args: { instanceId: string; fields: Record<string, string | number> }) =>
      api.postContentAdminText(accessToken, selectedProject!, args.instanceId, args.fields),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }),
  });

  const patchPropsMut = useMutation({
    mutationFn: (args: { instanceId: string; props: Record<string, unknown> }) =>
      api.patchComponent(accessToken, selectedProject!, args.instanceId, { props: args.props }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }),
  });

  const handlePreviewDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setPreviewDragOver(false);
      const scrollEl = previewScrollRef.current;
      if (!scrollEl || !selectedProject || !accessToken) return;
      const kind = previewDropKind(e.dataTransfer);
      if (!kind) return;
      let { x, y } = clientToPreviewCanvasCoords(e.clientX, e.clientY, scrollEl, PREVIEW_SCALE);
      if (snap) {
        x = snapValue(x, grid);
        y = snapValue(y, grid);
      }
      try {
        if (kind === "palette") {
          const componentType = e.dataTransfer.getData(MIME_PALETTE).trim();
          if (!componentType) return;
          await createMut.mutateAsync({
            componentType,
            pageRoute,
            parentId: null,
            slot: null,
            props: { _canvas: { x, y } },
          });
          return;
        }
        const instanceId = e.dataTransfer.getData(MIME_MOVE);
        if (!instanceId) return;
        await api.patchComponentCanvasLayout(accessToken, selectedProject, instanceId, { x, y });
        await qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] });
      } catch {
        await qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] });
      }
    },
    [accessToken, createMut, grid, pageRoute, qc, selectedProject, snap],
  );

  useEffect(() => {
    const onEnd = () => setPreviewDragOver(false);
    window.addEventListener("dragend", onEnd);
    return () => window.removeEventListener("dragend", onEnd);
  }, []);

  const onConnect = useCallback(
    async (c: Connection) => {
      if (!c.source || !c.target || !selectedProject) return;
      if (c.source === c.target) return;
      setEdges((eds) => addEdge({ ...c, id: `${c.source}->${c.target}` }, eds));
      try {
        await api.patchComponent(accessToken, selectedProject, c.target, {
          parentId: c.source,
          slot: reparentSlot || "default",
        });
        await qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] });
      } catch {
        qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] });
      }
    },
    [accessToken, selectedProject, pageRoute, qc, reparentSlot, setEdges],
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      let x = node.position.x;
      let y = node.position.y;
      if (snap) {
        x = snapValue(x, grid);
        y = snapValue(y, grid);
        setNodes((nds) => nds.map((n) => (n.id === node.id ? { ...n, position: { x, y } } : n)));
      }
      void api
        .patchComponentCanvasLayout(accessToken, selectedProject!, String(node.data.instanceId), { x, y })
        .then(() => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }))
        .catch(() => qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] }));
    },
    [accessToken, grid, pageRoute, qc, selectedProject, setNodes, snap],
  );

  const runDagre = useCallback(() => {
    setNodes((nds) => layoutWithDagre(nds, edges, "TB"));
    requestAnimationFrame(() => fitView({ padding: 0.2 }));
  }, [edges, fitView, setNodes]);

  const persistDagrePositions = useCallback(async () => {
    const laid = layoutWithDagre(nodes, edges, "TB");
    setNodes(laid);
    if (!selectedProject) return;
    await Promise.all(
      laid.map((n) =>
        api.patchComponentCanvasLayout(accessToken, selectedProject, String(n.data.instanceId), {
          x: n.position.x,
          y: n.position.y,
        }),
      ),
    );
    await qc.invalidateQueries({ queryKey: ["blocks-tree", selectedProject, pageRoute] });
  }, [accessToken, edges, nodes, pageRoute, qc, selectedProject, setNodes]);

  const syncSiblingOrder = useCallback(() => {
    const byParent = new Map<string | null, Node[]>();
    for (const n of nodes) {
      const p = incomingParent(edges, n.id);
      const key = p;
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key)!.push(n);
    }
    const instances: Array<{ instanceId: string; order: number }> = [];
    byParent.forEach((group) => {
      const sorted = [...group].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
      sorted.forEach((n, idx) => instances.push({ instanceId: n.id, order: idx }));
    });
    if (instances.length) reorderMut.mutate(instances);
  }, [edges, nodes, reorderMut]);

  async function addComponentType(componentType: string) {
    if (!selectedProject) return;
    const parentId = selectedInstanceId;
    const graphNode = parentId ? nodes.find((n) => n.id === parentId) : null;
    const baseX = graphNode ? graphNode.position.x + 40 : 120;
    const baseY = graphNode ? graphNode.position.y + 140 : 120;
    const x = snap ? snapValue(baseX, grid) : baseX;
    const y = snap ? snapValue(baseY, grid) : baseY;
    await createMut.mutateAsync({
      componentType,
      pageRoute,
      parentId,
      slot: parentId ? "default" : null,
      props: { _canvas: { x, y } },
    });
  }

  const flatComponents: ComponentInstance[] = useMemo(() => {
    const roots = treeQuery.data?.components ?? [];
    return flattenTree(roots);
  }, [treeQuery.data?.components]);

  const selectedForInspector = useMemo(() => {
    if (!selectedInstanceId) return null;
    const roots = treeQuery.data?.components ?? [];
    return collectTreeNodes(roots).find((n) => n.instanceId === selectedInstanceId) ?? null;
  }, [treeQuery.data?.components, selectedInstanceId]);

  useEffect(() => {
    const raw = selectedForInspector;
    if (!raw) {
      setInspectOrder("");
      setInspectTitle("");
      setInspectSubtitle("");
      setInspectTextColor("");
      setInspectFontSize("");
      return;
    }
    setInspectOrder(String(raw.order ?? 0));
    const p = (raw.props || {}) as Record<string, unknown>;
    setInspectTitle(typeof p.title === "string" ? p.title : "");
    setInspectSubtitle(typeof p.subtitle === "string" ? p.subtitle : "");
    setInspectTextColor(typeof p.textColor === "string" ? p.textColor : "");
    const fs = p.fontSize;
    setInspectFontSize(
      typeof fs === "number" && Number.isFinite(fs)
        ? String(fs)
        : typeof fs === "string"
          ? fs
          : "",
    );
  }, [selectedForInspector?.instanceId]);

  useEffect(() => {
    if (!selectedInstanceId) return;
    const exists = flatComponents.some((c) => c.instanceId === selectedInstanceId);
    if (!exists) setSelectedInstanceId(null);
  }, [flatComponents, selectedInstanceId]);

  useEffect(() => {
    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        selected: Boolean(selectedInstanceId && n.id === selectedInstanceId),
      })),
    );
  }, [selectedInstanceId, treeQuery.data?.components, setNodes]);

  const design: WebsiteDesign | null = useMemo(() => {
    const d = designQuery.data?.design;
    if (!d || !selectedProject) return null;
    const theme = d.theme || {
      primaryColor: "#3b82f6",
      secondaryColor: "#1f2937",
      fontFamily: "Inter",
      darkMode: true,
      customTokens: {},
    };
    const customTokens: Record<string, string> =
      theme.customTokens && typeof theme.customTokens === "object" && !(theme.customTokens instanceof Map)
        ? (theme.customTokens as Record<string, string>)
        : theme.customTokens instanceof Map
          ? Object.fromEntries(Array.from(theme.customTokens.entries()) as [string, string][])
          : {};
    const pageBg =
      typeof theme.pageBackground === "string" && theme.pageBackground.trim()
        ? theme.pageBackground.trim()
        : undefined;
    return {
      projectName: d.projectName || selectedProject,
      domain: d.domain,
      theme: {
        primaryColor: theme.primaryColor,
        secondaryColor: theme.secondaryColor,
        fontFamily: theme.fontFamily,
        darkMode: theme.darkMode ?? true,
        ...(pageBg ? { pageBackground: pageBg } : {}),
        customTokens,
      },
      pages: (d.pages || []).map((p) => ({
        route: p.route,
        title: p.title ?? "",
        description: p.description ?? "",
        components: [],
      })),
      updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : new Date().toISOString(),
    };
  }, [designQuery.data?.design, selectedProject]);

  useEffect(() => {
    const root = previewScrollRef.current;
    if (!root || !design) return;
    const onStart = (ev: DragEvent) => {
      const t = ev.currentTarget as HTMLElement;
      const id = t.getAttribute("data-instance-id");
      if (!id || !ev.dataTransfer) return;
      ev.stopPropagation();
      ev.dataTransfer.setData(MIME_MOVE, id);
      ev.dataTransfer.effectAllowed = "move";
    };
    const els = root.querySelectorAll<HTMLElement>("[data-instance-id]");
    els.forEach((el) => {
      el.setAttribute("draggable", "true");
      el.addEventListener("dragstart", onStart);
    });
    return () => {
      els.forEach((el) => {
        el.removeAttribute("draggable");
        el.removeEventListener("dragstart", onStart);
      });
    };
  }, [design, treeQuery.data?.components, treeQuery.dataUpdatedAt]);

  useEffect(() => {
    const root = previewScrollRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>("[data-live-editor-selected]").forEach((el) => {
      el.removeAttribute("data-live-editor-selected");
      el.style.outline = "";
      el.style.outlineOffset = "";
    });
    if (!selectedInstanceId) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(selectedInstanceId)
        : selectedInstanceId.replace(/"/g, '\\"');
    const el = root.querySelector<HTMLElement>(`[data-instance-id="${escaped}"]`);
    if (el) {
      el.setAttribute("data-live-editor-selected", "1");
      el.style.outline = "2px solid rgb(56, 189, 248)";
      el.style.outlineOffset = "2px";
    }
  }, [selectedInstanceId, treeQuery.data?.components]);

  useEffect(() => {
    if (!showStructureGraph) return;
    const id = requestAnimationFrame(() => fitView({ padding: 0.15 }));
    return () => cancelAnimationFrame(id);
  }, [showStructureGraph, treeQuery.data?.components, fitView]);

  const typeEntries = (typesQuery.data?.components ?? []) as Array<{ type?: string; name?: string }>;

  return (
    <div className="flex h-[calc(100vh-52px)] min-h-[560px]">
      <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-r border-canvas-border bg-canvas-panel p-3">
        <div className="space-y-2 text-xs">
          <label className="block text-slate-500">Project</label>
          <select
            className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 text-slate-100"
            value={selectedProject ?? ""}
            onChange={(e) => setSelectedProject(e.target.value || null)}
          >
            <option value="">Select project</option>
            {(projectsQuery.data?.projects ?? []).map((p) => (
              <option key={String(p.name)} value={String(p.name)}>
                {String(p.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-4 space-y-2 text-xs">
          <label className="block text-slate-500">pageRoute</label>
          <select
            className="mb-2 w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 font-mono text-slate-100"
            value={routesQuery.data?.includes(pageRoute) ? pageRoute : ""}
            onChange={(e) => setPageRoute(e.target.value || "/")}
          >
            <option value="">Custom (use field below)</option>
            {(routesQuery.data ?? []).map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <input
            className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 font-mono text-slate-100"
            value={pageRoute}
            onChange={(e) => setPageRoute(e.target.value)}
            placeholder="/ or /about"
          />
          {routesQuery.isLoading ? <p className="text-[10px] text-slate-600">Loading routes…</p> : null}
        </div>
        <div className="mt-3 rounded-md border border-canvas-border bg-canvas-bg/60 p-2 text-[10px] text-slate-400">
          <label className="flex cursor-pointer items-center gap-2 text-slate-300">
            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
            Snap grid (drops &amp; graph drags)
          </label>
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={showStructureGraph}
              onChange={(e) => setShowStructureGraph(e.target.checked)}
            />
            Show structure graph (reparent with edges)
          </label>
        </div>
        {showStructureGraph ? (
          <div className="mt-4 space-y-2 text-xs">
            <label className="block text-slate-500">Reparent slot (new edges)</label>
            <input
              className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 font-mono text-slate-100"
              value={reparentSlot}
              onChange={(e) => setReparentSlot(e.target.value)}
              placeholder="default"
            />
          </div>
        ) : null}
        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Palette</h3>
          <p className="mt-1 text-[10px] text-slate-500">
            Drag types onto the live template, or click to add under the selected block.
          </p>
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto">
            {typeEntries.map((t, idx) => {
              const id = String(t.type || t.name || idx);
              return (
                <li key={id}>
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(MIME_PALETTE, id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="w-full cursor-grab rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 text-left text-xs text-slate-200 hover:border-sky-500/50 active:cursor-grabbing"
                    onClick={() => void addComponentType(id)}
                  >
                    {id}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="mt-6 space-y-3 border-t border-canvas-border pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Site &amp; page</h3>
          <p className="text-[10px] text-slate-600">
            Theme and main page shell. Save to update the live preview (after refetch).
          </p>
          <label className="block text-[10px] text-slate-500">Primary</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={/^#[0-9A-Fa-f]{6}$/i.test(primaryColor) ? primaryColor : "#3b82f6"}
              onChange={(e) => setPrimaryColor(e.target.value)}
              className="h-8 w-12 cursor-pointer rounded border border-canvas-border bg-transparent"
            />
            <input
              className="min-w-0 flex-1 rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-[11px] text-slate-100"
              value={primaryColor}
              onChange={(e) => setPrimaryColor(e.target.value)}
            />
          </div>
          <label className="block text-[10px] text-slate-500">Secondary</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={/^#[0-9A-Fa-f]{6}$/i.test(secondaryColor) ? secondaryColor : "#1f2937"}
              onChange={(e) => setSecondaryColor(e.target.value)}
              className="h-8 w-12 cursor-pointer rounded border border-canvas-border bg-transparent"
            />
            <input
              className="min-w-0 flex-1 rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-[11px] text-slate-100"
              value={secondaryColor}
              onChange={(e) => setSecondaryColor(e.target.value)}
            />
          </div>
          <label className="block text-[10px] text-slate-500">Page background (CSS)</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Page background"
              value={
                /^#[0-9A-Fa-f]{6}$/i.test(pageBackground)
                  ? pageBackground
                  : "#ffffff"
              }
              onChange={(e) => setPageBackground(e.target.value)}
              className="h-8 w-12 cursor-pointer rounded border border-canvas-border bg-transparent"
            />
            <input
              className="min-w-0 flex-1 rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-[11px] text-slate-100"
              value={pageBackground}
              onChange={(e) => setPageBackground(e.target.value)}
              placeholder="#f8fafc or transparent"
            />
          </div>
          <label className="block text-[10px] text-slate-500">Font family</label>
          <input
            className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-[11px] text-slate-100"
            value={fontFamily}
            onChange={(e) => setFontFamily(e.target.value)}
            placeholder="Inter, system-ui, sans-serif"
          />
          <label className="flex cursor-pointer items-center gap-2 text-[10px] text-slate-400">
            <input
              type="checkbox"
              checked={siteDarkMode}
              onChange={(e) => setSiteDarkMode(e.target.checked)}
              className="rounded border-canvas-border"
            />
            Dark mode (site)
          </label>
          <button
            type="button"
            disabled={!selectedProject || designPatchMut.isPending}
            onClick={() => designPatchMut.mutate()}
            className="w-full rounded-md bg-sky-600 px-2 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {designPatchMut.isPending ? "Saving…" : "Save site design"}
          </button>
          {designPatchMut.isError ? (
            <p className="text-[10px] text-red-400">{(designPatchMut.error as Error).message}</p>
          ) : null}
        </div>

        <div className="mt-6 space-y-2 border-t border-canvas-border pt-4">
          <button
            type="button"
            className="w-full rounded-md bg-slate-800 py-2 text-xs text-white hover:bg-slate-700"
            onClick={() => selectedInstanceId && deleteMut.mutate(selectedInstanceId)}
            disabled={!selectedInstanceId || deleteMut.isPending}
          >
            Delete selected
          </button>
          {showStructureGraph ? (
            <button
              type="button"
              className="w-full rounded-md bg-slate-800 py-2 text-xs text-white hover:bg-slate-700"
              onClick={syncSiblingOrder}
              disabled={reorderMut.isPending}
            >
              Sync sibling order (graph Y)
            </button>
          ) : null}
        </div>

        <div className="mt-6 space-y-3 border-t border-canvas-border pt-4 text-xs">
          <h3 className="font-semibold uppercase tracking-wide text-slate-500">Inspector</h3>
          {!selectedForInspector ? (
            <p className="text-[10px] text-slate-600">Click a block in the live template (or open graph).</p>
          ) : (
            <>
              <p className="break-all font-mono text-[10px] text-slate-500">{String(selectedForInspector.instanceId)}</p>
              <p className="text-[10px] text-slate-500">
                slot {selectedForInspector.slot ?? "—"} · parent {selectedForInspector.parentId ?? "null"}
              </p>
              <label className="block text-slate-500">order</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  min={0}
                  className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-slate-100"
                  value={inspectOrder}
                  onChange={(e) => setInspectOrder(e.target.value)}
                />
                <button
                  type="button"
                  className="shrink-0 rounded-md bg-slate-700 px-2 py-1 text-[10px] text-white hover:bg-slate-600"
                  disabled={patchOrderMut.isPending}
                  onClick={() => {
                    const o = Number.parseInt(inspectOrder, 10);
                    if (!Number.isFinite(o) || o < 0 || !selectedInstanceId) return;
                    patchOrderMut.mutate({ instanceId: selectedInstanceId, order: o });
                  }}
                >
                  Set
                </button>
              </div>
              <label className="mt-2 block text-slate-500">title (content-admin)</label>
              <input
                className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 text-slate-100"
                value={inspectTitle}
                onChange={(e) => setInspectTitle(e.target.value)}
              />
              <label className="mt-1 block text-slate-500">subtitle</label>
              <input
                className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 text-slate-100"
                value={inspectSubtitle}
                onChange={(e) => setInspectSubtitle(e.target.value)}
              />
              <button
                type="button"
                className="mt-1 w-full rounded-md bg-sky-700 py-1.5 text-[11px] text-white hover:bg-sky-600"
                disabled={textFieldsMut.isPending}
                onClick={() => {
                  const fields: Record<string, string | number> = {};
                  if (inspectTitle.trim()) fields.title = inspectTitle.trim();
                  if (inspectSubtitle.trim()) fields.subtitle = inspectSubtitle.trim();
                  if (inspectTextColor.trim()) fields.textColor = inspectTextColor.trim();
                  const fs = Number.parseFloat(inspectFontSize);
                  if (inspectFontSize.trim() && Number.isFinite(fs)) fields.fontSize = fs;
                  if (Object.keys(fields).length === 0 || !selectedInstanceId) return;
                  textFieldsMut.mutate({ instanceId: selectedInstanceId, fields });
                }}
              >
                Merge text & styles (content-admin POST)
              </button>
              {textFieldsMut.isError ? (
                <p className="text-[10px] text-red-400">{(textFieldsMut.error as Error).message}</p>
              ) : null}
              <label className="mt-3 block text-slate-500">textColor (hex or CSS)</label>
              <div className="flex gap-1">
                <input
                  type="color"
                  aria-label="Pick text color"
                  className="h-8 w-10 shrink-0 cursor-pointer rounded border border-canvas-border bg-transparent"
                  value={/^#[0-9A-Fa-f]{6}$/.test(inspectTextColor) ? inspectTextColor : "#000000"}
                  onChange={(e) => setInspectTextColor(e.target.value)}
                />
                <input
                  className="min-w-0 flex-1 rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-[11px] text-slate-100"
                  value={inspectTextColor}
                  onChange={(e) => setInspectTextColor(e.target.value)}
                  placeholder="#111827 or rgb(...)"
                />
              </div>
              <label className="mt-2 block text-slate-500">fontSize (px)</label>
              <input
                type="number"
                min={1}
                step={1}
                className="w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1 font-mono text-slate-100"
                value={inspectFontSize}
                onChange={(e) => setInspectFontSize(e.target.value)}
                placeholder="e.g. 18"
              />
              <button
                type="button"
                className="mt-1 w-full rounded-md bg-violet-700 py-1.5 text-[11px] text-white hover:bg-violet-600"
                disabled={patchPropsMut.isPending || !selectedInstanceId}
                onClick={() => {
                  if (!selectedInstanceId) return;
                  const props: Record<string, unknown> = {};
                  if (inspectTextColor.trim()) props.textColor = inspectTextColor.trim();
                  const fs = Number.parseFloat(inspectFontSize);
                  if (inspectFontSize.trim() && Number.isFinite(fs)) props.fontSize = fs;
                  if (Object.keys(props).length === 0) return;
                  patchPropsMut.mutate({ instanceId: selectedInstanceId, props });
                }}
              >
                Save block styles (core PATCH)
              </button>
              {patchPropsMut.isError ? (
                <p className="text-[10px] text-red-400">{(patchPropsMut.error as Error).message}</p>
              ) : null}
            </>
          )}
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-canvas-panel px-4 py-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Live template</h2>
            <p className="text-[10px] text-slate-500">
              Real-time site preview — click blocks to select, drag palette or blocks to place/move
            </p>
          </div>
          <span className="font-mono text-[10px] text-slate-500">
            {pageRoute} · {flatComponents.length} blocks
          </span>
        </header>

        <div
          ref={previewScrollRef}
          className={`relative min-h-0 flex-1 overflow-auto bg-slate-300/30 dark:bg-slate-950 ${
            previewDragOver ? "ring-2 ring-inset ring-sky-500" : ""
          }`}
          onClickCapture={(e) => {
            const el = (e.target as HTMLElement).closest("[data-instance-id]");
            if (!el) {
              setSelectedInstanceId(null);
              return;
            }
            const id = el.getAttribute("data-instance-id");
            if (id) setSelectedInstanceId(id);
          }}
          onDragEnter={(e) => {
            if (!previewDropKind(e.dataTransfer)) return;
            e.preventDefault();
            setPreviewDragOver(true);
          }}
          onDragLeave={(e) => {
            const related = e.relatedTarget;
            if (
              related instanceof globalThis.Node &&
              previewScrollRef.current?.contains(related)
            ) {
              return;
            }
            setPreviewDragOver(false);
          }}
          onDragOver={(e) => {
            const k = previewDropKind(e.dataTransfer);
            if (!k) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = k === "palette" ? "copy" : "move";
          }}
          onDrop={handlePreviewDrop}
        >
          {design ? (
            <div className="min-h-full bg-white">
              <CMSPage design={design} route={pageRoute} componentInstances={flatComponents} />
            </div>
          ) : (
            <div className="flex min-h-[320px] items-center justify-center bg-slate-950 p-4 text-center text-xs text-slate-500">
              {designQuery.isLoading ? "Loading design…" : "No design for this project."}
            </div>
          )}
        </div>

        {showStructureGraph ? (
          <div className="relative h-[min(320px,38vh)] shrink-0 border-t border-canvas-border bg-canvas-bg">
            {showRulers ? (
              <>
                <div
                  className="pointer-events-none absolute bottom-0 left-0 top-0 z-[5] w-5 border-r border-slate-600 bg-canvas-panel/95"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(0deg, transparent, transparent 23px, rgb(51 65 85) 23px, rgb(51 65 85) 24px)",
                  }}
                  aria-hidden
                />
                <div
                  className="pointer-events-none absolute left-5 right-0 top-0 z-[5] h-5 border-b border-slate-600 bg-canvas-panel/95"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(90deg, transparent, transparent 23px, rgb(51 65 85) 23px, rgb(51 65 85) 24px)",
                  }}
                  aria-hidden
                />
              </>
            ) : null}
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_, node) => setSelectedInstanceId(node.id)}
              onNodeDragStop={onNodeDragStop}
              nodeTypes={nodeTypes}
              fitView
              snapToGrid={snap}
              snapGrid={[grid, grid]}
              className="bg-canvas-bg"
            >
              {showGrid ? <Background gap={grid} size={1} color="#1e293b" /> : null}
              <Controls position="top-left" />
              <MiniMap
                nodeStrokeWidth={2}
                className="!bg-canvas-panel"
                maskColor="rgba(15, 23, 42, 0.85)"
              />
              <Panel position="top-right" className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2 rounded-lg border border-canvas-border bg-canvas-panel/95 p-2 shadow-lg backdrop-blur">
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
                    Grid
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input type="checkbox" checked={showRulers} onChange={(e) => setShowRulers(e.target.checked)} />
                    Rulers
                  </label>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                    onClick={runDagre}
                  >
                    Auto layout
                  </button>
                  <button
                    type="button"
                    className="rounded-md border border-canvas-border bg-canvas-panel px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    onClick={() => void persistDagrePositions()}
                  >
                    Save layout
                  </button>
                </div>
              </Panel>
            </ReactFlow>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function CanvasPage() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}