import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, Button, Console, Empty, PageHeader, Pagination, Spinner, Tabs } from '../ui.jsx';

export default function Album() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [source, setSource] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => { const t = setTimeout(() => { setDebounced(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const load = () => {
    setError(null);
    api.get(`/album?q=${encodeURIComponent(debounced)}&source=${source}&page=${page}`).then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, [debounced, source, page]); // eslint-disable-line

  return (
    <div>
      <PageHeader title="Álbum de aceptadas" subtitle="Tus canciones de YouTube y SoundCloud que Roblox ya aceptó, con la velocidad que usaste. Vuelve a convertir cualquiera con los mismos ajustes en un clic." />
      <Console title="deka — album" right={data && <span className="font-mono text-xs text-ink-500">{data.total} canción(es) aceptada(s)</span>}>
        <div className="mb-4 flex flex-wrap gap-3">
          <input className="input max-w-sm" placeholder="Título o artista" aria-label="Buscar canciones" value={q} onChange={(e) => setQ(e.target.value)} />
          <Tabs value={source} onChange={(s) => { setSource(s); setPage(1); }} items={[['all', 'Todas'], ['youtube', 'YouTube'], ['soundcloud', 'SoundCloud']]} />
        </div>
        {error ? <div className="text-sm text-danger">No se pudo cargar el álbum. <Button variant="ghost" onClick={load}>Reintentar</Button></div>
          : !data ? <p className="flex items-center gap-2 text-sm text-ink-300"><Spinner /> Cargando álbum…</p>
          : !data.items.length ? <Empty title={debounced || source !== 'all' ? 'Ninguna canción aceptada coincide' : 'Aún no hay canciones aceptadas'} hint={debounced ? 'Prueba un título más corto o cambia el filtro.' : 'Cuando Roblox acepte una canción convertida desde un enlace, aparecerá aquí.'} />
          : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.items.map((s) => (
                <div key={s.id} className="flex flex-col overflow-hidden rounded-lg border border-ink-700 bg-ink-850">
                  {s.thumbnail ? <img src={s.thumbnail} alt="" className="aspect-video w-full object-cover" /> : <div className="grid aspect-video place-items-center bg-ink-800 text-3xl text-ink-500">♫</div>}
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <p className="line-clamp-2 text-sm font-medium">{s.title}</p>
                    <p className="text-xs text-ink-500">{s.uploader || '—'}</p>
                    <div className="mt-auto flex items-center gap-2">
                      <Badge tone="blue">{s.source}</Badge>
                      <Badge tone="green">{s.speed}x</Badge>
                      <Button className="ml-auto" aria-label={`Convertir ${s.title} con los ajustes aceptados`}
                        onClick={() => navigate(`/dashboard?url=${encodeURIComponent(s.url)}&speed=${s.speed}`)}>Convertir</Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        {data && <Pagination page={data.page} pages={data.pages} onPage={setPage} />}
        {data?.capped && <p className="mt-2 text-center text-xs text-ink-500">Solo se muestran las 10 primeras páginas. Busca para acotar.</p>}
      </Console>
    </div>
  );
}
