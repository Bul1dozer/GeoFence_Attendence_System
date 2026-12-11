import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth, type Role } from '@/lib/auth'
import AppLayout from '@/components/AppLayout'
import AuthPage from '@/pages/AuthPage'
import OnboardingPage from '@/pages/OnboardingPage'
import MyDayPage from '@/pages/MyDayPage'
import AttendanceAdminPage from '@/pages/AttendanceAdminPage'
import EmployeesPage from '@/pages/EmployeesPage'
import SchedulesPage from '@/pages/SchedulesPage'
import LocationsPage from '@/pages/LocationsPage'
import LeavePage from '@/pages/LeavePage'
import CorrectionsPage from '@/pages/CorrectionsPage'
import StructurePage from '@/pages/StructurePage'
import NotificationsPage from '@/pages/NotificationsPage'
import AuditPage from '@/pages/AuditPage'
import { Spinner } from '@/components/ui'

function Gate({ children }: { children: React.ReactNode }) {
  const { session, loading, memberships } = useAuth()
  if (loading) return <div className="min-h-screen flex items-center justify-center bg-slate-50"><Spinner /></div>
  if (!session) return <Navigate to="/auth" replace />
  if (memberships.length === 0) return <OnboardingPage />
  return <>{children}</>
}

function RequireRoles({ children, allowed }: { children: React.ReactNode; allowed: Role[] }) {
  const { activeRole } = useAuth()
  if (!activeRole || !allowed.includes(activeRole)) return <Navigate to="/app" replace />
  return <>{children}</>
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/app" element={<Gate><AppLayout /></Gate>}>
            <Route index element={<MyDayPage />} />
            <Route path="attendance" element={<RequireRoles allowed={['owner','hr','manager','supervisor','auditor']}><AttendanceAdminPage /></RequireRoles>} />
            <Route path="schedules" element={<RequireRoles allowed={['owner','hr','manager']}><SchedulesPage /></RequireRoles>} />
            <Route path="leave" element={<RequireRoles allowed={['owner','hr','manager','supervisor','employee','auditor']}><LeavePage /></RequireRoles>} />
            <Route path="corrections" element={<RequireRoles allowed={['owner','hr','manager','supervisor','employee','auditor']}><CorrectionsPage /></RequireRoles>} />
            <Route path="employees" element={<RequireRoles allowed={['owner','hr','manager','supervisor']}><EmployeesPage /></RequireRoles>} />
            <Route path="structure" element={<RequireRoles allowed={['owner','hr']}><StructurePage /></RequireRoles>} />
            <Route path="locations" element={<RequireRoles allowed={['owner','hr']}><LocationsPage /></RequireRoles>} />
            <Route path="notifications" element={<RequireRoles allowed={['owner','hr','manager','supervisor','employee','auditor']}><NotificationsPage /></RequireRoles>} />
            <Route path="audit" element={<RequireRoles allowed={['owner','hr','auditor']}><AuditPage /></RequireRoles>} />
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
