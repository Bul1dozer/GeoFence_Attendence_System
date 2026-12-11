import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, Badge, EmptyState, Spinner, Modal, Input, Label, Select, ErrorMsg } from '@/components/ui'
import { fmtDate } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'

interface Employee {
  id: string
  employee_code: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  job_title: string | null
  employment_type: string
  status: string
  date_employed: string | null
  department_id: string | null
  branch_id: string | null
  user_id: string | null
}

interface Dept { id: string; name: string }
interface Branch { id: string; name: string }

const emptyForm = {
  first_name: '', last_name: '', email: '', phone: '', employee_code: '', job_title: '',
  employment_type: 'full_time', department_id: '', branch_id: '', date_employed: '',
}

export default function EmployeesPage() {
  const { activeOrg, activeRole } = useAuth()
  const canManageEmployees = activeRole === 'owner' || activeRole === 'hr'
  const [rows, setRows] = useState<Employee[]>([])
  const [depts, setDepts] = useState<Dept[]>([])
  const [branches, setBranches] = useState<Branch[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Employee | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!activeOrg) return
    setLoading(true)
    setError(null)
    try {
      const [empRes, deptRes, brRes] = await Promise.all([
        supabase.from('employees').select('*').eq('organisation_id', activeOrg.id).order('last_name'),
        supabase.from('departments').select('id, name').eq('organisation_id', activeOrg.id).order('name'),
        supabase.from('branches').select('id, name').eq('organisation_id', activeOrg.id).order('name'),
      ])
      if (empRes.error) throw empRes.error
      setRows(empRes.data ?? [])
      setDepts(deptRes.data ?? [])
      setBranches(brRes.data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg])

  useEffect(() => { load() }, [load])

  function openAdd() {
    setEditing(null)
    setForm({ ...emptyForm, employee_code: `EMP-${String(rows.length + 1).padStart(4, '0')}` })
    setModalError(null)
    setModalOpen(true)
  }

  function openEdit(e: Employee) {
    setEditing(e)
    setForm({
      first_name: e.first_name, last_name: e.last_name, email: e.email ?? '', phone: e.phone ?? '',
      employee_code: e.employee_code, job_title: e.job_title ?? '', employment_type: e.employment_type,
      department_id: e.department_id ?? '', branch_id: e.branch_id ?? '', date_employed: e.date_employed ?? '',
    })
    setModalError(null)
    setModalOpen(true)
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg) return
    setBusy(true)
    setModalError(null)
    const payload = {
      organisation_id: activeOrg.id,
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      employee_code: form.employee_code.trim(),
      job_title: form.job_title.trim() || null,
      employment_type: form.employment_type,
      department_id: form.department_id || null,
      branch_id: form.branch_id || null,
      date_employed: form.date_employed || null,
    }
    const { error: saveErr } = editing
      ? await supabase.from('employees').update(payload).eq('id', editing.id)
      : await supabase.from('employees').insert(payload)
    if (saveErr) setModalError(cleanErr(saveErr))
    else {
      setModalOpen(false)
      await load()
    }
    setBusy(false)
  }

  async function toggleStatus(e: Employee) {
    const next = e.status === 'active' ? 'suspended' : 'active'
    const { error: upErr } = await supabase.from('employees').update({ status: next }).eq('id', e.id)
    if (upErr) setError(cleanErr(upErr))
    else await load()
  }

  const filtered = rows.filter((r) => {
    const s = search.trim().toLowerCase()
    if (!s) return true
    return [r.first_name, r.last_name, r.employee_code, r.email, r.job_title]
      .some((v) => (v ?? '').toLowerCase().includes(s))
  })

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Employees</h1>
          <p className="text-sm text-slate-500 mt-0.5">{rows.length} staff record(s)</p>
        </div>
        {canManageEmployees && <Button onClick={openAdd}>Add employee</Button>}
      </div>

      <ErrorMsg>{error}</ErrorMsg>

      <Card>
        <CardHeader
          title="Staff register"
          action={
            <Input
              placeholder="Search name, code, email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="!w-64"
            />
          }
        />
        {loading ? <Spinner /> : filtered.length === 0 ? (
          <EmptyState title="No employees found" hint={rows.length === 0 ? 'Add your first employee to get started.' : 'Try a different search.'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="px-5 py-2.5 font-medium">Name</th>
                  <th className="px-5 py-2.5 font-medium">Code</th>
                  <th className="px-5 py-2.5 font-medium">Department</th>
                  <th className="px-5 py-2.5 font-medium">Type</th>
                  <th className="px-5 py-2.5 font-medium">Employed</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                  <th className="px-5 py-2.5 font-medium text-right">{canManageEmployees ? 'Actions' : 'Access'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="text-slate-900 font-medium">{e.first_name} {e.last_name}</p>
                      <p className="text-xs text-slate-400">{e.job_title || e.email || '—'}</p>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-600">{e.employee_code}</td>
                    <td className="px-5 py-3 text-slate-600">{depts.find((d) => d.id === e.department_id)?.name ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600 capitalize">{e.employment_type.replace('_', ' ')}</td>
                    <td className="px-5 py-3 text-slate-600">{fmtDate(e.date_employed)}</td>
                    <td className="px-5 py-3">
                      {e.user_id ? <Badge tone="info">Has login</Badge> : null}
                      {e.status === 'active' ? <Badge tone="success">Active</Badge>
                        : e.status === 'suspended' ? <Badge tone="danger">Suspended</Badge>
                        : e.status === 'terminated' ? <Badge>Terminated</Badge>
                        : <Badge tone="warning">On leave</Badge>}
                    </td>
                    <td className="px-5 py-3 text-right space-x-2">
                      {canManageEmployees ? (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => openEdit(e)}>Edit</Button>
                          <Button size="sm" variant="ghost" onClick={() => toggleStatus(e)}>
                            {e.status === 'active' ? 'Suspend' : 'Reactivate'}
                          </Button>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">Read only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit employee' : 'Add employee'}>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="fn">First name</Label>
              <Input id="fn" value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} required />
            </div>
            <div>
              <Label htmlFor="ln">Last name</Label>
              <Input id="ln" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="ec">Employee code</Label>
              <Input id="ec" value={form.employee_code} onChange={(e) => setForm({ ...form, employee_code: e.target.value })} required />
            </div>
            <div>
              <Label htmlFor="jt">Job title</Label>
              <Input id="jt" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="em">Email</Label>
              <Input id="em" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="ph">Phone</Label>
              <Input id="ph" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="et">Employment type</Label>
              <Select id="et" value={form.employment_type} onChange={(e) => setForm({ ...form, employment_type: e.target.value })}>
                <option value="full_time">Full time</option>
                <option value="part_time">Part time</option>
                <option value="contract">Contract</option>
                <option value="casual">Casual</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="de">Date employed</Label>
              <Input id="de" type="date" value={form.date_employed} onChange={(e) => setForm({ ...form, date_employed: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="dp">Department</Label>
              <Select id="dp" value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
                <option value="">—</option>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor="br">Branch</Label>
              <Select id="br" value={form.branch_id} onChange={(e) => setForm({ ...form, branch_id: e.target.value })}>
                <option value="">—</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
          </div>
          <ErrorMsg>{modalError}</ErrorMsg>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
