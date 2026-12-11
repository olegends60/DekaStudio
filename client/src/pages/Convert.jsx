import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, uploadWithProgress } from '../api.js';
import { Badge, Button, Console, Field, Modal, PageHeader, Spinner, StatusBadge, Tabs, cx, usePoll, useToast } from '../ui.jsx';
import { JobPipeline } from './History.jsx';

const MAX_ROWS = 5;
const MAX_FILE = 200 * 1024 * 1024;
const DEFAULT_PRESETS = [
  ['slow', 'Lento', 0.8],
  ['default', 'Normal', 1.0],
  ['fast', 'Rápido', 1.25],
  ['faster', 'Más rápido', 1.5],
  ['ultra', 'Ultra', 2.0],
];
const amplifyFor = (s, step = 1, base = 1.5) => -Math.max(0, Math.round((s - base) * 10 * step * 10) / 10);
const newRow = () => ({ key: Math.random().toString(36).slice(2), mode: 'link', url: '', file: null, preview: null, checking: false, error: null });

function detect(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\.|^m\./, '');
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return u.searchParams.has('list') && !u.searchParams.has('v') ? 'playlist' : 'youtube';
    if (/soundcloud\.com$/.test(h)) return u.pathname.includes('/sets/') ? 'playlist' : 'soundcloud';
    return 'other';
  } catch { return null; }
}

function SourceRow({ row, onChange, onRemove, canRemove, index }) {
  const fileRef = useRef(null);
  const [drag, setDrag] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    if (row.mode !== 'link' || !row.url) return;
    const t = detect(row.url);
    if (!t) { onChange({ preview: null, error: 'No se pudo leer ese enlace — revísalo e inténtalo de nuevo', checking: false }); return; }
    if (t === 'playlist') { onChange({ preview: null, error: 'Las playlists no están soportadas. Pega el enlace de una sola canción.', checking: false }); return; }
    clearTimeout(timer.current);
    onChange({ checking: true, error: null });
    timer.current = setTimeout(async () => {
      try { onChange({ preview: await api.post('/preview', { url: row.url }), checking: false }); }
      catch (e) { onChange({ preview: null, checking: false, error: e.message }); }
    }, 600);
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.url, row.mode]);

  const pick = (f) => {
    if (!f) return;
    if (f.size > MAX_FILE) return onChange({ error: 'El archivo debe pesar menos de 200 MB.' });
    onChange({ file: f, error: null });
  };

  return (
    <div className="rounded-lg border border-ink-700 bg-ink-850/60 p-3">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-ink-500">#{index + 1}</span>
          <Tabs value={row.mode} onChange={(m) => onChange({ mode: m, error: null })} items={[['link', 'Pegar enlace'], ['file', 'Subir archivo']]} />
        </div>
        {canRemove && <button onClick={onRemove} className="text-xs text-ink-500 hover:text-danger" aria-label="Quitar esta fila">Quitar</button>}
      </div>
      {row.mode === 'link' ? (
        <>
          <input className="input font-mono" placeholder="Pega una URL de YouTube o SoundCloud..." value={row.url} onChange={(e) => onChange({ url: e.target.value.trim() })} />
          {row.checking && <p className="mt-2 flex items-center gap-2 text-xs text-ink-300"><Spinner /> Cargando detalles de la canción…</p>}
          {row.preview && (
            <div className="mt-3 flex items-center gap-3">
              {row.preview.thumbnail && <img src={row.preview.thumbnail} alt="" className="h-12 w-20 rounded object-cover" />}
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{row.preview.title}</p>
                <p className="text-xs text-ink-500">{row.preview.uploader} · {row.preview.duration ? `${Math.floor(row.preview.duration / 60)}:${String(Math.round(row.preview.duration % 60)).padStart(2, '0')}` : '—'} · <Badge tone="blue">{row.preview.source}</Badge></p>
              </div>
            </div>
          )}
        </>
      ) : (
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}
          onClick={() => fileRef.current?.click()}
          className={cx('cursor-pointer rounded-lg border-2 border-dashed px-4 py-6 text-center transition', drag ? 'border-accent bg-accent/5' : 'border-ink-700 hover:border-ink-500')}
        >
          <input ref={fileRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac" hidden onChange={(e) => pick(e.target.files[0])} />
          {row.file ? (
            <div className="flex items-center justify-center gap-3 text-sm">
              <span className="truncate font-medium">{row.file.name}</span>
              <span className="text-ink-500">{(row.file.size / 1048576).toFixed(1)} MB</span>
              <button className="text-xs text-danger" onClick={(e) => { e.stopPropagation(); onChange({ file: null }); }}>Quitar</button>
            </div>
          ) : (
            <>
              <p className="text-sm">{drag ? 'Suelta tu archivo aquí' : 'Arrastra y suelta tu archivo de audio aquí'}</p>
              <p className="mt-1 text-xs text-ink-500">o haz clic para buscar (máx. 200 MB)</p>
            </>
          )}
        </div>
      )}
      {row.error && <p className="mt-2 text-xs text-danger">{row.error}</p>}
    </div>
  );
}

export default function Convert() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState([newRow()]);
  const [settings, setSettings] = useState(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const prefilledRef = useRef(false);
  const PRESETS = settings ? settings.presets.map((p) => [p.id, p.label, p.speed]) : DEFAULT_PRESETS;
  const [preset, setPreset] = useState('default');
  const [speed, setSpeed] = useState(1.0);
  const [ampOverride, setAmpOverride] = useState(null);
  const [maxPart, setMaxPart] = useState(400);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [warnOpen, setWarnOpen] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [maps, setMaps] = useState([]);
  const [autoUpload, setAutoUpload] = useState(true);
  const [accountId, setAccountId] = useState('');
  const [mapId, setMapId] = useState('');
  const [album, setAlbum] = useState('Custom');
  const [access, setAccess] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [phase, setPhase] = useState(null);
  const [prefilled, setPrefilled] = useState(false);
  const [recent, setRecent] = useState([]);
  const abort = useRef(null);

  useEffect(() => {
    api.get('/overview').then((o) => {
      setAccounts(o.accounts);
      setMaps(o.maps);
      setAccountId(o.accounts.find((a) => a.isDefault)?.id || '');
    });
  }, []);

  // Prefill from the Album page: ?url=&speed=
  useEffect(() => {
    const url = params.get('url');
    if (url) {
      const s = Number(params.get('speed')) || 1;
      setRows([{ ...newRow(), url }]);
      setSpeed(s);
      setPreset(PRESETS.find((p) => p[2] === s)?.[0] || 'custom');
      setPrefilled(true);
      prefilledRef.current = true;
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    api.get('/settings').then((s) => {
      setSettings(s);
      setAutoUpload(s.autoUpload);
      setAlbum(s.defaultAlbum || 'Custom');
      setMaxPart(s.maxPartSeconds || 400);
      if (!prefilledRef.current) {
        const p = s.presets.find((x) => x.id === s.defaultPreset) || s.presets[0];
        setPreset(p.id);
        setSpeed(p.speed);
      }
    }).catch(() => {});
  }, []);

  async function saveDefaults(patch) {
    try {
      const s = await api.put('/settings', patch);
      setSettings(s);
      toast('Configuración por defecto guardada.');
      return s;
    } catch (e) { toast(e.message, 'red'); return null; }
  }

  async function saveCurrentAsDefault() {
    let presets = settings?.presets || DEFAULT_PRESETS.map(([id, label, speed]) => ({ id, label, speed }));
    let id = preset;
    if (preset === 'custom' || !presets.some((p) => p.id === preset)) {
      id = 'mine';
      presets = [...presets.filter((p) => p.id !== 'mine'), { id: 'mine', label: 'Mi config', speed }];
    }
    await saveDefaults({ presets, defaultPreset: id, autoUpload, defaultAlbum: album, maxPartSeconds: maxPart });
    setPreset(id);
  }

  usePoll(async () => {
    try { setRecent((await api.get('/jobs?page=1&pageSize=5')).items); } catch { /* offline */ }
  }, 2500);

  useEffect(() => {
    if (!mapId || !autoUpload) { setAccess(null); return; }
    setAccess({ checking: true });
    api.post(`/maps/${mapId}/access-check`, { accountId }).then(setAccess).catch(() => setAccess(null));
  }, [mapId, accountId, autoUpload]);

  const amplify = ampOverride ?? amplifyFor(speed, settings?.dbPerTenth ?? 1, settings?.amplifyBase ?? 1.5);
  const presetLabel = preset === 'custom' ? 'Personal.' : PRESETS.find((p) => p[0] === preset)?.[1] || 'Personal.';
  const updateRow = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const ready = rows.filter((r) => (r.mode === 'link' ? r.url && !r.error && detect(r.url) && detect(r.url) !== 'playlist' : r.file));
  const blocked = !ready.length ? 'Pega un enlace o elige un archivo para continuar' : rows.some((r) => r.checking) ? 'Comprobando el enlace…' : null;

  const choosePreset = (id) => {
    setPreset(id);
    const p = PRESETS.find((x) => x[0] === id);
    if (p) setSpeed(p[2]);
  };

  async function submit() {
    setSubmitting(true);
    abort.current = new AbortController();
    let ok = 0;
    try {
      for (const r of ready) {
        const form = new FormData();
        if (r.mode === 'link') form.append('url', r.url);
        else form.append('file', r.file);
        if (r.preview?.title) form.append('title', r.preview.title);
        form.append('speed', String(speed));
        form.append('amplifyDb', String(amplify));
        form.append('maxPartSeconds', String(maxPart));
        form.append('autoUpload', String(autoUpload && !!accountId));
        if (accountId) form.append('accountId', accountId);
        if (autoUpload && mapId) { form.append('mapId', mapId); form.append('album', album || 'Custom'); }
        setPhase(r.mode === 'file' ? { label: 'Subiendo', pct: 0 } : { label: 'Creando trabajo…' });
        await uploadWithProgress('/jobs', form, (pct) => setPhase({ label: 'Subiendo', pct }), abort.current.signal);
        ok++;
      }
      toast(ok > 1 ? `${ok} canciones en cola.` : 'Canción en cola. Mira el progreso abajo.');
      setRows([newRow()]);
      setPrefilled(false);
    } catch (e) {
      toast(e.message, 'red');
    } finally {
      setSubmitting(false);
      setPhase(null);
    }
  }

  const selectedAcc = accounts.find((a) => a.id === accountId);

  return (
    <div className="space-y-6">
      <PageHeader title="Convertir audio" subtitle="Pega un enlace o sube un archivo, elige la velocidad y súbelo directo a tu cuenta de Roblox por la API oficial de Open Cloud." />

      {!accounts.length && (
        <div className="rounded-lg border border-warn/30 bg-warn/5 p-4 text-sm">
          <p className="font-semibold text-warn">Vincula una cuenta de Roblox</p>
          <p className="mt-1 text-ink-300">Las conversiones se suben a Roblox automáticamente cuando hay una cuenta vinculada. Sin ella obtienes un archivo OGG que colocas tú mismo.</p>
          <Link to="/dashboard/account" className="mt-2 inline-block text-accent hover:underline">Vincular una cuenta de Roblox →</Link>
        </div>
      )}

      <Console title="deka — convert" right={<Badge tone="green">ilimitado</Badge>}>
        <div className="grid gap-6 lg:grid-cols-3">
          {/* SOURCE */}
          <div className="space-y-3 lg:col-span-2">
            <p className="label">1 · Fuente</p>
            {prefilled && <p className="rounded-md bg-accent/10 px-3 py-2 text-xs text-accent">Cargado desde el álbum con la velocidad que Roblox aceptó.</p>}
            {rows.map((r, i) => (
              <SourceRow key={r.key} row={r} index={i} canRemove={rows.length > 1}
                onChange={(p) => updateRow(r.key, p)} onRemove={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} />
            ))}
            <Button variant="ghost" disabled={rows.length >= MAX_ROWS} onClick={() => setRows((rs) => [...rs, newRow()])}>
              + {rows.length >= MAX_ROWS ? `${MAX_ROWS} canciones es el máximo a la vez` : 'Añadir una canción'}
            </Button>
          </div>

          {/* SOUND + DESTINATION */}
          <div className="space-y-6">
            <div>
              <div className="mb-1 flex items-center justify-between"><p className="label !mb-0">2 · Sonido</p><button className="text-[11px] text-ink-300 hover:text-white" onClick={() => setPresetsOpen(true)}>Editar presets</button></div>
              <div className="grid grid-cols-3 gap-1.5">
                {[...PRESETS, ['custom', 'Personal.', null]].map(([id, label, v]) => (
                  <button key={id} onClick={() => (id === 'custom' ? setPreset('custom') : choosePreset(id))}
                    className={cx('rounded-md border px-2 py-2 text-xs transition', preset === id ? 'border-accent bg-accent/10 text-accent' : 'border-ink-700 bg-ink-850 text-ink-300 hover:text-white')}>
                    {label}{settings?.defaultPreset === id && ' ★'}{v && <span className="block font-mono text-[10px] opacity-70">{v.toFixed(2)}x</span>}
                  </button>
                ))}
              </div>
              <div className="mt-3">
                <div className="flex justify-between text-xs"><span className="text-ink-300">Velocidad</span><span className="font-mono text-accent">{speed.toFixed(2)}x</span></div>
                <input type="range" min="0.5" max="4" step="0.05" value={speed} className="w-full accent-[var(--color-accent)]"
                  onChange={(e) => { setSpeed(Number(e.target.value)); setPreset(PRESETS.find((p) => p[2] === Number(e.target.value))?.[0] || 'custom'); }} />
                <Field label="Duración máxima por parte (s)" hint={`Roblox admite hasta 7 min por audio. Lo que pase de ${maxPart} s (ya acelerado) se divide en partes numeradas.`}>
                  <input type="number" min="30" max="420" step="10" className="input mt-1 font-mono" value={maxPart} onChange={(e) => setMaxPart(Math.min(420, Math.max(30, Number(e.target.value) || 400)))} />
                </Field>
                <p className="mt-2 rounded-md bg-ink-850 px-2 py-1.5 font-mono text-xs text-accent">{presetLabel} · {speed.toFixed(1).replace(/.0$/, '')}x · {Math.round(amplify)} dB</p>
                <p className="hint">Velocidad normal in-game: <span className="font-mono text-zinc-200">{(1 / speed).toFixed(3)}</span> (PlaybackSpeed en Roblox).</p>
              </div>
              <button className="mt-2 text-xs text-ink-300 hover:text-white" onClick={() => setShowAdvanced((v) => !v)}>{showAdvanced ? 'Ocultar' : 'Editar'} volumen</button>
              {showAdvanced && (
                <div className="mt-2 space-y-1">
                  <Field label="Volumen (dB)" hint={`Se ajusta solo según la velocidad: ${settings?.dbPerTenth ?? 1} dB menos por cada 0,1x por encima de ${settings?.amplifyBase ?? 1.5}x.`}>
                    <input type="number" step="0.5" className="input font-mono" value={amplify}
                      onChange={(e) => { if (ampOverride === null) setWarnOpen(true); setAmpOverride(Number(e.target.value)); }} />
                  </Field>
                  {ampOverride !== null && <button className="text-xs text-accent" onClick={() => setAmpOverride(null)}>Restablecer valor automático</button>}
                </div>
              )}
            </div>

            <div>
              <p className="label">3 · Destino</p>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={autoUpload && !!accounts.length} disabled={!accounts.length} onChange={(e) => setAutoUpload(e.target.checked)} />
                Subir a Roblox automáticamente
              </label>
              {autoUpload && accounts.length > 0 && (
                <div className="mt-3 space-y-3">
                  <Field label="Subir con">
                    <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.type === 'group' ? `Grupo ${a.groupName || a.groupId}` : a.username || a.userId}{a.isDefault ? ' (predeterminada)' : ''}</option>)}
                    </select>
                  </Field>
                  <Field label="Enviar al mapa">
                    <select className="input" value={mapId} onChange={(e) => setMapId(e.target.value)}>
                      <option value="">No enviar a un mapa</option>
                      {maps.map((m) => <option key={m.id} value={m.id}>{m.name || m.universeId}{m.needsAttention ? ' (requiere atención)' : ''}</option>)}
                    </select>
                  </Field>
                  {mapId && (
                    <>
                      <Field label="Álbum / playlist" hint="Letras, números, espacios y - _ ' & . solamente.">
                        <input className="input" value={album} onChange={(e) => setAlbum(e.target.value)} />
                      </Field>
                      {access?.checking && <p className="flex items-center gap-2 text-xs text-ink-300"><Spinner /> Comprobando acceso…</p>}
                      {access && !access.checking && (access.ok
                        ? <p className="text-xs text-accent">Esta cuenta puede dar acceso al audio a ese mapa.{access.unknown ? ' (no se pudo verificar del todo)' : ''}</p>
                        : <p className="text-xs text-danger">
                            {{ key_no_permission: 'La key de esa cuenta no puede conceder acceso a audio. Añade el permiso asset-permissions:write.',
                              not_in_group: 'Ese mapa pertenece a un grupo distinto del de la cuenta de subida.',
                              not_owner: 'Ese mapa pertenece a otro usuario; Roblox solo permite conceder acceso si el mismo dueño posee audio y mapa.' }[access.reason] || 'No se pudo comprobar.'}
                            {' '}<Link to="/dashboard/account" className="underline">Gestionar cuentas</Link>
                          </p>)}
                      <p className="text-[11px] text-ink-500">Se enviará cuando Roblox acepte la moderación.</p>
                    </>
                  )}
                </div>
              )}
              {selectedAcc?.perms?.assetsWrite === false && <p className="mt-2 text-xs text-danger">La key de esta cuenta no tiene Assets: Write.</p>}
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-ink-700 pt-4">
          <Button onClick={submit} loading={submitting} disabled={!!blocked}>
            Convertir audio{ready.length > 1 ? ` (${ready.length})` : ''}
          </Button>
          {phase && <span className="font-mono text-xs text-ink-300">{phase.label}{phase.pct != null ? ` ${phase.pct}%` : ''}</span>}
          {submitting && <Button variant="subtle" onClick={() => abort.current?.abort()}>Cancelar</Button>}
          {!submitting && blocked && <span className="text-xs text-ink-500">{blocked}</span>}
          <Button variant="ghost" onClick={saveCurrentAsDefault} title="Velocidad, subida automática y álbum de esta pantalla pasan a ser los valores por defecto">Guardar como predeterminado</Button>
          <div className="ml-auto hidden gap-2 font-mono text-[10px] text-ink-500 sm:flex">
            <span>CONVERT</span><span>→</span><span>UPLOAD</span><span>→</span><span>PUSH TO MAP</span>
          </div>
        </div>
      </Console>

      <Console title="deka — recent" right={<Link to="/dashboard/history" className="text-xs text-accent hover:underline">Ver todo</Link>}>
        {!recent.length ? <p className="text-sm text-ink-500">Pega un enlace arriba y tus conversiones aparecerán aquí.</p> : (
          <ul className="divide-y divide-ink-700">
            {recent.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{j.title}</p>
                  <p className="font-mono text-[11px] text-ink-500">{j.speed}x · {j.parts.length || '—'} parte(s){j.live ? ` · ${j.live}${j.progress ? ` ${Math.round(j.progress)}%` : ''}` : ''}</p>
                </div>
                <JobPipeline job={j} compact />
                <StatusBadge s={j.status} />
              </li>
            ))}
          </ul>
        )}
      </Console>

      {presetsOpen && settings && <PresetsModal settings={settings} onClose={() => setPresetsOpen(false)} onSave={async (p) => { const s = await saveDefaults(p); if (s) { setPresetsOpen(false); const d = s.presets.find((x) => x.id === s.defaultPreset); if (d) { setPreset(d.id); setSpeed(d.speed); } } }} />}

      <Modal open={warnOpen} onClose={() => { setWarnOpen(false); }} title="Cambiar la configuración por defecto"
        footer={<>
          <Button variant="ghost" onClick={() => { setAmpOverride(null); setWarnOpen(false); }}>Restablecer valores</Button>
          <Button onClick={() => setWarnOpen(false)}>Sé lo que hago</Button>
        </>}>
        <p className="text-sm text-ink-300">El volumen se calcula automáticamente a partir de la velocidad. Cámbialo solo si sabes por qué lo necesitas.</p>
      </Modal>
    </div>
  );
}

function PresetsModal({ settings, onClose, onSave }) {
  const [presets, setPresets] = useState(settings.presets.map((p) => ({ ...p })));
  const [def, setDef] = useState(settings.defaultPreset);
  const [step, setStep] = useState(settings.dbPerTenth);
  const [base, setBase] = useState(settings.amplifyBase ?? 1.5);
  const [mode, setMode] = useState(settings.speedMode || 'resample');
  const [kbps, setKbps] = useState(settings.uploadBitrate || 192);
  const upd = (i, patch) => setPresets((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <Modal open wide onClose={onClose} title="Presets y configuración por defecto"
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button onClick={() => onSave({ presets: presets.map((p) => ({ ...p, speed: Number(p.speed) })), defaultPreset: def, dbPerTenth: Number(step), amplifyBase: Number(base), speedMode: mode, uploadBitrate: Number(kbps) })}>Guardar</Button></>}>
      <p className="text-sm text-ink-300">El preset marcado como «por defecto» se aplica a cada canción nueva. Puedes cambiarlo en cada conversión.</p>
      <div className="space-y-2">
        {presets.map((p, i) => (
          <div key={p.id} className="grid grid-cols-[auto_1fr_7rem_auto] items-center gap-2">
            <input type="radio" name="def" aria-label={`Usar ${p.label} por defecto`} checked={def === p.id} onChange={() => setDef(p.id)} />
            <input className="input" value={p.label} maxLength={20} onChange={(e) => upd(i, { label: e.target.value })} />
            <input className="input font-mono" type="number" step="0.01" min="0.5" max="4" value={p.speed} onChange={(e) => upd(i, { speed: e.target.value })} />
            <button className="text-xs text-danger disabled:opacity-30" disabled={presets.length <= 1} onClick={() => { setPresets((ps) => ps.filter((_, j) => j !== i)); if (def === p.id) setDef(presets.find((x) => x.id !== p.id)?.id); }}>Quitar</button>
          </div>
        ))}
      </div>
      <Button variant="ghost" disabled={presets.length >= 8} onClick={() => setPresets((ps) => [...ps, { id: 'p' + Date.now(), label: 'Nuevo', speed: 1 }])}>+ Añadir preset</Button>
      <Field label="Método de velocidad" hint="«Velocidad + tono» es como funciona PlaybackSpeed en Roblox: al poner la velocidad normal in-game suena exactamente como el original.">
        <select className="input max-w-xs" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="resample">Velocidad + tono (recomendado)</option>
          <option value="tempo">Solo velocidad (mantiene el tono)</option>
        </select>
      </Field>
      <Field label="Calidad de subida" hint="Roblox recibe cada archivo a unos 15 KB/s y guarda la calidad que le mandas. Menos kbps = sube mucho antes (ej. canción de 90 s ya acelerada: 192k ≈ 2 min, 96k ≈ 1 min).">
        <select className="input max-w-xs" value={kbps} onChange={(e) => setKbps(e.target.value)}>
          <option value={192}>192 kbps — igual que tu web</option>
          <option value={160}>160 kbps — casi igual, ~15% más rápida</option>
          <option value={128}>128 kbps — buena, ~35% más rápida</option>
          <option value={96}>96 kbps — aceptable, ~50% más rápida</option>
          <option value={64}>64 kbps — turbo, ~65% más rápida</option>
        </select>
      </Field>
      <Field label="Volumen: a partir de qué velocidad se baja (x)" hint="Tu web: 1.5x. Por debajo de esta velocidad no se toca el volumen.">
        <input className="input max-w-32 font-mono" type="number" step="0.1" min="0.5" max="4" value={base} onChange={(e) => setBase(e.target.value)} />
      </Field>
      <Field label="Volumen automático (dB menos por cada 0,1x más rápido)" hint="0 = no tocar el volumen.">
        <input className="input max-w-32 font-mono" type="number" step="0.1" min="0" max="5" value={step} onChange={(e) => setStep(e.target.value)} />
      </Field>
    </Modal>
  );
}
