"use client";

import { useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import { useAuth } from "@/contexts/AuthContext";
import { kbService } from "@/services/kb";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  Eye,
  Layout,
  Save,
  Loader2,
  FileText,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import {
  KnowledgeDocumentLinks,
  type KnowledgeDocumentLinkValues,
} from "@/components/KnowledgeDocumentLinks";
import { InventoryQueryStateView } from "@/components/inventory";
import { useInventoryQueryState } from "@/lib/inventory-query-state";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";

const NotionEditor = dynamic(() => import("@/components/NotionEditor"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-[420px] w-full items-center justify-center rounded-xl border border-dashed border-border/40 bg-muted/20 animate-pulse">
      <div className="flex flex-col items-center gap-2 opacity-20">
        <Loader2 className="h-8 w-8 animate-spin" />
        <p className="text-[10px] font-black uppercase tracking-widest">
          Loading Editor...
        </p>
      </div>
    </div>
  ),
});

export default function ArticleFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams?.get("edit");
  const categoryParam = searchParams?.get("categoryId") ?? "";
  const { setHeader } = usePageHeader({ routePathname: "/dashboard/docs/new" });
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const canAuthor = user?.role === "ADMIN" || user?.role === "EDITOR";
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: "",
    content: "",
    categoryId: categoryParam,
  });
  const [links, setLinks] = useState<KnowledgeDocumentLinkValues>({
    applications: [],
    assets: [],
    vms: [],
    databases: [],
  });
  const [articleHydrated, setArticleHydrated] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ["kb-categories"],
    queryFn: kbService.getCategories,
  });
  const categories = categoriesQuery.data ?? [];
  const categoriesState = useInventoryQueryState(categoriesQuery, {
    hasData: categoriesQuery.data !== undefined,
    hasRecords: categories.length > 0,
  });

  const existingArticleQuery = useQuery({
    queryKey: ["kb-document", editId],
    queryFn: () => kbService.getDocument(editId!),
    enabled: !!editId,
  });
  const existingArticle = existingArticleQuery.data;
  const unsaved = useUnsavedChanges(
    canAuthor && (!editId || articleHydrated),
    { formData, links },
  );
  const existingArticleState = useInventoryQueryState(existingArticleQuery, {
    hasData: existingArticle !== undefined,
    hasRecords: Boolean(existingArticle),
  });

  useEffect(() => {
    if (existingArticle) {
      setFormData({
        title: existingArticle.title,
        content: existingArticle.content,
        categoryId: existingArticle.categoryId,
      });
      setLinks({
        applications:
          existingArticle.applicationLinks?.map(
            (link) => link.application.id,
          ) ?? [],
        assets: existingArticle.assetLinks?.map((link) => link.asset.id) ?? [],
        vms: existingArticle.vmLinks?.map((link) => link.vm.id) ?? [],
        databases:
          existingArticle.databaseLinks?.map((link) => link.database.id) ?? [],
      });
      setArticleHydrated(true);
    }
  }, [existingArticle]);

  useEffect(() => {
    if (!editId && categoryParam) {
      setFormData((previous) =>
        previous.categoryId
          ? previous
          : { ...previous, categoryId: categoryParam },
      );
    }
  }, [categoryParam, editId]);

  useEffect(() => {
    setHeader({
      title: editId ? "Edit Document" : "New Knowledge Base Document",
      breadcrumbs: [
        { label: "Workspace", href: "/dashboard" },
        { label: "Documentation", href: "/dashboard/docs" },
        { label: editId ? "Edit" : "New" },
      ],
    });
  }, [editId, setHeader]);

  useEffect(() => {
    if (!authLoading && !canAuthor) {
      router.replace("/dashboard/docs");
    }
  }, [authLoading, canAuthor, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title || !formData.content || !formData.categoryId) {
      setFormError("Add a title, choose a category, and write document content before saving.");
      return;
    }

    setFormError(null);
    setIsSubmitting(true);
    try {
      if (editId) {
        await kbService.updateDocument(editId, {
          ...formData,
          applicationIds: links.applications,
          assetIds: links.assets,
          vmIds: links.vms,
          databaseIds: links.databases,
        });
        toast.success("Document updated");
      } else {
        await kbService.createDocument({
          ...formData,
          applicationIds: links.applications,
          assetIds: links.assets,
          vmIds: links.vms,
          databaseIds: links.databases,
        });
        toast.success("Document published");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["kb-document-search"] }),
        queryClient.invalidateQueries({ queryKey: ["kb-recent-documents"] }),
        queryClient.invalidateQueries({ queryKey: ["kb-categories"] }),
        queryClient.invalidateQueries({ queryKey: ["kb-category"] }),
        ...(editId ? [queryClient.invalidateQueries({ queryKey: ["kb-document", editId] })] : []),
      ]);
      router.push("/dashboard/docs");
    } catch (error) {
      setFormError("Failed to save document. Your draft is still here; try again.");
      toast.error("Failed to save document");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (authLoading || !canAuthor) return null;

  if (
    categoriesState.state === "loading" ||
    (editId && existingArticleState.state === "loading")
  ) {
    return (
      <div className="flex items-center justify-center h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary opacity-20" />
      </div>
    );
  }

  if (categoriesState.state !== "ready" && categoriesState.state !== "refreshing") {
    return (
      <div className="space-y-4 pb-12">
        <InventoryQueryStateView
          state={categoriesState.state}
          hasStaleData={categoriesState.hasStaleData}
          onRetry={() => void categoriesQuery.refetch()}
          loadingLabel="Loading documentation categories…"
        />
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => { if (unsaved.confirmDiscard()) router.push("/dashboard/docs"); }}
          >
            Return to Knowledge Base
          </Button>
        </div>
      </div>
    );
  }

  if (
    editId &&
    existingArticleState.state !== "ready" &&
    existingArticleState.state !== "refreshing"
  ) {
    return (
      <div className="space-y-4 pb-12">
        <InventoryQueryStateView
          state={existingArticleState.state}
          hasStaleData={existingArticleState.hasStaleData}
          onRetry={() => void existingArticleQuery.refetch()}
          loadingLabel="Loading document…"
        />
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => { if (unsaved.confirmDiscard()) router.push("/dashboard/docs"); }}
          >
            Return to Knowledge Base
          </Button>
        </div>
      </div>
    );
  }

  return (
    <InventoryQueryStateView
      state={editId ? existingArticleState.state : categoriesState.state}
      hasStaleData={
        editId ? existingArticleState.hasStaleData : categoriesState.hasStaleData
      }
      onRetry={() => {
        if (editId) {
          void existingArticleQuery.refetch();
        } else {
          void categoriesQuery.refetch();
        }
      }}
      loadingLabel="Loading documentation categories…"
    >
      <form onSubmit={handleSubmit}>
      <div className="max-w-6xl mx-auto pb-12">
      {formError && (
        <p className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          {formError}
        </p>
      )}
      <div className="sticky top-16 z-10 mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-background/95 py-3 backdrop-blur">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Return to documentation list"
            title="Return to documentation list"
            onClick={() => { if (unsaved.confirmDiscard()) router.back(); }}
            className="h-9 w-9 shrink-0 rounded-xl"
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <h2 className="truncate text-xl sm:text-2xl font-black">
            {editId ? "Edit Document" : "Write Documentation"}
          </h2>
        </div>
        <Button
          type="submit"
          disabled={isSubmitting}
          className="h-10 rounded-xl px-5 shadow-md shadow-primary/15 font-bold"
        >
          <Save className="h-4 w-4 mr-2" />
          {isSubmitting
            ? "Saving..."
            : editId
              ? "Save Changes"
              : "Publish Document"}
        </Button>
      </div>

      <p role="note" className="mb-4 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-muted-foreground">
        Published documents can be opened by anyone who has the link, including people who are not signed in.
      </p>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        {/* Editor Main */}
        <div className="min-w-0 space-y-5">
          <Card className="space-y-5 rounded-2xl border shadow-sm p-4 sm:p-5 bg-card">
            <div className="space-y-2">
              <Label htmlFor="document-title" className="ml-1 text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">
                Document Title
              </Label>
              <Input
                id="document-title"
                placeholder="e.g. How to configure the core switch..."
                value={formData.title}
                onChange={(e) =>
                  {
                    setFormError(null);
                    setFormData({ ...formData, title: e.target.value });
                  }
                }
                className="h-11 rounded-xl border-none bg-transparent px-0 text-xl font-black shadow-none focus-visible:ring-0 sm:text-2xl"
              />
            </div>

            <Tabs defaultValue="write" className="w-full">
              <div className="mb-3 flex w-fit items-center justify-between rounded-lg bg-muted/50 p-1">
                <TabsList className="bg-transparent h-8">
                  <TabsTrigger
                    type="button"
                    value="write"
                    className="rounded-lg text-xs gap-2"
                  >
                    <Layout className="h-3 w-3" /> Write
                  </TabsTrigger>
                  <TabsTrigger
                    type="button"
                    value="preview"
                    className="rounded-lg text-xs gap-2"
                  >
                    <Eye className="h-3 w-3" /> Preview
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="write" className="mt-0">
                <NotionEditor
                  onChange={(markdown) =>
                    {
                      setFormError(null);
                      setFormData((prev) => ({ ...prev, content: markdown }));
                    }
                  }
                />
              </TabsContent>

              <TabsContent value="preview" className="mt-0">
                <Card className="min-h-[420px] rounded-xl border p-5 sm:p-8">
                  {formData.content && typeof formData.content === "string" ? (
                    <MarkdownRenderer content={formData.content} />
                  ) : (
                    <p className="text-muted-foreground italic text-center pt-20">
                      Nothing to preview yet.
                    </p>
                  )}
                </Card>
              </TabsContent>
            </Tabs>
          </Card>
          <KnowledgeDocumentLinks value={links} onChange={setLinks} />
        </div>

        <div className="space-y-6">
          <Card className="space-y-5 rounded-2xl border shadow-sm p-4 sm:p-5 bg-muted/20">
            <div className="space-y-3">
              <Label
                htmlFor="select-category"
                className="ml-1 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground"
              >
                <FileText className="h-3 w-3" /> Category
              </Label>
              <Select
                value={formData.categoryId}
                onValueChange={(val) =>
                  {
                    setFormError(null);
                    setFormData({ ...formData, categoryId: val });
                  }
                }
              >
                <SelectTrigger
                  type="button"
                  id="select-category"
                  className="h-10 rounded-xl border bg-card text-sm font-bold shadow-sm"
                >
                  <SelectValue placeholder="Select Category" />
                </SelectTrigger>
                <SelectContent className="rounded-xl border-2">
                  {categories.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">
                Writing Help
              </p>
              <div className="space-y-2 text-[11px] leading-relaxed text-muted-foreground">
                <p>
                  Type <code className="text-primary font-bold">/</code> to
                  insert blocks (images, tables, lists).
                </p>
                <p>Highlight text to show the formatting menu.</p>
                <p>Images can be pasted directly into the editor.</p>
              </div>
            </div>
          </Card>
        </div>
      </div>
      </div>
      </form>
    </InventoryQueryStateView>
  );
}
