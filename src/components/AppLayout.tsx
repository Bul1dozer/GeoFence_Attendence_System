import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Select } from '@/components/ui'
import {
  ClipboardList, LayoutDashboard, CalendarClock, Users, Building2, MapPin,
  Clock, CalendarDays, Wrench, BellRing, ScrollText, LogOut,
} from 'lucide-react'
import type { Role } from '@/lib/auth'

const nav: { to: string; label: string; icon: typeof LayoutDashboard; roles: Role[] }[] = [
  { to: '/app', label: 'My day', icon: LayoutDashboard, roles: ['employee', 'owner', 'hr', 'manager', 'supervisor', 'auditor'] },
  { to: '/app/attendance', label: 'Attendance', icon: Clock, roles: ['owner', 'hr', 'manager', 'supervisor', 'auditor'] },
  { to: '/app/schedules', label: 'Schedules', icon: CalendarClock, roles: ['owner', 'hr', 'manager', 'supervisor'] },
  { to: '/app/leave', label: 'Leave', icon: CalendarDays, roles: ['owner', 'hr', 'manager', 'supervisor', 'employee', 'auditor'] },
  { to: '/app/corrections', label: 'Corrections', icon: Wrench, roles: ['owner', 'hr', 'manager', 'supervisor', 'employee', 'auditor'] },
  { to: '/app/employees', label: 'Employees', icon: Users, roles: ['owner', 'hr', 'manager', 'supervisor'] },
  { to: '/app/structure', label: 'Workplaces', icon: Building2, roles: ['owner', 'hr', 'manager'] },
  { to: '/app/locations', label: 'Geofences', icon: MapPin, roles: ['owner', 'hr'] },
  { to: '/app/notifications', label: 'Notifications', icon: BellRing, roles: ['owner', 'hr', 'manager', 'supervisor', 'employee', 'auditor'] },
  { to: '/app/audit', label: 'Audit log', icon: ScrollText, roles: ['owner', 'hr', 'auditor'] },
]

export default function AppLayout() {
  const { activeOrg, activeRole, memberships, setActiveOrg, profile } = useAuth()
  const navigate = useNavigate()

  async function signOut() {
    await supabase.auth.signOut()
    navigate('/auth')
  }

  const items = nav.filter((n) => activeRole && n.roles.includes(activeRole))

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex items-center justify-between h-14">
            <div className="flex items-center gap-3 min-w-0">
              <NavLink to="/app" className="flex items-center gap-2 shrink-0">
                <ClipboardList className="h-6 w-6 text-teal-700" />
                <span className="font-semibold text-slate-900 hidden sm:block">TimeMark</span>
              </NavLink>
              {memberships.length > 0 && activeOrg && (
                <Select
                  value={activeOrg.id}
                  onChange={(e) => setActiveOrg(e.target.value)}
                  className="!w-auto max-w-[220px] text-sm"
                  aria-label="Active organisation"
                >
                  {memberships.map((m) => {
                    const org = Array.isArray(m.organisations) ? m.organisations[0] : m.organisations
                    return <option key={m.organisation_id} value={m.organisation_id}>{org?.name ?? '—'}</option>
                  })}
                </Select>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 hidden sm:block">{profile?.email}</span>
              <button onClick={signOut} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800" title="Sign out">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:block">Sign out</span>
              </button>
            </div>
          </div>
        </div>
        <nav className="mx-auto max-w-7xl px-4 sm:px-6 -mb-px flex gap-1 overflow-x-auto">
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/app'}
              className={({ isActive }) =>
                `flex items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm border-b-2 transition-colors ${
                  isActive
                    ? 'border-teal-700 text-teal-800 font-medium'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                }`
              }
            >
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6">
        {activeOrg ? <Outlet /> : null}
      </main>
      <footer className="mx-auto max-w-7xl px-4 sm:px-6 pb-6 text-xs text-slate-400">
        {activeOrg ? `${activeOrg.name} · ${activeOrg.timezone}` : ''} · TimeMark attendance platform
      </footer>
    </div>
  )
}
