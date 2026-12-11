import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Button, Confirm, Console, Empty, Field, Modal, PageHeader, Spinner, useToast } from '../ui.jsx';

export default function Library() {
  const toast = useToast();
  const [maps, setMaps] = useState(null);
  const [mapId, setMapId] = useState('');
  const [lib, setLib] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [album, setAlbum] = useState(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [move, setMove] = useState(null);
  const [rename, setRename] = useState(null);
  const [cover, setCover] = useState(null);
  const [remove, setRemove] = useState(null);

  useEffect(() => { api.get('/maps').then((m) => { setMaps(m); if (m[0]) setMapId(m[0].id); }); }, []);

  const load = async () => {
    if (!mapId) return;
    setLoading(true);
    setError(null);
    try {
      const r = await api.get(`/maps/${mapId}/library`);
      setLib(r.lib);
      if (r.repaired) toast(`Se arreglaron ${r.repaired} entradas mal formadas.`, 'yellow');
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { setAlbum(null); load(); }, [mapId]); // eslint-disable-line

  const albums = useMemo(() => {
    if (!lib) return [];
    const by = {};
    for (const t of lib.tracks) (by[t.album] ||= []).push(t);
    return Object.entries(by).map(([name, tracks]) => ({ name, tracks, cover: lib.albums[name]?.cover || tracks.find((t) => t.cover)?.cover || null })).sort((a, b) => a.name.localeCompare(b.name));
  }, [lib]);

  const ql = q.toLowerCase();
  const shownAlbums = albums.filter((a) => !ql || a.name.toLowerCase().includes(ql) || a.tracks.some((t) => t.name.toLowerCase().includes(ql)));
  const current = albums.find((a) => a.name === album);

  async function act(promise, okMsg) {
    try {
      const r = await promise;
      toast(okMsg);
      if (r && r.synced === false) toast('Guardado, pero no se notificó a los servidores activos. Se verá tras el próximo reinicio.', 'yellow');
      await load();
      return true;
    } catch (e) { toast(e.message, 'red'); return false; }
  }

  if (maps && !maps.length) {
    return (
      <div>
        <PageHeader title="Biblioteca del mapa" subtitle="Álbumes y canciones guardados en el DataStore de tu mapa." />
        <Empty title="Aún no hay un mapa vinculado" hint="Vincula un mapa de Roblox para ver los álbumes y canciones de su DataStore." action={<Link to="/dashboard/account" className="text-accent">Vincular un mapa →</Link>} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Biblioteca del mapa" subtitle="Álbumes y canciones guardados en el DataStore de tu mapa (DekaMusic_v1_Global)."
        right={maps && (
          <div className="flex gap-2">
            <select className="input !w-56" value={mapId} onChange={(e) => setMapId(e.target.value)}>{maps.map((m) => <option key={m.id} value={m.id}>{m.name || m.universeId}</option>)}</select>
            <Button variant="ghost" onClick={load} loading={loading}>Recargar</Button>
          </div>
        )} />
      <Console title="deka — library" right={lib && <span className="font-mono text-xs text-ink-500">{albums.length} álbumes · {lib.tracks.length} canciones</span>}>
        {loading && !lib ? <p className="flex items-center gap-2 text-sm text-ink-300"><Spinner /> Cargando biblioteca…</p>
          : error ? <div className="text-sm text-danger">{error} <Button variant="ghost" onClick={load} className="ml-2">Reintentar</Button></div>
          : lib && !lib.tracks.length ? <Empty title="Todavía no hay canciones en la biblioteca de este mapa" hint="Envía una canción convertida a este mapa desde el Historial." />
          : lib && (
            <>
              {!current ? (
                <>
                  <input className="input mb-4" placeholder="Buscar álbumes y canciones" value={q} onChange={(e) => setQ(e.target.value)} />
                  {!shownAlbums.length ? <Empty title="Nada coincide" hint="Prueba otro nombre de álbum o canción." /> : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {shownAlbums.map((a) => (
                        <button key={a.name} onClick={() => setAlbum(a.name)} className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-850 p-3 text-left transition hover:border-accent/50">
                          <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-ink-700 font-mono text-xs text-ink-300">
                            {a.cover ? <img alt="" className="h-full w-full object-cover" src={`https://www.roblox.com/asset-thumbnail/image?assetId=${a.cover}&width=150&height=150&format=png`} /> : '♫'}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{a.name}</p>
                            <p className="text-xs text-ink-500">{a.tracks.length} canción(es)</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-4 flex flex-wrap items-center gap-2">
                    <Button variant="subtle" onClick={() => setAlbum(null)}>← Todos los álbumes</Button>
                    <h2 className="text-lg font-semibold">{current.name}</h2>
                    <div className="ml-auto flex gap-2">
                      <Button variant="ghost" onClick={() => setCover({ album: current.name, value: lib.albums[current.name]?.cover || '' })}>Portada</Button>
                      <Button variant="ghost" onClick={() => setRename({ from: current.name, to: current.name })}>Renombrar álbum</Button>
                    </div>
                  </div>
                  <ul className="divide-y divide-ink-700">
                    {current.tracks.map((t) => (
                      <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{t.name}</p>
                          <p className="font-mono text-[11px] text-ink-500">{t.parts.length} parte(s) · velocidad {t.speed}{t.cover ? ` · cover ${t.cover}` : ''}</p>
                        </div>
                        <Button variant="ghost" onClick={() => setEdit({ ...t })}>Editar</Button>
                        <Button variant="ghost" onClick={() => setMove({ id: t.id, album: t.album })}>Mover</Button>
                        <Button variant="danger" onClick={() => setRemove(t)}>Quitar</Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className="mt-4 text-xs text-ink-500">Solo aparecen las canciones añadidas desde esta app (o escritas en el mismo formato).</p>
            </>
          )}
      </Console>

      <Modal open={!!edit} onClose={() => setEdit(null)} title="Editar canción"
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
          <Button onClick={async () => { if (await act(api.patch(`/maps/${mapId}/library/tracks/${edit.id}`, { name: edit.name, speed: Number(edit.speed), cover: edit.cover || '' }), 'Guardado.')) setEdit(null); }}>Guardar</Button></>}>
        {edit && (<>
          <Field label="Título"><input className="input" maxLength={50} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Velocidad de reproducción" hint="Entre 0.1 y 2.0. Es la velocidad a la que la reproduce el mapa."><input type="number" step="0.001" min="0.1" max="2" className="input font-mono" value={edit.speed} onChange={(e) => setEdit({ ...edit, speed: e.target.value })} /></Field>
          <Field label="ID de imagen de portada" hint="Solo números, sin rbxassetid://. Vacío = sin portada."><input className="input font-mono" value={edit.cover || ''} onChange={(e) => setEdit({ ...edit, cover: e.target.value.replace(/\D/g, '') })} /></Field>
        </>)}
      </Modal>

      <Modal open={!!move} onClose={() => setMove(null)} title="Mover a otro álbum"
        footer={<><Button variant="ghost" onClick={() => setMove(null)}>Cancelar</Button>
          <Button onClick={async () => { if (await act(api.patch(`/maps/${mapId}/library/tracks/${move.id}`, { album: move.album }), 'Canción movida.')) { setMove(null); setAlbum(move.album); } }}>Guardar</Button></>}>
        {move && (
          <Field label="Álbum" hint="Un álbum es solo un nombre compartido por canciones. Escribir uno nuevo lo crea.">
            <input className="input" list="album-names" value={move.album} onChange={(e) => setMove({ ...move, album: e.target.value })} />
            <datalist id="album-names">{albums.map((a) => <option key={a.name} value={a.name} />)}</datalist>
          </Field>
        )}
      </Modal>

      <Modal open={!!rename} onClose={() => setRename(null)} title="Renombrar álbum"
        footer={<><Button variant="ghost" onClick={() => setRename(null)}>Cancelar</Button>
          <Button onClick={async () => { if (await act(api.post(`/maps/${mapId}/library/albums/rename`, rename), 'Álbum renombrado.')) { setAlbum(rename.to.trim()); setRename(null); } }}>Renombrar igualmente</Button></>}>
        {rename && (<>
          <Field label="Nuevo nombre"><input className="input" value={rename.to} onChange={(e) => setRename({ ...rename, to: e.target.value })} /></Field>
          <p className="text-xs text-warn">Si tu sistema de música guarda "me gusta" por nombre de álbum, los jugadores perderán ese atajo y tendrán que volver a marcarlo.</p>
        </>)}
      </Modal>

      <Modal open={!!cover} onClose={() => setCover(null)} title="Portada del álbum"
        footer={<><Button variant="ghost" onClick={() => setCover(null)}>Cancelar</Button>
          <Button onClick={async () => { if (await act(api.post(`/maps/${mapId}/library/albums/cover`, { album: cover.album, cover: cover.value }), 'Guardado.')) setCover(null); }}>Guardar</Button></>}>
        {cover && (<>
          <Field label="ID de imagen" hint="Solo números. Vacío = usar la imagen de la primera canción."><input className="input font-mono" value={cover.value} onChange={(e) => setCover({ ...cover, value: e.target.value.replace(/\D/g, '') })} /></Field>
          {(() => {
            const fromSongs = [...new Set((current?.tracks || []).map((t) => t.cover).filter(Boolean))];
            return fromSongs.length ? (
              <div><p className="label">Usar una portada de este álbum</p><div className="flex flex-wrap gap-2">{fromSongs.map((c) => <button key={c} className="rounded border border-ink-700 px-2 py-1 font-mono text-xs hover:border-accent" onClick={() => setCover({ ...cover, value: c })}>{c}</button>)}</div></div>
            ) : <p className="text-xs text-ink-500">Ninguna canción de este álbum tiene portada todavía.</p>;
          })()}
        </>)}
      </Modal>

      <Confirm open={!!remove} onClose={() => setRemove(null)} danger title="¿Quitar esta canción?" confirmLabel="Quitar"
        body={`"${remove?.name}" se quitará de la biblioteca del mapa. El audio subido sigue en Roblox, así que puedes volver a enviarlo.`}
        onConfirm={() => act(api.del(`/maps/${mapId}/library/tracks/${remove.id}`), 'Quitada de la biblioteca del mapa.')} />
    </div>
  );
}
