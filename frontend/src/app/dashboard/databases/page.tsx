"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Box,
  ChevronsUpDown,
  Code2,
  Database,
  FlaskConical,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Columns,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Download,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/EmptyState";
import { DatabaseFormDialog } from "@/components/LazyLoadedDialogs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  ColumnDef,
  SortingState,
  ColumnFiltersState,
  VisibilityState,
  Column,
} from "@tanstack/react-table";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { fadeInUp } from "@/lib/animations";
import {
  type DatabaseEnvironment,
  type DatabaseInventoryDetail,
  type DatabaseInventoryItem,
  type DatabaseInventoryListResponse,
} from "@/lib/database-inventory";
import api from "@/services/api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { InventoryQueryStateView } from "@/components/inventory";
import { useInventoryQueryState } from "@/lib/inventory-query-state";
import { getInventoryBadgeMeta } from "@/lib/inventory-presentation";

const ENVIRONMENT_TABS: Array<{
  label: string;
  value: "ALL" | DatabaseEnvironment;
  icon: typeof Box;
  iconClassName: string;
}> = [
  { label: "All", value: "ALL", icon: Box, iconClassName: "text-primary" },
  {
    label: "Production",
    value: "PROD",
    icon: ShieldCheck,
    iconClassName: "text-success",
  },
  {
    label: "UAT",
    value: "UAT",
    icon: Code2,
    iconClassName: "text-info",
  },
  {
    label: "Testing",
    value: "TEST",
    icon: FlaskConical,
    iconClassName: "text-warning",
  },
];

export default function DbPage() {
  const { user, loading } = useAuth();
  const [mounted, setMounted] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setHeader } = usePageHeader();

  useEffect(() => {
    setMounted(true);
  }, []);
  const initialEnvironment = searchParams.get(
    "environment",
  ) as DatabaseEnvironment | null;
  const hostAssetId = searchParams.get("hostAssetId") ?? "";
  const hostVmId = searchParams.get("hostVmId") ?? "";
  const hostLabel = searchParams.get("hostLabel")?.trim() ?? "";
  const hasHostFilter = Boolean(hostAssetId || hostVmId);
  const [showArchived, setShowArchived] = useState(
    () => searchParams.get("archived") === "true",
  );
  const [activeEnvironment, setActiveEnvironment] = useState<
    "ALL" | DatabaseEnvironment
  >(
    initialEnvironment && ["PROD", "UAT", "TEST"].includes(initialEnvironment)
      ? initialEnvironment
      : "ALL",
  );
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = useState({});
  const [searchTerm, setSearchTerm] = useState(
    () => searchParams.get("q") ?? "",
  );
  const [pagination, setPagination] = useState({
    pageIndex: Math.max(Number(searchParams.get("page") ?? "1") - 1, 0),
    pageSize: Math.min(
      Math.max(Number(searchParams.get("limit") ?? "20"), 10),
      200,
    ),
  });
  const activeSort = sorting[0];

  const databaseQuery = useQuery({
    queryKey: [
      "databases",
      pagination.pageIndex,
      pagination.pageSize,
      searchTerm,
      activeEnvironment,
      showArchived,
      activeSort?.id,
      activeSort?.desc,
      hostAssetId,
      hostVmId,
    ],
    queryFn: async () => {
      const response = await api.get<DatabaseInventoryListResponse>(
        "/databases",
        {
          params: {
            page: pagination.pageIndex + 1,
            limit: pagination.pageSize,
            q: searchTerm.trim() || undefined,
            environment:
              activeEnvironment === "ALL" ? undefined : activeEnvironment,
            includeArchived: showArchived ? "true" : undefined,
            sortBy: activeSort?.id,
            sortDir: activeSort?.desc ? "desc" : "asc",
            hostAssetId: hostAssetId || undefined,
            hostVmId: hostVmId || undefined,
          },
        },
      );
      return response.data;
    },
  });
  const databasePage = databaseQuery.data;
  const refetch = databaseQuery.refetch;
  const databases = databasePage?.data ?? [];
  const countsByEnvironment = databasePage?.environmentCounts ?? {
    ALL: 0,
    PROD: 0,
    UAT: 0,
    TEST: 0,
  };

  const getHostLabel = useCallback(
    (database: DatabaseInventoryItem) =>
      database.host ||
      database.hostAsset?.name ||
      database.hostVm?.systemName ||
      database.hostVm?.name ||
      "",
    [],
  );

  useEffect(() => {
    for (const database of databases) {
      void router.prefetch(`/dashboard/databases/${database.id}`);
    }
  }, [databases, router]);

  // Dialogs
  const [dialogOpen, setDialogOpen] = useState(false);
  const [databaseToEdit, setDatabaseToEdit] =
    useState<DatabaseInventoryDetail | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<DatabaseInventoryItem | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  useEffect(() => {
    setHeader({
      title: "Databases",
      breadcrumbs: [
        { label: "Workspace", href: "/dashboard" },
        { label: "Databases" },
      ],
    });
  }, [setHeader]);

  useEffect(() => {
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  }, [searchTerm, activeEnvironment, showArchived, sorting]);

  const hasActiveDatabaseFilter =
    Boolean(searchTerm.trim()) || activeEnvironment !== "ALL" || showArchived || hasHostFilter;
  const queryState = useInventoryQueryState(databaseQuery,
    {
      hasData: databasePage !== undefined,
      hasRecords: databases.length > 0,
      isFiltered: hasActiveDatabaseFilter,
    },
  );

  const columns = useMemo<ColumnDef<DatabaseInventoryItem>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => (
          <SortableHeader column={column} title="Database Name" />
        ),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-muted/30 text-muted-foreground">
              <Database className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <Link
                href={`/dashboard/databases/${row.original.id}`}
                aria-label={`View details for ${row.original.name}`}
                className="block truncate font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                onClick={(event) => event.stopPropagation()}
              >
                {row.original.name}
              </Link>
              {row.original.needsContext ? (
                <span
                  className="mt-1 inline-flex rounded-md border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-warning"
                  title={(row.original.contextIssues ?? []).join(", ")}
                >
                  Needs Context
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "engine",
        header: ({ column }) => <SortableHeader column={column} title="Type" />,
        cell: ({ getValue }) => (
          <span className="text-[12px] font-medium text-muted-foreground">
            {getValue() as string}
          </span>
        ),
      },
      {
        accessorKey: "version",
        header: "Version",
        cell: ({ getValue }) => (
          <span className="text-[12px] text-muted-foreground">
            {(getValue() as string) || "--"}
          </span>
        ),
      },
      {
        accessorKey: "environment",
        header: "Environment",
        cell: ({ getValue }) => {
          const env = getValue() as DatabaseEnvironment;
          const variants: any = {
            PROD: "danger",
            UAT: "warning",
            TEST: "warning",
          };
          return (
            <Badge
              variant={variants[env] || "neutral"}
              className="uppercase tracking-wider"
            >
              {env}
            </Badge>
          );
        },
      },
      {
        id: "host",
        accessorFn: (row) => getHostLabel(row),
        header: "Host",
        cell: ({ row }) => {
          const database = row.original;
          const label = getHostLabel(database) || "--";
          const href = database.hostAsset
            ? `/dashboard/assets/${database.hostAsset.id}`
            : database.hostVm
              ? `/dashboard/virtual-machines/${database.hostVm.id}`
              : null;
          return href ? (
            <Link href={href} onClick={(event) => event.stopPropagation()} className="font-mono text-[11px] text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">{label}</Link>
          ) : (
            <span className="font-mono text-[11px] opacity-70 tabular-nums">{label}</span>
          );
        },
      },
      {
        id: "connection",
        header: "IP & Port",
        cell: ({ row }) => {
          const ip = row.original.ipAddress || "--";
          const port = row.original.port;
          return (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {port ? `${ip}:${port}` : ip}
            </span>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ getValue }) => {
          const status = getValue() as string | null | undefined;
          const statusMeta = getInventoryBadgeMeta("record-status", status);
          return (
            <Badge
              variant="outline"
              className={cn(
                "text-[10px] font-semibold px-1.5 py-0",
                statusMeta.tone === "success"
                  ? "bg-success/10 text-success border-success/20"
                  : statusMeta.tone === "warning"
                    ? "bg-warning/10 text-warning border-warning/20"
                    : "bg-muted/10 text-muted-foreground border-border/20",
              )}
            >
              {statusMeta.label}
            </Badge>
          );
        },
      },
      {
        accessorKey: "accountsCount",
        header: "Accounts",
        cell: ({ getValue }) => (
          <span className="text-[12px] font-semibold pl-2 tabular-nums">
            {getValue() as number}
          </span>
        ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const db = row.original;
          const isWritable =
            mounted &&
            !loading &&
            db.status !== "ARCHIVED" &&
            (user?.role === "ADMIN" || user?.role === "EDITOR");
          const isAdmin = mounted && !loading && user?.role === "ADMIN";
          return (
            <div
              className="flex items-center justify-end gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              {isWritable && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/5"
                  onClick={() => handleEdit(db.id)}
                  aria-label="Edit Database"
                >
                  {loadingEditId === db.id ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Pencil className="h-4 w-4" />
                  )}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground"
                    aria-label="Database Actions"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40 rounded-xl">
                  <DropdownMenuItem
                    className="cursor-pointer"
                    onClick={() => router.push(`/dashboard/databases/${db.id}`)}
                  >
                    View Details
                  </DropdownMenuItem>
                  {isAdmin && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className={cn(
                          "cursor-pointer",
                          db.status === "ARCHIVED"
                            ? "text-primary focus:text-primary focus:bg-primary/5"
                            : "text-destructive focus:text-destructive focus:bg-destructive/5",
                        )}
                        onClick={() => setDeleteTarget(db)}
                      >
                        {db.status === "ARCHIVED"
                          ? "Restore Database"
                          : "Archive Database"}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [getHostLabel, loadingEditId, router, user, loading, mounted],
  );

  const table = useReactTable({
    data: databases,
    columns,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      rowSelection,
      pagination,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    onPaginationChange: setPagination,
    manualSorting: true,
    manualPagination: true,
    pageCount: databasePage?.totalPages ?? 0,
    getCoreRowModel: getCoreRowModel(),
  });

  const handleEdit = async (id: string) => {
    setLoadingEditId(id);
    try {
      const res = await api.get<DatabaseInventoryDetail>(`/databases/${id}`);
      setDatabaseToEdit(res.data);
      setDialogOpen(true);
    } finally {
      setLoadingEditId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleteLoading(true);
    try {
      if (deleteTarget.status === "ARCHIVED") {
        await api.patch(`/databases/${deleteTarget.id}/restore`);
        toast.success("Database restored successfully");
      } else {
        await api.patch(`/databases/${deleteTarget.id}/archive`);
        toast.success("Database archived successfully");
      }
      setDeleteTarget(null);
      void refetch();
    } catch (error: any) {
      toast.error(
        error?.response?.data?.message ||
          `Failed to ${deleteTarget.status === "ARCHIVED" ? "restore" : "archive"} database`,
      );
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleExport = () => {
    const exportData = databases.map((db) => ({
      Name: db.name,
      Engine: db.engine,
      Version: db.version || "",
      Environment: db.environment || "",
      Host: getHostLabel(db),
      IP: db.ipAddress || "",
      Port: db.port || "",
      Status: db.status || "",
      "Responsible Party": db.responsibleParty || "",
      "Operational Client IP Metadata": (db.operationalClientIps ?? []).join(
        ", ",
      ),
      Accounts: db.accountsCount,
    }));

    if (exportData.length === 0) {
      toast.error("No data to export");
      return;
    }

    const headers = Object.keys(exportData[0]).join(",");
    const csvRows = exportData.map((row) =>
      Object.values(row)
        .map((val) => `"${String(val ?? "").replace(/"/g, '""')}"`)
        .join(","),
    );

    const BOM = "\uFEFF";
    const csvString = BOM + [headers, ...csvRows].join("\n");
    const blob = new Blob([csvString], { type: "application/octet-stream" });
    const url = window.URL.createObjectURL(blob);

    const link = document.createElement("a");
    const fileName = `Databases_Export_${new Date().toLocaleDateString("th-TH").replace(/\//g, "-")}.csv`;

    link.href = url;
    link.setAttribute("download", fileName);
    link.download = fileName;

    document.body.appendChild(link);

    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      view: window,
    });
    link.dispatchEvent(event);

    void api
      .post("/audit-logs/export", {
        resource: "databases",
        count: exportData.length,
        query: searchTerm.trim() || undefined,
      })
      .catch(() => undefined);

    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 200);

    toast.success("Exported all items in current view");
  };

  return (
    <motion.div
      variants={fadeInUp}
      initial="hidden"
      animate="visible"
      className="space-y-4 pt-0"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-medium text-muted-foreground flex items-center gap-2 text-balance">
            <Database className="h-3.5 w-3.5" />
            Relational Database Inventory
          </h2>
          <p className="text-xs text-muted-foreground text-pretty">
            Monitor and manage all database instances
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mounted && !loading && user?.role === "ADMIN" && (
            <Button
              variant={showArchived ? "secondary" : "outline"}
              size="sm"
              className="h-9 shadow-sm bg-card"
              onClick={() => setShowArchived((value) => !value)}
              aria-pressed={showArchived}
            >
              {showArchived ? (
                <ArchiveRestore className="h-4 w-4 mr-2" />
              ) : (
                <Archive className="h-4 w-4 mr-2" />
              )}
              {showArchived ? "Active Databases" : "Archived Databases"}
            </Button>
          )}
          {mounted &&
            !loading &&
            (user?.role === "ADMIN" || user?.role === "EDITOR") && (
              <Button
                onClick={() => {
                  setDatabaseToEdit(null);
                  setDialogOpen(true);
                }}
                className="h-9 shadow-lg shadow-primary/20"
              >
                <Plus className="h-4 w-4 mr-2" />
                Add Database
              </Button>
            )}
        </div>
      </div>

      {hasHostFilter && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            Showing databases hosted by {hostLabel || (hostAssetId ? "the selected Asset" : "the selected VM")}.
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => router.replace("/dashboard/databases")}
          >
            Clear host filter
          </Button>
        </div>
      )}

      <Card className="gap-0 overflow-hidden rounded-2xl border border-border/80 bg-card p-0 shadow-md">
        <div className="flex flex-col gap-3 border-b border-border bg-muted/80 p-3 sm:p-4 md:flex-row md:items-center md:justify-between">
          <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-muted/50 p-1">
            {ENVIRONMENT_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setActiveEnvironment(tab.value)}
                aria-pressed={activeEnvironment === tab.value}
                className={cn(
                  "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                  activeEnvironment === tab.value
                    ? "bg-card text-foreground shadow-sm ring-1 ring-border/50"
                    : "text-muted-foreground hover:text-foreground hover:bg-card/50",
                )}
              >
                <tab.icon
                  className={cn(
                    "h-3.5 w-3.5",
                    activeEnvironment === tab.value
                      ? tab.iconClassName
                      : "text-muted-foreground",
                  )}
                />
                {tab.label}
                <Badge
                  variant="neutral"
                  className="ml-1 h-4 px-1 font-mono text-[9px] bg-muted/50"
                >
                  {countsByEnvironment[tab.value]}
                </Badge>
              </button>
            ))}
          </div>

          <div className="flex w-full items-center gap-2 md:w-auto">
            <div className="relative min-w-0 flex-1 md:flex-none">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search databases..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-9 w-full pl-9 bg-card border-border/50 focus-visible:ring-primary/20 md:w-64"
              />
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 shrink-0 bg-card"
                  aria-label="Toggle Columns"
                >
                  <Columns className="h-4 w-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 rounded-xl">
                <DropdownMenuLabel>Show Columns</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {table
                  .getAllColumns()
                  .filter((c) => c.getCanHide())
                  .map((column) => (
                    <DropdownMenuCheckboxItem
                      key={column.id}
                      className="capitalize cursor-pointer"
                      checked={column.getIsVisible()}
                      onCheckedChange={(val) => column.toggleVisibility(!!val)}
                    >
                      {column.id === "name" ? "Database Name" : column.id}
                    </DropdownMenuCheckboxItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <InventoryQueryStateView
          state={queryState.state}
          hasStaleData={queryState.hasStaleData}
          onRetry={() => void refetch()}
          loadingLabel="Loading databases…"
          emptyState={
            <EmptyState
              icon={Database}
              title="No databases yet"
              description="You haven't added any database records yet. Start by adding your first database."
              action={
                mounted &&
                !loading &&
                (user?.role === "ADMIN" || user?.role === "EDITOR")
                  ? {
                      label: "Add Your First Database",
                      onClick: () => {
                        setDatabaseToEdit(null);
                        setDialogOpen(true);
                      },
                    }
                  : undefined
              }
            />
          }
          filteredEmptyState={
            <EmptyState
              icon={Database}
              title="No databases found"
              description={
                showArchived
                  ? "No archived databases match your current search or environment filter."
                  : "No databases match your current search or filter criteria."
              }
              action={{
                label: "Clear search and filters",
                onClick: () => {
                  setSearchTerm("");
                  setActiveEnvironment("ALL");
                  setShowArchived(false);
                  table.setPageIndex(0);
                  if (hasHostFilter) router.replace("/dashboard/databases");
                },
              }}
            />
          }
        >
        <div className="hidden overflow-x-auto xl:block">
          <Table className="min-w-[980px]">
            <TableHeader className="bg-transparent">
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow
                  key={headerGroup.id}
                  className="border-border hover:bg-transparent"
                >
                  {headerGroup.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      className="border-b border-border px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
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
              {table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  className="group border-b border-border hover:bg-muted/50 transition-colors cursor-pointer data-[state=selected]:bg-muted"
                  onClick={() =>
                    router.push(`/dashboard/databases/${row.original.id}`)
                  }
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="py-1.5 px-3">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="space-y-3 p-3 xl:hidden" role="list" aria-label="Databases">
          {table.getRowModel().rows.map((row) => {
            const db = row.original;
            const actionCell = row.getVisibleCells().find((cell) => cell.column.id === "actions");
            const statusMeta = getInventoryBadgeMeta("record-status", db.status);
            return (
              <article key={row.id} role="listitem" className="space-y-3 rounded-xl border border-border/70 bg-card p-3 shadow-sm">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/30 text-muted-foreground"><Database className="h-4 w-4" /></div>
                    <div className="min-w-0">
                      <Link href={`/dashboard/databases/${db.id}`} className="block break-words font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">{db.name}</Link>
                      <p className="mt-1 text-xs text-muted-foreground">{db.engine}{db.version ? ` · ${db.version}` : ""}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant="neutral" className="uppercase tracking-wider">{db.environment}</Badge>
                    <Badge variant="outline" className={cn("text-[10px] font-semibold", statusMeta.tone === "success" ? "border-success/30 bg-success/10 text-success" : statusMeta.tone === "warning" ? "border-warning/30 bg-warning/10 text-warning" : "border-border/50 bg-muted/10 text-muted-foreground")}>{statusMeta.label}</Badge>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-3 text-xs">
                  <div><dt className="text-muted-foreground">Host</dt><dd className="mt-0.5 break-words font-medium text-foreground">{db.hostAsset ? <Link href={`/dashboard/assets/${db.hostAsset.id}`} className="text-primary underline-offset-4 hover:underline">{getHostLabel(db)}</Link> : db.hostVm ? <Link href={`/dashboard/virtual-machines/${db.hostVm.id}`} className="text-primary underline-offset-4 hover:underline">{getHostLabel(db)}</Link> : getHostLabel(db) || "Not linked"}</dd></div>
                  <div><dt className="text-muted-foreground">IP &amp; port</dt><dd className="mt-0.5 break-all font-mono text-foreground">{db.port ? `${db.ipAddress || "—"}:${db.port}` : db.ipAddress || "Not recorded"}</dd></div>
                  <div><dt className="text-muted-foreground">Accounts</dt><dd className="mt-0.5 font-medium text-foreground">{db.accountsCount}</dd></div>
                  {db.needsContext ? <div className="col-span-2"><span className="inline-flex rounded-md border border-warning/30 bg-warning/10 px-2 py-1 text-[11px] font-semibold text-warning">Needs context</span></div> : null}
                </dl>
                {actionCell ? <div className="flex justify-end border-t border-border/60 pt-2">{flexRender(actionCell.column.columnDef.cell, actionCell.getContext())}</div> : null}
              </article>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 border-t border-border/50 bg-muted/10 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
          <div className="text-xs text-muted-foreground">
            Total {databasePage?.total ?? 0} items
          </div>
          <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end sm:gap-6 lg:gap-8">
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium">Rows per page</p>
              <select
                aria-label="Rows per page"
                value={table.getState().pagination.pageSize}
                onChange={(e) => table.setPageSize(Number(e.target.value))}
                className="h-8 w-16 rounded-md border border-border bg-card text-xs focus:ring-1 focus:ring-primary outline-none"
              >
                {[10, 20, 30, 40, 50].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex w-[100px] items-center justify-center text-xs font-medium">
              Page {table.getState().pagination.pageIndex + 1} of{" "}
              {table.getPageCount() || 1}
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                className="h-8 w-8 p-0"
                aria-label="Previous page"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                className="h-8 w-8 p-0"
                aria-label="Next page"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
        </InventoryQueryStateView>
      </Card>

      {dialogOpen && (
        <DatabaseFormDialog
          open={dialogOpen}
          onOpenChange={(open) => {
            setDialogOpen(open);
            if (!open) setDatabaseToEdit(null);
          }}
          databaseToEdit={databaseToEdit}
          onSuccess={() => void refetch()}
        />
      )}

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-[425px] rounded-2xl">
          <DialogHeader>
            <DialogTitle
              className={
                deleteTarget?.status === "ARCHIVED"
                  ? "text-primary"
                  : "text-destructive"
              }
            >
              {deleteTarget?.status === "ARCHIVED"
                ? "Restore Database"
                : "Archive Database"}
            </DialogTitle>
          </DialogHeader>
          <div className="py-4 text-sm text-muted-foreground">
            Are you sure you want to{" "}
            {deleteTarget?.status === "ARCHIVED" ? "restore" : "archive"}{" "}
            database{" "}
            <span className="font-bold text-foreground">
              {deleteTarget?.name}
            </span>{" "}
            and keep all associated accounts?
          </div>
          <div className="flex justify-end gap-3">
            <Button
              variant="ghost"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteLoading}
            >
              Cancel
            </Button>
            <Button
              variant={
                deleteTarget?.status === "ARCHIVED" ? "default" : "destructive"
              }
              onClick={handleDelete}
              disabled={deleteLoading}
            >
              {deleteLoading ? (
                <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
              ) : null}
              Confirm{" "}
              {deleteTarget?.status === "ARCHIVED" ? "Restore" : "Archive"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}

function SortableHeader<TData, TValue>({
  column,
  title,
}: {
  column: Column<TData, TValue>;
  title: string;
}) {
  return (
    <button
      onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
      className="flex items-center gap-1 hover:text-foreground transition-colors group"
    >
      {title}
      {column.getIsSorted() === "asc" ? (
        <ArrowUp className="ml-1 h-3 w-3" />
      ) : column.getIsSorted() === "desc" ? (
        <ArrowDown className="ml-1 h-3 w-3" />
      ) : (
        <ChevronsUpDown className="ml-1 h-3 w-3 opacity-0 group-hover:opacity-100" />
      )}
    </button>
  );
}
