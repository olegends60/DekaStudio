# Análisis de beta.cenzstudio.com (REA + inspección HTTP)

Fecha: 2026-12-04. Herramientas: REA `capture_browser_scenario` (Edge/Chromium 158 lanzado por REA),
REA `inspect_analysis_view`, `curl` sobre los bundles públicos y sondeo de rutas.

## Qué se observó (evidencia directa)

| Hecho | Evidencia |
|---|---|
| `/en/dashboard` sin sesión responde **307 → `/en`** (landing). | REA ev_581c28b1… paso `scenario_start`: `after_url = https://beta.cenzstudio.com/en`; `curl` 307. |
| Stack: **Next.js App Router + Turbopack**, detrás de **Cloudflare** (rocket-loader, challenge-platform, beacon). | REA ev_0f252763… 27 transacciones: `_next/static/chunks/turbopack-*.js`, `/cdn-cgi/challenge-platform/...`. |
| Auth: **NextAuth con Discord** ("Login with Discord"); `/api/auth/session` y `/api/auth/providers` → 200. | Árbol de accesibilidad de la landing; `curl`. |
| Rutas privadas existentes (307 sin sesión): `/dashboard`, `/dashboard/history`, `/dashboard/library`, `/dashboard/album`, `/dashboard/backup`, `/dashboard/account`, `/join-discord`, `/admin`. | Sondeo `curl`. `/dashboard/convert`, `/dashboard/roblox`, `/dashboard/subscription` → 404 (Convert vive en `/dashboard`). |
| El HTML de la landing incluye **todo el diccionario i18n** (next-intl) con los namespaces `nav, dashboard, convert, history, roblox, library, album, backup, status, payment, join_discord, common`. | Payload RSC (`self.__next_f.push`) decodificado: ~1000 cadenas. |
| Pagos: QRIS vía **Midtrans**; planes Free / 7 días / 30 días / 3 meses + "storage add-on" de backup. | Tabla de precios + `payment.*`, `backup.addon_*`. |

## Componentes clave (reconstruidos desde el diccionario)

- **Convert Audio** (`/dashboard`): pestañas *Pegar enlace* / *Subir archivo* (MP3 ≤200 MB), presets de velocidad
  (Slow/Default/Fast/Faster/Ultra/Custom), amplificación derivada de la velocidad ("1 dB menos por cada 0,1x"),
  bulk de hasta 5 filas, cuenta de subida, "Enviar a mapa" con comprobación de permisos, cuota diaria, consola
  `cenz — convert` con etapas CONVERT → UPLOAD → PUSH TO MAP, división automática en partes de 400 s.
- **History**: tabla paginada con fuente, estado (QUEUED…COMPLETED/FAILED), moderación (PENDING/ACCEPTED/REJECTED),
  asset IDs por parte, descarga OGG por parte, "Copiar en formato CENZ" (tabla Lua), velocidad normal in-game
  (1/velocidad), reintentar subida, borrar, *Send to map* (álbum/playlist, concesión de permiso de audio al universo,
  aviso si está pendiente de moderación), tiempos (descarga/proceso/total), auto-push al aceptar moderación.
- **Library**: selector de mapa, álbumes y canciones guardados en el DataStore del mapa; renombrar álbum, editar canción
  (título, velocidad 0.1–2.0, cover ID), mover entre álbumes, quitar, portada de álbum, búsqueda; conflictos CAS.
- **Album**: catálogo paginado (10 páginas máx.) con búsqueda y filtro YouTube/SoundCloud; botón *Convert* que prellena
  el conversor con la velocidad aceptada. En el original es contenido de pago (plan 3 meses).
- **Backup**: conectar juego (Universe ID + API key Open Cloud, comprobación de permisos), snapshots manuales y
  programados (diario/semanal), progreso/ETA, motivos de incompletos, descarga (.zip / .cenzbak), restaurar a mismo u
  otro juego (modo "dejar como está" o "reemplazar"), restaurar desde archivo subido, pestaña Data (incluir/excluir
  DataStores), DataStores ordenados (leaderboards) con nombre+scope, almacenamiento usado, desconectar (borra todo).
- **Roblox Account** (`/dashboard/account`): cuentas Personal / Grupo (User ID, Group ID, API key Assets R/W +
  asset-permissions:write), cuenta por defecto para subidas, revalidar, desvincular; pestaña **Map** (Universe ID +
  key con Data Store Read/Create/Update Entry + Messaging Service Publish, DataStore `CenzMusic_v1_Global`).

## Lo que NO se pudo ver

- **Ninguna pantalla autenticada**: el dashboard exige login con Discord y pertenencia al servidor de Discord. No
  introduje credenciales (por política no lo hago). Todo el UI del dashboard está reconstruido desde las cadenas
  i18n, no desde capturas: maquetación, colores y orden exactos del dashboard son **inferidos**.
- **Endpoints internos de la API** del dashboard: los chunks del dashboard no se cargan sin sesión, así que no se
  obtuvieron URLs ni formatos de petición/respuesta propios.
- **Formato exacto del DataStore `CenzMusic_v1_Global`** y la firma ("signature") de la librería: propietario y del
  lado servidor. El clon usa su propio esquema documentado.
- **Valores exactos de los presets** de velocidad (solo se ve "2.3x" en la animación de la landing y "0.43" in-game).
- Lógica de servidor (cola, cron, cifrado) solo se conoce por lo que la landing declara (AES-256-GCM, etc.).
