'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

type Baseline = {
  open: boolean;
  ready: boolean;
  snapshot: string;
};

export function useUnsavedChanges(open: boolean, value: unknown, ready = open) {
  const snapshot = useMemo(() => JSON.stringify(value), [value]);
  const baselineRef = useRef<Baseline>({ open: false, ready: false, snapshot });
  const isDirtyRef = useRef(false);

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
  }, [open, ready, snapshot]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  const reset = useCallback((nextValue: unknown) => {
    baselineRef.current = {
      open: open && ready,
      ready: open && ready,
      snapshot: JSON.stringify(nextValue),
    };
    isDirtyRef.current = false;
  }, [open, ready]);

  return {
    confirmDiscard: () => !isDirtyRef.current || window.confirm('You have unsaved changes. Discard them?'),
    reset,
  };
}
