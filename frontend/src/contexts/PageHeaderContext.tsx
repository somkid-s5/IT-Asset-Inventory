'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

export interface PageHeaderBreadcrumb {
  label: string;
  href?: string;
}

interface PageHeaderState {
  title: string;
  breadcrumbs: PageHeaderBreadcrumb[];
}

interface PageHeaderContextValue {
  header: PageHeaderState | null;
  registerOwner: (owner: symbol, pathname: string) => () => void;
  setHeader: (owner: symbol, pathname: string, header: PageHeaderState | null) => void;
}

const PageHeaderContext = createContext<PageHeaderContextValue | undefined>(undefined);

export function PageHeaderProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [owners, setOwners] = useState<Array<{
    owner: symbol;
    pathname: string;
    order: number;
    header: PageHeaderState | null;
  }>>([]);
  const nextOrder = useRef(0);

  const registerOwner = useCallback((owner: symbol, ownerPathname: string) => {
    setOwners((current) => [
      ...current.filter((entry) => entry.owner !== owner),
      { owner, pathname: ownerPathname, order: nextOrder.current++, header: null },
    ]);
    return () => {
      setOwners((current) => current.filter((entry) => entry.owner !== owner));
    };
  }, []);

  const setHeader = useCallback((owner: symbol, ownerPathname: string, header: PageHeaderState | null) => {
    setOwners((current) => current.map((entry) =>
      entry.owner === owner
        ? { ...entry, pathname: ownerPathname, header }
        : entry,
    ));
  }, []);

  const activeOwner = owners
    .filter((entry) => entry.pathname === pathname)
    .sort((left, right) => left.order - right.order)
    .at(-1);
  const header = activeOwner?.header ?? null;

  const value = useMemo(
    () => ({ header, registerOwner, setHeader }),
    [header, registerOwner, setHeader],
  );

  return <PageHeaderContext.Provider value={value}>{children}</PageHeaderContext.Provider>;
}

type PageHeaderOptions =
  | { registerOwner?: true; routePathname: string }
  | { registerOwner: false; routePathname?: never };

export function usePageHeader({ registerOwner = true, routePathname }: PageHeaderOptions) {
  const context = useContext(PageHeaderContext);
  // An outgoing page can remain mounted during a client navigation.
  const pathname = routePathname ?? '';
  const owner = useMemo(() => Symbol('page-header-owner'), []);

  if (!context) {
    throw new Error('usePageHeader must be used within a PageHeaderProvider');
  }

  useEffect(() => {
    if (!registerOwner) return;
    return context.registerOwner(owner, pathname);
  }, [context.registerOwner, owner, pathname, registerOwner]);

  const setHeader = useCallback(
    (header: PageHeaderState | null) => context.setHeader(owner, pathname, header),
    [context.setHeader, owner, pathname],
  );

  return { header: context.header, setHeader };
}
