import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Badge, EmptyState, Spinner, StatCard, Select, Input, Label, Button } from '@/components/ui'
import { fmtDate, fmtTime, fmtMinutes } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'

interface SessionRow {
  id: string
  shift_date: string
  clock_in_at: string
  clock_out_at: string | null
  late_minutes: number
  arrival_status: 'early' | 'on_time' | 'late' | 'unscheduled'
  gross_minutes: number | null
  net_minutes: number | null
  status: string
  clock_in_verification: string
  clock_in_distance_m: number | null
  employees: { first_name: string; last_name: string; employee_code: string }[] | null
  work_locations: { name: string }[] | null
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

export default function AttendanceAdminPage() {
  const { activeOrg } = useAuth()
  const [rows, setRows] = useState<SessionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dateFrom, setDateFrom] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const today = dateInTimezone(new Date(), activeOrg?.timezone || 'UTC')

  useEffect(() => {
    if (!dateFrom) setDateFrom(today)
  }, [dateFrom, today])

  const load = useCallback(async () => {
    if (!activeOrg) return
    setLoading(true)
    setError(null)
    try {
      let q = supabase
        .from('attendance_sessions')
        .select('id, shift_date, clock_in_at, clock_out_at, late_minutes, arrival_status, gross_minutes, net_minutes, status, clock_in_verification, clock_in_distance_m, employees(first_name, last_name, employee_code), work_locations(name)')
        .eq('organisation_id', activeOrg.id)
        .order('clock_in_at', { ascending: false })
        .limit(200)
      if (dateFrom) q = q.eq('shift_date', dateFrom)
      if (statusFilter) q = q.eq('status', statusFilter)
      const { data, error: qErr } = await q
      if (qErr) throw qErr
      setRows((data as unknown as SessionRow[]) ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg, dateFrom, statusFilter])

  useEffect(() => { load() }, [load])

  const stats = useMemo(() => {
    const open = rows.filter((r) => r.status === 'open').length
    const complete = rows.filter((r) => r.status === 'complete').length
    const late = rows.filter((r) => r.late_minutes > 0).length
    const minutes = rows.reduce((a, r) => a + (r.net_minutes ?? 0), 0)
    return { open, complete, late, minutes }
  }, [rows])

  function exportCsv() {
    const header = 'Date,Employee,Code,Workplace,Clock in,Clock out,Status,Verification,Distance m,Late min,Gross min,Net min'
    const lines = rows.map((r) =>
      [
        r.shift_date,
        r.employees?.[0] ? `${r.employees[0].first_name} ${r.employees[0].last_name}` : '',
        r.employees?.[0]?.employee_code ?? '',
        r.work_locations?.[0]?.name ?? '',
        fmtTime(r.clock_in_at),
        r.clock_out_at ? fmtTime(r.clock_out_at) : '',
        r.status,
        r.clock_in_verification,
        r.clock_in_distance_m !== null && r.clock_in_distance_m !== undefined ? Math.round(r.clock_in_distance_m) : '',
        r.late_minutes,
        r.gross_minutes ?? '',
        r.net_minutes ?? '',
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')
    )
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `attendance-${dateFrom || 'all'}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Attendance</h1>
          <p className="text-sm text-slate-500 mt-0.5">Recorded sessions for {fmtDate(dateFrom || today)}</p>
        </div>
        <Button variant="secondary" onClick={exportCsv} disabled={rows.length === 0}>Export CSV</Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="On duty now" value={stats.open} tone="blue" />
        <StatCard label="Completed sessions" value={stats.complete} tone="green" />
        <StatCard label="Late arrivals" value={stats.late} tone="amber" />
        <StatCard label="Net hours recorded" value={fmtMinutes(stats.minutes)} />
      </div>

      <Card>
        <CardHeader title="Filters" />
        <div className="p-5 grid gap-4 sm:grid-cols-3">
          <div>
            <Label htmlFor="df">Date</Label>
            <Input id="df" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="sf">Status</Label>
            <Select id="sf" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="open">On duty</option>
              <option value="complete">Complete</option>
              <option value="incomplete">Incomplete</option>
              <option value="pending_correction">Pending correction</option>
            </Select>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Sessions" subtitle={`${rows.length} record(s)`} />
        {loading ? <Spinner /> : error ? <div className="p-5"><ErrorMsg_ err={error} /></div> : rows.length === 0 ? (
          <EmptyState title="No attendance records" hint="Sessions appear once employees clock in." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="px-5 py-2.5 font-medium">Employee</th>
                  <th className="px-5 py-2.5 font-medium">Workplace</th>
                  <th className="px-5 py-2.5 font-medium">In</th>
                  <th className="px-5 py-2.5 font-medium">Out</th>
                  <th className="px-5 py-2.5 font-medium">Worked</th>
                  <th className="px-5 py-2.5 font-medium">Verification</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="text-slate-900 font-medium">{r.employees?.[0] ? `${r.employees[0].first_name} ${r.employees[0].last_name}` : 'Unknown'}</p>
                      <p className="text-xs text-slate-400">{r.employees?.[0]?.employee_code}</p>
                    </td>
                    <td className="px-5 py-3 text-slate-600">{r.work_locations?.[0]?.name ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{fmtTime(r.clock_in_at)}{r.late_minutes > 0 && <span className="text-amber-700 text-xs ml-1">+{r.late_minutes}m</span>}</td>
                    <td className="px-5 py-3 text-slate-600">{r.clock_out_at ? fmtTime(r.clock_out_at) : '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{r.net_minutes !== null && r.net_minutes !== undefined ? fmtMinutes(r.net_minutes) : '—'}</td>
                    <td className="px-5 py-3">
                      {r.clock_in_verification === 'gps' ? (
                        <Badge tone="success">GPS {r.clock_in_distance_m !== null && r.clock_in_distance_m !== undefined ? `${Math.round(r.clock_in_distance_m)}m` : ''}</Badge>
                      ) : (
                        <Badge tone="warning">{r.clock_in_verification}</Badge>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {r.status === 'open' && <Badge tone="info">On duty</Badge>}
                      {r.status === 'complete' && <Badge tone="success">{r.arrival_status === 'early' ? 'Complete · Early' : r.arrival_status === 'late' ? `Complete · Late ${r.late_minutes}m` : 'Complete · On time'}</Badge>}
                      {r.status === 'incomplete' && <Badge tone="warning">Incomplete</Badge>}
                      {r.status === 'pending_correction' && <Badge tone="danger">Pending correction</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

function ErrorMsg_({ err }: { err: string }) {
  return <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm px-3 py-2">{err}</div>
}
