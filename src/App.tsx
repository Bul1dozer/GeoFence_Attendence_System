import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/lib/auth'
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

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/app" element={<Gate><AppLayout /></Gate>}>
            <Route index element={<MyDayPage />} />
            <Route path="attendance" element={<AttendanceAdminPage />} />
            <Route path="schedules" element={<SchedulesPage />} />
            <Route path="leave" element={<LeavePage />} />
            <Route path="corrections" element={<CorrectionsPage />} />
            <Route path="employees" element={<EmployeesPage />} />
            <Route path="structure" element={<StructurePage />} />
            <Route path="locations" element={<LocationsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="audit" element={<AuditPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
