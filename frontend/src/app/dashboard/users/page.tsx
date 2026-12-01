"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { EmptyState } from "@/components/EmptyState";
import {
  InventoryPagination,
  InventoryTableShell,
  InventoryTableToolbar,
  formatDateTime,
} from "@/components/inventory";
import { useInventoryQueryState } from "@/lib/inventory-query-state";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Eye,
  KeyRound,
  LoaderCircle,
  PencilLine,
  Plus,
  Search,
  Shield,
  Trash2,
  Users,
  MoreHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import api from "@/services/api";
import { useAuth } from "@/contexts/AuthContext";
import { UserAvatar } from "@/components/UserAvatar";
import { AccessDenied } from "@/components/access-denied";
import { PageLoading } from "@/components/PageLoading";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PASSWORD_POLICY_MESSAGE,
  isPasswordValid,
} from "@/lib/password-policy";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  getFilteredRowModel,
  useReactTable,
  ColumnDef,
  SortingState,
  VisibilityState,
} from "@tanstack/react-table";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { fadeInUp } from "@/lib/animations";

type Role = "ADMIN" | "EDITOR" | "VIEWER";

interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  avatarSeed: string;
  avatarImage?: string | null;
  role: Role;
  createdAt: string;
  updatedAt: string;
}

interface UserListResponse {
  data: UserRecord[];
  total: number;
  roleCounts: Record<"ALL" | Role, number>;
  page: number;
  limit: number;
  totalPages: number;
}

const roleOptions: Role[] = ["ADMIN", "EDITOR", "VIEWER"];
const ROLE_TABS: Array<{
  label: string;
  value: "ALL" | Role;
  icon: typeof Users;
  iconClassName: string;
}> = [
  { label: "All", value: "ALL", icon: Users, iconClassName: "text-primary" },
  {
    label: "Admins",
    value: "ADMIN",
    icon: Shield,
    iconClassName: "text-success",
  },
  {
    label: "Editors",
    value: "EDITOR",
    icon: PencilLine,
    iconClassName: "text-info",
  },
  {
    label: "Viewers",
    value: "VIEWER",
    icon: Eye,
    iconClassName: "text-warning",
  },
];

function getErrorMessage(error: any, fallback: string) {
  return error?.response?.data?.message || fallback;
}

export default function UsersPage() {
  const { setHeader } = usePageHeader({ routePathname: "/dashboard/users" });
  const { user, loading } = useAuth();
  const queryClient = useQueryClient();
  const [activeRole, setActiveRole] = useState<"ALL" | Role>("ALL");
  const [serverPage, setServerPage] = useState(1);
  const [serverPageSize, setServerPageSize] = useState(20);

  // Dialogs
  const [createOpen, setCreateOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("VIEWER");
  const [createUserError, setCreateUserError] = useState<string | null>(null);

  const [resetTarget, setResetTarget] = useState<UserRecord | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState("");
  const [resetPasswordError, setResetPasswordError] = useState<string | null>(null);
  const [resetPasswordErrorField, setResetPasswordErrorField] = useState<"password" | "confirm" | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<UserRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [roleTarget, setRoleTarget] = useState<UserRecord | null>(null);
  const [roleDialogValue, setRoleDialogValue] = useState<Role>("VIEWER");
  const [roleError, setRoleError] = useState<string | null>(null);

  // TanStack Table State
  const [sorting, setSorting] = useState<SortingState>([
    { id: "displayName", desc: false },
  ]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});

  useEffect(() => setServerPage(1), [activeRole, globalFilter]);

  // React Query Queries & Mutations
  const usersQuery = useQuery({
    queryKey: ["users", serverPage, serverPageSize, globalFilter, activeRole],
    queryFn: async () => {
      const response = await api.get<UserListResponse>("/users", {
        params: {
          page: serverPage,
          limit: serverPageSize,
          q: globalFilter.trim().replace(/^@/, "") || undefined,
          role: activeRole === "ALL" ? undefined : activeRole,
        },
      });
      return response.data;
    },
    enabled: !!user && user.role === "ADMIN",
    retry: false,
  });
  const users = usersQuery.data?.data ?? [];

  const roleMutation = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: Role }) => {
      await api.patch(`/users/${userId}/role`, { role });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setRoleTarget(null);
      setRoleError(null);
      toast.success("Role updated");
    },
    onError: (error: any) => {
      const message = getErrorMessage(error, "Failed to update role");
      setRoleError(message);
      toast.error(message);
    },
  });

  const createUserMutation = useMutation({
    mutationFn: async (newData: any) => {
      await api.post("/users", newData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      toast.success("User created successfully");
      setUsername("");
      setDisplayName("");
      setPassword("");
      setRole("VIEWER");
      setCreateUserError(null);
      setCreateOpen(false);
    },
    onError: (err: any) => {
      const message = getErrorMessage(err, "Failed to create user");
      setCreateUserError(message);
      toast.error(message);
    },
  });

  const resetPasswordMutation = useMutation({
    mutationFn: async ({ userId, password }: any) => {
      await api.patch(`/users/${userId}/reset-password`, { password });
    },
    onSuccess: () => {
      toast.success("Password reset successfully");
      setResetPassword("");
      setResetPasswordConfirm("");
      setResetPasswordError(null);
      setResetPasswordErrorField(null);
      setResetTarget(null);
    },
    onError: (err: any) => {
      const message = getErrorMessage(err, "Failed to reset password");
      setResetPasswordError(message);
      setResetPasswordErrorField(null);
      toast.error(message);
    },
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (userId: string) => {
      await api.delete(`/users/${userId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setDeleteTarget(null);
      setDeleteError(null);
      toast.success("User deleted");
    },
    onError: (err: any) => {
      const message = getErrorMessage(err, "Failed to delete user");
      setDeleteError(message);
      toast.error(message);
    },
  });

  const submitting = createUserMutation.isPending;
  const resetSubmitting = resetPasswordMutation.isPending;
  const deleteSubmitting = deleteUserMutation.isPending;

  useEffect(() => {
    setHeader({
      title: "User Management",
      breadcrumbs: [
        { label: "Workspace", href: "/dashboard" },
        { label: "Users" },
      ],
    });
    return () => setHeader(null);
  }, [setHeader]);

  const filteredData = users;
  const roleCounts = usersQuery.data?.roleCounts ?? {
    ALL: 0,
    ADMIN: 0,
    EDITOR: 0,
    VIEWER: 0,
  };

  const handleRoleChange = (userId: string, nextRole: Role) => {
    roleMutation.mutate({ userId, role: nextRole });
  };

  const openRoleDialog = (target: UserRecord) => {
    setRoleTarget(target);
    setRoleDialogValue(target.role);
    setRoleError(null);
  };

  const columns = useMemo<ColumnDef<UserRecord>[]>(
    () => [
      {
        accessorKey: "displayName",
        header: ({ column }) => (
          <SortableHeader column={column} title="Display Name" />
        ),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <UserAvatar
              seed={row.original.avatarSeed}
              imageUrl={row.original.avatarImage}
              label={row.original.displayName}
              className="h-8 w-8 rounded-lg shadow-sm"
            />
            <span className="font-semibold text-foreground">
              {row.original.displayName}
            </span>
          </div>
        ),
      },
      {
        accessorKey: "username",
        header: ({ column }) => (
          <SortableHeader column={column} title="Username" />
        ),
        cell: ({ row }) => {
          const isCurrentUser = row.original.id === user?.id;
          return (
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-mono text-muted-foreground">
                @{row.original.username}
              </span>
              {isCurrentUser && (
                <Badge
                  variant="outline"
                  className="text-[9px] bg-primary/10 text-primary border-primary/20"
                >
                  You
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "role",
        header: "Permissions",
        cell: ({ row }) => {
          return (
            <Badge variant="outline" className="text-[10px]">
              {row.original.role}
            </Badge>
          );
        },
      },
      {
        accessorKey: "createdAt",
        header: "Created At",
        cell: ({ getValue }) => (
          <span className="text-[11px] text-muted-foreground">
            {formatDateTime(getValue() as string, { includeTime: false })}
          </span>
        ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const u = row.original;
          const isCurrentUser = u.id === user?.id;
          return (
            <div className="flex items-center justify-end gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground"
                    aria-label={`Actions for ${u.displayName}`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40 rounded-xl">
                  <DropdownMenuLabel>Privileged Actions</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => openRoleDialog(u)}
                    disabled={isCurrentUser}
                  >
                    <Shield className="h-4 w-4 mr-2" />
                    Change Role
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setResetTarget(u);
                      setResetPassword("");
                      setResetPasswordConfirm("");
                      setResetPasswordError(null);
                      setResetPasswordErrorField(null);
                    }}
                  >
                    <KeyRound className="h-4 w-4 mr-2" />
                    Reset Password
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive focus:bg-destructive/5 cursor-pointer"
                    onClick={() => { setDeleteError(null); setDeleteTarget(u); }}
                    disabled={isCurrentUser}
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete Account
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [user],
  );

  const table = useReactTable({
    data: filteredData,
    columns,
    state: {
      sorting,
      globalFilter,
      columnVisibility,
      pagination: { pageIndex: serverPage - 1, pageSize: serverPageSize },
    },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    manualPagination: true,
    pageCount: usersQuery.data?.totalPages ?? 0,
    globalFilterFn: (row, _columnId, filterValue) => {
      const normalizedFilter = String(filterValue)
        .trim()
        .toLowerCase()
        .replace(/^@/, "");
      if (!normalizedFilter) return true;

      return [row.original.displayName, row.original.username].some((value) =>
        value.toLowerCase().includes(normalizedFilter),
      );
    },
  });
  const queryState = useInventoryQueryState(usersQuery, {
    hasData: usersQuery.data !== undefined,
    hasRecords: (usersQuery.data?.total ?? 0) > 0,
    isFiltered: activeRole !== "ALL" || Boolean(globalFilter.trim()),
  });

  const handleCreateUser = (e: FormEvent) => {
    e.preventDefault();
    setCreateUserError(null);
    if (!isPasswordValid(password)) {
      setCreateUserError(PASSWORD_POLICY_MESSAGE);
      document.getElementById("create-password")?.focus();
      return;
    }
    createUserMutation.mutate({ username, displayName, password, role });
  };

  const handleResetPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPassword !== resetPasswordConfirm) {
      setResetPasswordError("Passwords do not match.");
      setResetPasswordErrorField("confirm");
      return;
    }
    if (!isPasswordValid(resetPassword)) {
      setResetPasswordError(PASSWORD_POLICY_MESSAGE);
      setResetPasswordErrorField("password");
      return;
    }
    resetPasswordMutation.mutate({
      userId: resetTarget.id,
      password: resetPassword,
    });
  };

  const handleDeleteUser = () => {
    if (!deleteTarget) return;
    deleteUserMutation.mutate(deleteTarget.id);
  };

  const handleRoleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!roleTarget || roleTarget.id === user?.id) return;
    handleRoleChange(roleTarget.id, roleDialogValue);
  };

  if (loading) return <PageLoading />;
  if (!user || user.role !== "ADMIN") return <AccessDenied />;

  return (
    <motion.div
      variants={fadeInUp}
      initial="hidden"
      animate="visible"
      className="space-y-6 pt-0"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <Users className="h-3.5 w-3.5" />
            System Access & User Directory
          </h2>
          <p className="text-xs text-muted-foreground">
            Manage staff accounts and security permissions
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => setCreateOpen(true)}
            className="h-9 shadow-lg shadow-primary/20"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add New User
          </Button>
        </div>
      </div>

      <InventoryTableShell
        title="User directory results"
        description="Manage staff accounts and security permissions"
        toolbar={
          <InventoryTableToolbar
            search={
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  aria-label="Search users"
                  placeholder="Search name or @username..."
                  value={globalFilter}
                  onChange={(e) => setGlobalFilter(e.target.value)}
                  className="h-9 pl-9 w-full bg-card border-border/50 focus-visible:ring-primary/20"
                />
              </div>
            }
            activeFilters={activeRole !== "ALL" ? <Badge variant="outline">Role: {activeRole}</Badge> : undefined}
            onResetFilters={() => {
              setActiveRole("ALL");
              setGlobalFilter("");
            }}
          />
        }
        state={queryState.state}
        hasStaleData={queryState.hasStaleData}
        onRetry={() => void usersQuery.refetch()}
        emptyState={
          <EmptyState
            icon={Users}
            title="No users yet"
            description="There are no users registered in the system yet. Start by adding a user account."
            action={{
              label: "Add Your First User",
              onClick: () => setCreateOpen(true),
            }}
          />
        }
        filteredEmptyState={
          <EmptyState
            icon={Users}
            title="No users found"
            description="No users match your current search or role filter criteria."
            action={{ label: "Clear search and role filter", onClick: () => { setGlobalFilter(""); setActiveRole("ALL"); setServerPage(1); } }}
          />
        }
        pagination={
          <InventoryPagination
            page={serverPage}
            pageSize={serverPageSize}
            total={usersQuery.data?.total ?? 0}
            onPageChange={setServerPage}
            onPageSizeChange={(pageSize) => {
              setServerPageSize(pageSize);
              setServerPage(1);
            }}
          />
        }
      >
        <Card className="border-2 border-border shadow-md bg-card overflow-hidden p-0 gap-0 rounded-[24px]">
          <div className="p-4 border-b-2 border-border bg-muted/80 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div role="group" aria-label="Filter users by role" className="no-scrollbar flex max-w-full w-fit items-center gap-1 overflow-x-auto rounded-xl bg-muted/50 p-1">
              {ROLE_TABS.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setActiveRole(tab.value)}
                  aria-pressed={activeRole === tab.value}
                  className={cn(
                    "shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2",
                    activeRole === tab.value
                      ? "bg-card text-foreground shadow-sm ring-1 ring-border/50"
                      : "text-muted-foreground hover:text-foreground hover:bg-card/50",
                  )}
                >
                  <tab.icon
                    className={cn(
                      "h-3.5 w-3.5",
                      activeRole === tab.value
                        ? tab.iconClassName
                        : "text-muted-foreground",
                    )}
                  />
                  {tab.label}
                  <Badge
                    variant="neutral"
                    className="ml-1 h-4 px-1 font-mono text-[9px] bg-muted/50"
                  >
                    {roleCounts[tab.value]}
                  </Badge>
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Admins manage users and system settings. Editors create and update inventory. Viewers can read records.
            </p>
          </div>

          <div className="hidden overflow-x-auto lg:block">
            <Table>
              <TableHeader className="bg-transparent">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow
                    key={headerGroup.id}
                    className="border-border hover:bg-transparent"
                  >
                    {headerGroup.headers.map((header) => (
                      <TableHead
                        key={header.id}
                        className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground py-2 px-3 border-b-2 border-border"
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
                      className="group border-b border-border hover:bg-muted/50 transition-colors data-[state=selected]:bg-muted"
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
                  ))
                ) : null}
              </TableBody>
            </Table>
          </div>
          <div className="space-y-3 p-3 lg:hidden" role="list" aria-label="User directory">
            {table.getRowModel().rows.map((row) => {
              const account = row.original;
              const actionCell = row.getVisibleCells().find((cell) => cell.column.id === "actions");
              return (
                <article key={row.id} role="listitem" className="space-y-3 rounded-xl border border-border/70 bg-card p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar seed={account.avatarSeed} imageUrl={account.avatarImage} label={account.displayName} className="h-10 w-10 shrink-0 rounded-lg" />
                      <div className="min-w-0">
                        <p className="break-words font-semibold text-foreground">{account.displayName}{account.id === user?.id ? <span className="ml-2 text-xs font-normal text-muted-foreground">You</span> : null}</p>
                        <p className="mt-0.5 break-all font-mono text-xs text-muted-foreground">@{account.username}</p>
                      </div>
                    </div>
                    <Badge variant="outline" className="shrink-0">{account.role}</Badge>
                  </div>
                  <dl className="border-t border-border/60 pt-3 text-xs">
                    <div><dt className="text-muted-foreground">Created</dt><dd className="mt-0.5 text-foreground">{formatDateTime(account.createdAt, { includeTime: false })}</dd></div>
                  </dl>
                  {actionCell ? <div className="flex justify-end border-t border-border/60 pt-2">{flexRender(actionCell.column.columnDef.cell, actionCell.getContext())}</div> : null}
                </article>
              );
            })}
          </div>
        </Card>
      </InventoryTableShell>

      {/* Dialogs */}
      <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (open) setCreateUserError(null); }}>
        <DialogContent className="bg-card sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Add New User</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateUser} className="space-y-4 pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="create-display-name" required>Display Name</Label>
              <Input
                id="create-display-name"
                value={displayName}
                onChange={(e) => { setDisplayName(e.target.value); setCreateUserError(null); }}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="create-username" required>Username</Label>
              <Input
                id="create-username"
                value={username}
                onChange={(e) => { setUsername(e.target.value); setCreateUserError(null); }}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="create-password" required>Password</Label>
              <Input
                id="create-password"
                type="password"
                value={password}
                aria-invalid={createUserError === PASSWORD_POLICY_MESSAGE}
                aria-describedby={createUserError === PASSWORD_POLICY_MESSAGE ? "create-user-error" : undefined}
                autoComplete="new-password"
                onChange={(e) => { setPassword(e.target.value); setCreateUserError(null); }}
                required
              />
              <p className="text-[11px] text-muted-foreground">
                {PASSWORD_POLICY_MESSAGE}
              </p>
            </div>
            {createUserError ? <p id="create-user-error" className="text-sm text-destructive" role="alert">{createUserError}</p> : null}
            <div className="space-y-1.5">
              <Label htmlFor="create-user-role">Permissions</Label>
              <Select
                value={role}
                onValueChange={(val) => setRole(val as Role)}
              >
                <SelectTrigger id="create-user-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roleOptions.map((opt) => (
                    <SelectItem key={opt} value={opt}>
                      {opt}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
                ) : null}
                Create User
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!resetTarget}
        onOpenChange={(open) => {
          if (!open) {
            setResetTarget(null);
            setResetPasswordError(null);
            setResetPasswordErrorField(null);
          }
        }}
      >
        <DialogContent className="bg-card sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Reset Password</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Set a new password for the selected account. The current password
              is never shown.
            </p>
          </DialogHeader>
          <form onSubmit={handleResetPassword} className="space-y-4 pt-4">
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              Account:{" "}
              <span className="font-semibold">{resetTarget?.displayName}</span>{" "}
              (@{resetTarget?.username})
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reset-new-password">New Password</Label>
              <Input
                id="reset-new-password"
                type="password"
                value={resetPassword}
                autoComplete="new-password"
                aria-invalid={resetPasswordErrorField === "password"}
                aria-describedby={resetPasswordErrorField === "password" ? "reset-password-error" : undefined}
                onChange={(e) => {
                  setResetPassword(e.target.value);
                  setResetPasswordError(null);
                  setResetPasswordErrorField(null);
                }}
                required
              />
              {resetPasswordErrorField === "password" && (
                <p id="reset-password-error" className="text-xs text-destructive" role="alert">
                  {resetPasswordError}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reset-confirm-password">Confirm New Password</Label>
              <Input
                id="reset-confirm-password"
                type="password"
                value={resetPasswordConfirm}
                autoComplete="new-password"
                aria-invalid={resetPasswordErrorField === "confirm"}
                aria-describedby={resetPasswordErrorField === "confirm" ? "reset-confirm-password-error" : undefined}
                onChange={(e) => {
                  setResetPasswordConfirm(e.target.value);
                  setResetPasswordError(null);
                  setResetPasswordErrorField(null);
                }}
                required
              />
              {resetPasswordErrorField === "confirm" && (
                <p id="reset-confirm-password-error" className="text-xs text-destructive" role="alert">
                  {resetPasswordError}
                </p>
              )}
            </div>
            {resetPasswordError && resetPasswordErrorField === null ? <p className="text-sm text-destructive" role="alert">{resetPasswordError}</p> : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setResetTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={resetSubmitting}>
                {resetSubmitting ? "Resetting..." : "Change Password"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) { setDeleteTarget(null); setDeleteError(null); } }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-destructive">Delete User</DialogTitle>
            <p className="text-sm text-muted-foreground">
              This archives the account from the active directory. The action is
              audited and cannot target your own account.
            </p>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to delete account{" "}
              <span className="font-bold text-foreground">
                {deleteTarget?.displayName}
              </span>
              ?
            </p>
          </div>
          {deleteError ? <p className="text-sm text-destructive" role="alert">{deleteError}</p> : null}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteUser}
              disabled={deleteSubmitting}
            >
              {deleteSubmitting ? (
                <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
              ) : null}
              Confirm Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!roleTarget}
        onOpenChange={(open) => {
          if (!open) {
            setRoleTarget(null);
            setRoleError(null);
          }
        }}
      >
        <DialogContent className="bg-card sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Change Role</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Update the privileged access level for this account. Role changes
              are audited.
            </p>
          </DialogHeader>
          <form onSubmit={handleRoleSubmit} className="space-y-4 pt-4">
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              Account:{" "}
              <span className="font-semibold">{roleTarget?.displayName}</span>{" "}
              (@{roleTarget?.username})
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="role-dialog-value">Role</Label>
              <Select
                value={roleDialogValue}
                onValueChange={(value) => { setRoleDialogValue(value as Role); setRoleError(null); }}
              >
                <SelectTrigger id="role-dialog-value">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roleOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Admin manages users and settings; Editor updates inventory; Viewer can read records.</p>
            </div>
            {roleError ? <p className="text-sm text-destructive" role="alert">{roleError}</p> : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setRoleTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  roleMutation.isPending || roleDialogValue === roleTarget?.role
                }
              >
                {roleMutation.isPending ? (
                  <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
                ) : null}
                Save Role
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}

function SortableHeader({ column, title }: { column: any; title: string }) {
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
