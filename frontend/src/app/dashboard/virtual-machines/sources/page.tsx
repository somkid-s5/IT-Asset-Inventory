"use client";

import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import { useAuth } from "@/contexts/AuthContext";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  PlugZap,
  CheckCircle2,
  Clock3,
  LoaderCircle,
  Plus,
  RefreshCw,
  Server,
  Archive,
  Search,
  ArrowLeft,
  Workflow,
  CircleAlert,
  Boxes,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { VmVCenterSource } from "@/lib/vm-inventory";
import type { VmSourcePullResult } from "@/services/vm";
import {
  archiveVmSource,
  createVmSource,
  getVmSources,
  restoreVmSource,
  syncAllVmSources,
  syncVmSource,
  testVmSourceConnection,
  updateVmSource,
  getVmRequestErrorMessage,
} from "@/services/vm";
import { motion } from "framer-motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fadeInUp } from "@/lib/animations";
import { EmptyState } from "@/components/EmptyState";
import {
  InventoryPagination,
  InventoryRowActions,
  InventoryTableShell,
  InventoryTableToolbar,
  MissingValue,
  SourceHealthBadge,
  formatDateTime,
} from "@/components/inventory";
import { useInventoryQueryState } from "@/lib/inventory-query-state";
import { SourceSyncResults } from "../source-sync-results";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  getFilteredRowModel,
  useReactTable,
  ColumnDef,
  SortingState,
} from "@tanstack/react-table";

const DEFAULT_SOURCE_FORM = {
  name: "",
  endpoint: "",
  username: "",
  password: "",
  notes: "",
};

const EMPTY_OUTCOMES = {
  new: 0,
  changed: 0,
  unchanged: 0,
  missing: 0,
  returned: 0,
  incompleteDetails: 0,
};

function formatSourceTimestamp(value?: string | null) {
  if (!value || value === "--") return "Not synced yet";
  return Number.isNaN(Date.parse(value)) ? value : formatDateTime(value);
}

function isMockSource(source: VmVCenterSource) {
  const fingerprint =
    `${source.name} ${source.endpoint} ${source.version}`.toLowerCase();
  return (
    fingerprint.includes("mock") ||
    fingerprint.includes("demo") ||
    fingerprint.includes("infrapilot.local")
  );
}

export default function VmSourcesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { setHeader } = usePageHeader({ routePathname: "/dashboard/virtual-machines/sources" });
  const canManageSources = user?.role === "ADMIN" || user?.role === "EDITOR";
  const canRestoreSources = user?.role === "ADMIN";
  const queryClient = useQueryClient();

  const sourcesQuery = useQuery({
    queryKey: ["vm-sources"],
    queryFn: async () => {
      return await getVmSources();
    },
  });
  const sources = sourcesQuery.data ?? [];
  const hasActiveSources = sources.some(
    (source) => source.status.toUpperCase() !== "ARCHIVED",
  );
  const isLoading = sourcesQuery.isLoading;
  const refetch = sourcesQuery.refetch;

  const [addOpen, setAddOpen] = useState(false);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editingSourceHasCredential, setEditingSourceHasCredential] =
    useState(false);
  const [originalEndpoint, setOriginalEndpoint] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<VmVCenterSource | null>(
    null,
  );
  const [formData, setFormData] = useState(DEFAULT_SOURCE_FORM);
  const [saving, setSaving] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingSourceIds, setSyncingSourceIds] = useState<string[]>([]);
  const [syncResults, setSyncResults] = useState<VmSourcePullResult[] | null>(null);
  const [syncResultsFallback, setSyncResultsFallback] = useState<string | undefined>();
  const pullBusyRef = useRef(false);
  const isAnyPullRunning = syncingAll || syncingSourceIds.length > 0;
  const [lastSuccessfulTestKey, setLastSuccessfulTestKey] = useState<
    string | null
  >(null);
  const [connectionTestError, setConnectionTestError] = useState<string | null>(null);
  const [sourceSaveError, setSourceSaveError] = useState<string | null>(null);
  const sourceNameInputRef = useRef<HTMLInputElement | null>(null);
  const endpointInputRef = useRef<HTMLInputElement | null>(null);

  // TanStack Table State
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");

  const sourceStats = useMemo(
    () => ({
      healthy: sources.filter(
        (source) => source.status.toUpperCase() === "HEALTHY",
      ).length,
      attention: sources.filter(
        (source) => source.status.toUpperCase() === "CONNECTION_FAILED",
      ).length,
      vmCount: sources.reduce(
        (total, source) => total + (source.vmCount || 0),
        0,
      ),
      mock: sources.filter(isMockSource).length,
    }),
    [sources],
  );
  const latestSync = sources.find(
    (source) => source.lastSyncAt && source.lastSyncAt !== "--",
  )?.lastSyncAt;
  const syncMeta = sources.length
    ? `Manual pull only · ${sources.length} source${sources.length === 1 ? "" : "s"} configured · last pulled ${formatSourceTimestamp(latestSync)}`
    : "No vCenter sources configured";
  const getConnectionTestKey = useCallback(
    (data: typeof DEFAULT_SOURCE_FORM) =>
      JSON.stringify({
        endpoint: data.endpoint.trim(),
        username: data.username.trim(),
        password: data.password,
      }),
    [],
  );
  const currentConnectionTestKey = getConnectionTestKey(formData);
  const connectionFieldsChanged =
    !editingSourceId ||
    formData.endpoint.trim() !== originalEndpoint.trim() ||
    Boolean(formData.username.trim()) ||
    Boolean(formData.password);
  const isConnectionVerified =
    !connectionFieldsChanged || lastSuccessfulTestKey === currentConnectionTestKey;
  const sourceHasMissingRequiredFields =
    !formData.name.trim() ||
    !formData.endpoint.trim() ||
    (!editingSourceId && (!formData.username.trim() || !formData.password));
  const sourceSaveReason = sourceHasMissingRequiredFields
    ? "Enter the required source details before saving."
    : "Test the current endpoint and credentials before saving.";

  useEffect(() => {
    setHeader({
      title: "vCenter Connections",
      breadcrumbs: [
        { label: "Workspace", href: "/dashboard" },
        { label: "Compute" },
        { label: "vCenter Connections" },
      ],
    });
    return () => setHeader(null);
  }, [setHeader]);

  const resetForm = useCallback(() => {
    setFormData(DEFAULT_SOURCE_FORM);
    setEditingSourceId(null);
    setEditingSourceHasCredential(false);
    setOriginalEndpoint("");
    setLastSuccessfulTestKey(null);
    setConnectionTestError(null);
    setSourceSaveError(null);
  }, []);
  const openAddDialog = useCallback(() => {
    resetForm();
    setAddOpen(true);
  }, [resetForm]);
  const openEditDialog = useCallback((source: VmVCenterSource) => {
    setEditingSourceId(source.id);
    setEditingSourceHasCredential(source.hasCredential);
    setOriginalEndpoint(source.endpoint);
    setFormData({
      name: source.name,
      endpoint: source.endpoint,
      username: "",
      password: "",
      notes: source.notes ?? "",
    });
    setLastSuccessfulTestKey(null);
    setConnectionTestError(null);
    setSourceSaveError(null);
    setAddOpen(true);
  }, []);

  const handleSave = useCallback(async () => {
    setSourceSaveError(null);
    if (sourceHasMissingRequiredFields) {
      setSourceSaveError("Enter the required source details before saving.");
      if (!formData.name.trim()) sourceNameInputRef.current?.focus();
      else if (!formData.endpoint.trim()) endpointInputRef.current?.focus();
      return;
    }
    if (
      connectionFieldsChanged &&
      lastSuccessfulTestKey !== getConnectionTestKey(formData)
    ) {
      setSourceSaveError("Test the current endpoint and credentials before saving.");
      return;
    }
    setSaving(true);
    try {
      if (editingSourceId) {
        const { password, ...payloadWithoutPassword } = formData;
        const payload = password ? formData : payloadWithoutPassword;
        await updateVmSource(editingSourceId, payload);
        toast.success("vCenter source updated");
      } else {
        await createVmSource(formData);
        toast.success("vCenter source created");
      }
      setAddOpen(false);
      resetForm();
      void refetch();
    } catch {
      setSourceSaveError("Could not save this source. Your entries are still here; try again.");
    } finally {
      setSaving(false);
    }
  }, [
    formData,
    editingSourceId,
    lastSuccessfulTestKey,
    connectionFieldsChanged,
    sourceHasMissingRequiredFields,
    getConnectionTestKey,
    resetForm,
    refetch,
  ]);

  const handleTestConnection = useCallback(async () => {
    if (!formData.endpoint.trim()) {
      setConnectionTestError("Enter an endpoint before testing the connection.");
      endpointInputRef.current?.focus();
      return;
    }
    setConnectionTestError(null);
    setTestingConnection(true);
    try {
      const result = await testVmSourceConnection({
        endpoint: formData.endpoint,
        username: formData.username,
        password: formData.password,
      });
      if (result.success) {
        setLastSuccessfulTestKey(getConnectionTestKey(formData));
        setConnectionTestError(null);
        toast.success(result.message);
      } else {
        setLastSuccessfulTestKey(null);
        setConnectionTestError(result.message);
      }
    } catch {
      setLastSuccessfulTestKey(null);
      setConnectionTestError("Connection test failed. Check the endpoint and credentials, then try again.");
    } finally {
      setTestingConnection(false);
    }
  }, [formData, getConnectionTestKey]);

  const handleSyncAll = useCallback(async () => {
    if (pullBusyRef.current) return;
    pullBusyRef.current = true;
    setSyncResults(null);
    setSyncResultsFallback(undefined);
    setSyncingAll(true);
    try {
      const result = await syncAllVmSources();
      setSyncResults(result.sourceResults ?? []);
      if (!result.sourceResults?.length) setSyncResultsFallback(result.message);
      result.success
        ? toast.success(result.message)
        : toast.error(result.message);
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: ["vm-data"] }),
        queryClient.invalidateQueries({ queryKey: ["vm-inventory-detail"] }),
      ]);
    } catch (error) {
      const message = getVmRequestErrorMessage(
        error,
        "Could not pull from active vCenter sources. Retry the pull.",
      );
      setSyncResults([]);
      setSyncResultsFallback(message);
      toast.error(message);
    } finally {
      pullBusyRef.current = false;
      setSyncingAll(false);
    }
  }, [queryClient, refetch]);

  const handleSyncSource = useCallback(
    async (source: VmVCenterSource) => {
      if (pullBusyRef.current) return;
      pullBusyRef.current = true;
      setSyncResults(null);
      setSyncResultsFallback(undefined);
      setSyncingSourceIds((c) => [...c, source.id]);
      try {
        const result = await syncVmSource(source.id);
        setSyncResults([{
          sourceId: source.id,
          sourceName: source.name,
          success: result.success,
          message: result.message,
          outcomes: result.outcomes ?? EMPTY_OUTCOMES,
        }]);
        result.success
          ? toast.success(result.message)
          : toast.error(result.message);
        await Promise.all([
          refetch(),
          queryClient.invalidateQueries({ queryKey: ["vm-data"] }),
          queryClient.invalidateQueries({ queryKey: ["vm-inventory-detail"] }),
        ]);
      } catch (error) {
        const message = getVmRequestErrorMessage(
          error,
          `Could not pull from ${source.name}. Retry the pull.`,
        );
        setSyncResults([{
          sourceId: source.id,
          sourceName: source.name,
          success: false,
          message,
          outcomes: EMPTY_OUTCOMES,
        }]);
        toast.error(message);
      } finally {
        pullBusyRef.current = false;
        setSyncingSourceIds((c) => c.filter((id) => id !== source.id));
      }
    },
    [queryClient, refetch],
  );

  const handleArchiveSource = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      await archiveVmSource(deleteTarget.id);
      toast.success(`${deleteTarget.name} archived`);
      setDeleteTarget(null);
      void refetch();
    } catch {
      toast.error("Failed to archive source");
    }
  }, [deleteTarget, refetch]);

  const handleRestoreSource = useCallback(
    async (source: VmVCenterSource) => {
      try {
        await restoreVmSource(source.id);
        toast.success(`${source.name} restored`);
        void refetch();
      } catch {
        toast.error("Failed to restore source");
      }
    },
    [refetch],
  );

  const columns = useMemo<ColumnDef<VmVCenterSource>[]>(
    () => [
      {
        accessorKey: "name",
        header: "vCenter Source Name",
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-muted/30 text-muted-foreground">
              <Server className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">
                  {row.original.name}
                </span>
                {isMockSource(row.original) ? (
                  <Badge
                    variant="outline"
                    className="border-info/25 bg-info/10 px-1.5 py-0 text-[9px] font-bold uppercase text-info"
                  >
                    Mock
                  </Badge>
                ) : null}
              </div>
              <span className="text-[11px] text-muted-foreground">
                vCenter {row.original.version || "--"}
              </span>
            </div>
          </div>
        ),
      },
      {
        accessorKey: "endpoint",
        header: "Endpoint",
        cell: ({ getValue }) => (
          <span
            className="block max-w-[260px] truncate font-mono text-[11px] text-muted-foreground"
            title={getValue() as string}
          >
            {getValue() as string}
          </span>
        ),
      },
      {
        accessorKey: "vmCount",
        header: "VM Count",
        cell: ({ getValue }) => (
          <span className="font-mono text-xs tabular-nums">
            {getValue() as number}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => {
          const s = row.original;
          const isSyncing = syncingAll || syncingSourceIds.includes(s.id);
          return (
            <div className="flex items-center gap-1.5">
              {isSyncing && <RefreshCw className="h-3 w-3 animate-spin text-info" />}
              <SourceHealthBadge value={isSyncing ? "SYNCING" : s.status} />
            </div>
          );
        },
      },
      {
        accessorKey: "lastSyncAt",
        header: "Last Sync",
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {getValue() && getValue() !== "--"
              ? formatSourceTimestamp(getValue() as string)
              : <MissingValue compact />}
          </span>
        ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const source = row.original;
          const isSyncing = syncingAll || syncingSourceIds.includes(source.id);
          const isArchived = source.status.toUpperCase() === "ARCHIVED";
          return (
            <InventoryRowActions
              recordLabel={source.name}
              detailHref={`/dashboard/virtual-machines/sources/manage/${source.id}`}
              edit={{
                allowed: canManageSources && !isArchived,
                onSelect: () => openEditDialog(source),
              }}
              secondaryActions={
                canManageSources && !isArchived
                  ? [
                      {
                        label: "Sync",
                        disabled: isAnyPullRunning,
                        icon: (
                          <RefreshCw
                            className={cn(isSyncing && "animate-spin")}
                          />
                        ),
                        onSelect: () => void handleSyncSource(source),
                      },
                    ]
                  : []
              }
              lifecycle={{
                status: isArchived ? "ARCHIVED" : "ACTIVE",
                archive: {
                  allowed: canManageSources && !isArchived && !isAnyPullRunning,
                  onSelect: () => setDeleteTarget(source),
                },
                restore: {
                  allowed: canRestoreSources && isArchived && !isAnyPullRunning,
                  onSelect: () => void handleRestoreSource(source),
                },
              }}
            />
          );
        },
      },
    ],
    [
      syncingAll,
      syncingSourceIds,
      isAnyPullRunning,
      handleSyncSource,
      openEditDialog,
      handleRestoreSource,
      canManageSources,
      canRestoreSources,
    ],
  );

  const table = useReactTable({
    data: sources,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });
  const queryState = useInventoryQueryState(sourcesQuery, {
    hasData: sourcesQuery.data !== undefined,
    hasRecords: table.getFilteredRowModel().rows.length > 0,
    isFiltered: Boolean(globalFilter.trim()),
  });

  return (
    <motion.div
      variants={fadeInUp}
      initial="hidden"
      animate="visible"
      className="space-y-4 pt-0"
    >
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <SourceSummaryTile
          label="Sources"
          value={sources.length}
          hint="Configured connections"
          icon={Workflow}
        />
        <SourceSummaryTile
          label="Healthy"
          value={sourceStats.healthy}
          hint="Ready for sync"
          icon={CheckCircle2}
          iconClassName="text-success"
        />
        <SourceSummaryTile
          label="Needs attention"
          value={sourceStats.attention}
          hint="Connection failures"
          icon={CircleAlert}
          iconClassName="text-critical"
        />
        <SourceSummaryTile
          label="Managed VMs"
          value={sourceStats.vmCount}
          hint={
            sourceStats.mock ? `${sourceStats.mock} mock` : "Across all sources"
          }
          icon={Boxes}
          iconClassName="text-info"
        />
      </div>

      <InventoryTableShell
        title="Configured connections"
        description="Configure and monitor vCenter API connections"
        primaryAction={
          canManageSources ? (
            <Button onClick={openAddDialog} disabled={isAnyPullRunning || isLoading}>
              <Plus className="h-4 w-4" />
              Add vCenter
            </Button>
          ) : undefined
        }
        secondaryActions={
          <Button variant="outline" size="sm" onClick={() => router.push("/dashboard/virtual-machines")}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to VMs
          </Button>
        }
        toolbar={
          <InventoryTableToolbar
            search={
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input placeholder="Search sources..." value={globalFilter} onChange={(e) => setGlobalFilter(e.target.value)} className="h-9 w-full pl-9" />
              </div>
            }
            actions={
              canManageSources ? (
                <Button size="sm" onClick={handleSyncAll} disabled={isAnyPullRunning || isLoading || !hasActiveSources}>
                  <RefreshCw className={cn("h-4 w-4 mr-2", syncingAll && "animate-spin")} />
                  {syncingAll ? "Pulling from active sources..." : "Pull from all active sources"}
                </Button>
              ) : undefined
            }
          />
        }
        state={queryState.state}
        hasStaleData={queryState.hasStaleData}
        onRetry={() => void refetch()}
        emptyState={
          <EmptyState
            icon={Server}
            title="No vCenter sources yet"
            description="Add a vCenter source to start discovering virtual machines."
            action={{ label: "Create first source", onClick: openAddDialog }}
          />
        }
        filteredEmptyState={
          <EmptyState
            icon={Server}
            title="No sources match your search"
            description="Try a different source name or endpoint."
          />
        }
        pagination={
          <InventoryPagination
            page={table.getState().pagination.pageIndex + 1}
            pageSize={table.getState().pagination.pageSize}
            total={table.getFilteredRowModel().rows.length}
            onPageChange={(page) => table.setPageIndex(page - 1)}
            onPageSizeChange={(pageSize) => {
              table.setPageSize(pageSize);
              table.setPageIndex(0);
            }}
            pageSizeOptions={[10, 20, 40]}
          />
        }
      >
      {syncResults !== null ? <SourceSyncResults results={syncResults} emptyMessage={syncResultsFallback} /> : null}

      <Card className="gap-0 overflow-hidden rounded-2xl border border-border/80 bg-card p-0 shadow-md">
        <div className="border-b border-border/70 bg-muted/30 p-3 sm:p-4">
          <div className="inline-flex w-fit items-center gap-2 rounded-lg border border-border/50 bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <Clock3 className="h-3.5 w-3.5" />
            {syncMeta}
          </div>
        </div>

        <div className="hidden overflow-x-auto xl:block">
          <Table className="min-w-[960px]">
            <TableHeader className="bg-transparent">
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow
                  key={headerGroup.id}
                  className="border-border hover:bg-transparent"
                >
                  {headerGroup.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className="border-b border-border px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                    >
                      {flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length ? (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className="group border-b border-border hover:bg-muted/50 transition-colors"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className="px-3 py-2 text-[12px] align-middle"
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : null}
            </TableBody>
          </Table>
        </div>
        <div className="space-y-3 p-3 xl:hidden" role="list" aria-label="vCenter sources">
          {table.getRowModel().rows.map((row) => {
            const source = row.original;
            const actionCell = row.getVisibleCells().find((cell) => cell.column.id === "actions");
            const isSyncing = syncingAll || syncingSourceIds.includes(source.id);
            return (
              <article key={row.id} role="listitem" className="space-y-3 rounded-xl border border-border/70 bg-card p-3 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/dashboard/virtual-machines/sources/manage/${source.id}`} className="break-words font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">{source.name}</Link>
                    <p className="mt-1 text-xs text-muted-foreground">vCenter {source.version || "Version not reported"}</p>
                  </div>
                  <SourceHealthBadge value={isSyncing ? "SYNCING" : source.status} />
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-3 text-xs">
                  <div className="col-span-2"><dt className="text-muted-foreground">Endpoint</dt><dd className="mt-0.5 break-all font-mono text-foreground">{source.endpoint}</dd></div>
                  <div><dt className="text-muted-foreground">VMs discovered</dt><dd className="mt-0.5 font-medium text-foreground">{source.vmCount}</dd></div>
                  <div className="col-span-2"><dt className="text-muted-foreground">Last sync</dt><dd className="mt-0.5 text-foreground">{formatSourceTimestamp(source.lastSyncAt)}</dd></div>
                  {source.lastSyncError ? <div className="col-span-2 rounded-lg border border-destructive/25 bg-destructive/5 p-2 text-destructive" role="status">Latest sync issue: {source.lastSyncError}</div> : null}
                </dl>
                {actionCell ? <div className="flex justify-end border-t border-border/60 pt-2">{flexRender(actionCell.column.columnDef.cell, actionCell.getContext())}</div> : null}
              </article>
            );
          })}
        </div>
      </Card>
      </InventoryTableShell>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden rounded-2xl bg-card p-0 max-w-2xl">
          <DialogHeader className="shrink-0 border-b border-border/70 bg-muted/20 px-5 py-4 sm:px-6 sm:py-5">
            <DialogTitle>
              {editingSourceId ? "Edit vCenter Source" : "Add vCenter Source"}
            </DialogTitle>
            <DialogDescription>
              {editingSourceId
                ? "Update source metadata without re-entering the saved credential, or test new connection values before saving."
                : "Connect a vCenter server, then manually pull its VM data when you are ready."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6 sm:py-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="vcenter-source-name" required>Source Name</Label>
                <Input
                  id="vcenter-source-name"
                  ref={sourceNameInputRef}
                  required
                  aria-invalid={!formData.name.trim() && !!sourceSaveError}
                  aria-describedby={!formData.name.trim() && sourceSaveError ? "source-save-error" : undefined}
                  value={formData.name}
                  onChange={(e) =>
                    { setSourceSaveError(null); setFormData((c) => ({ ...c, name: e.target.value })); }
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vcenter-source-endpoint" required>Endpoint</Label>
                <Input
                  id="vcenter-source-endpoint"
                  ref={endpointInputRef}
                  required
                  value={formData.endpoint}
                  aria-invalid={!!connectionTestError || (!formData.endpoint.trim() && !!sourceSaveError)}
                  aria-describedby={connectionTestError ? "vcenter-endpoint-error" : !formData.endpoint.trim() && sourceSaveError ? "source-save-error" : "source-connection-state"}
                  onChange={(e) =>
                    {
                      setConnectionTestError(null);
                      setSourceSaveError(null);
                      setFormData((c) => ({ ...c, endpoint: e.target.value }));
                    }
                  }
                />
                {connectionTestError && (
                  <p id="vcenter-endpoint-error" className="text-xs text-destructive" role="alert">
                    {connectionTestError}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vcenter-source-username" {...(editingSourceId ? { optional: true } : { required: true })}>
                  Username
                </Label>
                <Input
                  id="vcenter-source-username"
                  required={!editingSourceId}
                  placeholder={
                    editingSourceId && editingSourceHasCredential
                      ? "Leave blank to preserve saved username"
                      : undefined
                  }
                  value={formData.username}
                  onChange={(e) =>
                    { setSourceSaveError(null); setFormData((c) => ({ ...c, username: e.target.value })); }
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vcenter-source-password" {...(editingSourceId ? { optional: true } : { required: true })}>
                  Password
                </Label>
                <Input
                  id="vcenter-source-password"
                  type="password"
                  required={!editingSourceId}
                  placeholder={
                    editingSourceId && editingSourceHasCredential
                      ? "Leave blank to preserve saved password"
                      : undefined
                  }
                  value={formData.password}
                  onChange={(e) =>
                    { setSourceSaveError(null); setFormData((c) => ({ ...c, password: e.target.value })); }
                  }
                />
              </div>

              <div className="md:col-span-2">
                <div
                  className={cn(
                    "rounded-xl border px-4 py-3 text-sm",
                    isConnectionVerified
                      ? "border-success/30 bg-success/5 text-success"
                      : "border-warning/30 bg-warning/5 text-warning",
                  )}
                >
                  <div className="flex items-center gap-2 font-medium">
                    {isConnectionVerified ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <AlertTriangle className="h-4 w-4" />
                    )}
                    {isConnectionVerified
                      ? "Connection Verified"
                      : "Connection Test Required"}
                  </div>
                  <p id="source-connection-state" className="mt-1 text-xs opacity-80">
                    {isConnectionVerified
                      ? connectionFieldsChanged
                        ? "Ready to save"
                        : "Metadata-only change; saved credentials will be preserved"
                      : "Please test the connection with the current endpoint and credentials before saving"}
                  </p>
                </div>
              </div>

              <div className="md:col-span-2 space-y-1.5">
                <Label htmlFor="vcenter-source-notes" optional>Notes</Label>
                <textarea
                  id="vcenter-source-notes"
                  value={formData.notes}
                  onChange={(e) =>
                    setFormData((c) => ({ ...c, notes: e.target.value }))
                  }
                  className="min-h-[80px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/50"
                />
              </div>
            </div>

            <div className="sticky bottom-0 -mx-5 flex flex-col-reverse gap-2 border-t border-border/70 bg-card/95 px-5 py-3 backdrop-blur sm:-mx-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <Button
                variant="secondary"
                type="button"
                onClick={handleTestConnection}
                disabled={saving || testingConnection}
              >
                {testingConnection ? (
                  <LoaderCircle className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <PlugZap className="h-4 w-4 mr-2" />
                )}
                Test
              </Button>
              <div className="flex flex-col items-stretch gap-2 sm:items-end">
                {sourceSaveError ? <p id="source-save-error" className="max-w-sm text-xs text-destructive" role="alert">{sourceSaveError}</p> : null}
                {!isConnectionVerified || sourceHasMissingRequiredFields ? (
                  <p id="source-save-reason" className="max-w-sm text-xs text-warning" role="status">
                    {sourceSaveReason}
                  </p>
                ) : null}
                <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setAddOpen(false);
                    resetForm();
                  }}
                  disabled={saving || testingConnection}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleSave}
                  aria-describedby={`${!isConnectionVerified || sourceHasMissingRequiredFields ? "source-connection-state source-save-reason" : "source-connection-state"}${sourceSaveError ? " source-save-error" : ""}`}
                  disabled={
                    saving || testingConnection || !isConnectionVerified || sourceHasMissingRequiredFields
                  }
                >
                  {saving ? (
                    <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
                  ) : null}
                  Save
                </Button>
                </div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-[425px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-destructive">
              Archive Source
            </DialogTitle>
            <DialogDescription>
              The source and its VM history will be preserved and hidden from
              active sync operations.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to archive{" "}
              <span className="font-bold text-foreground">
                {deleteTarget?.name}
              </span>
              ?
            </p>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleArchiveSource}>
              Archive
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}

function SourceSummaryTile({
  label,
  value,
  hint,
  icon: Icon,
  iconClassName,
}: {
  label: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  iconClassName?: string;
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-card px-3 py-3 shadow-sm sm:px-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </span>
        <Icon className={cn("h-4 w-4 text-muted-foreground", iconClassName)} />
      </div>
      <div className="mt-2 text-xl font-semibold tabular-nums text-foreground">
        {value}
      </div>
      <div className="mt-1 truncate text-[11px] text-muted-foreground">
        {hint}
      </div>
    </div>
  );
}
