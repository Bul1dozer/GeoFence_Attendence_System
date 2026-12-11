import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, EmptyState, Spinner, Modal, Input, Label, ErrorMsg } from '@/components/ui'
import { cleanErr } from '@/pages/OnboardingPage'

interface Named {
  id: string
  name: string
}

export default function StructurePage() {
  const { activeOrg, activeRole } = useAuth()
  const [inviteMessage, setInviteMessage] = useState<string | null>(null)
  const canManageStructure = activeRole === 'owner' || activeRole === 'hr'
  const [depts, setDepts] = useState<Named[]>([])
  const [branches, setBranches] = useState<Named[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState<'dept' | 'branch' | null>(null)
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!activeOrg) return
    setLoading(true)
    try {
      const [d, b] = await Promise.all([
        supabase.from('departments').select('id, name').eq('organisation_id', activeOrg.id).order('name'),
        supabase.from('branches').select('id, name, address').eq('organisation_id', activeOrg.id).order('name'),
      ])
      if (d.error) throw d.error
      if (b.error) throw b.error
      setDepts(d.data ?? [])
      setBranches(b.data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg])

  useEffect(() => { load() }, [load])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg || !modalOpen) return
    setBusy(true)
    setModalError(null)
    const payload = modalOpen === 'dept'
      ? { organisation_id: activeOrg.id, name: name.trim() }
      : { organisation_id: activeOrg.id, name: name.trim(), address: address.trim() }
    const { error: err } = modalOpen === 'dept'
      ? await supabase.from('departments').insert(payload)
      : await supabase.from('branches').insert(payload)
    if (err) setModalError(cleanErr(err))
    else { setModalOpen(null); setName(''); setAddress(''); await load() }
    setBusy(false)
  }

  async function copyInviteCode() {
    if (!activeOrg?.invite_code) return
    try {
      await navigator.clipboard.writeText(activeOrg.invite_code)
      setInviteMessage('Invite code copied. Share it only with employees you intend to add.')
    } catch {
      setInviteMessage(`Copy is unavailable in this browser. Invite code: ${activeOrg.invite_code}`)
    }
  }

  async function remove(kind: 'dept' | 'branch', id: string) {
    const table = kind === 'dept' ? 'departments' : 'branches'
    const { error: err } = await supabase.from(table).delete().eq('id', id)
    if (err) setError(cleanErr(err))
    else await load()
  }

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Departments &amp; branches</h1>
        <p className="text-sm text-slate-500 mt-0.5">Organisational structure used for grouping and reporting.</p>
      </div>

      <ErrorMsg>{error}</ErrorMsg>

      {canManageStructure && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Employee invitation code</h2>
              <p className="mt-1 text-xs text-slate-500">
                Staff can create an account and use this code to join {activeOrg.name}. Existing HR-created employee records are linked by matching email.
              </p>
              <p className="mt-2 font-mono text-lg font-semibold tracking-widest text-teal-800">{activeOrg.invite_code}</p>
              {inviteMessage && <p className="mt-1 text-xs text-teal-700">{inviteMessage}</p>}
              <p className="mt-2 text-xs text-amber-700">Anyone who has this code can request to join as an employee. Share it privately.</p>
            </div>
            <Button size="sm" variant="secondary" onClick={copyInviteCode}>Copy invite code</Button>
          </div>
        </Card>
      )}

      {loading ? <Spinner /> : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Departments"
              subtitle={`${depts.length} department(s)`}
              action={<Button size="sm" onClick={() => { setName(''); setModalError(null); setModalOpen('dept') }}>Add department</Button>}
            />
            {depts.length === 0 ? (
              <EmptyState title="No departments" hint="Group employees by team or function." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {depts.map((d) => (
                  <li key={d.id} className="px-5 py-3 flex items-center justify-between">
                    <span className="text-sm text-slate-900">{d.name}</span>
                    <Button size="sm" variant="ghost" onClick={() => remove('dept', d.id)}>Remove</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Branches"
              subtitle={`${branches.length} branch(es)`}
              action={<Button size="sm" onClick={() => { setName(''); setAddress(''); setModalError(null); setModalOpen('branch') }}>Add branch</Button>}
            />
            {branches.length === 0 ? (
              <EmptyState title="No branches" hint="Record physical branch locations." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {branches.map((b) => {
                  const full = b as unknown as { address?: string }
                  return (
                    <li key={b.id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <span>
                        <span className="block text-sm text-slate-900">{b.name}</span>
                        {full.address && <span className="block text-xs text-slate-400">{full.address}</span>}
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => remove('branch', b.id)}>Remove</Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>
        </div>
      )}

      <Modal open={modalOpen !== null} onClose={() => setModalOpen(null)} title={modalOpen === 'dept' ? 'Add department' : 'Add branch'}>
        <form onSubmit={save} className="space-y-4">
          <div>
            <Label htmlFor="nm">{modalOpen === 'dept' ? 'Department name' : 'Branch name'}</Label>
            <Input id="nm" value={name} onChange={(e) => setName(e.target.value)} required placeholder={modalOpen === 'dept' ? 'Finance' : 'City centre office'} />
          </div>
          {modalOpen === 'branch' && (
            <div>
              <Label htmlFor="ad">Address</Label>
              <Input id="ad" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Main Street, Windhoek" />
            </div>
          )}
          <ErrorMsg>{modalError}</ErrorMsg>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(null)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
