import { useEffect, useRef, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { api, uploadWithProgress } from '../api.js';
import { Badge, Button, Confirm, Console, Empty, Field, Modal, PageHeader, Spinner, Tabs, ago, cx, fmtBytes, fmtDate, usePoll, useToast } from '../ui.jsx';

const RUN = { running: ['En curso', 'blue'], complete: ['Completo', 'green'], incomplete: ['Incompleto', 'yellow'], failed: ['Fallido', 'red'] };
const REASON = {
  COUNT_MISMATCH: 'Algunas claves no llegaron.',
  KEY_ERRORS: 'Algunas claves no se pudieron leer de Roblox. Están marcadas en la descarga.',
  SHRANK: 'Mucho más pequeño que el snapshot anterior. Si no borraste datos a propósito, conserva el anterior.',
  TOO_MANY_STORES: 'El juego tiene más DataStores de los que cubre un snapshot; se incluyeron los primeros 20.',
  KEY_REFUSED: 'Roblox rechazó la API key a mitad del proceso. Cámbiala en Ajustes.',
  DISCONNECTED: 'El juego se desconectó antes de terminar.',
};
const RESTORE = { ready: ['En cola', 'gray'], running: ['En curso', 'blue'], done: ['Hecho', 'green'], cancelled: ['Cancelado', 'gray'], failed: ['Detenido', 'red'] };
const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const KEY_STEPS = [
  'Abre Credentials → API Keys → Create API Key en Creator Hub.',
  'En Access Permissions añade la API de DataStores y elige tu experiencia.',
  'Marca read, list (y create + update para poder restaurar). Añade también la API de ordered data stores si tu juego tiene leaderboards.',
  'Deja Accepted IP Addresses en 0.0.0.0/0 y sin caducidad (o una larga).',
  'Guarda, copia la key y pégala aquí con tu Universe ID.',
];

export default function Backup() {
  return (
    <Routes>
      <Route index element={<GamesList />} />
      <Route path=":id" element={<GameDetail />} />
    </Routes>
  );
}

function ConnectForm({ onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ universeId: '', apiKey: '', name: '' });
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const g = await api.post('/backup/games', f);
      toast(g.replaced ? 'Este juego ya estaba conectado; se reemplazó su key.' : 'Juego conectado.');
      setF({ universeId: '', apiKey: '', name: '' });
      onDone(g);
    } catch (err) { toast(err.message, 'red'); } finally { setBusy(false); }
  }
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Universe ID"><input className="input font-mono" required value={f.universeId} onChange={(e) => setF({ ...f, universeId: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="API key" hint="Se comprueba con Roblox y se guarda cifrada; nunca se vuelve a mostrar."><input className="input font-mono" type="password" required value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} /></Field>
        <Field label="Nombre del juego (opcional)" hint="Solo lo ves tú. Útil si Roblox oculta el nombre de un mapa privado."><input className="input" placeholder="p. ej. Mapa principal" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Button type="submit" loading={busy}>Comprobar key y conectar</Button>
      </form>
      <div className="rounded-lg border border-ink-700 bg-ink-850 p-4">
        <p className="mb-2 text-sm font-semibold">Crea una key en Creator Hub</p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-300">{KEY_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
        <a href="https://create.roblox.com/dashboard/credentials" target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm text-accent hover:underline">Abrir Creator Hub →</a>
      </div>
    </div>
  );
}

function GamesList() {
  const toast = useToast();
  const navigate = useNavigate();
  const [d, setD] = useState(null);
  const [restoreFrom, setRestoreFrom] = useState(null);
  const [delUp, setDelUp] = useState(null);
  const [upPct, setUpPct] = useState(null);
  const fileRef = useRef(null);
  const load = () => api.get('/backup').then(setD).catch(() => {});
  usePoll(load, 4000);

  async function uploadFile(f) {
    if (!f) return;
    if (f.size > 100 * 1024 * 1024) return toast('El archivo pesa más de 100 MB.', 'red');
    const form = new FormData();
    form.append('file', f);
    setUpPct(0);
    try {
      const u = await uploadWithProgress('/backup/uploads', form, setUpPct);
      toast(`Archivo importado: ${u.records} claves. Usa Restaurar para meterlo en un juego.`);
      load();
    } catch (e) { toast(e.message, 'red'); } finally { setUpPct(null); }
  }

  if (!d) return <p className="flex items-center gap-2 text-sm text-ink-300"><Spinner /> Cargando…</p>;
  const ok = d.games.filter((g) => g.lastSnapshot && !g.keyProblem).length;
  const attention = d.games.flatMap((g) => [
    g.keyProblem && `${g.name || g.universeId}: Roblox rechazó la API key, los backups están pausados.`,
    !g.lastSnapshot && !g.running && `${g.name || g.universeId}: aún no hay snapshot utilizable. Haz uno para tener algo que restaurar.`,
    g.perms && g.perms.create === false && `${g.name || g.universeId}: la key no puede escribir, restaurar en este juego no funcionará.`,
  ].filter(Boolean).map((t) => [g.id, t]));
  const activeRestores = d.restores.filter((r) => ['ready', 'running'].includes(r.status));

  return (
    <div className="space-y-6">
      <PageHeader title="Backup de DataStores" subtitle="Guarda una copia de los datos de tu juego fuera de Roblox, para recuperarlos o moverlos a otro juego si algo sale mal."
        right={<div className="text-right text-xs"><p className="text-ink-500">Almacenamiento usado</p><p className="font-mono text-lg">{fmtBytes(d.storage.used)}</p><p className="text-ink-500">sin límite (disco local)</p></div>} />

      {d.games.length > 0 && (
        <div className="rounded-xl border border-ink-700 bg-ink-900 p-4">
          <p className="font-semibold">{ok === d.games.length ? (d.games.length === 1 ? 'Tu juego tiene backup' : `Los ${d.games.length} juegos tienen backup`) : `${ok} de ${d.games.length} juegos con backup`}</p>
          {attention.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {attention.map(([id, t]) => <li key={t} className="flex items-center gap-2 text-warn">⚠ {t} <Link to={id} className="text-accent hover:underline">Abrir</Link></li>)}
            </ul>
          )}
        </div>
      )}

      <Console title="deka — connected games" right={<Button variant="ghost" onClick={load}>Actualizar</Button>}>
        {!d.games.length ? <p className="mb-4 text-sm text-ink-500">Todavía no hay juegos conectados.</p> : (
          <ul className="mb-6 divide-y divide-ink-700">
            {d.games.map((g) => (
              <li key={g.id}>
                <Link to={g.id} className="flex flex-wrap items-center gap-3 py-3 hover:bg-ink-850/40">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{g.name || `Juego ${g.universeId}`} {g.keyProblem ? <Badge tone="red">Key rechazada</Badge> : <Badge tone="green">Conectado</Badge>}</p>
                    <p className="font-mono text-[11px] text-ink-500">
                      universe {g.universeId} · {g.running ? `snapshot en curso · ${g.running.progress.keysDone} claves` : g.lastSnapshot ? `último snapshot ${ago(g.lastSnapshot.startedAt)}` : 'sin snapshot'} ·{' '}
                      {g.schedule?.freq === 'daily' ? `diario ${g.schedule.hour}:00` : g.schedule?.freq === 'weekly' ? `semanal, ${DAYS[g.schedule.day]} ${g.schedule.hour}:00` : 'snapshots automáticos desactivados'}
                      {g.nextScheduled && g.schedule?.freq !== 'off' ? ` · próximo ${fmtDate(g.nextScheduled)}` : ''}
                    </p>
                  </div>
                  <span className="text-ink-500">→</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="label mb-3">{d.games.length ? 'Conectar otro juego' : 'Conecta tu primer juego'}</p>
        <ConnectForm onDone={(g) => navigate(g.id)} />
      </Console>

      <Console title="deka — restore from file">
        <p className="mb-3 text-sm text-ink-300">Sube un backup descargado antes (.zip de esta app) y restáuralo en cualquier juego conectado.</p>
        <div onClick={() => fileRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); uploadFile(e.dataTransfer.files[0]); }}
          className="cursor-pointer rounded-lg border-2 border-dashed border-ink-700 px-4 py-6 text-center text-sm hover:border-ink-500">
          <input ref={fileRef} type="file" accept=".zip,.dekabak,.cenzbak" hidden onChange={(e) => uploadFile(e.target.files[0])} />
          {upPct != null ? <span className="flex items-center justify-center gap-2"><Spinner /> Comprobando e importando… {upPct}%</span> : '.zip de backup, hasta 100 MB. Suéltalo aquí o haz clic.'}
        </div>
        {d.uploads.length > 0 && (
          <ul className="mt-4 divide-y divide-ink-700">
            {d.uploads.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="flex-1 truncate">{u.name} <span className="text-xs text-ink-500">· subido {fmtDate(u.createdAt)} · {u.records} claves · {fmtBytes(u.size)}</span></span>
                <Badge tone={u.verified ? 'green' : 'yellow'}>{u.verified ? 'Verificado' : 'No verificado'}</Badge>
                <Button variant="ghost" onClick={() => setRestoreFrom({ source: { uploadId: u.id }, stores: u.stores, label: u.name })}>Restaurar</Button>
                <Button variant="danger" onClick={() => setDelUp(u)}>Borrar</Button>
              </li>
            ))}
          </ul>
        )}
      </Console>

      {(activeRestores.length > 0 || d.restores.length > 0) && <RestoresList restores={d.restores} games={d.games} onChange={load} />}

      {restoreFrom && <RestoreModal {...restoreFrom} games={d.games} onClose={() => setRestoreFrom(null)} onDone={load} />}
      <Confirm open={!!delUp} onClose={() => setDelUp(null)} danger title="¿Borrar este archivo subido?" confirmLabel="Borrar"
        body="Se elimina de la app. Tu copia del ZIP no se ve afectada." onConfirm={async () => { await api.del(`/backup/uploads/${delUp.id}`); load(); }} />
    </div>
  );
}

function RestoresList({ restores, games, onChange }) {
  const toast = useToast();
  const name = (id) => { const g = games.find((x) => x.id === id); return g?.name || g?.universeId || 'juego'; };
  return (
    <Console title="deka — restores">
      <ul className="divide-y divide-ink-700">
        {restores.slice(0, 15).map((r) => {
          const [l, t] = RESTORE[r.status] || [r.status, 'gray'];
          return (
            <li key={r.id} className="space-y-1 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.source.uploadId ? 'Archivo subido' : 'Snapshot'} → {name(r.targetGameId)}</span>
                <Badge tone={t}>{l}</Badge>
                <Badge tone="gray">{r.mode === 'skip' ? 'dejar existentes' : 'reemplazar'}</Badge>
                {['ready', 'running'].includes(r.status) && <Button variant="subtle" className="ml-auto" onClick={async () => { try { await api.post(`/backup/restores/${r.id}/cancel`); onChange(); } catch (e) { toast(e.message, 'red'); } }}>Cancelar</Button>}
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-700"><div className="h-full bg-accent transition-all" style={{ width: `${r.progress.total ? (r.progress.done / r.progress.total) * 100 : 0}%` }} /></div>
              <p className="font-mono text-[11px] text-ink-500">
                {r.progress.done} de {r.progress.total} entradas · escritas {r.counts.written} · sin cambios {r.counts.skipped} · fallidas {r.counts.failed}
                {r.status === 'failed' && r.failReason === 'key' && ' · Roblox rechazó la key (le falta create/update)'}
                {r.error && ` · ${r.error}`}
              </p>
              {r.failedKeys?.length > 0 && (
                <details className="text-xs text-ink-300"><summary className="cursor-pointer">Claves que no se pudieron escribir</summary>
                  <ul className="mt-1 max-h-40 overflow-auto font-mono scroll-thin">{r.failedKeys.map((k) => <li key={k.store + k.key}>{k.store}/{k.key}: {k.error}</li>)}</ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </Console>
  );
}

function RestoreModal({ source, stores, label, games, onClose, onDone, defaultTarget }) {
  const toast = useToast();
  const targets = games.filter((g) => g.perms?.create !== false && !g.keyProblem);
  const [target, setTarget] = useState(defaultTarget && targets.some((t) => t.id === defaultTarget) ? defaultTarget : targets[0]?.id || '');
  const [sel, setSel] = useState(() => new Set(stores.map((s) => s.name + '|' + (s.scope || ''))));
  const [mode, setMode] = useState('skip');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const chosen = stores.filter((s) => sel.has(s.name + '|' + (s.scope || '')));
  const keys = chosen.reduce((a, s) => a + (s.records || 0), 0);
  const toggle = (k) => setSel((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  async function start() {
    setBusy(true);
    try {
      await api.post('/backup/restores', { source, targetGameId: target, stores: chosen.map((s) => ({ name: s.name, scope: s.scope, type: s.type })), mode });
      toast('En cola. Empieza a escribir en un momento.');
      onDone();
      onClose();
    } catch (e) { toast(e.message, 'red'); } finally { setBusy(false); }
  }

  return (
    <Modal open wide onClose={onClose} title="Restaurar este snapshot"
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={busy} disabled={!target || !chosen.length || (mode === 'overwrite' && !ack)} onClick={start}>Empezar restauración</Button></>}>
      <p className="text-sm text-ink-300">Se escribe <span className="text-white">{label}</span> en el juego que elijas usando la API key de ese juego, comprobando cada entrada.</p>
      {!targets.length ? <p className="text-sm text-danger">Ninguno de tus juegos conectados tiene una key que pueda escribir. Añade los permisos create y update de DataStore a la key de un juego.</p> : (
        <Field label="Restaurar en" hint="Uno de tus juegos conectados cuya key pueda escribir. Puede ser distinto del juego del snapshot.">
          <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>{targets.map((g) => <option key={g.id} value={g.id}>{g.name || g.universeId}</option>)}</select>
        </Field>
      )}
      <div>
        <div className="mb-2 flex items-center gap-3"><span className="label !mb-0">DataStores a restaurar</span>
          <button className="text-xs text-accent" onClick={() => setSel(new Set(stores.map((s) => s.name + '|' + (s.scope || ''))))}>Todos</button>
          <button className="text-xs text-ink-300" onClick={() => setSel(new Set())}>Ninguno</button></div>
        <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-ink-700 p-2 scroll-thin">
          {stores.map((s) => { const k = s.name + '|' + (s.scope || ''); return (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={sel.has(k)} onChange={() => toggle(k)} />
              <span className="flex-1 truncate">{s.name}{s.type === 'ordered' ? ` (ordenado, ${s.scope})` : ''}</span>
              <span className="font-mono text-xs text-ink-500">{s.records} claves</span>
            </label>); })}
        </div>
      </div>
      <div className="space-y-2">
        <p className="label">Si una clave ya existe en el juego destino</p>
        <label className="flex items-start gap-2 text-sm"><input type="radio" checked={mode === 'skip'} onChange={() => setMode('skip')} className="mt-1" /><span>Dejarla como está (recomendado)<span className="block text-xs text-ink-500">Solo se escriben las claves que faltan. Seguro en un juego en vivo.</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="radio" checked={mode === 'overwrite'} onChange={() => setMode('overwrite')} className="mt-1" /><span>Reemplazarla con el snapshot<span className="block text-xs text-ink-500">Se sustituyen las claves existentes. Mejor sin jugadores conectados.</span></span></label>
        {mode === 'overwrite' && <label className="flex items-start gap-2 text-xs text-warn"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />Entiendo que los jugadores conectados pueden sobrescribir los datos restaurados y que los datos existentes se reemplazan.</label>}
      </div>
      <p className="font-mono text-xs text-ink-300">{chosen.length && target ? `${keys} claves de ${chosen.length} DataStore(s) en ${targets.find((t) => t.id === target)?.name || 'el juego'}.` : 'Elige un juego y al menos un DataStore.'}</p>
    </Modal>
  );
}

function GameDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [g, setG] = useState(null);
  const [games, setGames] = useState([]);
  const [tab, setTab] = useState('snapshots');
  const load = async () => {
    try { setG(await api.get(`/backup/games/${id}`)); } catch (e) { if (e.status === 404) navigate('/dashboard/backup'); }
  };
  usePoll(load, 3000, [id]);
  useEffect(() => { api.get('/backup').then((d) => setGames(d.games)); }, [id]);
  if (!g) return <p className="flex items-center gap-2 text-sm text-ink-300"><Spinner /> Cargando…</p>;

  return (
    <div className="space-y-6">
      <Link to="/dashboard/backup" className="text-sm text-ink-300 hover:text-white">← Todos los juegos</Link>
      <PageHeader title={g.name || `Juego ${g.universeId}`} subtitle={`Universe ${g.universeId} · ${g.keyProblem ? 'Key rechazada: no se está haciendo backup.' : 'Backup con tu API key de Open Cloud. No se ejecuta ningún script en tu juego.'}`}
        right={<Button loading={!!g.running} disabled={!!g.running || g.keyProblem}
          onClick={async () => { try { await api.post(`/backup/games/${g.id}/snapshot`); toast('Snapshot iniciado. Lee los DataStores directamente; el progreso aparece abajo.'); load(); } catch (e) { toast(e.message, 'red'); } }}>
          {g.running ? 'Snapshot en curso' : 'Snapshot ahora'}</Button>} />
      <Tabs value={tab} onChange={setTab} items={[['snapshots', 'Snapshots'], ['data', `Datos${g.newStores ? ` (${g.newStores} nuevos)` : ''}`], ['key', 'API key'], ['settings', 'Ajustes']]} />
      {tab === 'snapshots' && <SnapshotsTab g={g} games={games} reload={load} />}
      {tab === 'data' && <DataTab g={g} reload={load} />}
      {tab === 'key' && <KeyTab g={g} reload={load} />}
      {tab === 'settings' && <SettingsTab g={g} reload={load} />}
    </div>
  );
}

function SnapshotsTab({ g, games, reload }) {
  const toast = useToast();
  const [del, setDel] = useState(null);
  const [restore, setRestore] = useState(null);
  const [showOld, setShowOld] = useState(false);
  const snaps = g.snapshots;
  const shown = showOld ? snaps : snaps.slice(0, 5);
  return (
    <Console title="deka — snapshots">
      {!snaps.length ? <Empty title="Todavía no hay snapshots" hint="Usa «Snapshot ahora» para hacer el primero. Empieza al instante." /> : (
        <ul className="divide-y divide-ink-700">
          {shown.map((s) => {
            const [l, t] = RUN[s.status] || [s.status, 'gray'];
            const pct = s.progress.keysExpected ? Math.round((s.progress.keysDone / s.progress.keysExpected) * 100) : 0;
            return (
              <li key={s.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{fmtDate(s.startedAt)}</span>
                  <Badge tone={t}>{l}</Badge>
                  <Badge tone="gray">{s.trigger === 'schedule' ? 'automático' : 'solicitado'}</Badge>
                  {s.status !== 'running' && <span className="font-mono text-xs text-ink-500">{s.records} claves · {fmtBytes(s.size)} · {s.stores.length} DataStores</span>}
                  <div className="ml-auto flex gap-2">
                    {s.file && <a className="rounded-md border border-ink-700 px-3 py-1.5 text-xs hover:border-ink-500" href={`/api/backup/snapshots/${s.id}/download`}>Descargar</a>}
                    {s.file && <Button variant="ghost" className="!py-1.5 text-xs" onClick={() => setRestore(s)}>Restaurar</Button>}
                    <Button variant="danger" className="!py-1.5 text-xs" onClick={() => setDel(s)}>Borrar</Button>
                  </div>
                </div>
                {s.status === 'running' && (
                  <>
                    <div className="h-1.5 overflow-hidden rounded-full bg-ink-700"><div className="h-full bg-info transition-all" style={{ width: `${pct}%` }} /></div>
                    <p className="font-mono text-[11px] text-ink-500">{s.progress.done} de {s.progress.total} DataStores · {s.progress.keysDone} de ~{s.progress.keysExpected} claves</p>
                  </>
                )}
                {s.reasons?.map((r) => <p key={r} className="text-xs text-warn">{REASON[r] || r}</p>)}
                {s.error && <p className="text-xs text-danger">{s.error}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {snaps.length > 5 && <button className="mt-3 text-xs text-accent" onClick={() => setShowOld((v) => !v)}>{showOld ? 'Ocultar' : `${snaps.length - 5} snapshots anteriores`}</button>}
      {g.restores?.length > 0 && <div className="mt-6"><RestoresList restores={g.restores} games={games} onChange={reload} /></div>}
      {restore && <RestoreModal source={{ snapshotId: restore.id }} stores={restore.stores} label={`el snapshot del ${fmtDate(restore.startedAt)}`} games={games} defaultTarget={g.id} onClose={() => setRestore(null)} onDone={reload} />}
      <Confirm open={!!del} onClose={() => setDel(null)} danger title="¿Borrar este snapshot?" confirmLabel="Borrar" body="Sus datos se eliminan al momento. No se puede deshacer."
        onConfirm={async () => { try { await api.del(`/backup/snapshots/${del.id}`); reload(); } catch (e) { toast(e.message, 'red'); } }} />
    </Console>
  );
}

function DataTab({ g, reload }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [listing, setListing] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [ord, setOrd] = useState({ name: '', scope: '' });
  const [check, setCheck] = useState(null);

  const refresh = async () => { setListing(true); try { await api.post(`/backup/games/${g.id}/stores/refresh`); await reload(); } catch (e) { toast(`No se pudieron listar los DataStores: ${e.message}`, 'red'); } finally { setListing(false); } };
  useEffect(() => { if (!g.stores.length) refresh(); }, []); // eslint-disable-line
  const toggle = async (name, excluded) => { try { await api.post(`/backup/games/${g.id}/stores/toggle`, { name, excluded }); reload(); } catch (e) { toast(e.message, 'red'); } };
  const stores = g.stores.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-6">
      <Console title="deka — datastores" right={<Button variant="ghost" loading={listing} onClick={refresh}>Actualizar lista</Button>}>
        <p className="mb-3 text-sm text-ink-300">Se hace backup de todos los DataStores, incluidos los que tu juego cree más tarde. Desactiva los que no necesites. <span className="font-mono text-xs text-ink-500">{g.activeStores} activos · {g.excludedStores.length} excluidos</span></p>
        <input className="input mb-3" placeholder="Buscar DataStores…" value={q} onChange={(e) => setQ(e.target.value)} />
        {listing && !g.stores.length ? <p className="flex items-center gap-2 text-sm text-ink-300"><Spinner /> Listando los DataStores de tu juego…</p>
          : !stores.length ? <p className="text-sm text-ink-500">{g.stores.length ? 'Ningún DataStore coincide.' : 'Tu juego aún no tiene DataStores.'}</p> : (
            <ul className="divide-y divide-ink-700">
              {stores.map((s) => (
                <li key={s.name} className="flex items-center gap-3 py-2 text-sm">
                  <input type="checkbox" aria-label={`Backup de ${s.name}`} checked={!s.excluded} onChange={(e) => (e.target.checked ? toggle(s.name, false) : setConfirm(s.name))} />
                  <span className={cx('flex-1 truncate', s.excluded && 'text-ink-500 line-through')}>{s.name}</span>
                  {s.isNew && <Badge tone="blue">Nuevo</Badge>}
                  <span className="font-mono text-xs text-ink-500">{s.records != null ? `${s.records} registros · ${fmtBytes(s.size)}` : 'sin backup todavía'}</span>
                </li>
              ))}
            </ul>
          )}
        <p className="mt-3 text-xs text-ink-500">Los cambios se aplican desde el próximo snapshot.</p>
      </Console>

      <Console title="deka — ordered datastores">
        <p className="mb-3 text-sm text-ink-300">Roblox no puede detectar los DataStores ordenados (leaderboards) automáticamente. Añade los que use tu juego.</p>
        {g.orderedStores.length ? (
          <ul className="mb-4 divide-y divide-ink-700">
            {g.orderedStores.map((o) => (
              <li key={o.name + o.scope} className="flex items-center gap-3 py-2 text-sm">
                <span className="flex-1">{o.name} <span className="font-mono text-xs text-ink-500">scope {o.scope}</span></span>
                <button className="text-xs text-danger" aria-label={`Quitar ${o.name}`} onClick={async () => { await api.del(`/backup/games/${g.id}/ordered`, { name: o.name, scope: o.scope }); reload(); }}>Quitar</button>
              </li>
            ))}
          </ul>
        ) : <p className="mb-4 text-sm text-ink-500">Ninguno todavía. Añade un leaderboard que use tu juego.</p>}
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
          <Field label="Nombre" hint="Exactamente como en tu script; distingue mayúsculas."><input className="input" maxLength={50} value={ord.name} onChange={(e) => { setOrd({ ...ord, name: e.target.value }); setCheck(null); }} /></Field>
          <Field label="Scope" hint='Vacío si tu script no usa scope ("global").'><input className="input" maxLength={50} value={ord.scope} onChange={(e) => { setOrd({ ...ord, scope: e.target.value }); setCheck(null); }} /></Field>
          <Button variant="ghost" disabled={!ord.name} className="sm:mb-5" onClick={async () => { setCheck({ status: 'waiting' }); setCheck(await api.post(`/backup/games/${g.id}/ordered/check`, ord)); }}>Comprobar datos</Button>
          <Button disabled={!ord.name} className="sm:mb-5" onClick={async () => { try { await api.post(`/backup/games/${g.id}/ordered`, ord); setOrd({ name: '', scope: '' }); setCheck(null); reload(); } catch (e) { toast(e.message, 'red'); } }}>Añadir</Button>
        </div>
        {check && <p className={cx('text-xs', check.status === 'data' ? 'text-accent' : check.status === 'error' ? 'text-danger' : 'text-ink-300')}>
          {{ waiting: 'Comprobando con Roblox…', data: `Datos encontrados (${check.count}${check.count >= 100 ? '+' : ''}).`, empty: 'Sin datos. Puedes añadirlo igualmente, p. ej. un leaderboard diario aún vacío.', error: `El juego no pudo leer este leaderboard: ${check.error}. Revisa nombre y scope.` }[check.status]}
        </p>}
      </Console>

      <Confirm open={!!confirm} onClose={() => setConfirm(null)} title="¿Excluir este DataStore?" confirmLabel="Excluirlo"
        body={`Los snapshots a partir de ahora no incluirán ${confirm}, así que no se podrá restaurar desde ellos. Los snapshots anteriores lo conservan.`}
        onConfirm={() => toggle(confirm, true)} />
    </div>
  );
}

function KeyTab({ g, reload }) {
  const toast = useToast();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const P = ({ v, l }) => <div className="flex justify-between border-b border-ink-700 py-1.5 text-sm"><span className="text-ink-300">{l}</span><Badge tone={v === true ? 'green' : v === false ? 'red' : 'gray'}>{v === true ? 'Sí' : v === false ? 'No' : 'Desconocido'}</Badge></div>;
  return (
    <Console title="deka — api key">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-2 font-mono text-sm">key ••••{g.keyHint}</p>
          <P l="Backups (necesario)" v={g.perms?.list} />
          <P l="Restaurar (create + update)" v={g.perms?.create === null && g.perms?.update === null ? null : !!(g.perms?.create && g.perms?.update)} />
          <P l="Leaderboards (ordered DataStores)" v={g.perms?.ordered} />
          {g.perms?.expiration && <p className="mt-2 text-xs text-warn">La key caduca el {fmtDate(g.perms.expiration)}. Cámbiala antes para que sigan los backups.</p>}
          {g.keyProblem && <p className="mt-2 text-xs text-danger">Roblox dejó de aceptar esta key (borrada, caducada o sin un permiso), así que este juego no tiene backup.</p>}
        </div>
        <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await api.patch(`/backup/games/${g.id}`, { apiKey: key }); setKey(''); toast('Key guardada. Los backups la usan desde ahora.'); reload(); } catch (err) { toast(err.message, 'red'); } finally { setBusy(false); } }}>
          <Field label="Reemplazar API key" hint="Pega la key completa. Se comprueba con Roblox y se guarda cifrada."><input className="input font-mono" type="password" value={key} onChange={(e) => setKey(e.target.value)} required /></Field>
          <Button type="submit" loading={busy}>Comprobar y guardar</Button>
        </form>
      </div>
    </Console>
  );
}

function SettingsTab({ g, reload }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState(g.customName || '');
  const [sch, setSch] = useState(g.schedule || { freq: 'off', day: 0, hour: 3 });
  const [disc, setDisc] = useState(false);
  const save = async (body, msg) => { try { await api.patch(`/backup/games/${g.id}`, body); toast(msg); reload(); } catch (e) { toast(e.message, 'red'); } };
  const totalSize = g.snapshots.reduce((a, s) => a + (s.size || 0), 0);
  return (
    <div className="space-y-6">
      <Console title="deka — game name">
        <div className="flex max-w-lg gap-2">
          <input className="input" placeholder={g.robloxName || 'Nombre de Roblox'} value={name} onChange={(e) => setName(e.target.value)} />
          <Button onClick={() => save({ name }, 'Nombre guardado.')}>Guardar nombre</Button>
        </div>
        <p className="hint">Solo lo ves tú. Vacío = usar el nombre de Roblox.</p>
      </Console>
      <Console title="deka — schedule">
        <p className="mb-3 text-sm text-ink-300">La app hace un snapshot de este juego con este horario, sin que hagas nada (hora local del equipo; la app debe estar en marcha). Los diarios se guardan 7 días y los semanales 30.</p>
        <div className="grid max-w-2xl gap-3 sm:grid-cols-4 sm:items-end">
          <Field label="Frecuencia"><select className="input" value={sch.freq} onChange={(e) => setSch({ ...sch, freq: e.target.value })}><option value="daily">Cada día</option><option value="weekly">Una vez a la semana</option><option value="off">Desactivado</option></select></Field>
          {sch.freq === 'weekly' && <Field label="Día"><select className="input" value={sch.day} onChange={(e) => setSch({ ...sch, day: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>}
          {sch.freq !== 'off' && <Field label="Hora de inicio"><select className="input" value={sch.hour} onChange={(e) => setSch({ ...sch, hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></Field>}
          <Button onClick={() => save({ schedule: sch }, 'Horario guardado.')}>Guardar horario</Button>
        </div>
        <p className="mt-3 text-xs text-ink-500">{g.schedule?.freq === 'off' ? 'Los snapshots automáticos están desactivados para este juego. Puedes seguir haciéndolos con «Snapshot ahora».' : g.nextScheduled ? `Próximo snapshot automático: ${fmtDate(g.nextScheduled)}` : ''}</p>
      </Console>
      <Console title="deka — danger zone">
        <p className="text-sm text-ink-300">Desconectar borra la API key de este juego y {g.snapshots.length ? `todos sus ${g.snapshots.length} snapshot(s) (${fmtBytes(totalSize)})` : 'su configuración'} al momento. Descarga antes los snapshots que quieras conservar.</p>
        <Button variant="danger" className="mt-3" onClick={() => setDisc(true)}>Desconectar este juego</Button>
      </Console>
      <Confirm open={disc} onClose={() => setDisc(false)} danger title="¿Desconectar este juego?" confirmLabel="Desconectar" requireWord="DELETE"
        body="Se borran la key y todos los snapshots de este juego. No se puede deshacer."
        onConfirm={async () => { await api.del(`/backup/games/${g.id}`); navigate('/dashboard/backup'); }} />
    </div>
  );
}
