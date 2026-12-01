import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

type UnsavedNavigationGuard = {
  dirty: boolean;
  route: { url: string; state: unknown } | null;
  owner?: object;
  installed?: boolean;
};

type Baseline = {
  open: boolean;
  ready: boolean;
  snapshot: string;
};

declare global {
  interface Window {
    __sysopsUnsavedNavigationGuard?: UnsavedNavigationGuard;
  }
}

export function useUnsavedChanges(open: boolean, value: unknown, ready = open) {
  const snapshot = useMemo(() => JSON.stringify(value), [value]);
  const baselineRef = useRef<Baseline>({ open: false, ready: false, snapshot });
  const isDirtyRef = useRef(false);
  const ownerRef = useRef<object>({});

  useLayoutEffect(() => {
    const previous = baselineRef.current;
    if (!open || !ready) {
      baselineRef.current = { open: false, ready: false, snapshot };
      isDirtyRef.current = false;
    } else {
      if (!previous.open || !previous.ready) {
        baselineRef.current = { open: true, ready: true, snapshot };
      }
      isDirtyRef.current = baselineRef.current.snapshot !== snapshot;
    }

    const guard = window.__sysopsUnsavedNavigationGuard;
    const owner = ownerRef.current;
    if (isDirtyRef.current) {
      if (guard && (!guard.dirty || !guard.owner || guard.owner === owner)) {
        if (!guard.dirty) {
          guard.route = {
            url: window.location.href,
            state: window.history.state,
          };
        }
        guard.dirty = true;
        guard.owner = owner;
      }
    } else if (guard?.owner === owner) {
      guard.dirty = false;
      guard.route = null;
      delete guard.owner;
    }
  }, [open, ready, snapshot]);

  useLayoutEffect(() => {
    return () => {
      isDirtyRef.current = false;
      const guard = window.__sysopsUnsavedNavigationGuard;
      if (guard?.owner !== ownerRef.current) return;
      guard.dirty = false;
      guard.route = null;
      delete guard.owner;
    };
  }, []);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  useEffect(() => {
    const guardInternalNavigation = (event: MouseEvent) => {
      if (!isDirtyRef.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin || destination.href === window.location.href) return;
      if (!window.confirm('You have unsaved changes. Discard them?')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    document.addEventListener('click', guardInternalNavigation, true);
    return () => document.removeEventListener('click', guardInternalNavigation, true);
  }, []);

  const reset = useCallback((nextValue: unknown) => {
    baselineRef.current = {
      open: open && ready,
      ready: open && ready,
      snapshot: JSON.stringify(nextValue),
    };
    isDirtyRef.current = false;
    const guard = window.__sysopsUnsavedNavigationGuard;
    if (guard?.owner === ownerRef.current) {
      guard.dirty = false;
      guard.route = null;
      delete guard.owner;
    }
  }, [open, ready]);

  return {
    confirmDiscard: () => !isDirtyRef.current || window.confirm('You have unsaved changes. Discard them?'),
    reset,
  };
}
