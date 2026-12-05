"use client"

import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { ArrowRight, LockKeyhole, ShieldCheck, Sparkles, UserPlus } from "lucide-react"
import { BrandMark } from "@/components/BrandMark"
import { DemoBanner } from "@/components/DemoBanner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/contexts/AuthContext"
import { isDemoMode } from "@/lib/demo"
import { getSafeReturnTo as sanitizeReturnTo } from "@/lib/safe-return-to"
import { toast } from "sonner"
import apiClient from "@/services/api"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import * as z from "zod"

const loginSchema = z.object({
  username: z.string().min(1, "Username is required"),
  password: z.string().min(1, "Password is required"),
})

type LoginFormData = z.infer<typeof loginSchema>
type DemoRole = "ADMIN" | "EDITOR" | "VIEWER"

function getSafeReturnTo(candidate: string | null) {
  const origin =
    typeof window === "undefined" ? "https://sysops.invalid" : window.location.origin
  return sanitizeReturnTo(candidate, origin)
}

function getErrorMessage(error: unknown) {
  if (typeof error === "object" && error !== null && "response" in error) {
    const status = (error as { response?: { status?: number } }).response?.status;

    if (status === 400 || status === 401 || status === 403) {
      return "Invalid username or password.";
    }

    if (status === 429) return "Too many attempts. Please try again later.";
    if (status === 404 || status === 500 || status === 503) {
      return "Authentication service unavailable. Please try again shortly.";
    }
  }

  return "Login failed. Please check your network connection."
}

export default function LoginPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const returnTo = getSafeReturnTo(searchParams.get("returnTo"))
  const { user, loading: authLoading, login } = useAuth()
  const [loading, setLoading] = useState(false)
  const [demoLoadingRole, setDemoLoadingRole] = useState<DemoRole | null>(null)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [authTab, setAuthTab] = useState<"signin" | "signup">("signin")

  const [regUsername, setRegUsername] = useState("")
  const [regDisplayName, setRegDisplayName] = useState("")
  const [regPassword, setRegPassword] = useState("")
  const [regRole, setRegRole] = useState<"EDITOR" | "VIEWER">("EDITOR")
  const [regError, setRegError] = useState<string | null>(null)

  const demoEnabled = isDemoMode()

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  })

  useEffect(() => {
    if (!authLoading && user) {
      router.replace(returnTo ?? "/dashboard")
    }
  }, [authLoading, returnTo, router, user])

  const handleLogin = async (data: LoginFormData) => {
    setLoading(true)
    setLoginError(null)

    try {
      const response = await apiClient.post("/auth/login", data)
      login(response.data.user, returnTo)
      toast.success("Signed in successfully")
    } catch (error: unknown) {
      setLoginError(getErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }

  const handleDemoLogin = async (role: DemoRole) => {
    setDemoLoadingRole(role)
    setLoginError(null)
    try {
      const response = await apiClient.post("/demo/login", { role })
      login(response.data.user, returnTo)
      toast.success(`Signed in as Demo ${role}`)
    } catch (error: unknown) {
      const msg =
        typeof error === "object" &&
        error !== null &&
        "response" in error &&
        (error as { response?: { data?: { message?: string } } }).response?.data?.message
          ? String((error as { response?: { data?: { message?: string } } }).response?.data?.message)
          : "Unable to sign in to Demo account."
      setLoginError(msg)
      toast.error(msg)
    } finally {
      setDemoLoadingRole(null)
    }
  }

  const handleDemoRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setRegError(null)
    if (regUsername.trim().length < 3) {
      setRegError("Username must be at least 3 characters.")
      return
    }
    if (regDisplayName.trim().length < 2) {
      setRegError("Display name must be at least 2 characters.")
      return
    }
    if (regPassword.length < 8) {
      setRegError("Password must be at least 8 characters.")
      return
    }
    setLoading(true)
    try {
      const response = await apiClient.post("/demo/register", {
        username: regUsername.trim(),
        displayName: regDisplayName.trim(),
        password: regPassword,
        role: regRole,
      })
      login(response.data.user, returnTo)
      toast.success("Demo account created! Welcome to SysOps.")
    } catch (error: unknown) {
      const msg =
        typeof error === "object" &&
        error !== null &&
        "response" in error &&
        (error as { response?: { data?: { message?: string } } }).response?.data?.message
          ? String((error as { response?: { data?: { message?: string } } }).response?.data?.message)
          : "Could not create demo account."
      setRegError(msg)
    } finally {
      setLoading(false)
    }
  }

  if (authLoading) {
    return (
      <main id="main-content" className="flex min-h-screen items-center justify-center bg-background">
        <div role="status" aria-live="polite" className="flex items-center gap-3 text-sm text-muted-foreground">
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
          Preparing secure sign in...
        </div>
      </main>
    )
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <DemoBanner showRoleSwitcher={false} />
      <main id="main-content" className="flex flex-1 items-center px-4 py-6 md:px-6 md:py-8">
        <div className="mx-auto flex min-h-[620px] w-full max-w-6xl overflow-hidden rounded-2xl border border-border/80 bg-card shadow-2xl shadow-black/10 lg:min-h-[720px]">
          {/* Left Panel */}
          <section aria-label="Product overview" className="relative hidden w-[47%] flex-col justify-between overflow-hidden border-r border-sidebar-border bg-sidebar-background p-10 text-white lg:flex">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,hsl(var(--primary)/0.24),transparent_36%),linear-gradient(145deg,transparent_35%,hsl(var(--primary)/0.06))]" />
            <div>
              <BrandMark tone="inverse" className="relative z-10" />
              <div className="relative z-10 mt-14">
                <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/70">
                  <LockKeyhole className="h-3.5 w-3.5 text-primary" />
                  {demoEnabled ? "Interactive Demo Workspace" : "Private team workspace"}
                </p>
                <h2 className="mt-6 max-w-md text-4xl font-semibold leading-[1.12] tracking-tight text-white">
                  Your infrastructure,<br />clear and accountable.
                </h2>
                <p className="mt-5 max-w-sm text-[15px] leading-7 text-white/65">
                  Keep assets, virtual machines, databases, ownership, and operational knowledge in one reliable place.
                </p>
              </div>
            </div>

            <div className="relative z-10 rounded-2xl border border-white/10 bg-white/[0.055] p-5 backdrop-blur-sm">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 rounded-lg bg-primary/15 p-2 text-primary">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-white">Built for day-to-day IT operations</div>
                  <div className="mt-1.5 text-sm leading-6 text-white/60">
                    Fast inventory lookup, clear ownership, quality checks, and traceable changes for your team.
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Right Panel - Login Form */}
          <section aria-label="Sign in" className="relative flex flex-1 items-center justify-center bg-card p-6 sm:p-10 lg:p-14">
            <div className="w-full max-w-md">
              <div className="lg:hidden">
                <BrandMark />
              </div>

              <div className="mt-6 lg:mt-0">
                <p className="inline-flex items-center gap-2 rounded-full border border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                  <LockKeyhole className="h-3.5 w-3.5 text-primary" />
                  {demoEnabled ? "Demo access enabled" : "Secure access"}
                </p>
                <h1 className="mt-4 text-3xl font-semibold tracking-tight text-foreground">
                  Sign in to SysOps
                </h1>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  {demoEnabled
                    ? "Use 1-Click Demo Access below or create a test account."
                    : "Sign in with the account provided by your team administrator."}
                </p>
              </div>

              {demoEnabled && (
                <div className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="h-4 w-4" />
                    <span>1-Click Demo Access (Choose Role)</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Test RBAC permissions instantly without typing a password.
                  </p>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={loading || demoLoadingRole !== null}
                      onClick={() => handleDemoLogin("ADMIN")}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      {demoLoadingRole === "ADMIN" ? "..." : "Admin"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={loading || demoLoadingRole !== null}
                      onClick={() => handleDemoLogin("EDITOR")}
                    >
                      {demoLoadingRole === "EDITOR" ? "..." : "Editor"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={loading || demoLoadingRole !== null}
                      onClick={() => handleDemoLogin("VIEWER")}
                    >
                      {demoLoadingRole === "VIEWER" ? "..." : "Viewer"}
                    </Button>
                  </div>
                </div>
              )}

              {demoEnabled && (
                <div className="mt-5 flex rounded-lg border border-border bg-muted/40 p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setAuthTab("signin")}
                    className={`flex-1 rounded-md py-1.5 transition cursor-pointer ${
                      authTab === "signin"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthTab("signup")}
                    className={`flex-1 rounded-md py-1.5 transition cursor-pointer inline-flex items-center justify-center gap-1 ${
                      authTab === "signup"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Try Sign Up (Demo)</span>
                  </button>
                </div>
              )}

              {(!demoEnabled || authTab === "signin") ? (
                <form aria-label="Sign in" onSubmit={handleSubmit(handleLogin)} className="mt-6 space-y-4" noValidate>
                  {loginError && (
                    <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
                      {loginError}
                    </p>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="username" required>Username</Label>
                    <Input
                      id="username"
                      autoComplete="username"
                      placeholder="Enter your username"
                      disabled={loading}
                      {...register("username")}
                      aria-invalid={!!errors.username}
                      aria-describedby={errors.username ? "username-error" : undefined}
                    />
                    {errors.username && (
                      <p id="username-error" className="text-xs text-destructive" role="alert">
                        {errors.username.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="password" required>Password</Label>
                    <Input
                      id="password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      disabled={loading}
                      {...register("password")}
                      aria-invalid={!!errors.password}
                      aria-describedby={errors.password ? "password-error" : undefined}
                    />
                    {errors.password && (
                      <p id="password-error" className="text-xs text-destructive" role="alert">
                        {errors.password.message}
                      </p>
                    )}
                  </div>

                  <Button type="submit" className="h-11 w-full text-[15px] font-semibold shadow-lg shadow-primary/15" disabled={loading}>
                    {loading ? "Signing in..." : "Sign In"}
                    {!loading && <ArrowRight className="ml-2 h-4 w-4" />}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleDemoRegister} className="mt-6 space-y-4" noValidate>
                  {regError && (
                    <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
                      {regError}
                    </p>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-username" required>Username</Label>
                    <Input
                      id="reg-username"
                      placeholder="e.g. interviewer_01"
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-display" required>Display Name</Label>
                    <Input
                      id="reg-display"
                      placeholder="e.g. Tech Interviewer"
                      value={regDisplayName}
                      onChange={(e) => setRegDisplayName(e.target.value)}
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-password" required>Password (8+ chars)</Label>
                    <Input
                      id="reg-password"
                      type="password"
                      placeholder="At least 8 characters"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      disabled={loading}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-role">Demo Role</Label>
                    <select
                      id="reg-role"
                      value={regRole}
                      onChange={(e) => setRegRole(e.target.value as "EDITOR" | "VIEWER")}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      disabled={loading}
                    >
                      <option value="EDITOR">Editor (Create &amp; Edit Inventory)</option>
                      <option value="VIEWER">Viewer (Read-Only Access)</option>
                    </select>
                  </div>
                  <Button type="submit" className="h-11 w-full text-[15px] font-semibold" disabled={loading}>
                    {loading ? "Creating account..." : "Create Demo Account & Enter"}
                  </Button>
                </form>
              )}

              <p className="mt-6 text-center text-xs leading-5 text-muted-foreground">
                Access is restricted to authorized team members. Activity may be recorded for security and audit purposes.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
