import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, EmptyState, Spinner, Badge } from '@/components/ui'
import { fmtDateTime } from '@/lib/format'
import { cleanErr } from '@/pages/OnboardingPage'
import { CheckCheck } from 'lucide-react'

interface Notification {
  id: string
  title: string
  body: string
  category: string
  read_at: string | null
  created_at: string
}

export default function NotificationsPage() {
  const { user } = useAuth()
  const [rows, setRows] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const { data, error: qErr } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50)
      if (qErr) throw qErr
      setRows(data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => { load() }, [load])

  async function markAllRead() {
    const { error: err } = await supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', user?.id ?? '')
      .is('read_at', null)
    if (err) setError(cleanErr(err))
    else await load()
  }

  const unread = rows.filter((r) => !r.read_at).length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Notifications</h1>
          <p className="text-sm text-slate-500 mt-0.5">{unread > 0 ? `${unread} unread` : 'All caught up'}</p>
        </div>
        {unread > 0 && (
          <Button variant="secondary" onClick={markAllRead}>
            <CheckCheck className="h-4 w-4" /> Mark all read
          </Button>
        )}
      </div>

      {error && <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm px-3 py-2">{error}</div>}

      <Card>
        <CardHeader title="Inbox" subtitle="Latest 50 notifications" />
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState title="No notifications" hint="System alerts and approvals will appear here." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((n) => (
              <li key={n.id} className={`px-5 py-4 ${!n.read_at ? 'bg-teal-50/50' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{n.title}</p>
                    {n.body && <p className="text-sm text-slate-600 mt-0.5">{n.body}</p>}
                    <p className="text-xs text-slate-400 mt-1">{fmtDateTime(n.created_at)}</p>
                  </div>
                  {!n.read_at && <Badge tone="info">New</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
