import { Badge } from "@/components/ui/badge";
import {
  VM_LAST_SYNC_OUTCOME_LABELS,
  type VmLastSyncOutcome,
} from "@/lib/vm-inventory";

const variants: Record<
  VmLastSyncOutcome,
  "success" | "warning" | "neutral" | "danger" | "outline"
> = {
  NEW: "success",
  CHANGED: "warning",
  UNCHANGED: "neutral",
  MISSING: "danger",
  RETURNED: "success",
};

export function VmSyncOutcomeBadge({
  outcome,
}: {
  outcome?: VmLastSyncOutcome | null;
}) {
  if (!outcome) {
    return (
      <Badge
        role="status"
        aria-label="Last pull outcome not recorded"
        variant="outline"
        className="text-muted-foreground"
      >
        No pull result
      </Badge>
    );
  }

  const label = VM_LAST_SYNC_OUTCOME_LABELS[outcome];
  return (
    <Badge
      role="status"
      aria-label={`Last pull outcome: ${label}`}
      variant={variants[outcome]}
    >
      {label}
    </Badge>
  );
}

export function MissingDetailsBadge({
  sourceMissingFields,
}: {
  sourceMissingFields?: string[] | null;
}) {
  if (!sourceMissingFields?.length) return null;
  const fieldList = sourceMissingFields.join(", ");

  return (
    <Badge
      role="status"
      aria-label={`Incomplete source details: ${fieldList}`}
      title={fieldList}
      variant="warning"
    >
      Incomplete details · {sourceMissingFields.length}
    </Badge>
  );
}
