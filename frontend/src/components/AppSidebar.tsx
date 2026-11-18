"use client";

import { NavLink } from "@/components/NavLink";
import { BrandMark } from "@/components/BrandMark";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { usePathname } from "next/navigation";
import {
  Database,
  LayoutDashboard,
  Monitor,
  AppWindow,
  Server,
  Users,
  Workflow,
  ChevronLeft,
  Activity,
  BookOpen,
  ChevronDown,
  ShieldCheck,
  ClipboardCheck,
  Download,
} from "lucide-react";
import { LucideIcon } from "lucide-react";
import { type RefObject, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

type NavItem = {
  title: string;
  url: string;
  icon: LucideIcon;
};

const operationsNavItems: NavItem[] = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "Knowledge Base", url: "/dashboard/docs", icon: BookOpen },
];

const inventoryNavItems: NavItem[] = [
  { title: "Applications", url: "/dashboard/applications", icon: AppWindow },
  { title: "Assets", url: "/dashboard/assets", icon: Server },
  {
    title: "Virtual Machines",
    url: "/dashboard/virtual-machines",
    icon: Monitor,
  },
  { title: "Databases", url: "/dashboard/databases", icon: Database },
  {
    title: "Data Quality",
    url: "/dashboard/data-quality",
    icon: ClipboardCheck,
  },
];

const systemNavItems: NavItem[] = [
  {
    title: "vCenter Sources",
    url: "/dashboard/virtual-machines/sources",
    icon: Workflow,
  },
];

interface AppSidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  containerRef?: RefObject<HTMLElement | null>;
}

export function AppSidebar({ collapsed, onToggleCollapsed, containerRef }: AppSidebarProps) {
  const { user } = useAuth();
  const pathname = usePathname();
  const currentPath = pathname || "/";
  const [expandedSections, setExpandedSections] = useState<
    Record<string, boolean>
  >({
    Workspace: true,
    Inventory: true,
    System: true,
  });

  const toggleSection = (section: string) => {
    if (collapsed) {
      onToggleCollapsed();
      setExpandedSections((prev) => ({ ...prev, [section]: true }));
      return;
    }
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const renderNavItem = (item: NavItem, isChild = false) => {
    const active =
      item.url === "/dashboard"
        ? currentPath === "/dashboard"
        : currentPath.startsWith(item.url);

    return (
      <NavLink
        key={item.url}
        href={item.url}
        end={item.url === "/dashboard"}
        active={active}
        title={item.title}
        className={cn(
          "group flex items-center rounded-lg transition-all duration-200 py-1.5",
          collapsed ? "justify-center px-1" : "gap-2.5 px-3",
          active
            ? "active-nav-item"
            : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white",
          isChild && !collapsed && "ml-4",
        )}
      >
        <item.icon
          className={cn(
            "shrink-0 h-4 w-4",
            active
              ? "text-sidebar-primary"
              : "text-sidebar-foreground/75 group-hover:text-white",
          )}
        />
        {!collapsed && (
          <span className="truncate text-xs font-semibold">{item.title}</span>
        )}
      </NavLink>
    );
  };

  const renderSection = (
    title: string,
    items: NavItem[],
    extraItems?: React.ReactNode,
  ) => {
    const isExpanded = expandedSections[title];

    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => toggleSection(title)}
          aria-expanded={collapsed ? undefined : isExpanded}
          aria-label={
            collapsed
              ? `Expand ${title} navigation`
              : `${isExpanded ? "Collapse" : "Expand"} ${title} navigation`
          }
          className={cn(
            "flex w-full items-center justify-between px-3.5 py-2 text-sidebar-foreground/80 hover:text-white transition-colors",
            collapsed && "justify-center px-0",
          )}
        >
          {!collapsed ? (
            <>
              <p className="text-[11px] font-bold uppercase tracking-[0.25em]">
                {title}
              </p>
              <ChevronDown
                className={cn(
                  "h-3 w-3 transition-transform duration-300",
                  !isExpanded && "-rotate-90",
                )}
              />
            </>
          ) : (
            <div className="h-px w-8 bg-sidebar-border/30" />
          )}
        </button>

        <AnimatePresence initial={false}>
          {(isExpanded || collapsed) && (
            <motion.div
              initial={collapsed ? { opacity: 1 } : { height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.3, ease: "easeInOut" }}
              className="space-y-1.5 overflow-hidden"
            >
              {items.map((item) => renderNavItem(item))}
              {extraItems}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <aside
      ref={containerRef}
      id="app-sidebar"
      className={cn(
        "sidebar-gradient fixed inset-y-0 left-0 z-40 flex h-screen shrink-0 flex-col border-r border-sidebar-border transition-all duration-300 ease-in-out lg:sticky lg:top-0 lg:flex",
        collapsed
          ? "-translate-x-full lg:w-16 lg:translate-x-0"
          : "w-64 translate-x-0",
      )}
    >
      <button
        type="button"
        onClick={onToggleCollapsed}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className={cn(
          "flex h-16 w-full cursor-pointer items-center border-b border-sidebar-border/30 px-5 text-left transition-colors hover:bg-sidebar-accent/30",
          collapsed && "justify-center px-0",
        )}
      >
        <BrandMark
          compact={collapsed}
          tone="inverse"
          className="scale-90 origin-left"
        />
      </button>

      <nav className="flex-1 space-y-6 overflow-y-auto py-4 px-3 custom-scrollbar">
        {renderSection("Workspace", operationsNavItems)}
        {renderSection("Inventory", inventoryNavItems)}
        {renderSection(
          "System",
          systemNavItems,
          user?.role === "ADMIN" && (
            <>
              {renderNavItem({
                title: "Users",
                url: "/dashboard/users",
                icon: Users,
              })}
              {renderNavItem({
                title: "Audit Logs",
                url: "/dashboard/audit-logs",
                icon: Activity,
              })}
              {renderNavItem({
                title: "Sensitive Inventory Export",
                url: "/dashboard/export",
                icon: Download,
              })}
            </>
          ),
        )}
      </nav>

      {/* Collapse Toggle Button */}
      <button
        onClick={onToggleCollapsed}
        className={cn(
          "absolute -right-[18px] top-24 z-50 hidden h-9 w-9 items-center justify-center rounded-xl border-2 border-primary/20 bg-card shadow-xl transition-all duration-300 hover:scale-105 hover:border-primary/50 hover:bg-accent active:scale-95 lg:flex",
          collapsed && "rounded-full",
        )}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        <ChevronLeft
          className={cn(
            "h-5 w-5 text-primary transition-transform duration-500",
            collapsed && "rotate-180",
          )}
        />
      </button>

      {!collapsed ? (
        <div className="border-t border-sidebar-border/30 bg-sidebar-background/50 px-5 py-4 backdrop-blur-md">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/60">
            <ShieldCheck className="h-3.5 w-3.5 text-sidebar-primary" />
            Internal team workspace
          </div>
        </div>
      ) : null}
    </aside>
  );
}
