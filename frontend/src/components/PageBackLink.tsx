import Link from "next/link";
import { ArrowLeft } from "lucide-react";

interface PageBackLinkProps {
  href: string;
  label: string;
}

export function PageBackLink({ href, label }: PageBackLinkProps) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border/70 bg-background/70 px-3 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
    >
      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
      <span>{label}</span>
    </Link>
  );
}
