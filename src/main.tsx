import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { isSupabaseConfigured } from '@/lib/supabase'
import './index.css'

function ConfigurationRequired() {
  return (
    <main className="min-h-screen bg-slate-50 px-6 py-16 flex items-center justify-center">
      <section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-widest text-teal-700">TimeMark setup</p>
        <h1 className="mt-3 text-2xl font-semibold text-slate-900">Connect your Supabase project</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          The web application is ready to start, but its database connection has not been configured.
          Add your Supabase project URL and public anon key to a local environment file.
        </p>
        <pre className="mt-5 overflow-x-auto rounded-lg bg-slate-950 p-4 text-sm text-slate-100">cp .env.example .env.local</pre>
        <p className="mt-4 text-sm text-slate-600">
          Then edit <code className="rounded bg-slate-100 px-1.5 py-0.5">.env.local</code> and set
          <code className="mx-1 rounded bg-slate-100 px-1.5 py-0.5">VITE_SUPABASE_URL</code> and
          <code className="mx-1 rounded bg-slate-100 px-1.5 py-0.5">VITE_SUPABASE_ANON_KEY</code>
          using the values from your Supabase project settings. Restart the development server afterwards.
        </p>
        <p className="mt-4 text-xs text-slate-500">
          Never put a Supabase service-role key in a Vite environment variable or commit credentials to Git.
        </p>
      </section>
    </main>
  )
}

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element #root was not found')

createRoot(rootElement).render(
  <StrictMode>
    {isSupabaseConfigured ? <App /> : <ConfigurationRequired />}
  </StrictMode>,
)
