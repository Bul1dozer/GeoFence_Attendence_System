import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, EmptyState, Spinner, Modal, Input, Label, Select, ErrorMsg, Badge } from '@/components/ui'
import { cleanErr } from '@/pages/OnboardingPage'

interface ShiftTemplate {
  id: string
  name: string
  start_time: string
  end_time: string
  grace_minutes: number
  unpaid_break_minutes: number
}

interface Assignment {
  id: string
  weekday: number
  effective_from: string
  effective_to: string | null
  employee_id: string
  shift_template_id: string
  employees: { first_name: string; last_name: string } | null
  shift_templates: { name: string; start_time: string; end_time: string } | null
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export default function SchedulesPage() {
  const { activeOrg, activeRole } = useAuth()
  const canManageShiftTemplates = activeRole === 'owner' || activeRole === 'hr'
  const [templates, setTemplates] = useState<ShiftTemplate[]>([])
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [employees, setEmployees] = useState<{ id: string; first_name: string; last_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [shiftModal, setShiftModal] = useState(false)
  const [assignModal, setAssignModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)

  const [shiftForm, setShiftForm] = useState({ name: '', start_time: '08:00', end_time: '17:00', grace_minutes: '10', unpaid_break_minutes: '60' })
  const [assignForm, setAssignForm] = useState({ employee_id: '', shift_template_id: '', weekday: '1', effective_from: new Date().toISOString().slice(0, 10) })

  const load = useCallback(async () => {
    if (!activeOrg) return
    setLoading(true)
    setError(null)
    try {
      const [tplRes, asgRes, empRes] = await Promise.all([
        supabase.from('shift_templates').select('*').eq('organisation_id', activeOrg.id).order('name'),
        supabase.from('schedule_assignments').select('*, employees(first_name, last_name), shift_templates(name, start_time, end_time)').eq('organisation_id', activeOrg.id).order('weekday'),
        supabase.from('employees').select('id, first_name, last_name').eq('organisation_id', activeOrg.id).eq('status', 'active').order('last_name'),
      ])
      if (tplRes.error) throw tplRes.error
      if (asgRes.error) throw asgRes.error
      setTemplates(tplRes.data ?? [])
      setAssignments((asgRes.data as Assignment[]) ?? [])
      setEmployees(empRes.data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg])

  useEffect(() => { load() }, [load])

  async function saveShift(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg) return
    setBusy(true)
    setModalError(null)
    const { error: err } = await supabase.from('shift_templates').insert({
      organisation_id: activeOrg.id,
      name: shiftForm.name.trim(),
      start_time: shiftForm.start_time,
      end_time: shiftForm.end_time,
      grace_minutes: parseInt(shiftForm.grace_minutes, 10) || 0,
      unpaid_break_minutes: parseInt(shiftForm.unpaid_break_minutes, 10) || 0,
      crosses_midnight: shiftForm.end_time <= shiftForm.start_time,
    })
    if (err) setModalError(cleanErr(err))
    else { setShiftModal(false); await load() }
    setBusy(false)
  }

  async function saveAssignment(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg) return
    setBusy(true)
    setModalError(null)
    const { error: err } = await supabase.from('schedule_assignments').insert({
      organisation_id: activeOrg.id,
      employee_id: assignForm.employee_id,
      shift_template_id: assignForm.shift_template_id,
      weekday: parseInt(assignForm.weekday, 10),
      effective_from: assignForm.effective_from,
    })
    if (err) setModalError(cleanErr(err))
    else { setAssignModal(false); await load() }
    setBusy(false)
  }

  async function removeAssignment(id: string) {
    const { error: err } = await supabase.from('schedule_assignments').delete().eq('id', id)
    if (err) setError(cleanErr(err))
    else await load()
  }

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Schedules</h1>
        <p className="text-sm text-slate-500 mt-0.5">Define shifts and assign them to employees per weekday.</p>
      </div>

      <ErrorMsg>{error}</ErrorMsg>

      <Card>
        <CardHeader
          title="Shift templates"
          subtitle="Reusable shift definitions with grace period and unpaid break"
          action={canManageShiftTemplates ? <Button size="sm" onClick={() => { setShiftForm({ name: '', start_time: '08:00', end_time: '17:00', grace_minutes: '10', unpaid_break_minutes: '60' }); setModalError(null); setShiftModal(true) }}>Add shift</Button> : null}
        />
        {loading ? <Spinner /> : templates.length === 0 ? (
          <EmptyState title="No shift templates" hint="Create one, e.g. 'Morning shift 08:00–16:00'." />
        ) : (
          <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((t) => (
              <div key={t.id} className="rounded-lg border border-slate-200 p-4">
                <p className="text-sm font-medium text-slate-900">{t.name}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {t.start_time.slice(0, 5)} – {t.end_time.slice(0, 5)}{t.end_time <= t.start_time ? ' (+1 day)' : ''}
                </p>
                <div className="flex gap-2 mt-2">
                  <Badge tone="info">{t.grace_minutes} min grace</Badge>
                  <Badge>{t.unpaid_break_minutes} min break</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Employee schedule assignments"
          subtitle="Which shift applies to which employee on which weekday"
          action={<Button size="sm" onClick={() => { setAssignForm({ ...assignForm, employee_id: employees[0]?.id ?? '', shift_template_id: templates[0]?.id ?? '' }); setModalError(null); setAssignModal(true) }}>Assign shift</Button>}
        />
        {loading ? <Spinner /> : assignments.length === 0 ? (
          <EmptyState title="No assignments yet" hint="Assign a shift template to an employee's weekday." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="px-5 py-2.5 font-medium">Employee</th>
                  <th className="px-5 py-2.5 font-medium">Shift</th>
                  <th className="px-5 py-2.5 font-medium">Weekday</th>
                  <th className="px-5 py-2.5 font-medium">Effective from</th>
                  <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 text-slate-900 font-medium">
                      {a.employees ? `${a.employees.first_name} ${a.employees.last_name}` : '—'}
                    </td>
                    <td className="px-5 py-3 text-slate-600">
                      {a.shift_templates ? `${a.shift_templates.name} (${a.shift_templates.start_time.slice(0, 5)}–${a.shift_templates.end_time.slice(0, 5)})` : '—'}
                    </td>
                    <td className="px-5 py-3 text-slate-600">{DAYS[a.weekday]}</td>
                    <td className="px-5 py-3 text-slate-600">{a.effective_from}</td>
                    <td className="px-5 py-3 text-right">
                      <Button size="sm" variant="ghost" onClick={() => removeAssignment(a.id)}>Remove</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={shiftModal} onClose={() => setShiftModal(false)} title="Add shift template">
        <form onSubmit={saveShift} className="space-y-4">
          <div>
            <Label htmlFor="sn">Shift name</Label>
            <Input id="sn" value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} required placeholder="Morning shift" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="st">Start time</Label>
              <Input id="st" type="time" value={shiftForm.start_time} onChange={(e) => setShiftForm({ ...shiftForm, start_time: e.target.value })} required />
            </div>
            <div>
              <Label htmlFor="se">End time</Label>
              <Input id="se" type="time" value={shiftForm.end_time} onChange={(e) => setShiftForm({ ...shiftForm, end_time: e.target.value })} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="gm">Grace period (min)</Label>
              <Input id="gm" type="number" min="0" value={shiftForm.grace_minutes} onChange={(e) => setShiftForm({ ...shiftForm, grace_minutes: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="bm">Unpaid break (min)</Label>
              <Input id="bm" type="number" min="0" value={shiftForm.unpaid_break_minutes} onChange={(e) => setShiftForm({ ...shiftForm, unpaid_break_minutes: e.target.value })} />
            </div>
          </div>
          <ErrorMsg>{modalError}</ErrorMsg>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setShiftModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={assignModal} onClose={() => setAssignModal(false)} title="Assign shift to employee">
        <form onSubmit={saveAssignment} className="space-y-4">
          <div>
            <Label htmlFor="ae">Employee</Label>
            <Select id="ae" value={assignForm.employee_id} onChange={(e) => setAssignForm({ ...assignForm, employee_id: e.target.value })} required>
              <option value="">Select employee…</option>
              {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.first_name} {emp.last_name}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="at">Shift template</Label>
            <Select id="at" value={assignForm.shift_template_id} onChange={(e) => setAssignForm({ ...assignForm, shift_template_id: e.target.value })} required>
              <option value="">Select shift…</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.start_time.slice(0, 5)}–{t.end_time.slice(0, 5)})</option>)}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="aw">Weekday</Label>
              <Select id="aw" value={assignForm.weekday} onChange={(e) => setAssignForm({ ...assignForm, weekday: e.target.value })}>
                {DAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor="af">Effective from</Label>
              <Input id="af" type="date" value={assignForm.effective_from} onChange={(e) => setAssignForm({ ...assignForm, effective_from: e.target.value })} required />
            </div>
          </div>
          <ErrorMsg>{modalError}</ErrorMsg>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAssignModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Assign'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
