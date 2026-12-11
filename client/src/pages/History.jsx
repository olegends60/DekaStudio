import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, Button, Confirm, Console, Empty, Field, Modal, ModBadge, PageHeader, Pagination, StatusBadge, copy, cx, fmtDate, fmtDur, usePoll, useToast } from '../ui.jsx';

const LIVE = { queued: 'En cola', downloading: 'Descargando', processing: 'Procesando', uploading_roblox: 'Subiendo a Roblox' };

function stages(job) {
  const conv = ['FAILED'].includes(job.status) ? 'failed' : ['QUEUED', 'DOWNLOADING', 'PROCESSING'].includes(job.status) ? 'active' : 'done';
  const up = !job.accountId && !job.parts.some((p) => p.assetId) ? 'todo'
    : job.status === 'UPLOADING' ? 'active' : job.status === 'UPLOAD_FAILED' ? 'failed' : job.parts.some((p) => p.assetId) ? 'done' : 'todo';
  const mods = job.parts.filter((p) => p.assetId).map((p) => p.moderation);
  const mod = !mods.length ? 'todo' : mods.includes('REJECTED') ? 'failed' : mods.every((m) => m === 'ACCEPTED') ? 'done' : 'active';
  const game = job.pushedMaps?.length ? 'done' : job.autoPushState === 'failed' ? 'failed' : job.autoPushMapId ? (mod === 'done' ? 'active' : 'todo') : 'todo';
  return [['Convertir', conv], ['Subir', up], ['Revisión', mod], ['En juego', game]];
}

export function JobPipeline({ job, compact }) {
  const color = { done: 'bg-accent', active: 'bg-info animate-pulse', failed: 'bg-danger', todo: 'bg-ink-700' };
  const label = { done: 'hecho', active: 'en curso', failed: 'falló', todo: 'sin empezar' };
  return (
    <div className="flex items-center gap-1" aria-label="Progreso">
      {stages(job).map(([n, s]) => (
        <div key={n} title={`${n}: ${label[s]}`} className="flex items-center gap-1">
          <span className={cx('h-1.5 rounded-full', compact ? 'w-5' : 'w-8', color[s])} />
          {!compact && <span className="mr-1 text-[10px] text-ink-500">{n}</span>}
        </div>
      ))}
    </div>
  );
}

function SendToMap({ job, maps, onClose, onDone }) {
  const toast = useToast();
  const [mapId, setMapId] = useState(maps[0]?.id || '');
  const [album, setAlbum] = useState('Custom');
  const [name, setName] = useState(job?.title || '');
  const [allowPending, setAllowPending] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(job?.title || ''); setAllowPending(false); }, [job]);
  if (!job) return null;
  const pending = job.parts.some((p) => p.moderation === 'PENDING');
  const parts = job.parts.filter((p) => p.assetId);

  async function send() {
    setBusy(true);
    try {
      const r = await api.post(`/jobs/${job.id}/push`, { mapId, album, name, allowPending });
      const map = maps.find((m) => m.id === mapId);
      if (r.duplicate) toast('Esa canción ya estaba en la biblioteca del mapa. Se refrescó su permiso de audio.', 'yellow');
      else toast(`Añadida a ${map?.name || 'el mapa'}. Los jugadores la verán en la pestaña Library.`);
      if (!r.synced) toast('Añadida, pero no se notificó a los servidores activos. Aparecerá tras el próximo reinicio.', 'yellow');
      if (r.truncated) toast('Solo se añadieron las primeras 20 partes.', 'yellow');
      onDone();
      onClose();
    } catch (e) { toast(e.message, 'red'); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title="Enviar a tu mapa de Roblox"
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={busy} disabled={!mapId || (pending && !allowPending)} onClick={send}>Enviar al mapa</Button></>}>
      <p className="text-sm text-ink-300">Añade esta canción a la biblioteca de música del mapa (DataStore). No hace falta Studio.</p>
      {!maps.length ? (
        <Empty title="Vincula un mapa de Roblox para enviar canciones" action={<Link className="text-accent" to="/dashboard/account">Vincular un mapa →</Link>} />
      ) : (<>
        <Field label="Mapa"><select className="input" value={mapId} onChange={(e) => setMapId(e.target.value)}>{maps.map((m) => <option key={m.id} value={m.id}>{m.name || m.universeId}</option>)}</select></Field>
        <Field label="Nombre" hint="Es lo que ven los jugadores. Déjalo igual para mantener el título original."><input className="input" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Playlist / álbum" hint="Letras, números, espacios y - _ ' & . solamente."><input className="input" value={album} onChange={(e) => setAlbum(e.target.value)} /></Field>
        <div className="rounded-md border border-ink-700 bg-ink-850 p-3 text-xs">
          <p className="label">Qué se añade</p>
          <div className="grid grid-cols-2 gap-1 font-mono">
            <span className="text-ink-500">Partes</span><span>{Math.min(parts.length, 20)}</span>
            <span className="text-ink-500">Velocidad</span><span>{(1 / job.speed).toFixed(3)}</span>
            <span className="text-ink-500">Acceso al audio</span><span>Concedido al mapa automáticamente</span>
          </div>
        </div>
        {pending && (
          <label className="flex items-center gap-2 text-sm text-warn">
            <input type="checkbox" checked={allowPending} onChange={(e) => setAllowPending(e.target.checked)} /> Añadirla igualmente, antes de que termine la moderación
          </label>
        )}
      </>)}
    </Modal>
  );
}

function JobDetails({ job, onChanged, maps, onSend }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState([]);
  const [accId, setAccId] = useState(job.accountId || '');
  const [needRoblox, setNeedRoblox] = useState(false);
  useEffect(() => { api.get('/roblox/accounts').then((a) => { setAccounts(a); if (!accId) setAccId(a.find((x) => x.isDefault)?.id || ''); }); }, []); // eslint-disable-line

  const upload = async () => {
    if (!accounts.length) return setNeedRoblox(true);
    try { await api.post(`/jobs/${job.id}/upload`, { accountId: accId }); toast('Subiendo a Roblox…'); onChanged(); } catch (e) { toast(e.message, 'red'); }
  };
  const copyLua = async () => { copy(await (await fetch(`/api/jobs/${job.id}/lua`)).text()); toast('¡Copiado!'); };
  const uploaded = job.parts.some((p) => p.assetId);

  return (
    <div className="grid gap-4 bg-ink-850/50 p-4 md:grid-cols-2">
      <div>
        <p className="label">Assets</p>
        <ul className="space-y-2">
          {job.parts.map((p) => (
            <li key={p.n} className="flex flex-wrap items-center gap-2 rounded-md border border-ink-700 bg-ink-900 px-3 py-2 text-sm">
              <span className="font-mono text-xs text-ink-500">Parte {p.n}</span>
              <span className="font-mono text-xs text-ink-500">{fmtDur(p.duration)}</span>
              {p.assetId ? (
                <>
                  <a className="font-mono text-info hover:underline" href={`https://create.roblox.com/store/asset/${p.assetId}`} target="_blank" rel="noreferrer">{p.assetId}</a>
                  <button className="text-xs text-ink-500 hover:text-white" onClick={() => { copy(p.assetId); toast('¡Copiado!'); }}>copiar</button>
                </>
              ) : p.error ? <span className="text-xs text-danger">{p.error === 'moderated' ? 'Tu cuenta de Roblox está moderada.' : p.error}</span> : null}
              <span className="ml-auto"><ModBadge s={p.moderation} /></span>
              {p.hasFile && <a className="text-xs text-accent hover:underline" href={`/api/jobs/${job.id}/parts/${p.n}/download`}>OGG</a>}
            </li>
          ))}
          {!job.parts.length && <li className="text-sm text-ink-500">{job.status === 'FAILED' ? job.error : 'Aún procesando…'}</li>}
        </ul>
      </div>
      <div className="space-y-3 text-sm">
        <p className="label">Detalles</p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs">
          <span className="text-ink-500">Velocidad</span><span>{job.speed}x <span className="text-ink-500">· Duración máxima: {job.maxPartSeconds || 400}s</span></span>
          <span className="text-ink-500" title="El PlaybackSpeed que debes poner en Roblox para oírlo a velocidad normal.">Velocidad normal (in-game)</span><span className="text-accent">{(1 / job.speed).toFixed(2)}</span>
          <span className="text-ink-500">Volumen</span><span>{job.amplifyDb} dB</span>
          <span className="text-ink-500">Fuente</span><span className="truncate">{job.sourceUrl ? <a href={job.sourceUrl} target="_blank" rel="noreferrer" className="text-info hover:underline">{job.sourceType}</a> : 'Subido'}</span>
          <span className="text-ink-500">Tiempos</span><span>desc. {fmtDur(job.timings?.download)} · proc. {fmtDur(job.timings?.process)} · subida {fmtDur(job.timings?.upload)} · total {fmtDur(job.timings?.total)}</span>
          {job.autoPushMapId && <><span className="text-ink-500">Auto-envío</span><span>{{ waiting: 'Esperando moderación, luego se enviará', done: 'Enviado', failed: `Falló: ${job.autoPushError}` }[job.autoPushState]}</span></>}
          {job.error && <><span className="text-ink-500">Error</span><span className="text-danger">{job.error}</span></>}
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          {job.parts.length > 0 && !['UPLOADING'].includes(job.status) && (!uploaded || job.status === 'UPLOAD_FAILED') && (
            <>
              {accounts.length > 1 && <select className="input !w-auto" value={accId} onChange={(e) => setAccId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.username || a.groupName || a.userId}</option>)}</select>}
              <Button variant="ghost" onClick={upload}>{job.status === 'UPLOAD_FAILED' ? 'Reintentar subida' : 'Subir a Roblox'}</Button>
            </>
          )}
          {uploaded && <Button variant="ghost" onClick={copyLua}>Copiar en formato Deka</Button>}
          {uploaded && <Button variant="ghost" onClick={() => onSend(job)} disabled={!maps.length} title={!maps.length ? 'Vincula un mapa primero' : ''}>Enviar al mapa</Button>}
        </div>
      </div>
      <Confirm open={needRoblox} onClose={() => setNeedRoblox(false)} title="Necesitas una cuenta de Roblox" body="Primero vincula tu cuenta de Roblox. ¿Ir a la página Cuenta Roblox?" confirmLabel="Vincular cuenta" onConfirm={() => navigate('/dashboard/account')} />
    </div>
  );
}

export default function History() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const [del, setDel] = useState(null);
  const [send, setSend] = useState(null);
  const [maps, setMaps] = useState([]);
  const load = async () => { try { setData(await api.get(`/jobs?page=${page}&pageSize=10`)); } catch { /* */ } };
  usePoll(load, 3000, [page]);
  useEffect(() => { api.get('/maps').then(setMaps); }, []);

  return (
    <div>
      <PageHeader title="Historial de conversiones" />
      <Console title="deka — history" right={data && <span className="font-mono text-xs text-ink-500">{data.total} en total</span>}>
        {!data ? <p className="text-sm text-ink-500">Cargando…</p> : !data.items.length ? (
          <Empty title="Todavía no hay conversiones" hint="Pega un enlace en Convertir audio y aparecerán aquí." action={<Link to="/dashboard" className="text-accent">Convertir audio →</Link>} />
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wider text-ink-500">
                <tr><th className="py-2 pr-3">Fuente</th><th className="pr-3">Progreso</th><th className="pr-3">Estado</th><th className="pr-3">Moderación</th><th className="pr-3">Fecha</th><th /></tr>
              </thead>
              <tbody>
                {data.items.map((j) => {
                  const mods = j.parts.filter((p) => p.assetId).map((p) => p.moderation);
                  const mod = !mods.length ? null : mods.includes('REJECTED') ? 'REJECTED' : mods.every((m) => m === 'ACCEPTED') ? 'ACCEPTED' : 'PENDING';
                  return (
                    <Fragment key={j.id}>
                      <tr className="cursor-pointer border-t border-ink-700 hover:bg-ink-850/50" onClick={() => setOpen(open === j.id ? null : j.id)}>
                        <td className="max-w-xs py-3 pr-3">
                          <p className="truncate font-medium">{j.title}</p>
                          <p className="font-mono text-[11px] text-ink-500">
                            {j.sourceType === 'file' ? 'Subido' : j.sourceType} · {j.speed}x · {j.parts.length} parte(s)
                            {j.live && <span className="text-info"> · {LIVE[j.live] || j.live}{j.progress ? ` ${Math.round(j.progress)}%` : ''}</span>}
                            {j.pushedMaps?.length > 0 && <Badge tone="green" className="ml-2">En mapa</Badge>}
                          </p>
                        </td>
                        <td className="pr-3"><JobPipeline job={j} compact /></td>
                        <td className="pr-3"><StatusBadge s={j.status} /></td>
                        <td className="pr-3"><ModBadge s={mod} /></td>
                        <td className="whitespace-nowrap pr-3 text-xs text-ink-300">{fmtDate(j.createdAt)}</td>
                        <td className="text-right"><button className="px-2 text-ink-500 hover:text-danger" aria-label={`Borrar ${j.title}`} onClick={(e) => { e.stopPropagation(); setDel(j); }}>✕</button></td>
                      </tr>
                      {open === j.id && <tr><td colSpan={6}><JobDetails job={j} maps={maps} onChanged={load} onSend={setSend} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={data.page} pages={data.pages} onPage={setPage} />}
      </Console>
      <Confirm open={!!del} onClose={() => setDel(null)} danger title="Borrar conversión" confirmLabel="Borrar"
        body={`¿Seguro que quieres borrar "${del?.title}"? Se eliminan sus archivos locales; los assets ya subidos a Roblox se quedan allí.`}
        onConfirm={async () => { try { await api.del(`/jobs/${del.id}`); load(); } catch (e) { toast(e.message, 'red'); } }} />
      {send && <SendToMap job={send} maps={maps} onClose={() => setSend(null)} onDone={load} />}
    </div>
  );
}
