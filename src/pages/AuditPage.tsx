import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, EmptyState, Spinner, Badge } from '@/components/ui'
import { fmtDateTime } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'

interface AuditRow {
  id: string
  action: string
  entity: string
  entity_id: string | null
  metadata: Record<string, unknown>
  created_at: string
  profiles: { full_name: string; email: string }[] | null
}

export default function AuditPage() {
  const { activeOrg } = useAuth()
  const [rows, setRows] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!activeOrg) return
    setLoading(true)
    try {
      const { data, error: qErr } = await supabase
        .from('audit_logs')
        .select('id, action, entity, entity_id, metadata, created_at, profiles(full_name, email)')
        .eq('organisation_id', activeOrg.id)
        .order('created_at', { ascending: false })
        .limit(100)
      if (qErr) throw qErr
      setRows((data as unknown as AuditRow[]) ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg])

  useEffect(() => { load() }, [load])

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Audit log</h1>
        <p className="text-sm text-slate-500 mt-0.5">Append-only record of important actions. Entries cannot be edited or removed.</p>
      </div>

      {error && <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm px-3 py-2">{error}</div>}

      <Card>
        <CardHeader title="Recent activity" subtitle="Latest 100 entries" />
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState title="No audit entries yet" hint="Administrative actions are recorded here." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((r) => (
              <li key={r.id} className="px-5 py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm text-slate-900">
                    <span className="font-medium">{r.action}</span>
                    <span className="text-slate-500"> on {r.entity.replace('_', ' ')}</span>
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {r.profiles?.[0] ? `${r.profiles[0].full_name || r.profiles[0].email}` : 'System'} · {fmtDateTime(r.created_at)}
                  </p>
                </div>
                <Badge>{r.entity.replace('_', ' ')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
