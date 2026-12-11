import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, Badge, EmptyState, Spinner, Modal, Input, Label, Select, Textarea, ErrorMsg } from '@/components/ui'
import { fmtDateTime, fmtTime } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'

interface SessionLite {
  id: string
  shift_date: string
  clock_in_at: string
  clock_out_at: string | null
}

interface Correction {
  id: string
  field: string
  new_value: string
  reason: string
  status: string
  created_at: string
  session_id: string
  employee_id: string
  employees: { first_name: string; last_name: string } | null
}

export default function CorrectionsPage() {
  const { activeOrg, user, isManager } = useAuth()
  const [rows, setRows] = useState<Correction[]>([])
  const [mySessions, setMySessions] = useState<SessionLite[]>([])
  const [myEmployeeId, setMyEmployeeId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [form, setForm] = useState({ session_id: '', field: 'clock_in_at', new_value: '', reason: '' })

  const load = useCallback(async () => {
    if (!activeOrg || !user) return
    setLoading(true)
    setError(null)
    try
    {
      const { data: emp } = await supabase.from('employees').select('id').eq('user_id', user.id).eq('organisation_id', activeOrg.id).maybeSingle()
      setMyEmployeeId(emp?.id ?? null)

      const [corrRes, sessRes] = await Promise.all([
        supabase.from('correction_requests').select('*, employees(first_name, last_name)').eq('organisation_id', activeOrg.id).order('created_at', { ascending: false }).limit(100),
        emp
          ? supabase.from('attendance_sessions').select('id, shift_date, clock_in_at, clock_out_at').eq('employee_id', emp.id).order('clock_in_at', { ascending: false }).limit(30)
          : Promise.resolve({ data: [], error: null }),
      ])
      if (corrRes.error) throw corrRes.error
      setRows((corrRes.data as Correction[]) ?? [])
      setMySessions(sessRes.data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg, user])

  useEffect(() => { load() }, [load])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg || !myEmployeeId || !form.session_id) return
    setBusy(true)
    setModalError(null)
    const { error: err } = await supabase.from('correction_requests').insert({
      organisation_id: activeOrg.id,
      employee_id: myEmployeeId,
      session_id: form.session_id,
      field: form.field,
      new_value: new Date(form.new_value).toISOString(),
      reason: form.reason.trim(),
      requested_by: user?.id,
    })
    if (err) setModalError(cleanErr(err))
    else { setModalOpen(false); await load() }
    setBusy(false)
  }

  async function approve(c: Correction) {
    try {
      const { error: err } = await supabase.rpc('api_apply_correction', { p_correction_id: c.id })
      if (err) throw err
      await load()
    } catch (err) {
      setError(cleanErr(err))
    }
  }

  async function reject(c: Correction) {
    const { error: err } = await supabase
      .from('correction_requests')
      .update({ status: 'rejected', reviewed_by: user?.id, reviewed_at: new Date().toISOString() })
      .eq('id', c.id)
    if (err) setError(cleanErr(err))
    else await load()
  }

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Attendance corrections</h1>
          <p className="text-sm text-slate-500 mt-0.5">All changes are traceable — original events are never overwritten.</p>
        </div>
        {myEmployeeId && mySessions.length > 0 && (
          <Button
            onClick={() => {
              setForm({ session_id: mySessions[0].id, field: 'clock_in_at', new_value: '', reason: '' })
              setModalError(null)
              setModalOpen(true)
            }}
          >
            Request correction
          </Button>
        )}
      </div>

      <ErrorMsg>{error}</ErrorMsg>

      <Card>
        <CardHeader title="Correction requests" subtitle="Newest first" />
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState title="No correction requests" hint="Employees can request changes to their clock-in or clock-out times." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="px-5 py-2.5 font-medium">Employee</th>
                  <th className="px-5 py-2.5 font-medium">Field</th>
                  <th className="px-5 py-2.5 font-medium">Requested value</th>
                  <th className="px-5 py-2.5 font-medium">Reason</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                  {isManager && <th className="px-5 py-2.5 font-medium text-right">Review</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 text-slate-900 font-medium">
                      {r.employees ? `${r.employees.first_name} ${r.employees.last_name}` : '—'}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{r.field === 'clock_in_at' ? 'Clock-in time' : 'Clock-out time'}</td>
                    <td className="px-5 py-3 text-slate-600">{fmtDateTime(r.new_value)}</td>
                    <td className="px-5 py-3 text-slate-600 max-w-xs">{r.reason}</td>
                    <td className="px-5 py-3">
                      {r.status === 'pending' && <Badge tone="warning">Pending</Badge>}
                      {r.status === 'approved' && <Badge tone="success">Approved &amp; applied</Badge>}
                      {r.status === 'rejected' && <Badge tone="danger">Rejected</Badge>}
                    </td>
                    {isManager && (
                      <td className="px-5 py-3 text-right space-x-2">
                        {r.status === 'pending' ? (
                          <>
                            <Button size="sm" onClick={() => approve(r)}>Approve &amp; apply</Button>
                            <Button size="sm" variant="danger" onClick={() => reject(r)}>Reject</Button>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400">{fmtDateTime(r.created_at)}</span>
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

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Request attendance correction">
        <form onSubmit={submit} className="space-y-4">
          <div>
            <Label htmlFor="ss">Attendance session</Label>
            <Select id="ss" value={form.session_id} onChange={(e) => setForm({ ...form, session_id: e.target.value })} required>
              {mySessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shift_date} — in {fmtTime(s.clock_in_at)}{s.clock_out_at ? `, out ${fmtTime(s.clock_out_at)}` : ''}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="cf">Field to correct</Label>
            <Select id="cf" value={form.field} onChange={(e) => setForm({ ...form, field: e.target.value })}>
              <option value="clock_in_at">Clock-in time</option>
              <option value="clock_out_at">Clock-out time</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="cv">Correct time</Label>
            <Input id="cv" type="datetime-local" value={form.new_value} onChange={(e) => setForm({ ...form, new_value: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="cr">Reason</Label>
            <Textarea id="cr" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} rows={3} required placeholder="Explain why this correction is needed" />
          </div>
          <ErrorMsg>{modalError}</ErrorMsg>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
