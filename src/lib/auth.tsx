import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import type { Session, User } from '@supabase/supabase-js'

export type Role = 'owner' | 'hr' | 'manager' | 'supervisor' | 'employee' | 'auditor'

export interface Org {
  id: string
  name: string
  timezone: string
  invite_code: string
  status: string
}

export interface Profile {
  id: string
  email: string
  full_name: string
  is_platform_admin: boolean
}

export interface Membership {
  id: string
  organisation_id: string
  role: Role
  organisations: Org | Org[]
}

export interface AuthState {
  session: Session | null
  user: User | null
  profile: Profile | null
  memberships: Membership[]
  activeOrg: Org | null
  activeRole: Role | null
  loading: boolean
  setActiveOrg: (orgId: string) => void
  refresh: () => Promise<void>
  isManager: boolean
}

const AuthCtx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setProfile(null)
      setMemberships([])
      setActiveOrgId(null)
      return
    }
    const [{ data: prof }, { data: mems }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('organisation_memberships').select('id, organisation_id, role, organisations:id(name, timezone, invite_code, status)'),
    ])
    setProfile(prof ?? null)
    setMemberships((mems as Membership[]) ?? [])
    if (mems && mems.length > 0) {
      setActiveOrgId((prev) => {
        if (prev && mems.some((m) => m.organisation_id === prev)) return prev
        return mems[0].organisation_id
      })
    } else {
      setActiveOrgId(null)
    }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (data.session) refresh()
      else setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, sess) => {
      setSession(sess)
      if (sess) {
        (async () => { await refresh() })()
      } else {
        setProfile(null)
        setMemberships([])
        setActiveOrgId(null)
      }
      setLoading(false)
    })
    return () => subscription.unsubscribe()
  }, [refresh])

  const activeOrg = memberships.find((m) => m.organisation_id === activeOrgId)?.organisations as Org | undefined ?? null
  const activeRole = memberships.find((m) => m.organisation_id === activeOrgId)?.role ?? null

  const value: AuthState = {
    session,
    user: session?.user ?? null,
    profile,
    memberships,
    activeOrg: activeOrg ?? null,
    activeRole,
    loading,
    setActiveOrg: setActiveOrgId,
    refresh,
    isManager: activeRole === 'owner' || activeRole === 'hr' || activeRole === 'manager' || activeRole === 'supervisor',
  }

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
