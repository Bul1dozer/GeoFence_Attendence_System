import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, Badge, ErrorMsg, SuccessMsg, EmptyState, Spinner, StatCard } from '@/components/ui'
import { fmtTime, fmtMinutes, fmtDate } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'
import { LogIn, LogOut as LogOutIcon, MapPin, Clock } from 'lucide-react'

interface Session {
  id: string
  shift_date: string
  clock_in_at: string
  clock_out_at: string | null
  late_minutes: number
  arrival_status: 'early' | 'on_time' | 'late' | 'unscheduled'
  net_minutes: number | null
  status: string
  work_location_id: string | null
}

interface WorkLocation {
  id: string
  name: string
  require_gps: boolean
  geofence_radius_m: number
}

interface ShiftInfo {
  name: string
  start_time: string
  end_time: string
}

function dateInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function weekdayForDate(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function getPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('GEO_UNSUPPORTED: this device cannot provide a location'))
      return
    }
    navigator.geolocation.getCurrentPosition(resolve, (err) => reject(new Error(`GPS_ERROR: ${err.message}`)), {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    })
  })
}

export default function MyDayPage() {
  const { activeOrg, user, refresh } = useAuth()
  const [employeeId, setEmployeeId] = useState<string | null>(null)
  const [openSession, setOpenSession] = useState<Session | null>(null)
  const [recent, setRecent] = useState<Session[]>([])
  const [locations, setLocations] = useState<WorkLocation[]>([])
  const [locationId, setLocationId] = useState('')
  const [shift, setShift] = useState<ShiftInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [monthly, setMonthly] = useState({ days: 0, late: 0, minutes: 0, lateDays: 0 })

  const loadAll = useCallback(async () => {
    if (!activeOrg || !user) return
    setLoading(true)
    setError(null)
    try {
      const { data: emp, error: empErr } = await supabase
        .from('employees').select('id').eq('user_id', user.id).eq('organisation_id', activeOrg.id).maybeSingle()
      if (empErr) throw empErr
      setEmployeeId(emp?.id ?? null)
      if (!emp) {
        setLoading(false)
        return
      }

      const today = dateInTimezone(new Date(), activeOrg.timezone || 'UTC')
      const mStart = `${today.slice(0, 7)}-01`
      const weekday = weekdayForDate(today)

      const [sessRes, recentRes, locRes, schedRes, monthRes] = await Promise.all([
        supabase.from('attendance_sessions').select('*').eq('employee_id', emp.id).eq('status', 'open').maybeSingle(),
        supabase.from('attendance_sessions').select('*').eq('employee_id', emp.id).gte('shift_date', mStart).order('clock_in_at', { ascending: false }).limit(10),
        supabase.from('work_locations').select('id, name, require_gps, geofence_radius_m').eq('organisation_id', activeOrg.id).order('name'),
        supabase.from('schedule_assignments').select('shift_templates(name, start_time, end_time)').eq('employee_id', emp.id).eq('weekday', weekday).lte('effective_from', today).or(`effective_to.is.null,effective_to.gte.${today}`).order('effective_from', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('attendance_sessions').select('shift_date, late_minutes, net_minutes, status').eq('employee_id', emp.id).gte('shift_date', mStart),
      ])

      if (sessRes.error) throw sessRes.error
      if (recentRes.error) throw recentRes.error
      if (locRes.error) throw locRes.error
      if (schedRes.error) throw schedRes.error
      if (monthRes.error) throw monthRes.error

      setOpenSession(sessRes.data ?? null)
      setRecent(recentRes.data ?? [])
      setLocations(locRes.data ?? [])
      setLocationId((previous) =>
        locRes.data?.some((location) => location.id === previous)
          ? previous
          : locRes.data?.[0]?.id ?? ''
      )
      const schedData = schedRes.data as { shift_templates: ShiftInfo | ShiftInfo[] } | null
      if (schedData?.shift_templates) {
        const t = Array.isArray(schedData.shift_templates) ? schedData.shift_templates[0] : schedData.shift_templates
        setShift(t)
      } else {
        setShift(null)
      }
      const rows = monthRes.data ?? []
      setMonthly({
        days: new Set(rows.filter((r) => r.status === 'complete').map((r) => r.shift_date)).size,
        late: rows.reduce((a, r) => a + (r.late_minutes ?? 0), 0),
        lateDays: new Set(rows.filter((r) => (r.late_minutes ?? 0) > 0).map((r) => r.shift_date)).size,
        minutes: rows.reduce((a, r) => a + (r.net_minutes ?? 0), 0),
      })
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg, user])

  useEffect(() => { loadAll() }, [loadAll])

  async function linkEmployeeRecord() {
    if (!activeOrg?.invite_code) {
      setError('The organisation invitation code is unavailable. Contact an organisation administrator.')
      return
    }
    setBusy(true)
    setError(null)
    const { error: rpcErr } = await supabase.rpc('api_join_organisation', {
      p_code: activeOrg.invite_code,
    })
    if (rpcErr) {
      setError(cleanErr(rpcErr))
    } else {
      await loadAll()
      await refresh()
    }
    setBusy(false)
  }

  async function clockIn() {
    if (!locationId) {
      setError('Choose the workplace you are clocking in at')
      return
    }
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      const loc = locations.find((l) => l.id === locationId)
      let lat: number | undefined
      let lng: number | undefined
      if (loc?.require_gps) {
        const pos = await getPosition()
        lat = pos.coords.latitude
        lng = pos.coords.longitude
      }
      if (!activeOrg) throw new Error('Select an organisation before clocking in')
      const { error: rpcErr } = await supabase.rpc('api_clock_in', {
        p_organisation_id: activeOrg.id,
        p_work_location_id: locationId,
        p_lat: lat ?? null,
        p_lng: lng ?? null,
        p_client_at: new Date().toISOString(),
        p_idempotency_key: crypto.randomUUID(),
      })
      if (rpcErr) throw rpcErr
      setSuccess('You are clocked in. Have a great shift.')
      await loadAll()
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setBusy(false)
    }
  }

  async function clockOut() {
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      const loc = locations.find((l) => l.id === openSession?.work_location_id)
      let lat: number | undefined
      let lng: number | undefined
      if (loc?.require_gps) {
        const pos = await getPosition()
        lat = pos.coords.latitude
        lng = pos.coords.longitude
      }
      if (!activeOrg) throw new Error('Select an organisation before clocking out')
      const { error: rpcErr } = await supabase.rpc('api_clock_out', {
        p_organisation_id: activeOrg.id,
        p_lat: lat ?? null,
        p_lng: lng ?? null,
        p_client_at: new Date().toISOString(),
      })
      if (rpcErr) throw rpcErr
      setSuccess('You are clocked out. Your hours have been recorded.')
      await loadAll()
      await refresh()
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <Spinner />
  if (!employeeId) {
    return (
      <Card className="p-6 max-w-xl">
        <h1 className="text-lg font-semibold text-slate-900">No employee record yet</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your account belongs to {activeOrg?.name ?? 'this organisation'}, but it is not linked to an employee record.
          If you are authorised to be recorded as staff, create or link your employee record using your organisation membership.
        </p>
        <ErrorMsg>{error}</ErrorMsg>
        <div className="mt-4">
          <Button onClick={linkEmployeeRecord} disabled={busy || !activeOrg?.invite_code}>
            {busy ? 'Linking…' : 'Create or link my employee record'}
          </Button>
        </div>
      </Card>
    )
  }

  const locName = (id: string | null) => locations.find((l) => l.id === id)?.name ?? '—'

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">My day</h1>
        <p className="text-sm text-slate-500 mt-0.5">{fmtDate(dateInTimezone(new Date(), activeOrg?.timezone || 'UTC'))}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Days attended this month" value={monthly.days} tone="green" />
        <StatCard label="Late arrivals" value={monthly.lateDays} tone="amber" />
        <StatCard label="Total late minutes" value={monthly.late} tone="red" />
        <StatCard label="Hours worked this month" value={fmtMinutes(monthly.minutes)} tone="blue" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Attendance action" subtitle={shift ? `Scheduled shift: ${shift.name} (${shift.start_time.slice(0, 5)}–${shift.end_time.slice(0, 5)})` : 'No shift scheduled for today'} />
          <div className="p-5 space-y-4">
            {openSession ? (
              <div className="rounded-lg bg-teal-50 border border-teal-200 p-4">
                <div className="flex items-center gap-2 text-teal-900">
                  <Clock className="h-4 w-4" />
                  <span className="text-sm font-medium">
                    On duty since {fmtTime(openSession.clock_in_at)} at {locName(openSession.work_location_id)}
                  </span>
                </div>
                {openSession.arrival_status === 'early' && (
                  <p className="text-xs text-emerald-700 mt-1">You arrived early.</p>
                )}
                {openSession.arrival_status === 'on_time' && (
                  <p className="text-xs text-emerald-700 mt-1">Your arrival was on time.</p>
                )}
                {openSession.arrival_status === 'late' && (
                  <p className="text-xs text-amber-700 mt-1">Recorded {openSession.late_minutes} min late.</p>
                )}
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Workplace</label>
                <select
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select workplace…</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name} (±{l.geofence_radius_m} m{l.require_gps ? ', GPS required' : ''})</option>
                  ))}
                </select>
              </div>
            )}
            <ErrorMsg>{error}</ErrorMsg>
            <SuccessMsg>{success}</SuccessMsg>
            <div className="flex gap-3">
              <Button onClick={clockIn} disabled={busy || !!openSession} className="flex-1">
                <LogIn className="h-4 w-4" /> {busy ? 'Working…' : 'Clock in'}
              </Button>
              <Button onClick={clockOut} disabled={busy || !openSession} variant="secondary" className="flex-1">
                <LogOutIcon className="h-4 w-4" /> {busy ? 'Working…' : 'Clock out'}
              </Button>
            </div>
            <p className="text-xs text-slate-400 flex items-start gap-1.5">
              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              Workplaces that require GPS verification will request your location when you press the button. The server records the official time.
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader title="Recent sessions" subtitle="This month's recorded attendance" />
          {recent.length === 0 ? (
            <EmptyState title="No sessions recorded yet" hint="Your clock-ins will appear here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {recent.map((s) => (
                <li key={s.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm text-slate-900 font-medium">{fmtDate(s.shift_date)}</p>
                    <p className="text-xs text-slate-500">
                      {fmtTime(s.clock_in_at)} – {s.clock_out_at ? fmtTime(s.clock_out_at) : 'on duty'}
                      {s.net_minutes !== null && s.net_minutes !== undefined ? ` · ${fmtMinutes(s.net_minutes)}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    {s.status === 'open' && <Badge tone="info">On duty</Badge>}
                    {s.status === 'complete' && s.arrival_status === 'early' && <Badge tone="success">Early</Badge>}
                    {s.status === 'complete' && s.arrival_status === 'on_time' && <Badge tone="success">On time</Badge>}
                    {s.status === 'complete' && s.arrival_status === 'late' && <Badge tone="warning">Late {s.late_minutes}m</Badge>}
                    {s.status !== 'open' && s.status !== 'complete' && <Badge>{s.status.replace('_', ' ')}</Badge>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
