'use client';

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { usePageHeader } from '@/contexts/PageHeaderContext';
import { KeyRound, Shield } from 'lucide-react';
import { UserAvatar } from '@/components/UserAvatar';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { PASSWORD_POLICY_MESSAGE, isPasswordValid } from '@/lib/password-policy';
import api from '@/services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { motion } from 'framer-motion';
import { fadeInUp } from '@/lib/animations';
import { PageBackLink } from '@/components/PageBackLink';

function createClientAvatarSeed() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }

  return Math.random().toString(36).slice(2, 18);
}

const MAX_AVATAR_FILE_SIZE = 1024 * 1024;

function getErrorMessage(error: unknown, fallback: string) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    typeof (error as { response?: { data?: { message?: string } } }).response?.data?.message === 'string'
  ) {
    return (error as { response?: { data?: { message?: string } } }).response?.data?.message as string;
  }

  return fallback;
}

export default function ProfilePage() {
  const { setHeader } = usePageHeader({ routePathname: "/dashboard/profile" });
  const { user, updateUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [avatarSeed, setAvatarSeed] = useState(user?.avatarSeed ?? '');
  const [avatarImage, setAvatarImage] = useState<string | null>(user?.avatarImage ?? null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileFeedback, setProfileFeedback] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordErrorField, setPasswordErrorField] = useState<"current" | "new" | "confirm" | null>(null);
  const [passwordFeedback, setPasswordFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName ?? "");
    setAvatarSeed(user.avatarSeed ?? "");
    setAvatarImage(user.avatarImage ?? null);
  }, [user]);

  const handleAvatarUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (!file.type.startsWith('image/')) {
      toast.error('Please upload an image file');
      event.target.value = '';
      return;
    }

    if (file.size > MAX_AVATAR_FILE_SIZE) {
      toast.error('Avatar image size must be less than 1 MB');
      event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handleProfileSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setProfileSaving(true);
    setProfileError(null);
    setProfileFeedback(null);

    try {
      const payload: {
        displayName: string;
        avatarSeed?: string;
        avatarImage?: string | null;
      } = {
        displayName,
        avatarImage,
      };

      if (avatarSeed.trim().length >= 6) {
        payload.avatarSeed = avatarSeed.trim();
      }

      const response = await api.patch('/auth/profile', payload);
      if (user) {
        updateUser({
          ...user,
          displayName: response.data.user.displayName,
          avatarSeed: response.data.user.avatarSeed,
          avatarImage: response.data.user.avatarImage,
        });
      }
      setProfileFeedback("Profile updated successfully.");
      toast.success('Profile updated');
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to update profile');
      setProfileError(message);
      toast.error(message);
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordErrorField(null);
    setPasswordFeedback(null);

    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      setPasswordErrorField('confirm');
      document.getElementById('confirmPassword')?.focus();
      return;
    }

    if (!isPasswordValid(newPassword)) {
      setPasswordError(PASSWORD_POLICY_MESSAGE);
      setPasswordErrorField('new');
      document.getElementById('newPassword')?.focus();
      return;
    }

    setSaving(true);

    try {
      await api.patch('/auth/change-password', {
        currentPassword,
        newPassword,
      });

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordFeedback('Password updated successfully.');
      toast.success('Password updated successfully');
      if (user) {
        updateUser({
          ...user,
          mustChangePassword: false,
        });
      }
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to update password');
      setPasswordError(message);
      setPasswordErrorField(message.toLowerCase().includes('current password') ? 'current' : null);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    setHeader({
      title: 'Profile Settings',
      breadcrumbs: [
        { label: 'Workspace', href: '/dashboard' },
        { label: 'Profile' },
      ],
    });

    return () => {
      setHeader(null);
    };
  }, [setHeader]);

  return (
    <motion.div
      variants={fadeInUp}
      initial="hidden"
      animate="visible"
      className="workspace-page"
    >
      <PageBackLink href="/dashboard" label="Back to Dashboard" />
      <div className="rounded-xl border border-border/80 bg-muted/30 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <UserAvatar
              seed={avatarSeed}
              imageUrl={avatarImage}
              label={displayName || user?.displayName || 'Infra Pilot'}
              className="h-8 w-8"
            />
            <span className="font-semibold text-foreground">{displayName || user?.displayName || 'Account'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">Username <span className="font-semibold text-foreground">@{user?.username ?? '--'}</span></span>
          <span className="inline-flex items-center gap-1.5">Role <span className="font-semibold text-foreground">{user?.role ?? '--'}</span></span>
        </div>
      </div>

      {user?.mustChangePassword && (
        <div className="rounded-xl border border-destructive/35 bg-destructive/10 p-4 text-destructive">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
            <Shield className="h-4 w-4" />
            <span>Action Required: Default Password Detected</span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground leading-normal">
            You are using a default administrative password. To secure this workspace, you must change your password before you can use any other platform features.
          </p>
        </div>
      )}

      <section className="grid gap-4 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="surface-panel p-4">
          <div className="flex items-center gap-2">
            <div className="icon-chip h-8 w-8 p-0 text-foreground">
              <Shield className="h-3.5 w-3.5" />
            </div>
            <h3 className="text-sm font-semibold tracking-tight text-foreground">User Profile</h3>
          </div>

          <form onSubmit={handleProfileSubmit} className="mt-4 space-y-4 border-b border-border pb-4">
            <div className="space-y-1.5">
              <Label htmlFor="displayName" required>Display Name</Label>
              <Input
                id="displayName"
                autoComplete="name"
                value={displayName}
                onChange={(event) => { setDisplayName(event.target.value); setProfileError(null); setProfileFeedback(null); }}
                disabled={user?.mustChangePassword}
                required
              />
            </div>
            {profileError ? <p className="text-sm text-destructive" role="alert">{profileError}</p> : null}
            {profileFeedback ? <p className="text-sm text-success" role="status" aria-live="polite">{profileFeedback}</p> : null}

            <div className="space-y-2">
              <Label optional>Avatar</Label>
              <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
              <div className="muted-panel flex flex-wrap items-center gap-3 px-4 py-4">
                <UserAvatar
                  seed={avatarSeed}
                  imageUrl={avatarImage}
                  label="Profile Preview Avatar"
                  className="h-12 w-12"
                />
                <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()} disabled={user?.mustChangePassword}>
                  Upload Photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAvatarImage(null);
                    setAvatarSeed(createClientAvatarSeed());
                  }}
                  disabled={user?.mustChangePassword}
                >
                  Randomize
                </Button>
                {avatarImage ? (
                  <Button type="button" variant="ghost" onClick={() => setAvatarImage(null)} disabled={user?.mustChangePassword}>
                    Remove
                  </Button>
                ) : null}
              </div>
              <p className="text-[11px] text-muted-foreground">Upload JPG, PNG, or WebP (max 1 MB). If empty, DiceBear avatar will be used.</p>
            </div>

            <Button type="submit" variant="outline" disabled={profileSaving || user?.mustChangePassword}>
              {profileSaving ? 'Saving profile...' : 'Save Profile'}
            </Button>
          </form>

          <div className="mt-4 flex items-center gap-2">
            <div className="icon-chip h-8 w-8 p-0 text-foreground">
              <KeyRound className="h-3.5 w-3.5" />
            </div>
            <h3 className="text-sm font-semibold tracking-tight text-foreground">Change Password</h3>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="currentPassword" required>Current Password</Label>
              <Input
                id="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                aria-invalid={passwordErrorField === "current"}
                aria-describedby={passwordErrorField === "current" ? "profile-password-error" : undefined}
                onChange={(event) => { setCurrentPassword(event.target.value); setPasswordError(null); setPasswordErrorField(null); setPasswordFeedback(null); }}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newPassword" required>New Password</Label>
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                aria-invalid={passwordErrorField === "new"}
                aria-describedby={passwordErrorField === "new" ? "profile-password-error" : undefined}
                onChange={(event) => { setNewPassword(event.target.value); setPasswordError(null); setPasswordErrorField(null); setPasswordFeedback(null); }}
                required
              />
              <p className="text-[11px] text-muted-foreground">{PASSWORD_POLICY_MESSAGE}</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword" required>Confirm New Password</Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                aria-invalid={passwordErrorField === "confirm"}
                aria-describedby={passwordErrorField === "confirm" ? "profile-password-error" : undefined}
                onChange={(event) => { setConfirmPassword(event.target.value); setPasswordError(null); setPasswordErrorField(null); setPasswordFeedback(null); }}
                required
              />
            </div>

            {passwordError ? <p id="profile-password-error" className="text-sm text-destructive" role="alert">{passwordError}</p> : null}
            {passwordFeedback ? <p className="text-sm text-success" role="status" aria-live="polite">{passwordFeedback}</p> : null}

            <Button type="submit" className="w-full" disabled={saving}>
              {saving ? 'Updating password...' : 'Update Password'}
            </Button>
          </form>
        </div>

        <div className="surface-panel p-4">
          <div className="flex items-center gap-2">
            <div className="icon-chip h-8 w-8 p-0 text-foreground">
              <Shield className="h-3.5 w-3.5" />
            </div>
            <h3 className="text-sm font-semibold tracking-tight text-foreground">Security Notes</h3>
          </div>

          <div className="mt-4 space-y-2">
            <div className="muted-panel px-3 py-3 text-xs leading-5 text-muted-foreground">
              {PASSWORD_POLICY_MESSAGE}
            </div>
            <div className="muted-panel px-3 py-3 text-xs leading-5 text-muted-foreground">
              If you forget your password, an administrator can reset it from the <span className="font-medium text-foreground">Users</span> page.
            </div>
            <div className="muted-panel px-3 py-3 text-xs leading-5 text-muted-foreground">
              Role changes must be performed by an administrator and are intentionally separated from personal profile settings.
            </div>
          </div>
        </div>
      </section>
    </motion.div>
  );
}
