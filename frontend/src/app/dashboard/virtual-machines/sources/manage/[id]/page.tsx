"use client";

import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SourceHealthBadge, formatDateTime, MissingValue } from "@/components/inventory";
import { useAuth } from "@/contexts/AuthContext";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import { getVmRequestErrorMessage, getVmSource, syncVmSource, type VmSourcePullResult } from "@/services/vm";
import { SourceSyncResults } from "../../../source-sync-results";
import { toast } from "sonner";

export default function VmSourceManagementDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { setHeader } = usePageHeader({ routePathname: `/dashboard/virtual-machines/sources/manage/${id}` });
  const { user } = useAuth();
  const canSync = user?.role === "ADMIN" || user?.role === "EDITOR";
  const queryClient = useQueryClient();
  const syncInProgress = useRef(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncResults, setSyncResults] = useState<VmSourcePullResult[] | null>(null);
  const sourceQuery = useQuery({
    queryKey: ["vm-source", id],
    queryFn: () => getVmSource(id),
    enabled: Boolean(id),
  });
  const source = sourceQuery.data;

  useEffect(() => {
    setHeader({
      title: source?.name ?? "vCenter Source",
      breadcrumbs: [
        { label: "Workspace", href: "/dashboard" },
        { label: "Virtual Machines", href: "/dashboard/virtual-machines" },
        { label: "vCenter Connections", href: "/dashboard/virtual-machines/sources" },
        ...(source?.name ? [{ label: source.name }] : []),
      ],
    });
    return () => setHeader(null);
  }, [setHeader, source?.name]);

  const handleSync = async () => {
    if (syncInProgress.current) return;
    syncInProgress.current = true;
    setSyncResults(null);
    setIsSyncing(true);
    try {
      const result = await syncVmSource(id);
      setSyncResults([{
        sourceId: id,
        sourceName: source?.name ?? "vCenter source",
        success: result.success,
        message: result.message,
        outcomes: result.outcomes ?? {
          new: 0,
          changed: 0,
          unchanged: 0,
          missing: 0,
          returned: 0,
          incompleteDetails: 0,
        },
      }]);
      if (result.success) toast.success(result.message);
      else toast.error(result.detail || result.message);
      await Promise.all([
        sourceQuery.refetch(),
        queryClient.invalidateQueries({ queryKey: ["vm-data"] }),
        queryClient.invalidateQueries({ queryKey: ["vm-inventory-detail"] }),
      ]);
    } catch (error) {
      const message = getVmRequestErrorMessage(
        error,
        "Could not synchronize this source. Retry or check the API connection.",
      );
      setSyncResults([{
        sourceId: id,
        sourceName: source?.name ?? "vCenter source",
        success: false,
        message,
        outcomes: {
          new: 0,
          changed: 0,
          unchanged: 0,
          missing: 0,
          returned: 0,
          incompleteDetails: 0,
        },
      }]);
      toast.error(message);
    } finally {
      syncInProgress.current = false;
      setIsSyncing(false);
    }
  };

  return (
    <div className="space-y-4 pb-8">
      <Button type="button" variant="ghost" size="sm" onClick={() => router.push("/dashboard/virtual-machines/sources")}>
        <ArrowLeft className="mr-2 h-4 w-4" /> Back to vCenter Sources
      </Button>

      {sourceQuery.isPending ? (
        <Card className="p-5 text-sm text-muted-foreground" role="status">Loading vCenter source…</Card>
      ) : sourceQuery.isError ? (
        <Card className="space-y-3 p-5">
          <h1 className="text-lg font-semibold">Could not load vCenter source</h1>
          <p className="text-sm text-muted-foreground">The source may be unavailable. Retry to check its current status.</p>
          <Button variant="outline" onClick={() => void sourceQuery.refetch()}>Retry</Button>
        </Card>
      ) : source ? (
        <>
          {syncResults !== null ? <SourceSyncResults results={syncResults} /> : null}
          <section className="workspace-hero space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="icon-chip h-11 w-11"><Server className="h-5 w-5" /></div>
                <div>
                  <h2 className="font-display text-xl font-semibold">Connection overview</h2>
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{source.endpoint}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <SourceHealthBadge value={source.status} />
                {canSync && source.status.toUpperCase() !== "ARCHIVED" && (
                  <Button type="button" size="sm" onClick={() => void handleSync()} disabled={isSyncing || sourceQuery.isFetching} aria-busy={isSyncing}>
                    <RefreshCw className={`mr-2 h-4 w-4 ${isSyncing || sourceQuery.isFetching ? "animate-spin" : ""}`} />
                    {source.status.toUpperCase() === "CONNECTION_FAILED" ? "Retry sync" : "Sync this source"}
                  </Button>
                )}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="stat-tile"><div className="stat-kicker">Last successful sync</div><div className="mt-2 text-sm">{source.lastSyncAt ? formatDateTime(source.lastSyncAt) : <MissingValue compact />}</div></div>
              <div className="stat-tile"><div className="stat-kicker">Discovered VMs</div><div className="mt-2 text-sm">{source.vmCount}</div></div>
              <div className="stat-tile"><div className="stat-kicker">vCenter version</div><div className="mt-2 text-sm">{source.version || "--"}</div></div>
            </div>
            <Link
              href={`/dashboard/virtual-machines?view=ACTIVE&sourceId=${encodeURIComponent(source.id)}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-primary/30 px-4 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              <Server className="h-4 w-4" />
              View discovered VMs from this source
            </Link>
            {source.lastSyncError && (
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                <div className="font-semibold text-destructive">Latest sync failure</div>
                <p className="mt-1 break-words text-muted-foreground">{source.lastSyncError}</p>
              </div>
            )}
            {source.notes && <p className="text-sm text-muted-foreground">{source.notes}</p>}
          </section>
        </>
      ) : null}
    </div>
  );
}
