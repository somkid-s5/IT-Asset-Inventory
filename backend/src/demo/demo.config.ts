import { Role } from '../generated/prisma/client';

export const isDemoMode = () => process.env.DEMO_MODE === 'true';

export const PROTECTED_DEMO_USERNAMES = [
  'admin',
  'soc_analyst',
  'test_viewer',
] as const;

export const isProtectedDemoUsername = (username: string): boolean =>
  isDemoMode() &&
  (PROTECTED_DEMO_USERNAMES as readonly string[]).includes(username);

export const DEMO_ROLE_USERNAME: Record<Role, string> = {
  [Role.ADMIN]: 'admin',
  [Role.EDITOR]: 'soc_analyst',
  [Role.VIEWER]: 'test_viewer',
};
