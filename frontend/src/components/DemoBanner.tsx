"use client";

import { useState } from "react";
import { toast } from "sonner";
import apiClient from "@/services/api";
import { useAuth } from "@/contexts/AuthContext";
import { isDemoMode } from "@/lib/demo";

type DemoRole = "ADMIN" | "EDITOR" | "VIEWER";

const ROLES: Array<{ role: DemoRole; label: string }> = [
  { role: "ADMIN", label: "Admin" },
  { role: "EDITOR", label: "Editor" },
  { role: "VIEWER", label: "Viewer" },
];

export function DemoBanner({ showRoleSwitcher = true }: { showRoleSwitcher?: boolean }) {
  const { user, updateUser } = useAuth();
  const [switching, setSwitching] = useState<DemoRole | null>(null);

  if (!isDemoMode()) return null;

  const handleSwitchRole = async (role: DemoRole) => {
    setSwitching(role);
    try {
      const response = await apiClient.post("/demo/login", { role });
      updateUser(response.data.user);
      toast.success(`Switched to ${role} Demo Account`);
      window.location.reload();
    } catch {
      toast.error("Unable to switch demo role right now.");
    } finally {
      setSwitching(null);
    }
  };

  return (
    <div className="border-b border-emerald-500/30 bg-emerald-950/95 px-4 py-2 text-xs text-emerald-100">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="font-medium">
            Interactive Demo Mode · Resets daily at 03:00 (UTC+7)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {showRoleSwitcher && user && (
            <div className="flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-900/50 p-0.5">
              <span className="px-1.5 text-emerald-200/80">Role:</span>
              {ROLES.map((item) => {
                const active = user.role === item.role;
                return (
                  <button
                    key={item.role}
                    type="button"
                    disabled={switching !== null || active}
                    onClick={() => handleSwitchRole(item.role)}
                    className={`rounded px-2 py-0.5 font-medium transition cursor-pointer ${
                      active
                        ? "bg-emerald-500 text-emerald-950"
                        : "text-emerald-200 hover:bg-emerald-500/20"
                    }`}
                  >
                    {switching === item.role ? "..." : item.label}
                  </button>
                );
              })}
            </div>
          )}

          <a
            href="https://www.smart-th.com"
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-200/90 hover:text-white underline underline-offset-2"
          >
            Portfolio
          </a>
          <a
            href="https://github.com/somkid-s5/IT-Asset-Inventory"
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-200/90 hover:text-white underline underline-offset-2"
          >
            GitHub
          </a>
        </div>
      </div>
    </div>
  );
}
