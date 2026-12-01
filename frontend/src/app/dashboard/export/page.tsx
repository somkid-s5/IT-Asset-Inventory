"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Download, FileKey2, ShieldCheck } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import api from "@/services/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { toast } from "sonner";
import { getInventoryExportErrorMessage } from "@/lib/inventory-export-errors";
import { AccessDenied } from "@/components/access-denied";
import { PageLoading } from "@/components/PageLoading";

export default function InventoryExportPage() {
  const { user, loading: authLoading } = useAuth();
  const { setHeader } = usePageHeader({ routePathname: "/dashboard/export" });
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const form = useForm<{
    passphrase: string;
    confirm: string;
    currentPassword: string;
  }>({
    defaultValues: { passphrase: "", confirm: "", currentPassword: "" },
  });

  useEffect(
    () =>
      setHeader({
        title: "Sensitive Inventory Export",
        breadcrumbs: [
          { label: "System" },
          { label: "Sensitive Inventory Export" },
        ],
      }),
    [setHeader],
  );

  if (authLoading) return <PageLoading />;
  if (user?.role !== "ADMIN") {
    return <AccessDenied />;
  }

  const handleSubmit = async (values: {
    passphrase: string;
    confirm: string;
    currentPassword: string;
  }) => {
    setExportError(null);
    setExportSuccess(null);
    if (values.passphrase.length < 8) {
      form.setError("passphrase", {
        type: "minLength",
        message: "Use at least 8 characters for the workbook password.",
      });
      return;
    }
    if (values.passphrase !== values.confirm) {
      form.setError("confirm", {
        type: "validate",
        message: "Password confirmation does not match.",
      });
      return;
    }

    setIsExporting(true);
    try {
      const response = await api.post(
        "/export/inventory",
        {
          passphrase: values.passphrase,
          confirmPassphrase: values.confirm,
          currentPassword: values.currentPassword,
        },
        { responseType: "blob" },
      );
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `inventory-export-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      form.reset();
      setExportSuccess("Encrypted inventory workbook downloaded.");
      toast.success("Encrypted inventory workbook downloaded");
    } catch (error) {
      const message = await getInventoryExportErrorMessage(error);
      setExportError(message);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h2 className="text-base font-semibold">
          Sensitive Inventory Workbook
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Generate a controlled hand-off snapshot with archived inventory,
          topology relationships, usernames, and stored operational passwords.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          One export runs at a time and includes up to 2,500 records. Wait for
          an active export to finish before retrying. For larger inventories,
          contact your SysOps administrator.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileKey2 className="h-4 w-4 text-primary" />
            Encrypted XLSX export
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-5"
            onSubmit={form.handleSubmit(handleSubmit)}
            noValidate
          >
            <Alert variant="info">
              <ShieldCheck className="h-4 w-4" />
              <AlertDescription>
                This encrypted workbook contains stored operational passwords in
                plaintext after it is opened. The new workbook passphrase is not
                stored by the application. Deliver the passphrase separately
                from the file and keep both under your team&apos;s approved
                handling controls.
              </AlertDescription>
            </Alert>
            <div className="space-y-2">
              <Label htmlFor="current-password">
                Confirm your account password
              </Label>
              <Input
                id="current-password"
                type="password"
                {...form.register("currentPassword", { required: "Enter your account password." })}
                autoComplete="current-password"
                aria-invalid={!!form.formState.errors.currentPassword}
                aria-describedby={form.formState.errors.currentPassword ? "export-current-password-error" : undefined}
                required
              />
              {form.formState.errors.currentPassword?.message && (
                <p id="export-current-password-error" className="text-xs text-destructive" role="alert">
                  {form.formState.errors.currentPassword.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="export-passphrase">Workbook password</Label>
              <Input
                id="export-passphrase"
                type="password"
                {...form.register("passphrase", {
                  required: "Enter a workbook password.",
                  minLength: {
                    value: 8,
                    message: "Use at least 8 characters for the workbook password.",
                  },
                })}
                autoComplete="new-password"
                aria-invalid={!!form.formState.errors.passphrase}
                aria-describedby={form.formState.errors.passphrase ? "export-passphrase-error" : undefined}
                minLength={8}
                required
              />
              {form.formState.errors.passphrase?.message && (
                <p id="export-passphrase-error" className="text-xs text-destructive" role="alert">
                  {form.formState.errors.passphrase.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="export-confirm">Confirm workbook password</Label>
              <Input
                id="export-confirm"
                type="password"
                {...form.register("confirm", { required: "Confirm the workbook password." })}
                autoComplete="new-password"
                aria-invalid={!!form.formState.errors.confirm}
                aria-describedby={form.formState.errors.confirm ? "export-confirm-error" : undefined}
                minLength={8}
                required
              />
              {form.formState.errors.confirm?.message && (
                <p id="export-confirm-error" className="text-xs text-destructive" role="alert">
                  {form.formState.errors.confirm.message}
                </p>
              )}
            </div>
            {exportError && (
              <Alert variant="destructive" role="alert">
                <AlertTitle>Export failed</AlertTitle>
                <AlertDescription>{exportError}</AlertDescription>
              </Alert>
            )}
            {exportSuccess && (
              <p className="text-sm text-success" role="status" aria-live="polite">
                {exportSuccess}
              </p>
            )}
            <Button type="submit" disabled={isExporting} className="gap-2">
              <Download className="h-4 w-4" />
              {isExporting ? "Preparing workbook…" : "Download encrypted XLSX"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
