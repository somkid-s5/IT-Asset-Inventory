const FALLBACK_ROUTE = "/dashboard";

export function getSafeReturnTo(
  candidate: string | null | undefined,
  origin: string,
): string {
  if (
    !candidate ||
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\")
  ) {
    return FALLBACK_ROUTE;
  }

  try {
    const base = new URL(origin);
    const destination = new URL(candidate, base);
    const normalizedTarget = `${destination.pathname}${destination.search}${destination.hash}`;

    if (
      destination.origin !== base.origin ||
      !destination.pathname.startsWith("/") ||
      destination.pathname.startsWith("//") ||
      normalizedTarget.startsWith("//") ||
      normalizedTarget.includes("\\")
    ) {
      return FALLBACK_ROUTE;
    }

    return normalizedTarget;
  } catch {
    return FALLBACK_ROUTE;
  }
}
