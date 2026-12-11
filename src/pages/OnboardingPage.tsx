import { useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Button, Input, Label, ErrorMsg, Card } from '@/components/ui'
import { ClipboardList, Building2, Users } from 'lucide-react'
import type { Org } from '@/lib/auth'

export default function OnboardingPage() {
  const { refresh } = useAuth()
  const [tab, setTab] = useState<'choose' | 'create' | 'join'>('choose')
  const [orgName, setOrgName] = useState('')
  const [tz, setTz] = useState('Africa/Windhoek')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function createOrg(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    const { data, error } = await supabase.rpc('api_create_organisation', { p_name: orgName, p_timezone: tz })
    if (error) setError(cleanErr(error))
    else {
      await refresh()
      if (data) window.localStorage.setItem('activating_org', (data as Org).id)
    }
    setBusy(false)
  }

  async function joinOrg(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    const { data, error } = await supabase.rpc('api_join_organisation', { p_code: code })
    if (error) setError(cleanErr(error))
    else {
      await refresh()
      if (data) window.localStorage.setItem('activating_org', (data as Org).id)
    }
    setBusy(false)
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2 mb-6">
          <ClipboardList className="h-8 w-8 text-teal-700" />
          <span className="text-xl font-semibold text-slate-900">TimeMark</span>
        </div>
        <Card className="p-6">
          {tab === 'choose' && (
            <div className="space-y-4">
              <h1 className="text-lg font-semibold text-slate-900">Get started</h1>
              <p className="text-sm text-slate-500">Create a new organisation for your team, or join one you were invited to.</p>
              <button
                onClick={() => setTab('create')}
                className="w-full flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-teal-600 hover:bg-teal-50/50 transition-colors"
              >
                <Building2 className="h-5 w-5 text-teal-700 mt-0.5" />
                <span>
                  <span className="block text-sm font-medium text-slate-900">Create an organisation</span>
                  <span className="block text-xs text-slate-500 mt-0.5">Set up your company, school or institution and invite staff.</span>
                </span>
              </button>
              <button
                onClick={() => setTab('join')}
                className="w-full flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-teal-600 hover:bg-teal-50/50 transition-colors"
              >
                <Users className="h-5 w-5 text-teal-700 mt-0.5" />
                <span>
                  <span className="block text-sm font-medium text-slate-900">Join with an invite code</span>
                  <span className="block text-xs text-slate-500 mt-0.5">Enter the 8-character code shared by your employer.</span>
                </span>
              </button>
            </div>
          )}

          {tab === 'create' && (
            <form onSubmit={createOrg} className="space-y-4">
              <h1 className="text-lg font-semibold text-slate-900">Create organisation</h1>
              <div>
                <Label htmlFor="orgName">Organisation name</Label>
                <Input id="orgName" value={orgName} onChange={(e) => setOrgName(e.target.value)} required placeholder="Acme Services Pty Ltd" />
              </div>
              <div>
                <Label htmlFor="tz">Time zone</Label>
                <Input id="tz" value={tz} onChange={(e) => setTz(e.target.value)} required />
              </div>
              <ErrorMsg>{error}</ErrorMsg>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setTab('choose')}>Back</Button>
                <Button type="submit" disabled={busy} className="flex-1">{busy ? 'Creating…' : 'Create'}</Button>
              </div>
            </form>
          )}

          {tab === 'join' && (
            <form onSubmit={joinOrg} className="space-y-4">
              <h1 className="text-lg font-semibold text-slate-900">Join organisation</h1>
              <div>
                <Label htmlFor="code">Invite code</Label>
                <Input id="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required maxLength={8} placeholder="A1B2C3D4" className="font-mono tracking-widest" />
              </div>
              <ErrorMsg>{error}</ErrorMsg>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setTab('choose')}>Back</Button>
                <Button type="submit" disabled={busy} className="flex-1">{busy ? 'Joining…' : 'Join'}</Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>
  )
}

export function cleanErr(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message
    const idx = msg.indexOf(':')
    return idx > 0 ? msg.slice(idx + 1).trim() : msg
  }
  return 'Something went wrong'
}
