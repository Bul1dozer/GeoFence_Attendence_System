import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { Card, CardHeader, Button, Badge, EmptyState, Spinner, Modal, Input, Label, ErrorMsg } from '@/components/ui'
import { cleanErr } from '@/pages/OnboardingPage'

interface WorkLocation {
  id: string
  name: string
  latitude: number | null
  longitude: number | null
  geofence_radius_m: number
  require_gps: boolean
  require_qr: boolean
  require_network: boolean
  require_nfc: boolean
}

export default function LocationsPage() {
  const { activeOrg } = useAuth()
  const [rows, setRows] = useState<WorkLocation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<WorkLocation | null>(null)
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: '', latitude: '', longitude: '', geofence_radius_m: '150',
    require_gps: true, require_qr: false, require_network: false, require_nfc: false,
  })

  const load = useCallback(async () => {
    if (!activeOrg) return
    setLoading(true)
    try {
      const { data, error: qErr } = await supabase
        .from('work_locations').select('*').eq('organisation_id', activeOrg.id).order('name')
      if (qErr) throw qErr
      setRows(data ?? [])
    } catch (err) {
      setError(cleanErr(err))
    } finally {
      setLoading(false)
    }
  }, [activeOrg])

  useEffect(() => { load() }, [load])

  function openAdd() {
    setEditing(null)
    setForm({ name: '', latitude: '', longitude: '', geofence_radius_m: '150', require_gps: true, require_qr: false, require_network: false, require_nfc: false })
    setModalError(null)
    setModalOpen(true)
  }

  function openEdit(l: WorkLocation) {
    setEditing(l)
    setForm({
      name: l.name,
      latitude: l.latitude !== null ? String(l.latitude) : '',
      longitude: l.longitude !== null ? String(l.longitude) : '',
      geofence_radius_m: String(l.geofence_radius_m),
      require_gps: l.require_gps, require_qr: l.require_qr,
      require_network: l.require_network, require_nfc: l.require_nfc,
    })
    setModalError(null)
    setModalOpen(true)
  }

  function useMyLocation() {
    if (!('geolocation' in navigator)) {
      setModalError('This device cannot provide a location')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({
          ...f,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        }))
      },
      (err) => setModalError(`Could not get location: ${err.message}`),
      { enableHighAccuracy: true, timeout: 15000 },
    )
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!activeOrg) return
    setBusy(true)
    setModalError(null)
    const payload = {
      organisation_id: activeOrg.id,
      name: form.name.trim(),
      latitude: form.latitude ? parseFloat(form.latitude) : null,
      longitude: form.longitude ? parseFloat(form.longitude) : null,
      geofence_radius_m: parseInt(form.geofence_radius_m, 10) || 150,
      require_gps: form.require_gps,
      require_qr: form.require_qr,
      require_network: form.require_network,
      require_nfc: form.require_nfc,
    }
    const { error: saveErr } = editing
      ? await supabase.from('work_locations').update(payload).eq('id', editing.id)
      : await supabase.from('work_locations').insert(payload)
    if (saveErr) setModalError(cleanErr(saveErr))
    else {
      setModalOpen(false)
      await load()
    }
    setBusy(false)
  }

  if (!activeOrg) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Workplaces &amp; geofences</h1>
          <p className="text-sm text-slate-500 mt-0.5">Define where staff clock in and how attendance is verified.</p>
        </div>
        <Button onClick={openAdd}>Add workplace</Button>
      </div>

      <ErrorMsg>{error}</ErrorMsg>

      {loading ? <Spinner /> : rows.length === 0 ? (
        <Card><EmptyState title="No workplaces yet" hint="Add a workplace with GPS coordinates so staff can clock in there." /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((l) => (
            <Card key={l.id} className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{l.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {l.latitude !== null && l.longitude !== null
                      ? `${l.latitude.toFixed(5)}, ${l.longitude.toFixed(5)} · ${l.geofence_radius_m} m radius`
                      : 'No GPS coordinates set'}
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => openEdit(l)}>Edit</Button>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-3">
                {l.require_gps && <Badge tone="success">GPS geofence</Badge>}
                {l.require_qr && <Badge tone="info">QR code</Badge>}
                {l.require_network && <Badge tone="warning">Office network</Badge>}
                {l.require_nfc && <Badge>NFC tag</Badge>}
                {!l.require_gps && !l.require_qr && !l.require_network && !l.require_nfc && (
                  <Badge tone="danger">No verification</Badge>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit workplace' : 'Add workplace'}>
        <form onSubmit={save} className="space-y-4">
          <div>
            <Label htmlFor="nm">Workplace name</Label>
            <Input id="nm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="Head office" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="lat">Latitude</Label>
              <Input id="lat" type="number" step="any" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} required={form.require_gps} placeholder="-22.5594" />
            </div>
            <div>
              <Label htmlFor="lng">Longitude</Label>
              <Input id="lng" type="number" step="any" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} required={form.require_gps} placeholder="17.0832" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <Button type="button" variant="secondary" size="sm" onClick={useMyLocation}>Use my current location</Button>
            <div className="w-32">
              <Label htmlFor="rad">Radius (m)</Label>
              <Input id="rad" type="number" min="10" max="5000" value={form.geofence_radius_m} onChange={(e) => setForm({ ...form, geofence_radius_m: e.target.value })} />
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-slate-600 mb-1">Required verification at this workplace</legend>
            {([
              ['require_gps', 'GPS geofence (recommended)'],
              ['require_qr', 'QR code at attendance station'],
              ['require_network', 'Office Wi-Fi network'],
              ['require_nfc', 'NFC tag'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                {label}
              </label>
            ))}
            <p className="text-xs text-slate-400">
              GPS is the only verification method connected in this web build. If QR, network or NFC is enabled, the server will reject clock-in until that integration is deployed. Do not enable unavailable methods for a live workplace.
            </p>
          </fieldset>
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
