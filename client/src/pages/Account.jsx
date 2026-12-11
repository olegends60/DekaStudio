import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Confirm, Console, Empty, Field, Modal, PageHeader, Tabs, ago, useToast } from '../ui.jsx';

const Perm = ({ ok, label }) => <Badge tone={ok === true ? 'green' : ok === false ? 'red' : 'gray'}>{label}: {ok === true ? 'sí' : ok === false ? 'no' : '?'}</Badge>;

const STEPS_USER = [
  'Abre Creator Hub › Open Cloud › API Keys y pulsa "Create API Key".',
  'Ponle un nombre (p. ej. "DEKA STUDIO").',
  'En "Access Permissions" añade el sistema "Assets" y activa "Read" y "Write".',
  'Añade también "asset-permissions: write" en la misma key. Sin esto las canciones se suben pero nunca podrán enviarse a un mapa.',
  'Pulsa "Save & Generate Key" y copia la key — Roblox no la vuelve a mostrar.',
  'Pégala abajo con tu User ID y pulsa Guardar.',
];
const STEPS_GROUP = [
  'Abre la configuración de tu grupo en Roblox.',
  'Ve a Creator Dashboard → Credentials (con el grupo seleccionado).',
  'Crea una API key con Assets Read/Write (y asset-permissions: write) para el grupo.',
  'Copia tu User ID y el Group ID, y pega todo abajo.',
];
const STEPS_MAP = [
  'Creator Dashboard › Creations. Pasa el ratón por tu juego, menú "…" → Copy Universe ID.',
  'Creator Dashboard › Credentials › API Keys › Create API Key. Nómbrala DEKA_MUSIC_PUSH.',
  'Access Permissions › Add API System › Data Store. Elige tu juego y añade Read Entry, Create Entry y Update Entry.',
  'Si permite restringir a DataStores concretos, escribe DekaMusic_v1_Global.',
  'Add API System otra vez › Messaging Service › mismo juego › Publish. Sin esto las canciones llegan pero solo aparecen tras reiniciar el servidor.',
  'Deja "Restrict IP addresses" desactivado.',
  'Save & Generate key y pégala abajo con tu Universe ID. Las keys sin uso caducan a los 60 días.',
];

function Steps({ title, steps, link }) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-850 p-4">
      <p className="mb-3 text-sm font-semibold">{title}</p>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-300">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
      {link && <a href="https://create.roblox.com/dashboard/credentials" target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm text-accent hover:underline">Crear API key en Roblox Creator Hub →</a>}
    </div>
  );
}

function AccountForm({ type, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ userId: '', groupId: '', apiKey: '' });
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const a = await api.post('/roblox/accounts', { type, ...f });
      toast(`Vinculado correctamente a ${a.type === 'group' ? a.groupName || a.groupId : a.username || a.userId}.`);
      setF({ userId: '', groupId: '', apiKey: '' });
      onSaved();
    } catch (err) { toast(err.message, 'red'); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label={type === 'group' ? 'Tu Roblox User ID (creador)' : 'Roblox User ID'} hint="Ejemplo: 9217554647">
        <input className="input font-mono" inputMode="numeric" value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value.replace(/\D/g, '') })} placeholder="9217554647" required />
      </Field>
      {type === 'group' && (
        <Field label="Group ID" hint="Está en la URL o en la configuración de tu grupo.">
          <input className="input font-mono" inputMode="numeric" value={f.groupId} onChange={(e) => setF({ ...f, groupId: e.target.value.replace(/\D/g, '') })} required />
        </Field>
      )}
      <Field label="API key" hint="Se cifra (AES-256-GCM) y se guarda solo en tu equipo. Nunca se devuelve al navegador.">
        <input className="input font-mono" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} placeholder="API key" required />
      </Field>
      <label className="flex items-center gap-2 text-sm text-ink-300"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> He seguido los pasos de arriba</label>
      <Button type="submit" loading={busy} disabled={!read}>Guardar</Button>
    </form>
  );
}

function MapForm({ onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ universeId: '', apiKey: '' });
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const m = await api.post('/maps', f);
      toast(`Vinculado ${m.name || m.universeId}.`);
      setF({ universeId: '', apiKey: '' });
      onSaved();
    } catch (err) { toast(err.message, 'red'); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Universe ID" hint="No el Place ID. Cópialo del menú … de tu juego en Creations.">
        <input className="input font-mono" inputMode="numeric" placeholder="p. ej. 1234567890" value={f.universeId} onChange={(e) => setF({ ...f, universeId: e.target.value.replace(/\D/g, '') })} required />
      </Field>
      <Field label="API key de Open Cloud" hint="Es una key distinta de la de subidas: necesita permisos de Data Store y Messaging Service.">
        <input className="input font-mono" type="password" autoComplete="off" placeholder="Pega tu API key" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} required />
      </Field>
      <Button type="submit" loading={busy}>Vincular mapa</Button>
      <p className="text-xs text-ink-500">Para probar en Studio activa Game Settings › Security › Enable Studio Access to API Services.</p>
    </form>
  );
}

export default function Account() {
  const toast = useToast();
  const [tab, setTab] = useState('user');
  const [o, setO] = useState(null);
  const [unlink, setUnlink] = useState(null);
  const [rekey, setRekey] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const load = () => api.get('/overview').then(setO);
  useEffect(() => { load(); }, []);

  const run = async (id, p, msg) => { setBusyId(id); try { await p; if (msg) toast(msg); await load(); } catch (e) { toast(e.message, 'red'); } finally { setBusyId(null); } };

  return (
    <div className="space-y-6">
      <PageHeader title="Cuentas y plan" subtitle="Vincula tu cuenta de creador y los mapas a los que enviar canciones." />

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-ink-700 bg-ink-900 p-4">
          <p className="label">Plan</p>
          <p className="text-lg font-semibold text-accent">Ilimitado</p>
          <p className="text-xs text-ink-500">Todas las funciones activas, para siempre.</p>
        </div>
        <div className="rounded-xl border border-ink-700 bg-ink-900 p-4">
          <p className="label">Conversiones totales</p>
          <p className="text-lg font-semibold">{o?.totalConversions ?? '—'}</p>
          <p className="text-xs text-ink-500">Este mes: {o?.thisMonth ?? '—'}</p>
        </div>
        <div className="rounded-xl border border-ink-700 bg-ink-900 p-4">
          <p className="label">Cuentas de Roblox</p>
          <p className="text-lg font-semibold">{o?.accounts.length ?? '—'} <span className="text-sm text-ink-500">· {o?.maps.length ?? 0} mapa(s)</span></p>
          <p className="text-xs text-ink-500">{o?.accounts.find((a) => a.isDefault) ? `Predeterminada: ${o.accounts.find((a) => a.isDefault).username || o.accounts.find((a) => a.isDefault).groupName}` : 'Sin vincular'}</p>
        </div>
      </div>

      <Console title="deka — roblox account" right={<Tabs value={tab} onChange={setTab} items={[['user', 'Personal'], ['group', 'Grupo'], ['map', 'Mapa']]} />}>
        {tab !== 'map' ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <Steps title={tab === 'group' ? 'Tutorial cuenta de grupo' : 'Cómo obtener tu API key'} steps={tab === 'group' ? STEPS_GROUP : STEPS_USER} link />
              <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-300">
                <p className="font-semibold text-warn">Enviar a mapa necesita un permiso extra</p>
                El audio subido por Open Cloud es privado de la cuenta que lo subió. La key debe poder dar acceso a un mapa a ese audio (asset-permissions: write), o la canción llega al mapa y suena en silencio.
              </div>
            </div>
            <div><AccountForm key={tab} type={tab} onSaved={load} /></div>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <Steps title="Cómo vincular tu mapa" steps={STEPS_MAP} />
            <div>
              <p className="mb-1 text-sm font-semibold">Envía canciones directo a tu mapa</p>
              <p className="mb-4 text-sm text-ink-300">Vincula un mapa y el conversor podrá añadir canciones a su biblioteca de música en el DataStore.</p>
              <MapForm onSaved={load} />
            </div>
          </div>
        )}
      </Console>

      <Console title="deka — linked accounts">
        {!o?.accounts.length ? <Empty title="No hay cuentas vinculadas" hint="Añade una arriba." /> : (
          <ul className="divide-y divide-ink-700">
            {o.accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {a.type === 'group' ? `Grupo: ${a.groupName || a.groupId}` : a.username || `Usuario ${a.userId}`}
                    {a.isDefault && <Badge tone="green" className="ml-2">Predeterminada para subidas</Badge>}
                  </p>
                  {a.keyInvalid && <p className="my-1 rounded-md border border-danger/40 bg-danger/10 px-2 py-1 text-xs text-danger">Roblox ya no acepta esta API key (la borraron, regeneraron o caducó). Crea una nueva en create.roblox.com → API Keys y pulsa «Cambiar key». Las subidas fallidas se reintentarán solas.</p>}
                  <p className="font-mono text-[11px] text-ink-500">user {a.userId}{a.groupId ? ` · group ${a.groupId}` : ''} · key ••••{a.keyHint} · validada {ago(a.lastValidated)}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Perm ok={a.perms?.assetsWrite} label="assets write" />
                    <Perm ok={a.perms?.assetPermissions} label="asset-permissions" />
                    {a.perms?.expiration && <Badge tone="yellow">caduca {new Date(a.perms.expiration).toLocaleDateString()}</Badge>}
                  </div>
                </div>
                {!a.isDefault && <Button variant="ghost" loading={busyId === a.id + 'd'} onClick={() => run(a.id + 'd', api.post(`/roblox/accounts/${a.id}/default`), 'Las subidas usarán ahora esta cuenta.')}>Usar para subidas</Button>}
                <Button variant="ghost" loading={busyId === a.id + 'v'} onClick={() => run(a.id + 'v', api.post(`/roblox/accounts/${a.id}/validate`), 'Key válida.')}>Revalidar</Button>
                <Button variant="ghost" onClick={() => setRekey({ id: a.id, apiKey: '' })}>Cambiar key</Button>
                <Button variant="danger" onClick={() => setUnlink({ kind: 'account', item: a })}>Desvincular</Button>
              </li>
            ))}
          </ul>
        )}
      </Console>

      <Console title="deka — linked maps">
        {!o?.maps.length ? <Empty title="Todavía no hay mapas vinculados." /> : (
          <ul className="divide-y divide-ink-700">
            {o.maps.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{m.name || `Universo ${m.universeId}`} {m.needsAttention && <Badge tone="red" className="ml-2">Requiere atención</Badge>}</p>
                  <p className="font-mono text-[11px] text-ink-500">universe {m.universeId} · {m.creator ? `${m.creator.type} ${m.creator.name}` : 'dueño desconocido'} · key ••••{m.keyHint} · {m.lastPush ? `último envío ${ago(m.lastPush)}` : 'sin envíos'}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Perm ok={m.perms?.read} label="read" /><Perm ok={m.perms?.create} label="create" /><Perm ok={m.perms?.update} label="update" /><Perm ok={m.perms?.publish} label="publish" />
                  </div>
                </div>
                <Button variant="ghost" loading={busyId === m.id} onClick={() => run(m.id, api.post(`/maps/${m.id}/validate`), 'Validado.')}>Validar</Button>
                <Button variant="danger" onClick={() => setUnlink({ kind: 'map', item: m })}>Desvincular</Button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-ink-500">Las keys de Open Cloud sin uso caducan a los 60 días. Usa Validar para comprobar la tuya.</p>
      </Console>

      <Modal open={!!rekey} onClose={() => setRekey(null)} title="Cambiar API key"
        footer={<><Button variant="ghost" onClick={() => setRekey(null)}>Cancelar</Button>
          <Button disabled={!rekey?.apiKey} onClick={() => run(rekey.id, api.patch(`/roblox/accounts/${rekey.id}`, { apiKey: rekey.apiKey }), 'Key actualizada.').then(() => setRekey(null))}>Guardar</Button></>}>
        <Field label="Nueva API key"><input className="input font-mono" type="password" value={rekey?.apiKey || ''} onChange={(e) => setRekey({ ...rekey, apiKey: e.target.value })} /></Field>
      </Modal>

      <Confirm open={!!unlink} onClose={() => setUnlink(null)} danger confirmLabel="Desvincular"
        title={unlink?.kind === 'map' ? '¿Desvincular este mapa?' : '¿Desvincular esta cuenta?'}
        body={unlink?.kind === 'map' ? 'Las canciones ya añadidas se quedan en tu mapa; solo se borra la key guardada.' : 'Se borra la key guardada de tu equipo. Los assets subidos siguen en Roblox.'}
        onConfirm={() => run('x', api.del(unlink.kind === 'map' ? `/maps/${unlink.item.id}` : `/roblox/accounts/${unlink.item.id}`), 'Desvinculado.')} />
    </div>
  );
}
