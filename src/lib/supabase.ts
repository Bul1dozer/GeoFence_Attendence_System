import { createClient } from '@supabase/supabase-js'

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)

// A local placeholder keeps module evaluation safe. The application entry point
// renders a setup screen instead of mounting the app when real credentials are
// absent, so this client is never used for network requests.
export const supabase = createClient(
  supabaseUrl || 'http://127.0.0.1:54321',
  supabaseAnonKey || 'missing-local-supabase-anon-key',
)
