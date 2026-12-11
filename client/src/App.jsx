import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api.js';
import { cx } from './ui.jsx';
import Convert from './pages/Convert.jsx';
import History from './pages/History.jsx';
import Library from './pages/Library.jsx';
import Album from './pages/Album.jsx';
import Backup from './pages/Backup.jsx';
import Account from './pages/Account.jsx';

const NAV = [
  ['/dashboard', 'Convertir audio', '♫'],
  ['/dashboard/history', 'Historial', '☰'],
  ['/dashboard/library', 'Biblioteca', '▤'],
  ['/dashboard/album', 'Álbum', '◉'],
  ['/dashboard/backup', 'Backup', '⛁'],
  ['/dashboard/account', 'Cuenta Roblox', '⚙'],
];

export default function App() {
  const [tools, setTools] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { api.get('/status').then((d) => setTools(d.tools)).catch(() => setTools({ offline: true })); }, []);

  return (
    <div className="flex min-h-full">
      <aside className={cx('fixed inset-y-0 left-0 z-40 w-60 shrink-0 border-r border-ink-700 bg-ink-900 transition-transform lg:static lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-16 items-center gap-2 border-b border-ink-700 px-5">
          <span className="grid h-8 w-8 place-items-center rounded-md bg-accent font-mono text-sm font-bold text-black">DK</span>
          <div>
            <p className="text-sm font-bold tracking-wide">DEKA STUDIO</p>
            <p className="font-mono text-[10px] text-ink-500">audio pipeline · local</p>
          </div>
        </div>
        <nav className="space-y-1 p-3">
          {NAV.map(([to, label, icon]) => (
            <NavLink key={to} to={to} end={to === '/dashboard'} onClick={() => setOpen(false)}
              className={({ isActive }) => cx('flex items-center gap-3 rounded-md px-3 py-2 text-sm transition', isActive ? 'bg-accent/10 text-accent' : 'text-ink-300 hover:bg-ink-800 hover:text-white')}>
              <span className="w-4 text-center font-mono">{icon}</span>{label}
            </NavLink>
          ))}
        </nav>
        <div className="absolute inset-x-3 bottom-3 rounded-lg border border-ink-700 bg-ink-850 p-3 text-xs">
          <p className="font-semibold text-accent">Plan: Ilimitado</p>
          <p className="mt-1 text-ink-500">Todas las funciones desbloqueadas (instancia local).</p>
          {tools && (
            <div className="mt-2 space-y-0.5 font-mono text-[10px]">
              {tools.offline ? <p className="text-danger">API local sin conexión</p> : (<>
                <p className={tools.ytdlp ? 'text-ink-300' : 'text-danger'}>yt-dlp {tools.ytdlp || 'no encontrado'}</p>
                <p className={tools.ffmpeg ? 'text-ink-300' : 'text-danger'}>{tools.ffmpeg ? tools.ffmpeg.split(' ').slice(0, 3).join(' ') : 'ffmpeg no encontrado'}</p>
              </>)}
            </div>
          )}
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center gap-3 border-b border-ink-700 px-4 lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-md border border-ink-700 px-2 py-1" aria-label="Menú">☰</button>
          <span className="font-bold">DEKA STUDIO</span>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-8">
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Convert />} />
            <Route path="/dashboard/history" element={<History />} />
            <Route path="/dashboard/library" element={<Library />} />
            <Route path="/dashboard/album" element={<Album />} />
            <Route path="/dashboard/backup/*" element={<Backup />} />
            <Route path="/dashboard/account" element={<Account />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
