import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { VmSourcePullResult } from "@/services/vm";

const outcomeLabels = [
  ["new", "New"],
  ["changed", "Changed"],
  ["unchanged", "Unchanged"],
  ["missing", "Missing"],
  ["returned", "Returned"],
  ["incompleteDetails", "Incomplete details"],
] as const;

export function SourceSyncResults({
  results,
  emptyMessage,
}: {
  results: VmSourcePullResult[];
  emptyMessage?: string;
}) {
  return (
    <Card
      role="region"
      aria-label="Latest vCenter pull results"
      aria-live="polite"
      className="space-y-4 p-4"
    >
      <div>
        <h2 className="text-sm font-semibold text-foreground">
          Latest vCenter pull results
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Review each active source and its VM changes.
        </p>
      </div>

      {results.length === 0 ? (
        <p role={emptyMessage ? "alert" : "status"} className="text-sm text-muted-foreground">
          {emptyMessage ?? "The API did not return per-source result details."}
        </p>
      ) : (
        <div className="space-y-3">
          {results.map((result) => (
            <section
              key={result.sourceId}
              role="group"
              aria-label={`${result.sourceName} pull ${result.success ? "completed" : "failed"}`}
              className="space-y-3 rounded-lg border border-border/70 p-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {result.success ? (
                    <CheckCircle2
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-success"
                    />
                  ) : (
                    <AlertCircle
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-critical"
                    />
                  )}
                  <h3 className="break-words text-sm font-medium text-foreground">
                    {result.sourceName}
                  </h3>
                </div>
                <Badge
                  role="status"
                  aria-label={`${result.sourceName}: ${result.success ? "Pull completed" : "Pull failed"}`}
                  variant={result.success ? "success" : "danger"}
                >
                  {result.success ? "Completed" : "Failed"}
                </Badge>
              </div>

              <p
                className={`break-words text-sm ${result.success ? "text-muted-foreground" : "text-destructive"}`}
                role={result.success ? undefined : "alert"}
              >
                {result.message}
              </p>

              <dl
                aria-label={`VM outcomes for ${result.sourceName}`}
                className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6"
              >
                {outcomeLabels.map(([key, label]) => (
                  <div
                    key={key}
                    className="rounded-md bg-muted/40 px-2.5 py-2"
                  >
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                      {result.outcomes[key]}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
