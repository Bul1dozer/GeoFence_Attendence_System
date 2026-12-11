import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, Badge, EmptyState, Spinner, Modal, Input, Label, Select, Textarea, ErrorMsg } from '@/components/ui'
import { fmtDate, fmtDateTime } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'

interface LeaveType { id: string; name: string; days_per_year: number }

interface LeaveRequest {
  id: string
  start_date: string
  end_date: string
  days: number
  reason: string
  status: string
  created_at: string
  employee_id: string
  leave_type_id: string
  employees: { first_name: string; last_name: string } | null
  leave_types: { name: string } | null
}

function daysBetween(a: string, b: string): number {
  const d1 = new Date(a + 'T00:00:00')
  const d2 = new Date(b + 'T00:00:00')
  if (isNaN(d1.getTime()) || isNaN(d2.getTime()) || d2 < d1) return 0
  let count = 0
  const cur = new Date(d1)
  while (cur <= d2) {
    const dow = cur.getDay()
    if (dow !== 0 && dow !== 6) count++
    cur.setDate(cur.getDate() + 1)
  }
  return count
}

export default function LeavePage() {
  const { activeOrg, user, isManager } = useAuth()
  const [rows, setRows] = useState<LeaveRequest[]>([])
  const [types, setTypes] = useState<LeaveType[]>([])
  const [myEmployeeId, setMyEmployeeId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [form, setForm] = useState({ leave_type_id: '', start_date: '', end_date: '', reason: '' })

  const load = useCallback(async () => {
    if (!activeOrg || !user) return
    setLoading(true)
    setError(null)
    try {
      const { data: emp } = await supabase.from('employees').select('id').eq('user_id', user.id).eq('organisation_id', activeOrg.id).maybeSingle()
      setMyEmployeeId(emp?.id ?? null)

      const [reqRes, typeRes] = await Promise.all([
        supabase
          .from('leave_requests')
          .select('*, employees(first_name, last_name), leave_types(name)')
          .eq('organisation_id', activeOrg.id)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase.from('leave_types').select('id, name, days_per_year').eq('organisation_id', activeOrg.id).order('name'),
      ])
      if (reqRes.error) throw reqRes.error
      setRows((reqRes.data as LeaveRequest[]) ?? [])
      setTypes(typeRes.data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg, user])

  useEffect(() => { load() }, [load])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg || !myEmployeeId) return
    setBusy(true)
    setModalError(null)
    if (!form.start_date || !form.end_date || form.end_date < form.start_date) {
      setModalError('End date must be on or after start date')
      setBusy(false)
      return
    }
    // This client estimate is informational. The database trigger calculates
    // the authoritative number of days using the employee's assigned schedule.
    const days = daysBetween(form.start_date, form.end_date)
    const { error: err } = await supabase.from('leave_requests').insert({
      organisation_id: activeOrg.id,
      employee_id: myEmployeeId,
      leave_type_id: form.leave_type_id,
      start_date: form.start_date,
      end_date: form.end_date,
      days,
      reason: form.reason.trim(),
    })
    if (err) setModalError(cleanErr(err))
    else {
      setModalOpen(false)
      setForm({ leave_type_id: '', start_date: '', end_date: '', reason: '' })
      await load()
    }
    setBusy(false)
  }

  async function review(id: string, decision: 'approved' | 'rejected') {
    const { error: err } = await supabase.rpc('api_review_leave_request', {
      p_request_id: id,
      p_decision: decision,
    })
    if (err) setError(cleanErr(err))
    else await load()
  }

  const pending = rows.filter((r) => r.status === 'pending')

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Leave</h1>
          <p className="text-sm text-slate-500 mt-0.5">{isManager ? `${pending.length} request(s) awaiting review` : 'Your leave requests and balances'}</p>
        </div>
        {myEmployeeId && (
          <Button
            onClick={() => {
              setForm({ ...form, leave_type_id: types[0]?.id ?? '' })
              setModalError(null)
              setModalOpen(true)
            }}
          >
            Apply for leave
          </Button>
        )}
      </div>

      <ErrorMsg>{error}</ErrorMsg>

      <Card>
        <CardHeader title="Leave requests" subtitle="Newest first" />
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState title="No leave requests" hint="Applications submitted by staff appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="px-5 py-2.5 font-medium">Employee</th>
                  <th className="px-5 py-2.5 font-medium">Type</th>
                  <th className="px-5 py-2.5 font-medium">Dates</th>
                  <th className="px-5 py-2.5 font-medium">Days</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                  {isManager && <th className="px-5 py-2.5 font-medium text-right">Review</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 text-slate-900 font-medium">
                      {r.employees ? `${r.employees.first_name} ${r.employees.last_name}` : '—'}
                      {r.reason && <p className="text-xs text-slate-400 font-normal mt-0.5">{r.reason}</p>}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{r.leave_types?.name ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{fmtDate(r.start_date)} – {fmtDate(r.end_date)}</td>
                    <td className="px-5 py-3 text-slate-600">{r.days}</td>
                    <td className="px-5 py-3">
                      {r.status === 'pending' && <Badge tone="warning">Pending</Badge>}
                      {r.status === 'approved' && <Badge tone="success">Approved</Badge>}
                      {r.status === 'rejected' && <Badge tone="danger">Rejected</Badge>}
                      {r.status === 'cancelled' && <Badge>Cancelled</Badge>}
                    </td>
                    {isManager && (
                      <td className="px-5 py-3 text-right space-x-2">
                        {r.status === 'pending' ? (
                          <>
                            <Button size="sm" onClick={() => review(r.id, 'approved')}>Approve</Button>
                            <Button size="sm" variant="danger" onClick={() => review(r.id, 'rejected')}>Reject</Button>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400">Reviewed {fmtDateTime(r.created_at)}</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Leave types &amp; entitlements" subtitle="Configured annual entitlement per type" />
        <div className="grid gap-3 p-5 sm:grid-cols-3">
          {types.map((t) => (
            <div key={t.id} className="rounded-lg border border-slate-200 p-4">
              <p className="text-sm font-medium text-slate-900">{t.name}</p>
              <p className="text-xs text-slate-500 mt-1">{t.days_per_year} working days / year</p>
            </div>
          ))}
          {types.length === 0 && <p className="text-sm text-slate-500">No leave types configured.</p>}
        </div>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Apply for leave">
        <form onSubmit={submit} className="space-y-4">
          <div>
            <Label htmlFor="lt">Leave type</Label>
            <Select id="lt" value={form.leave_type_id} onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })} required>
              <option value="">Select type…</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="sd">First day</Label>
              <Input id="sd" type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} required />
            </div>
            <div>
              <Label htmlFor="ed">Last day</Label>
              <Input id="ed" type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} required />
            </div>
          </div>
          <div>
            <Label htmlFor="rs">Reason</Label>
            <Textarea id="rs" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} rows={3} placeholder="Optional details for your reviewer" />
          </div>
          <p className="text-xs text-slate-400">The server calculates the requested days from your assigned working schedule. If no schedule is assigned, weekdays are used as the fallback.</p>
          <ErrorMsg>{modalError}</ErrorMsg>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
