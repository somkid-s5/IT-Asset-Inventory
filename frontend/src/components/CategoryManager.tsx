'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { kbService } from '@/services/kb';
import {
  Trash2,
  Settings2,
  Plus,
  Loader2,
  FolderOpen,
  Sparkles
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

export function CategoryManager() {
  const [isOpen, setIsOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [isInitializing, setIsInitializing] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const { data: categories = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['kb-categories'],
    queryFn: kbService.getCategories,
  });

  const handleInitialize = async () => {
    setIsInitializing(true);
    try {
      await kbService.initializeCategories();
      queryClient.invalidateQueries({ queryKey: ['kb-categories'] });
      toast.success('Standard library initialized with samples');
    } catch (error) {
      toast.error('Failed to initialize library');
    } finally {
      setIsInitializing(false);
    }
  };

  const createMutation = useMutation({
    mutationFn: (name: string) => kbService.createCategory({ name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-categories'] });
      setNewCategoryName('');
      setCreateError(null);
      toast.success('Category created');
    },
    onError: () => {
      setCreateError('Could not create this category. Your entry is still here; try again.');
      toast.error('Failed to create category');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => kbService.deleteCategory(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kb-categories'] });
      setDeleteError(null);
      toast.success('Category deleted');
    },
    onError: (error: any) => {
      const message = error.response?.data?.message || 'Failed to delete category';
      setDeleteError(message);
      toast.error(message);
    },
  });

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!newCategoryName.trim()) {
      setCreateError('Enter a category name.');
      return;
    }
    createMutation.mutate(newCategoryName);
  };

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="rounded-xl h-9 font-bold text-[10px] uppercase tracking-widest border-2">
          <Settings2 className="h-3.5 w-3.5 mr-2" />
          Manage Categories
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[500px] rounded-[32px] border-2">
        <DialogHeader>
          <DialogTitle className="text-xl font-black flex items-center gap-2">
            <FolderOpen className="h-5 w-5 text-primary" />
            Knowledge Categories
          </DialogTitle>
          <DialogDescription className="text-xs font-medium uppercase tracking-tight opacity-60">
            Organize your documentation by adding or removing categories.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* Admin Initialization */}
          <div className="flex items-center justify-between p-4 rounded-2xl border-2 border-dashed border-primary/20 bg-primary/5">
             <div className="space-y-1">
                <p className="text-xs font-bold text-primary uppercase">Quick Start</p>
                <p className="text-[10px] text-muted-foreground leading-tight">Setup standard categories and expert samples.</p>
             </div>
             <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleInitialize}
                disabled={isInitializing}
                className="rounded-xl h-8 text-[9px] font-black uppercase bg-card border-primary/20 hover:bg-primary/10 hover:text-primary transition-all"
             >
                {isInitializing ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : <Sparkles className="h-3 w-3 mr-2" />}
                Initialize Defaults
             </Button>
          </div>

          {/* Create Form */}
          <form onSubmit={handleCreate} className="flex gap-2">
            <div className="flex-1">
              <label htmlFor="new-category-name" className="sr-only">New category name</label>
              <Input
                id="new-category-name"
                placeholder="New category name..."
                aria-invalid={!!createError}
                aria-describedby={createError ? "new-category-error" : undefined}
                value={newCategoryName}
                onChange={(e) => { setNewCategoryName(e.target.value); setCreateError(null); }}
                className="h-10 rounded-xl bg-muted/50 border-border/40 text-sm"
              />
            </div>
            <Button
              type="submit"
              disabled={createMutation.isPending || !newCategoryName.trim()}
              className="rounded-xl px-4 font-bold h-10 shadow-lg shadow-primary/10"
              aria-label="Add Category"
            >
              {createMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            </Button>
          </form>
          {createError ? <p id="new-category-error" className="text-sm text-destructive" role="alert">{createError}</p> : null}
          {deleteError ? <p className="text-sm text-destructive" role="alert">{deleteError}</p> : null}

          {/* List */}
          <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
            {isLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin opacity-20" />
              </div>
            ) : isError ? (
              <div
                className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-center"
                role="alert"
              >
                <p className="text-xs font-medium text-destructive">
                  Categories could not be loaded.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void refetch()}
                >
                  Retry
                </Button>
              </div>
            ) : categories.length === 0 ? (
              <p className="text-center py-8 text-xs text-muted-foreground italic">No categories yet.</p>
            ) : (
              categories.map((cat) => (
                <div key={cat.id} className="flex items-center justify-between p-3 rounded-2xl bg-muted/30 border border-border/40 group hover:border-primary/20 transition-all">
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-8 rounded-xl bg-background flex items-center justify-center border border-border/50 text-muted-foreground group-hover:text-primary transition-colors">
                      <FolderOpen className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-bold">{cat.name}</p>
                      <p className="text-[10px] text-muted-foreground uppercase font-medium">{cat._count?.documents || 0} Documents</p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                       if (window.confirm(`Delete "${cat.name}"?`)) {
                         deleteMutation.mutate(cat.id);
                       }
                    }}
                    className="h-8 w-8 rounded-lg hover:bg-rose-500/10 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity"
                    disabled={deleteMutation.isPending}
                    aria-label={`Delete ${cat.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>

        <DialogFooter className="sm:justify-start">
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            <span className="font-bold text-primary mr-1">Note:</span>
            Categories with existing documents cannot be deleted. You must move or delete the documents first.
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
