import { useState, useEffect, useRef, type ReactNode } from "react";
import { AppSidebar } from "@/components/AppSidebar";
import { AppBreadcrumbs } from "@/components/AppBreadcrumbs";
import { BrandMark } from "@/components/BrandMark";
import { UserAvatar } from "@/components/UserAvatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import {
  PageHeaderProvider,
  usePageHeader,
} from "@/contexts/PageHeaderContext";
import { LogOut, Moon, Sun, Menu, X } from "lucide-react";
import { useRouter, usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { motion, AnimatePresence } from "framer-motion";
import { GlobalSearch } from "@/components/GlobalSearch";
import { DemoBanner } from "@/components/DemoBanner";

interface AppLayoutProps {
  children: ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  return (
    <PageHeaderProvider>
      <AppLayoutFrame>{children}</AppLayoutFrame>
    </PageHeaderProvider>
  );
}

function AppLayoutFrame({ children }: AppLayoutProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const { user, logout } = useAuth();
  const { header } = usePageHeader({ registerOwner: false });
  const [isNavigating, setIsNavigating] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const mobileSidebarWasOpenRef = useRef(false);
  const mobileNavigationPendingRef = useRef(false);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return (
        window.localStorage.getItem("assetops.sidebar.collapsed") === "true"
      );
    } catch {
      return false;
    }
  });

  // Handle fake progress bar on navigation
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsNavigating(true);
    const timer = setTimeout(() => setIsNavigating(false), 300);

    // Auto-close sidebar on mobile when navigating
    if (window.innerWidth < 1024) {
      if (mobileSidebarWasOpenRef.current) {
        mobileNavigationPendingRef.current = true;
      }
      setSidebarCollapsed(true);
    }

    return () => clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    if (sidebarCollapsed || window.innerWidth >= 1024) return;
    const keepMobileFocusInSidebar = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSidebarCollapsed(true);
        return;
      }
      if (event.key !== "Tab") return;

      const sidebar = sidebarRef.current;
      if (!sidebar) return;
      const focusable = Array.from(
        sidebar.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getAttribute("aria-hidden") !== "true");
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      if (event.shiftKey && (document.activeElement === first || !sidebar.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !sidebar.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keepMobileFocusInSidebar);
    return () => document.removeEventListener("keydown", keepMobileFocusInSidebar);
  }, [sidebarCollapsed]);

  useEffect(() => {
    const isMobile = window.innerWidth < 1024;
    const isOpen = isMobile && !sidebarCollapsed;
    if (isOpen && !mobileSidebarWasOpenRef.current) {
      sidebarRef.current?.querySelector<HTMLElement>("a[href]")?.focus();
    } else if (!isOpen && mobileSidebarWasOpenRef.current) {
      if (mobileNavigationPendingRef.current) {
        document.getElementById("main-content")?.focus();
        mobileNavigationPendingRef.current = false;
      } else {
        mobileMenuButtonRef.current?.focus();
      }
    }
    mobileSidebarWasOpenRef.current = isOpen;
  }, [sidebarCollapsed]);

  const toggleSidebar = () => {
    setSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem("assetops.sidebar.collapsed", String(next));
      return next;
    });
  };

  return (
    <div className="app-backdrop min-h-screen">
      <DemoBanner />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-background focus:px-4 focus:py-3 focus:text-foreground focus:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        Skip to main content
      </a>
      {/* Navigation Progress Bar */}
      <AnimatePresence>
        {isNavigating && (
          <motion.div
            initial={{ width: "0%", opacity: 1 }}
            animate={{ width: "100%", opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="fixed top-0 left-0 z-[60] h-1 bg-primary"
          />
        )}
      </AnimatePresence>

      <div className="flex min-h-screen w-full">
        <AppSidebar
          containerRef={sidebarRef}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebar}
        />

        {/* Mobile Backdrop */}
        {!sidebarCollapsed && (
          <button
            type="button"
            aria-label="Close navigation menu"
            className="fixed inset-0 z-30 bg-background/60 backdrop-blur-sm transition-opacity lg:hidden"
            onClick={toggleSidebar}
          />
        )}

        <div className="content-bridge relative flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 h-16 border-b border-border/70 bg-background/90 px-4 shadow-sm backdrop-blur-xl sm:px-6 lg:px-8">
            <div className="app-shell flex h-full items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <button
                  ref={mobileMenuButtonRef}
                  type="button"
                  onClick={toggleSidebar}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border/80 bg-background hover:bg-muted lg:hidden"
                  aria-label={sidebarCollapsed ? "Open navigation menu" : "Close navigation menu"}
                  aria-expanded={!sidebarCollapsed}
                  aria-controls="app-sidebar"
                >
                  {sidebarCollapsed ? (
                    <Menu className="h-4 w-4" />
                  ) : (
                    <X className="h-4 w-4" />
                  )}
                </button>

                <div className="lg:hidden">
                  <BrandMark compact />
                </div>

                <AnimatePresence mode="wait">
                  {header ? (
                    <motion.div
                      key={header.title}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 8 }}
                      transition={{ duration: 0.2 }}
                      className="min-w-0"
                    >
                      <h1 className="truncate text-base font-bold tracking-tight text-foreground sm:text-lg">
                        {header.title}
                      </h1>
                      {header.breadcrumbs.length > 0 ? (
                        <div className="mt-0.5 hidden sm:block">
                          <AppBreadcrumbs items={header.breadcrumbs} />
                        </div>
                      ) : null}
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                <GlobalSearch />
                <button
                  onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                  className="group relative flex h-8 w-8 items-center justify-center rounded-lg border border-border/80 bg-background transition-all hover:border-primary/30 hover:bg-muted"
                  title={
                    theme === "dark" ? "Use light theme" : "Use dark theme"
                  }
                  aria-label={
                    theme === "dark" ? "Use light theme" : "Use dark theme"
                  }
                >
                  <div className="relative h-4 w-4 transition-transform duration-500 group-hover:rotate-45">
                    {theme === "dark" ? (
                      <Sun className="h-4 w-4 text-warning" />
                    ) : (
                      <Moon className="h-4 w-4 text-primary" />
                    )}
                  </div>
                </button>

                <div className="h-6 w-px bg-border/40" />

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      aria-label="Open account menu"
                      className="group flex items-center gap-2 rounded-xl border border-transparent p-1 px-1 transition-all hover:bg-muted/50"
                    >
                      <div className="relative">
                        <UserAvatar
                          seed={user?.avatarSeed}
                          imageUrl={user?.avatarImage}
                          label={user?.displayName ?? "Admin"}
                          className="h-7 w-7 border-border/50 ring-0"
                        />
                        <div className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-card bg-success" />
                      </div>
                      <div className="hidden min-w-0 text-left sm:block">
                        <div className="truncate text-xs font-bold leading-none text-foreground">
                          {user?.displayName ?? "User"}
                        </div>
                      </div>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="w-60 rounded-2xl border-border/80 p-2 shadow-2xl"
                  >
                    <DropdownMenuLabel className="px-3 py-3">
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-bold text-foreground">
                          {user?.displayName}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          @{user?.username}
                        </span>
                      </div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator className="opacity-50" />
                    <DropdownMenuItem
                      onClick={() => router.push("/dashboard/profile")}
                      className="rounded-lg py-2.5 cursor-pointer"
                    >
                      My Profile
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="opacity-50" />
                    <DropdownMenuItem
                      onClick={logout}
                      className="rounded-lg py-2.5 cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                    >
                      <LogOut className="h-4 w-4 mr-2" />
                      Log Out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </header>

          <main
            id="main-content"
            className="relative flex-1 px-4 pb-10 pt-5 sm:px-5 lg:px-7 lg:pt-6"
            tabIndex={-1}
          >
            <div className="app-shell">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
