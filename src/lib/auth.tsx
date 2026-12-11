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
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError) throw userError

    if (!user) {
      setProfile(null)
      setMemberships([])
      setActiveOrgId(null)
      return
    }

    const [profileResult, membershipResult] = await Promise.all([
      supabase.from('profiles').select('id, email, full_name, is_platform_admin').eq('id', user.id).maybeSingle(),
      supabase
        .from('organisation_memberships')
        .select('id, organisation_id, role, organisations(id, name, timezone, invite_code, status)'),
    ])

    if (profileResult.error) throw profileResult.error
    if (membershipResult.error) throw membershipResult.error

    setProfile(profileResult.data ?? null)
    const nextMemberships = (membershipResult.data ?? []) as unknown as Membership[]
    setMemberships(nextMemberships)

    setActiveOrgId((previous) => {
      if (previous && nextMemberships.some((membership) => membership.organisation_id === previous)) {
        return previous
      }
      return nextMemberships[0]?.organisation_id ?? null
    })
  }, [])

  useEffect(() => {
    let mounted = true

    const initialise = async () => {
      try {
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        if (!mounted) return
        setSession(data.session)
        if (data.session) await refresh()
      } catch (error) {
        console.error('Unable to initialise authentication state:', error)
        if (mounted) {
          setProfile(null)
          setMemberships([])
          setActiveOrgId(null)
        }
      } finally {
        if (mounted) setLoading(false)
      }
    }

    void initialise()

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)

      if (!nextSession) {
        setProfile(null)
        setMemberships([])
        setActiveOrgId(null)
        setLoading(false)
        return
      }

      // Defer Supabase data requests until after the auth callback releases its lock.
      void Promise.resolve().then(async () => {
        try {
          await refresh()
        } catch (error) {
          console.error('Unable to refresh account memberships:', error)
          setProfile(null)
          setMemberships([])
          setActiveOrgId(null)
        } finally {
          if (mounted) setLoading(false)
        }
      })
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [refresh])

  const activeMembership = memberships.find((membership) => membership.organisation_id === activeOrgId)
  const activeOrgValue = activeMembership?.organisations
  const activeOrg = (Array.isArray(activeOrgValue) ? activeOrgValue[0] : activeOrgValue) ?? null
  const activeRole = activeMembership?.role ?? null

  const value: AuthState = {
    session,
    user: session?.user ?? null,
    profile,
    memberships,
    activeOrg,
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
