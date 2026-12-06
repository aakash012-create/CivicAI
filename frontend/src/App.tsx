import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  HardHat,
  LayoutDashboard,
  Leaf,
  LoaderCircle,
  LogOut,
  KeyRound,
  Map,
  MapPin,
  Menu,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  User as UserIcon,
  X,
} from 'lucide-react'
import { changePassword, createWorker, getAiStatus, getAnalytics, getMe, getReports, getWorkers, login, registerCitizen, updateStatus, verifyCitizenRegistration } from './api'
import RenderErrorBoundary from './components/RenderErrorBoundary'
const MapPanel = lazy(() => import('./components/MapPanel'))
const ReportModal = lazy(() => import('./components/ReportModal'))
const ReportDetailModal = lazy(() => import('./components/ReportDetailModal'))
const ActivityChart = lazy(() => import('./components/ActivityChart'))
import type { AiStatus, Analytics, Report, ReportStatus, User } from './types'

type View = 'overview' | 'reports' | 'map' | 'team' | 'profile'

const statusLabels: Record<ReportStatus, string> = {
  reported: 'Reported',
  under_review: 'Under review',
  in_progress: 'In progress',
  resolved: 'Resolved',
}

function relativeTime(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

function initials(name: string) {
  return name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase()
}

function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('civicai-token'))
  const [user, setUser] = useState<User | null>(null)
  const [view, setView] = useState<View>('overview')
  const [reports, setReports] = useState<Report[]>([])
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [loadingUser, setLoadingUser] = useState(Boolean(localStorage.getItem('civicai-token')))
  const [loadingData, setLoadingData] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [statusBusy, setStatusBusy] = useState<number | null>(null)
  const [reportModal, setReportModal] = useState(false)
  const [passwordModal, setPasswordModal] = useState(false)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [toast, setToast] = useState('')

  useEffect(() => {
    if (!token) {
      setUser(null)
      setLoadingUser(false)
      return
    }
    let active = true
    getMe(token)
      .then((current) => { if (active) setUser(current) })
      .catch(() => {
        localStorage.removeItem('civicai-token')
        if (active) {
          setToken(null)
          setUser(null)
        }
      })
      .finally(() => { if (active) setLoadingUser(false) })
    return () => { active = false }
  }, [token])

  useEffect(() => {
    if (!token) return
    let active = true
    setLoadingData(true)
    setLoadError('')
    Promise.all([
      getReports(token, search, statusFilter),
      getAnalytics(token),
      getAiStatus(token),
    ])
      .then(([nextReports, nextAnalytics, nextAiStatus]) => {
        if (!active) return
        setReports(nextReports)
        setAnalytics(nextAnalytics)
        setAiStatus(nextAiStatus)
      })
      .catch((cause) => {
        if (active) setLoadError(cause instanceof Error ? cause.message : 'Could not load CivicAI data.')
      })
      .finally(() => { if (active) setLoadingData(false) })
    return () => { active = false }
  }, [token, search, statusFilter, refreshKey])

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(''), 4200)
    return () => window.clearTimeout(timeout)
  }, [toast])

  function handleLogin(nextToken: string, nextUser: User) {
    localStorage.setItem('civicai-token', nextToken)
    setToken(nextToken)
    setUser(nextUser)
    setLoadingUser(false)
    setView('overview')
  }

  function logout() {
    localStorage.removeItem('civicai-token')
    setToken(null)
    setUser(null)
    setReports([])
    setAnalytics(null)
    setAiStatus(null)
    setView('overview')
  }

  async function changeStatus(reportId: number, nextStatus: ReportStatus) {
    if (!token) return
    setStatusBusy(reportId)
    try {
      const updated = await updateStatus(token, reportId, nextStatus)
      setReports((current) => current.map((report) => report.id === reportId ? updated : report))
      setRefreshKey((current) => current + 1)
      setToast(`Report #${reportId} marked ${statusLabels[nextStatus].toLowerCase()}.`)
    } catch (cause) {
      setToast(cause instanceof Error ? cause.message : 'Could not update this report.')
    } finally {
      setStatusBusy(null)
    }
  }

  const navItems = useMemo(() => {
    const items: { id: View; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'reports', label: user?.role === 'citizen' ? 'My reports' : 'All reports', icon: ClipboardList, count: reports.length },
      { id: 'map', label: user?.role === 'citizen' ? 'My report map' : 'Neighborhood map', icon: Map },
      { id: 'profile', label: 'Profile', icon: UserIcon },
    ]
    if (user?.role === 'admin') items.push({ id: 'team', label: 'Field team', icon: HardHat })
    return items
  }, [reports.length, user?.role])

  if (loadingUser) {
    return <div className="grid min-h-screen place-items-center bg-paper"><LoaderCircle className="animate-spin text-leaf" size={28} /></div>
  }
  if (!token || !user) return <LoginScreen onLogin={handleLogin} />

  const isStaff = user.role !== 'citizen'

  function onReportCreated(report: Report) {
    setReportModal(false)
    setView('reports')
    setRefreshKey((current) => current + 1)
    setToast(report.is_duplicate ? 'Report saved. Staff will review it alongside a nearby report.' : 'Your report was saved for staff review.')
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[244px] flex-col border-r border-line bg-white px-5 py-6 lg:flex">
        <Brand />
        <div className="mt-11 px-3 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Workspace</div>
        <nav className="mt-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const selected = view === item.id
            return (
              <button key={item.id} onClick={() => setView(item.id)} className={`group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition ${selected ? 'bg-[#edf5ee] text-leaf' : 'text-slate-500 hover:bg-slate-50 hover:text-ink'}`}>
                <Icon size={18} strokeWidth={selected ? 2.3 : 1.9} />
                <span className="flex-1">{item.label}</span>
                {item.count !== undefined && <span className={`rounded-md px-1.5 py-0.5 text-[10px] ${selected ? 'bg-white text-leaf' : 'bg-slate-100 text-slate-500'}`}>{item.count}</span>}
              </button>
            )
          })}
        </nav>
        <div className="mt-9 px-3 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Your area</div>
        <div className="mt-3 rounded-2xl border border-line bg-[#fafbf8] p-3.5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#e6f1e5] text-leaf"><MapPin size={15} /></span>
            <div><div className="text-xs font-semibold text-slate-800">Local community</div><div className="mt-0.5 text-[10px] text-slate-500">Report locations set by citizens</div></div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-3 text-[10px] text-slate-500"><span>Active reports</span><span className="font-bold text-ink">{analytics?.open_reports ?? '—'}</span></div>
        </div>
        <div className="mt-auto rounded-2xl bg-[#173a2b] p-4 text-white">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#c9ed73] text-[#173a2b]"><Sparkles size={16} /></div>
          <div className="mt-3 text-sm font-semibold">Small actions add up.</div>
          <p className="mt-1 text-xs leading-5 text-white/65">A clear report can help your whole neighborhood.</p>
          <button onClick={() => setReportModal(true)} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#d4f292] hover:text-white">Report an issue <ArrowRight size={13} /></button>
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl px-2 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button onClick={() => setView('profile')} className="flex min-w-0 items-center gap-2.5 rounded-lg text-left hover:text-leaf" title="View profile">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#e9efe6] text-xs font-bold text-[#356448]">{initials(user.name)}</span>
              <span className="min-w-0"><span className="block truncate text-xs font-semibold">{user.name}</span><span className="mt-0.5 block text-[10px] capitalize text-slate-500">{user.role === 'admin' ? 'City admin' : user.role === 'worker' ? 'Field worker' : 'Citizen account'}</span></span>
            </button>
          </div>
          <button onClick={() => setPasswordModal(true)} title="Change password" className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><KeyRound size={16} /></button>
          <button onClick={logout} title="Sign out" className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><LogOut size={16} /></button>
        </div>
      </aside>

      <main className="min-h-screen lg:ml-[244px]">
        <header className="sticky top-0 z-30 flex h-[72px] items-center justify-between border-b border-line/80 bg-white/90 px-4 backdrop-blur-xl sm:px-6 lg:px-9">
          <div className="flex items-center gap-3">
            <button className="rounded-lg p-2 text-slate-500 lg:hidden" onClick={() => setMobileMenu((open) => !open)} aria-label="Open navigation">{mobileMenu ? <X size={20} /> : <Menu size={20} />}</button>
            <div className="lg:hidden"><Brand compact /></div>
            <div className="hidden h-8 w-px bg-slate-200 sm:block lg:hidden" />
            <div className="hidden sm:block"><div className="text-sm font-semibold">{view === 'overview' ? 'Overview' : view === 'reports' ? (user.role === 'citizen' ? 'My reports' : 'Community reports') : view === 'map' ? (user.role === 'citizen' ? 'My report map' : 'Neighborhood map') : view === 'team' ? 'Field team' : 'Profile'}</div><div className="mt-0.5 text-[11px] text-slate-400">CivicAI community workspace</div></div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative hidden md:block">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reports" className="w-52 rounded-xl border border-slate-200 bg-[#fafbf9] py-2.5 pl-9 pr-3 text-xs outline-none transition placeholder:text-slate-400 focus:border-green-300 focus:bg-white" />
            </div>
            <div className="hidden items-center gap-1.5 rounded-full bg-[#f1f6ec] px-3 py-2 text-[11px] font-semibold text-leaf sm:flex"><span className="h-1.5 w-1.5 rounded-full bg-[#5aa774]" />Live tracker</div>
            <button onClick={() => setReportModal(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-leaf px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#216544] sm:px-4"><Plus size={16} /> <span className="hidden sm:inline">New report</span><span className="sm:hidden">Report</span></button>
            <button onClick={() => setPasswordModal(true)} title="Change password" className="grid h-9 w-9 place-items-center rounded-full bg-[#e9efe6] text-[#356448] lg:hidden"><KeyRound size={15} /></button>
            <button onClick={logout} title="Sign out" className="grid h-9 w-9 place-items-center rounded-full bg-[#e9efe6] text-xs font-bold text-[#356448] lg:hidden"><LogOut size={15} /></button>
          </div>
        </header>

        {mobileMenu && (
          <div className="fixed inset-x-0 top-[72px] z-30 border-b border-line bg-white p-3 shadow-lg lg:hidden">
            <nav className="grid grid-cols-2 gap-2">
              {navItems.map((item) => {
                const Icon = item.icon
                return <button key={item.id} onClick={() => { setView(item.id); setMobileMenu(false) }} className={`flex items-center justify-center gap-2 rounded-xl px-2 py-3 text-xs font-semibold ${view === item.id ? 'bg-[#edf5ee] text-leaf' : 'bg-slate-50 text-slate-600'}`}><Icon size={15} />{item.label}</button>
              })}
            </nav>
          </div>
        )}

        <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8 lg:px-9">
          {loadError && <div role="alert" className="mb-5 flex items-center justify-between rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700"><span>{loadError}</span><button onClick={() => setRefreshKey((key) => key + 1)} className="ml-3 shrink-0 font-semibold underline">Try again</button></div>}
          {view === 'overview' && token && <Overview token={token} user={user} reports={reports} analytics={analytics} aiStatus={aiStatus} loading={loadingData} isStaff={isStaff} onViewReports={() => setView('reports')} onViewMap={() => setView('map')} onOpenReport={() => setReportModal(true)} onStatusChange={changeStatus} statusBusy={statusBusy} />}
          {view === 'reports' && token && <ReportsView token={token} reports={reports} loading={loadingData} isStaff={isStaff} search={search} setSearch={setSearch} statusFilter={statusFilter} setStatusFilter={setStatusFilter} onStatusChange={changeStatus} statusBusy={statusBusy} />}
          {view === 'map' && <MapView reports={reports} loading={loadingData} isStaff={isStaff} onViewReports={() => setView('reports')} />}
          {view === 'team' && user.role === 'admin' && token && <TeamView token={token} />}
          {view === 'profile' && <ProfileView user={user} onChangePassword={() => setPasswordModal(true)} />}
        </div>
      </main>

      {reportModal && token && <RenderErrorBoundary context="report form" fallback={<div role="alert" className="fixed inset-0 z-[1200] grid place-items-center bg-[#14251c]/65 p-4"><section className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl"><h2 className="text-lg font-semibold text-ink">The report form could not open</h2><p className="mt-2 text-sm leading-6 text-slate-600">The rest of CivicAI is still available. Close this message and try again. If it repeats, refresh the page and share the browser console error with your administrator.</p><button onClick={() => setReportModal(false)} className="mt-5 rounded-xl bg-leaf px-5 py-2.5 text-sm font-semibold text-white">Close</button></section></div>}><Suspense fallback={<ModalLoading />}><ReportModal token={token} onClose={() => setReportModal(false)} onCreated={onReportCreated} /></Suspense></RenderErrorBoundary>}
      {passwordModal && token && <PasswordModal token={token} onClose={() => setPasswordModal(false)} onChanged={() => { setPasswordModal(false); setToast('Password updated.') }} />}
      {toast && <div role="status" className="fixed bottom-5 right-4 z-[1300] flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-xl bg-[#1d3d2e] px-4 py-3 text-sm font-medium text-white shadow-xl sm:right-7"><CircleCheck size={17} className="shrink-0 text-[#c9ed73]" />{toast}<button onClick={() => setToast('')} className="ml-2 rounded p-1 text-white/60 hover:text-white" aria-label="Dismiss"><X size={15} /></button></div>}
    </div>
  )
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <div className="flex items-center gap-2.5">
    <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-leaf text-white shadow-sm"><Leaf size={19} fill="currentColor" strokeWidth={1.5} /><span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-lime" /></span>
    <span className="text-[19px] font-bold tracking-[-.055em] text-[#1c3024]">Civic<span className="text-leaf">AI</span>{!compact && <span className="ml-2 align-middle text-[9px] font-bold uppercase tracking-[.15em] text-slate-400">Community</span>}</span>
  </div>
}

function LoginScreen({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [awaitingCode, setAwaitingCode] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function changeMode(next: 'login' | 'register') {
    setMode(next)
    setAwaitingCode(false)
    setCode('')
    setError('')
    setNotice('')
    setPassword('')
    setConfirmPassword('')
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'register') {
        if (awaitingCode) {
          const result = await verifyCitizenRegistration(email, code)
          onLogin(result.access_token, result.user)
        } else {
          if (password !== confirmPassword) {
            setError('The passwords do not match.')
            return
          }
          const result = await registerCitizen({ name, email, password })
          setAwaitingCode(true)
          setNotice(result.message)
          setCode('')
        }
      } else {
        const result = await login(email, password)
        onLogin(result.access_token, result.user)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign in.')
    } finally {
      setBusy(false)
    }
  }

  async function resendCode() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await registerCitizen({ name, email, password })
      setNotice(result.message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not resend the verification code.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="min-h-screen bg-white lg:grid lg:grid-cols-[1.02fr_.98fr]">
    <section className="relative hidden min-h-screen overflow-hidden bg-[#17392a] px-12 py-10 text-white lg:flex lg:flex-col xl:px-20">
      <div className="absolute -right-32 top-24 h-[470px] w-[470px] rounded-full border border-white/10" /><div className="absolute -right-12 top-44 h-[310px] w-[310px] rounded-full border border-white/10" /><div className="absolute -right-4 top-56 h-[180px] w-[180px] rounded-full bg-[#c9ed73]/10 blur-2xl" />
      <Brand />
      <div className="relative z-10 mt-auto max-w-xl pb-7 xl:pb-16">
        <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-medium text-white/75"><Sparkles size={13} className="text-[#c9ed73]" /> A better way to be heard</div>
        <h1 className="mt-6 text-5xl font-semibold leading-[1.08] tracking-[-.055em] xl:text-[62px]">Your neighborhood,<br /><span className="text-[#c9ed73]">heard.</span></h1>
        <p className="mt-5 max-w-md text-[15px] leading-7 text-white/65">A shared space for the people who notice, the teams who respond, and the places we all call home.</p>
        <div className="mt-10 grid max-w-md gap-3 border-t border-white/10 pt-6 sm:grid-cols-3">
          {[['Report', 'Share a clear description and location.'], ['Review', 'Staff can inspect the photo and map pin.'], ['Resolve', 'Track status updates through completion.']].map(([title, detail]) => <div key={title}><div className="text-xs font-semibold text-[#d6f39d]">{title}</div><p className="mt-1 text-[10px] leading-4 text-white/55">{detail}</p></div>)}
        </div>
      </div>
      <div className="relative z-10 mt-5 flex items-center justify-between text-[10px] text-white/40"><span>Built for communities, one report at a time.</span><span>Standalone community tracker</span></div>
    </section>

    <section className="flex min-h-screen flex-col px-5 py-6 sm:px-10 lg:justify-center lg:px-14 xl:px-24">
      <div className="mb-8 lg:hidden"><Brand /></div>
      <div className="mx-auto w-full max-w-[430px] py-4">
        <div className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Welcome to CivicAI</div>
        <h2 className="mt-2 text-[32px] font-semibold tracking-[-.05em] text-[#202820]">{mode === 'register' ? (awaitingCode ? 'Verify your email' : 'Create a citizen account') : 'Sign in to CivicAI'}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">{mode === 'register' ? (awaitingCode ? `Enter the six digit code sent to ${email}.` : 'Create an account to report and follow community issues.') : 'Use your citizen, worker, or administrator account.'}</p>
        <div className="mt-6 grid grid-cols-2 rounded-xl bg-slate-100 p-1">
          <button type="button" onClick={() => changeMode('login')} className={`rounded-lg px-3 py-2.5 text-xs font-semibold transition ${mode === 'login' ? 'bg-white text-ink shadow-sm' : 'text-slate-500'}`}>Sign in</button>
          <button type="button" onClick={() => changeMode('register')} className={`rounded-lg px-3 py-2.5 text-xs font-semibold transition ${mode === 'register' ? 'bg-white text-ink shadow-sm' : 'text-slate-500'}`}>Create account</button>
        </div>
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'register' && !awaitingCode && <label className="block text-xs font-semibold text-slate-700">Full name
            <input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3.5 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100" />
          </label>}
          {mode !== 'register' && <label className="block text-xs font-semibold text-slate-700">Email address
            <input required type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3.5 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100" />
          </label>}
          {mode === 'register' && awaitingCode && <label className="block text-xs font-semibold text-slate-700">Email verification code
            <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6 digit code" className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3.5 text-sm font-normal tracking-[.25em] outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100" />
          </label>}
          {mode === 'register' && !awaitingCode && <label className="block text-xs font-semibold text-slate-700">Email address
            <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3.5 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100" />
          </label>}
          {(mode !== 'register' || (mode === 'register' && !awaitingCode)) && <label className="block text-xs font-semibold text-slate-700">Password
            <input required minLength={mode === 'register' ? 12 : 1} maxLength={128} type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3.5 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100" />
          </label>}
          {mode === 'register' && !awaitingCode && <label className="block text-xs font-semibold text-slate-700">Confirm password
            <input required minLength={12} maxLength={128} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3.5 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100" />
          </label>}
          {mode === 'register' && !awaitingCode && <p className="-mt-2 text-[11px] text-slate-400">Use at least 12 characters. Staff accounts are created by the administrator.</p>}
          {notice && <div role="status" className="rounded-lg bg-green-50 px-3 py-2.5 text-xs text-green-800">{notice}</div>}
          {error && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-700">{error}</div>}
          <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-leaf px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#216544] disabled:opacity-70">
            {busy ? <LoaderCircle size={17} className="animate-spin" /> : null}{busy ? (mode === 'register' ? (awaitingCode ? 'Verifying…' : 'Sending code…') : 'Signing in…') : (mode === 'register' ? (awaitingCode ? 'Verify and create account' : 'Send verification code') : 'Continue to CivicAI')}{!busy && <ArrowRight size={16} />}
          </button>
          {mode === 'register' && awaitingCode && <button type="button" disabled={busy} onClick={resendCode} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60">Resend code</button>}
        </form>
        <div className="mt-6 flex items-center justify-center gap-2 text-[10px] leading-5 text-slate-400"><ShieldCheck size={13} /> Reports are saved in this workspace for staff review.</div>
      </div>
      <div className="mx-auto mt-auto max-w-[430px] pt-8 text-center text-[10px] leading-5 text-slate-400">CivicAI tracks reports in this workspace. It does not automatically submit them to municipal systems.</div>
    </section>
  </div>
}

function TeamView({ token }: { token: string }) {
  const [workers, setWorkers] = useState<User[]>([])
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    getWorkers(token)
      .then(setWorkers)
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load the field team.'))
      .finally(() => setLoading(false))
  }, [token])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const worker = await createWorker(token, { name, email, password })
      setWorkers((current) => [...current, worker].sort((left, right) => left.name.localeCompare(right.name)))
      setName('')
      setEmail('')
      setPassword('')
      setNotice(`Staff account created for ${worker.name}. Share the sign-in details with them securely.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the staff account.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="space-y-5">
    <div><div className="text-xs font-medium text-slate-500">Workspace / Administration</div><h1 className="mt-2 text-[28px] font-semibold tracking-[-.05em]">Field team</h1><p className="mt-1 text-sm text-slate-500">Create staff accounts for people who review reports and update their status.</p></div>
    <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
      <section className="rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6">
        <h2 className="text-sm font-semibold">Add a field worker</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">Workers can review reports and move them through the resolution workflow. Use a unique email and a password of at least 12 characters.</p>
        <form onSubmit={handleCreate} className="mt-5 space-y-4">
          <label className="block text-xs font-semibold text-slate-700">Full name<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none focus:border-leaf" /></label>
          <label className="block text-xs font-semibold text-slate-700">Email address<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none focus:border-leaf" /></label>
          <label className="block text-xs font-semibold text-slate-700">Initial password<input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none focus:border-leaf" /></label>
          {error && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-700">{error}</div>}
          {notice && <div role="status" className="rounded-lg bg-green-50 px-3 py-2.5 text-xs text-green-800">{notice}</div>}
          <button disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-leaf px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#216544] disabled:opacity-60"><Plus size={16} />{busy ? 'Creating…' : 'Create staff account'}</button>
        </form>
      </section>
      <section className="rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6">
        <div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold">Active field workers</h2><p className="mt-1 text-xs text-slate-500">{workers.length} staff {workers.length === 1 ? 'account' : 'accounts'}</p></div><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#edf5ee] text-leaf"><HardHat size={17} /></span></div>
        {loading ? <div className="mt-5 text-sm text-slate-400">Loading staff…</div> : workers.length ? <div className="mt-4 divide-y divide-line">{workers.map((worker) => <div key={worker.id} className="flex items-center gap-3 py-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-[#e9efe6] text-xs font-bold text-[#356448]">{initials(worker.name)}</span><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-700">{worker.name}</span><span className="block truncate text-xs text-slate-500">{worker.email}</span></span></div>)}</div> : <div className="mt-5 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-400">No staff accounts yet. Create the first field worker to get started.</div>}
      </section>
    </div>
  </div>
}

function PasswordModal({ token, onClose, onChanged }: { token: string; onClose: () => void; onChanged: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.')
      return
    }
    setBusy(true)
    try {
      await changePassword(token, currentPassword, newPassword)
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update your password.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="fixed inset-0 z-[1250] flex items-center justify-center bg-[#14251c]/60 p-3 backdrop-blur-sm" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl sm:p-7" role="dialog" aria-modal="true" aria-labelledby="password-modal-title">
      <div className="flex items-start justify-between gap-3"><div><div className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Account security</div><h2 id="password-modal-title" className="mt-1 text-xl font-semibold text-ink">Change password</h2></div><button onClick={onClose} className="rounded-xl p-2 text-slate-500 hover:bg-slate-100" aria-label="Close password form"><X size={18} /></button></div>
      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <label className="block text-xs font-semibold text-slate-700">Current password<input required type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none focus:border-leaf" /></label>
        <label className="block text-xs font-semibold text-slate-700">New password<input required minLength={12} maxLength={128} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none focus:border-leaf" /></label>
        <label className="block text-xs font-semibold text-slate-700">Confirm new password<input required minLength={12} maxLength={128} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none focus:border-leaf" /></label>
        {error && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-700">{error}</div>}
        <div className="flex justify-end gap-2 pt-1"><button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button><button disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-leaf px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#216544] disabled:opacity-60"><KeyRound size={15} />{busy ? 'Updating…' : 'Update password'}</button></div>
      </form>
    </section>
  </div>
}

function ProfileView({ user, onChangePassword }: { user: User; onChangePassword: () => void }) {
  const roleName = user.role === 'admin' ? 'City administrator' : user.role === 'worker' ? 'Field worker' : 'Citizen'
  return <div className="mx-auto max-w-3xl space-y-5">
    <div><div className="text-xs font-medium text-slate-500">My account / Profile</div><h1 className="mt-2 text-[28px] font-semibold tracking-[-.05em]">Profile</h1><p className="mt-1 text-sm text-slate-500">Your CivicAI account details and security settings.</p></div>
    <section className="rounded-2xl border border-line bg-white p-5 shadow-card sm:p-7">
      <div className="flex items-center gap-4 border-b border-line pb-5">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-[#e9efe6] text-lg font-bold text-[#356448]">{initials(user.name)}</span>
        <div className="min-w-0"><h2 className="truncate text-lg font-semibold text-ink">{user.name}</h2><p className="mt-1 text-sm text-slate-500">{roleName}</p></div>
      </div>
      <dl className="divide-y divide-line">
        <div className="grid gap-1 py-4 sm:grid-cols-[150px_1fr] sm:gap-4"><dt className="text-xs font-medium text-slate-500">Full name</dt><dd className="text-sm font-medium text-slate-800">{user.name}</dd></div>
        <div className="grid gap-1 py-4 sm:grid-cols-[150px_1fr] sm:gap-4"><dt className="text-xs font-medium text-slate-500">Email / login ID</dt><dd className="break-all text-sm font-medium text-slate-800">{user.email}</dd></div>
        <div className="grid gap-1 py-4 sm:grid-cols-[150px_1fr] sm:gap-4"><dt className="text-xs font-medium text-slate-500">Account type</dt><dd className="text-sm font-medium text-slate-800">{roleName}</dd></div>
      </dl>
      <div className="mt-2 flex flex-col justify-between gap-3 rounded-xl bg-[#f6f8f3] p-4 sm:flex-row sm:items-center"><div><h3 className="text-sm font-semibold text-slate-800">Password and security</h3><p className="mt-1 text-xs text-slate-500">Change your password using your current password.</p></div><button onClick={onChangePassword} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-leaf px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#216544]"><KeyRound size={14} />Change password</button></div>
      <p className="mt-4 text-xs leading-5 text-slate-500">Citizens can see only reports submitted from their own account. CivicAI staff can review reports to process them.</p>
    </section>
  </div>
}

function Overview({
  token,
  user,
  reports,
  analytics,
  aiStatus,
  loading,
  isStaff,
  onViewReports,
  onViewMap,
  onOpenReport,
  onStatusChange,
  statusBusy,
}: {
  token: string
  user: User
  reports: Report[]
  analytics: Analytics | null
  aiStatus: AiStatus | null
  loading: boolean
  isStaff: boolean
  onViewReports: () => void
  onViewMap: () => void
  onOpenReport: () => void
  onStatusChange: (id: number, status: ReportStatus) => void
  statusBusy: number | null
}) {
  const firstName = user.name.split(' ')[0]
  const todayLabel = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date())
  const topReports = [...reports].sort((a, b) => b.severity - a.severity || new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 4)

  return <div className="space-y-6">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><div className="text-xs font-medium text-slate-500">{todayLabel} <span className="mx-1.5 text-slate-300">/</span> {isStaff ? 'Community reports' : 'My reports'}</div><h1 className="mt-2 text-[27px] font-semibold tracking-[-.045em] text-[#202820] sm:text-[32px]">Good to see you, {firstName}<span className="text-leaf">.</span></h1><p className="mt-1 text-sm text-slate-500">{isStaff ? 'Here’s what your community needs today.' : 'Here are the updates on the reports you submitted.'}</p></div>
      <div className="flex items-center gap-2 self-start rounded-xl border border-[#dfeadd] bg-white px-3 py-2.5 sm:self-auto"><span className="grid h-7 w-7 place-items-center rounded-lg bg-[#eff6e8] text-leaf"><Sparkles size={15} /></span><span className="text-[11px] font-medium text-slate-600">{aiStatus?.gemini_enabled ? 'Gemini triage on' : 'Smart triage ready'}</span><span className={`ml-1 h-1.5 w-1.5 rounded-full ${aiStatus?.gemini_enabled || aiStatus?.fallback_enabled ? 'bg-[#59a56e]' : 'bg-slate-300'}`} /></div>
    </div>

    <section className="relative overflow-hidden rounded-[24px] bg-[#173a2b] px-5 py-6 text-white shadow-soft sm:px-8 sm:py-7">
      <div className="absolute -right-16 -top-24 h-64 w-64 rounded-full border border-white/10" /><div className="absolute right-14 top-4 h-40 w-40 rounded-full border border-white/10" /><div className="absolute right-28 top-16 h-20 w-20 rounded-full bg-[#c9ed73]/10 blur-xl" />
      <div className="relative z-10 flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
        <div className="max-w-xl"><div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.13em] text-[#d6f39d]"><Leaf size={12} /> Civic care starts here</div><h2 className="mt-3 text-[22px] font-semibold leading-tight tracking-[-.04em] sm:text-[26px]">A better block begins with<br className="hidden sm:block" /> one small report.</h2><p className="mt-2 max-w-md text-xs leading-5 text-white/60">Spot something that needs attention? Share the details so local staff can review it clearly.</p></div>
        <button onClick={onOpenReport} className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-xl bg-[#c9ed73] px-4 py-3 text-xs font-bold text-[#23452d] transition hover:bg-[#d8f69b] sm:self-center"><Plus size={16} /> Create a report <ArrowUpRight size={14} /></button>
      </div>
    </section>

    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <MetricCard label={isStaff ? 'Total reports' : 'Your reports'} value={analytics?.total_reports ?? '—'} caption={isStaff ? 'Shared by your community' : 'Submitted by you'} icon={ClipboardList} tone="green" />
      <MetricCard label="Needs attention" value={analytics?.open_reports ?? '—'} caption="Open for staff review" icon={Activity} tone="amber" />
      <MetricCard label="Resolved" value={analytics?.resolved_reports ?? '—'} caption="Issues moving forward" icon={CircleCheck} tone="blue" />
      <MetricCard label="Resolution rate" value={analytics ? `${Math.round(analytics.resolution_rate)}%` : '—'} caption="Of reports completed" icon={BarChart3} tone="violet" />
    </div>

    <div className="grid gap-5 xl:grid-cols-[1.05fr_.95fr]">
      <section className="rounded-2xl border border-line bg-white p-4 shadow-card sm:p-5">
        <div className="flex items-start justify-between"><div><h3 className="text-sm font-semibold text-[#27322a]">{isStaff ? 'Reports this week' : 'Your reports this week'}</h3><p className="mt-1 text-[11px] text-slate-500">{isStaff ? 'New issues shared over the last 7 days' : 'Reports you submitted in the last 7 days'}</p></div><span className="rounded-lg bg-[#f2f7ed] p-2 text-leaf"><BarChart3 size={16} /></span></div>
        <div className="mt-4 h-[188px]"><Suspense fallback={<div className="grid h-full place-items-center text-xs text-slate-400"><LoaderCircle size={18} className="animate-spin" /></div>}><ActivityChart data={analytics?.last_seven_days || []} loading={loading} /></Suspense></div>
        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500"><span className="h-2 w-2 rounded-sm bg-leaf" /> {isStaff ? 'New community reports' : 'Your reports'}</div>
      </section>
      <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className="flex items-start justify-between px-4 pb-3 pt-4 sm:px-5 sm:pt-5"><div><h3 className="text-sm font-semibold text-[#27322a]">{isStaff ? 'Neighborhood pulse' : 'Your reported locations'}</h3><p className="mt-1 text-[11px] text-slate-500">{isStaff ? 'Reported issues around your community' : 'Map of the reports you submitted'}</p></div><button onClick={onViewMap} className="flex items-center gap-1 text-[11px] font-semibold text-leaf hover:text-[#1d5d3b]">{isStaff ? 'Explore map' : 'View map'} <ArrowUpRight size={13} /></button></div>
        <Suspense fallback={<MapLoading className="h-[220px] sm:h-[230px]" />}><MapPanel reports={reports} className="h-[220px] sm:h-[230px]" /></Suspense>
        <div className="flex items-center justify-between px-4 py-3 text-[10px] text-slate-500 sm:px-5"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#df6854]" />High priority</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#397b60]" />{isStaff ? 'Community reports' : 'Your reports'}</span><span className="font-medium text-slate-400">OpenStreetMap</span></div>
      </section>
    </div>

    {analytics?.by_destination.length ? <section className="rounded-2xl border border-line bg-white p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-semibold text-[#27322a]">Suggested office routing</h3><p className="mt-1 text-[11px] text-slate-500">Internal CivicAI recommendations only; reports are not filed with outside offices.</p></div><span className="rounded-lg bg-[#f2f7ed] px-2.5 py-1.5 text-[10px] font-semibold text-leaf">By destination</span></div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{analytics.by_destination.map((item) => <div key={item.label} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-[#fcfdfa] px-3 py-2.5"><span className="text-xs text-slate-600">{item.label}</span><span className="rounded-lg bg-white px-2 py-1 text-xs font-semibold text-ink">{item.value}</span></div>)}</div>
    </section> : null}

    <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
      <div className="flex items-center justify-between border-b border-line px-4 py-4 sm:px-5"><div><h3 className="text-sm font-semibold text-[#27322a]">{isStaff ? 'Priority reports' : 'Your reports'}</h3><p className="mt-1 text-[11px] text-slate-500">{isStaff ? 'The most urgent reports in your area' : 'Your reports and their current status'}</p></div><button onClick={onViewReports} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold text-leaf transition hover:bg-green-50">View all <ChevronRight size={14} /></button></div>
      {loading ? <div className="grid min-h-40 place-items-center text-xs text-slate-400"><LoaderCircle size={18} className="animate-spin" /></div> : topReports.length ? <div className="divide-y divide-line">{topReports.map((report) => <ReportRow key={report.id} token={token} report={report} isStaff={isStaff} onStatusChange={onStatusChange} statusBusy={statusBusy === report.id} />)}</div> : <EmptyReports onOpenReport={onOpenReport} />}
    </section>
    <div className="flex flex-col justify-between gap-2 pb-2 text-[10px] text-slate-400 sm:flex-row"><span className="inline-flex items-center gap-1.5"><ShieldCheck size={13} /> Standalone report tracking workspace</span><span>AI triage: {aiStatus?.gemini_enabled ? aiStatus.gemini_model : 'rule-based fallback'}{aiStatus?.yolo_enabled ? ' + local YOLO' : ''}</span></div>
  </div>
}

function MetricCard({ label, value, caption, icon: Icon, tone }: { label: string; value: string | number; caption: string; icon: typeof Activity; tone: 'green' | 'amber' | 'blue' | 'violet' }) {
  const tones = {
    green: 'bg-[#edf5e9] text-[#397653]',
    amber: 'bg-[#fbf3e5] text-[#ba8235]',
    blue: 'bg-[#edf3f8] text-[#4c789c]',
    violet: 'bg-[#f2eff8] text-[#7c6ca2]',
  }
  return <div className="rounded-2xl border border-line bg-white p-4 shadow-card sm:p-5"><div className="flex items-start justify-between gap-2"><div className="text-[11px] font-medium text-slate-500 sm:text-xs">{label}</div><span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${tones[tone]}`}><Icon size={16} /></span></div><div className="mt-2 text-[26px] font-semibold tracking-[-.045em] text-[#263128] sm:text-[29px]">{value}</div><div className="mt-1 text-[10px] text-slate-400 sm:text-[11px]">{caption}</div></div>
}

function ReportRow({ token, report, isStaff, onStatusChange, statusBusy }: { token: string; report: Report; isStaff: boolean; onStatusChange: (id: number, status: ReportStatus) => void; statusBusy: boolean }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  return <article className="flex flex-col gap-3 px-4 py-4 transition hover:bg-[#fcfdfa] sm:flex-row sm:items-center sm:px-5">
    <span className={`mt-0.5 h-9 w-1 shrink-0 rounded-full ${report.severity >= 5 ? 'bg-[#df6854]' : report.severity >= 4 ? 'bg-[#e6a64d]' : 'bg-[#78a788]'}`} />
    <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h4 className="text-xs font-semibold text-[#29332b] sm:text-sm">{report.title}</h4>{report.is_duplicate && <span className="rounded-full bg-[#f5f1e9] px-2 py-0.5 text-[9px] font-semibold text-[#927041]">Possible duplicate</span>}{report.is_private && <span className="rounded-full bg-[#f2eff8] px-2 py-0.5 text-[9px] font-semibold text-[#78659c]">Private</span>}</div><p className="mt-1 line-clamp-1 text-[11px] text-slate-500">{report.description}</p><div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400"><span className="inline-flex items-center gap-1">{report.latitude !== null && report.longitude !== null ? <><MapPin size={11} />{report.address || 'Pinned location'}</> : 'No map location'}</span><span>{report.category}</span><span>To: {report.routing_destination}</span>{report.recipient_name && <span>{report.recipient_name}</span>}<span>{relativeTime(report.created_at)}</span><button onClick={() => setDetailsOpen(true)} className="font-semibold text-leaf hover:underline">View report details</button></div></div>
    <div className="flex items-center justify-between gap-2 sm:justify-end"><StatusBadge status={report.status} /><span className={`rounded-lg px-2 py-1 text-[9px] font-bold uppercase tracking-wide ${report.severity >= 5 ? 'bg-red-50 text-[#b95344]' : report.severity >= 4 ? 'bg-amber-50 text-[#a6752e]' : 'bg-slate-100 text-slate-500'}`}>P{6 - report.severity} priority</span>{isStaff && <label className="sr-only" htmlFor={`status-${report.id}`}>Update {report.title} status</label>}{isStaff && <select id={`status-${report.id}`} disabled={statusBusy} value={report.status} onChange={(event) => onStatusChange(report.id, event.target.value as ReportStatus)} className="max-w-32 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600 outline-none focus:border-green-400 disabled:opacity-60"><option value="reported">Reported</option><option value="under_review">Under review</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select>}</div>
    {detailsOpen && <Suspense fallback={<div className="fixed inset-0 z-[1250] grid place-items-center bg-[#14251c]/60 text-sm font-medium text-white">Loading report details…</div>}><ReportDetailModal token={token} report={report} isStaff={isStaff} statusBusy={statusBusy} onClose={() => setDetailsOpen(false)} onStatusChange={onStatusChange} /></Suspense>}
  </article>
}

function StatusBadge({ status }: { status: ReportStatus }) {
  const classes: Record<ReportStatus, string> = {
    reported: 'bg-[#f3f3ed] text-[#70786c]',
    under_review: 'bg-[#f2eef8] text-[#78659c]',
    in_progress: 'bg-[#edf4fa] text-[#4a789d]',
    resolved: 'bg-[#edf6ed] text-[#418153]',
  }
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${classes[status]}`}><span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />{statusLabels[status]}</span>
}

function ReportsView({ token, reports, loading, isStaff, search, setSearch, statusFilter, setStatusFilter, onStatusChange, statusBusy }: {
  token: string
  reports: Report[]
  loading: boolean
  isStaff: boolean
  search: string
  setSearch: (value: string) => void
  statusFilter: string
  setStatusFilter: (value: string) => void
  onStatusChange: (id: number, status: ReportStatus) => void
  statusBusy: number | null
}) {
  return <div className="space-y-5">
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><div className="text-xs font-medium text-slate-500">{isStaff ? 'Community / Reports' : 'My account / Reports'}</div><h1 className="mt-2 text-[28px] font-semibold tracking-[-.05em]">{isStaff ? 'All reports' : 'My reports'}</h1><p className="mt-1 text-sm text-slate-500">{isStaff ? 'Follow issues from first report through resolution.' : 'Follow your reports and their status through resolution.'}</p></div><div className="text-xs text-slate-500"><span className="font-semibold text-ink">{reports.length}</span> {isStaff ? 'reports shown' : 'of your reports'}</div></div>
    <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
      <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"><div className="relative flex-1 sm:max-w-md"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by issue, street, or category" className="w-full rounded-xl border border-slate-200 bg-[#fbfcfa] py-2.5 pl-9 pr-3 text-xs outline-none focus:border-green-300" /></div><div className="flex items-center gap-2"><span className="text-[11px] text-slate-500">Status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-600 outline-none focus:border-green-300"><option value="">All statuses</option><option value="reported">Reported</option><option value="under_review">Under review</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></div></div>
      {loading ? <div className="grid min-h-56 place-items-center text-sm text-slate-400"><LoaderCircle size={19} className="animate-spin" /></div> : reports.length ? <div className="divide-y divide-line">{reports.map((report) => <ReportRow key={report.id} token={token} report={report} isStaff={isStaff} onStatusChange={onStatusChange} statusBusy={statusBusy === report.id} />)}</div> : <div className="px-5 py-16 text-center"><Search className="mx-auto text-slate-300" size={25} /><div className="mt-3 text-sm font-semibold text-slate-700">No reports match those filters</div><p className="mt-1 text-xs text-slate-500">Try a different search or status.</p></div>}
    </section>
  </div>
}

function MapView({ reports, loading, isStaff, onViewReports }: { reports: Report[]; loading: boolean; isStaff: boolean; onViewReports: () => void }) {
  const hotSpots = [...reports].sort((a, b) => b.severity - a.severity).slice(0, 5)
  return <div className="space-y-5">
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><div className="text-xs font-medium text-slate-500">{isStaff ? 'Community / Area map' : 'My account / Report map'}</div><h1 className="mt-2 text-[28px] font-semibold tracking-[-.05em]">{isStaff ? 'Neighborhood map' : 'My report map'}</h1><p className="mt-1 text-sm text-slate-500">{isStaff ? 'See where the community could use a hand.' : 'See the locations you included in your reports.'}</p></div><div className="rounded-lg border border-line bg-white px-3 py-2 text-[11px] font-medium text-slate-600"><MapPin size={13} className="mr-1.5 inline text-leaf" />Report locations</div></div>
    <div className="grid gap-5 xl:grid-cols-[1fr_330px]">
      <section className="overflow-hidden rounded-2xl border border-line bg-white p-2 shadow-card sm:p-3"><Suspense fallback={<MapLoading className="h-[460px] rounded-xl sm:h-[600px]" />}><MapPanel reports={reports} className="h-[460px] rounded-xl sm:h-[600px]" /></Suspense><div className="flex flex-wrap items-center gap-4 px-2 pb-1 pt-3 text-[10px] text-slate-500"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#df6854]" />Urgent</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#e6a64d]" />High priority</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#397b60]" />{isStaff ? 'Other reports' : 'Your reports'}</span><span className="ml-auto text-slate-400">Map tiles © OpenStreetMap</span></div></section>
      <aside className="rounded-2xl border border-line bg-white p-4 shadow-card sm:p-5"><div className="flex items-start justify-between"><div><h2 className="text-sm font-semibold">Priority queue</h2><p className="mt-1 text-[11px] text-slate-500">Reports to keep in view</p></div><span className="rounded-lg bg-[#fbf0e9] p-2 text-[#c56c4d]"><TriangleAlert size={16} /></span></div>
        {loading ? <div className="grid h-32 place-items-center"><LoaderCircle size={18} className="animate-spin text-slate-400" /></div> : <div className="mt-4 divide-y divide-line">{hotSpots.map((report) => <button key={report.id} onClick={onViewReports} className="block w-full py-3 text-left transition hover:bg-slate-50"><div className="flex items-start gap-2.5"><span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${report.severity >= 5 ? 'bg-[#df6854]' : 'bg-[#e6a64d]'}`} /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-slate-700">{report.title}</span><span className="mt-1 block truncate text-[10px] text-slate-400">{report.address || report.category}</span></span><ChevronRight size={14} className="mt-1 text-slate-300" /></div></button>)}</div>}
        <div className="mt-3 rounded-xl bg-[#f5f8f2] p-3"><div className="text-[11px] font-semibold text-[#375f42]">Map legend</div><p className="mt-1 text-[10px] leading-4 text-slate-500">Each marker represents a community report. Select one to see its issue and current status.</p></div>
      </aside>
    </div>
  </div>
}

function EmptyReports({ onOpenReport }: { onOpenReport: () => void }) {
  return <div className="px-5 py-12 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#eef5e9] text-leaf"><MapPin size={20} /></span><div className="mt-3 text-sm font-semibold text-slate-700">Your community’s first report starts here</div><p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-slate-500">Share an issue and help make it easier for the right team to find.</p><button onClick={onOpenReport} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-leaf px-3.5 py-2.5 text-xs font-semibold text-white"><Plus size={14} /> Make a report</button></div>
}

function MapLoading({ className = '' }: { className?: string }) {
  return <div className={`grid place-items-center rounded-xl bg-[#eef1eb] text-xs text-slate-400 ${className}`}><LoaderCircle size={20} className="animate-spin" /></div>
}

function ModalLoading() {
  return <div className="fixed inset-0 z-[1200] grid place-items-center bg-[#14251c]/55"><LoaderCircle size={28} className="animate-spin text-white" /></div>
}

export default App
