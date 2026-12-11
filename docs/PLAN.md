# Plan de desarrollo — DekaStudio (clon local, código nuevo)

## Decisiones
- **Frontend**: React 19 + Vite + Tailwind CSS v4 + React Router. Tema oscuro tipo consola (`deka — …`).
- **Backend**: Node.js + Express (ESM). Necesario porque yt-dlp, ffmpeg y las API de Roblox Open Cloud no pueden
  llamarse desde el navegador (CORS, claves secretas).
- **Persistencia**: archivo JSON (`server/data/db.json`) + carpetas `data/audio`, `data/snapshots`, `data/uploads`.
- **Uso local, un solo usuario**: sin Discord, sin pagos, sin cuotas. Todas las funciones de los tres planes activas.
- **Claves de Roblox** cifradas con AES-256-GCM (clave maestra en `data/secret.key`), nunca devueltas al cliente.

## Fases
1. **Base**: monorepo (`client/`, `server/`), script `npm run dev` que arranca ambos, proxy `/api` en Vite.
2. **Cuentas Roblox**: CRUD de cuentas personal/grupo, introspección de la key, cuenta por defecto; CRUD de mapas.
3. **Conversión**: cola de trabajos; yt-dlp (YouTube/SoundCloud) o subida de archivo; ffmpeg (velocidad `atempo`,
   volumen −1 dB/0,1x, OGG Vorbis, partes de 400 s); bulk ×5; estados en vivo.
4. **Subida a Roblox**: Assets API (multipart), sondeo de operación, sondeo de moderación cada 60 s.
5. **Historial**: paginación, detalles, descargas por parte, copiar formato Lua, reintentar, borrar.
6. **Enviar a mapa + Library**: concesión de permiso (Asset Permissions API), escritura en DataStore
   `DekaMusic_v1_Global/Library`, aviso por Messaging Service, auto-push al aceptarse; editor de librería.
7. **Álbum**: catálogo propio con las canciones aceptadas del usuario (no el catálogo de pago), búsqueda, filtros,
   paginación y "Convertir con los mismos ajustes".
8. **Backup**: conexión de juegos, listado de DataStores, snapshots (manual/programado) a ZIP, DataStores ordenados,
   exclusiones, descarga, restauración (saltar/reemplazar) a cualquier juego, restaurar desde archivo, desconectar.
9. **Verificación**: build del cliente, arranque del servidor, prueba de una conversión real de extremo a extremo.

## Fuera de alcance (a propósito)
- Login Discord, verificación de servidor, Midtrans/QRIS, panel admin, límites por plan.
- El catálogo comercial "Album of accepted songs" y el "Deka Music System" (productos vendidos).
