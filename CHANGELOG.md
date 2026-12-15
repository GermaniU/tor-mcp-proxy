# Changelog

Todos los cambios relevantes de este proyecto se documentan aquí. El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [Versionado Semántico](https://semver.org/lang/es/).

---

## [Unreleased]

### Seguridad
- Versión mínima de Node.js: 22.23.4, 24.22.1 o 26.12.1. Las anteriores confían en `emSign ECC Root CA - G3` y no bloquean las claves de las intermedias eMudhra comprometidas, así que un nodo de salida de Tor podría suplantar sitios HTTPS. El servidor se niega a arrancar en un runtime sin corregir: escribe el motivo en stderr, termina con código 1 y deja stdout limpio. `npm run doctor` y la suite de tests también lo verifican. La CI prueba 22.23.4, 24.22.1, 26.12.1 y el último 24.x con `check-latest`.
- Dependencias transitivas corregidas en el lockfile: `body-parser` 2.4.0 (GHSA-27r3-jxmh-p828), `fast-uri` 3.1.9 y `qs` 6.16.1. `undici` sube a `^8.12.3` (GHSA-4qv8-2p9j-2685, GHSA-f72v-6w45-q472, GHSA-xjj6-f33q-929c). Los overrides de `proxy-addr` e `ip-address` y su condición de retiro están en `SECURITY.md`.
- Auditoría de dependencias en verde (`npm audit --omit=dev --audit-level=high`): se refrescan en el lockfile tres dependencias transitivas de `@modelcontextprotocol/sdk`, sin cambiar `package.json` ni añadir overrides. `cross-spawn` 7.0.6 → 7.1.2 (crítico; corregido en 7.1.1; GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f), `hono` 4.13.12 → 4.13.26 (corregido en 4.13.16; GHSA-46wx-v44x-9hh2, GHSA-4h7h-rv7c-7m2v, GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq, GHSA-3gg2-335m-rxc6) y `@hono/node-server` 2.1.1 → 2.1.11 (corregido en 2.1.6; GHSA-rmxm-3fg6-px4f, GHSA-jpvv-r467-5p4w, GHSA-qv5m-9pm6-hqp3).

### Changed
- `check_exit_ip` consulta `https://check.torproject.org/api/ip` (antes api.ipify.org) y confirma que la salida es Tor: `Exit IP: x.x.x.x (Tor confirmed)`. Si `IsTor` es `false`, devuelve `isError: true` (fail-closed). No compara con la IP real, así que no hay tráfico fuera de Tor. `npm run smoke` verifica ambas tools.

### Documentación y estructura alineadas con mcp-memory
- El README principal está ahora en español, con espejo en inglés en `README.en.md`.
- Nuevos `docs/INSTALL.md` (instalación por sistema operativo y todas las variables) y `docs/CLIENTS.md` (configuración por cliente y referencia de las tools).
- `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`, `SECURITY.md` y `CLAUDE.md` están ahora en español.

### Added
- `fetch_page` acepta `format: "text" | "markdown" | "html"` (por defecto `text`, con la salida idéntica a la anterior). `markdown` devuelve el contenido principal (`main`, luego `article`, luego `body`; sin `nav`, `header`, `footer`, `aside`, `form`, `script`, `style`, `noscript` ni `svg`) con títulos, listas, bloques de código, tablas GFM y enlaces e imágenes absolutos, resueltos contra la URL final tras las redirecciones. Conversor propio `htmlToMarkdown` en `lib/shared/html/markdown.js`, sin dependencias y de tiempo lineal. `raw: true` pasa a ser un alias de `format: "html"`; combinarlo con otro formato es un error de validación. Las respuestas que no son HTML (JSON, texto plano) se devuelven sin tocar. Ver `docs/CLIENTS.md`.
- Nueva tool `new_identity` (opt-in): envía `SIGNAL NEWNYM` al ControlPort de Tor para que las conexiones nuevas, incluidas las de sesiones con `session_id`, usen circuitos nuevos. Desactivada por defecto; requiere `TOR_CONTROL_PORT` (y opcionalmente `TOR_CONTROL_PASSWORD` / `TOR_CONTROL_COOKIE_PATH`). Cliente propio del protocolo de control con `node:net` (sin dependencias), solo loopback (cualquier otro host se rechaza al cargar la configuración), timeout ≤ 5 s y límite local de 10 s entre señales. Soporta cookie, contraseña y `NULL`; los errores y el log de auditoría nunca incluyen credenciales ni la ruta de la cookie. Ver `SECURITY.md`.
- `server_status` incluye `new_identity_enabled` (booleano; nunca el puerto ni las credenciales). `npm run doctor` muestra el estado del ControlPort.
- Anotaciones MCP (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) en las 7 tools. `fetch_page` es `destructiveHint: true` porque acepta POST/PUT/PATCH. Tabla en `docs/CLIENTS.md#anotaciones-mcp`.
- Nueva tool `server_status`: configuración efectiva saneada (SOCKS sin credenciales, límites, sesiones activas y si el log de auditoría está activo, sin su ruta) y sonda TCP local al SOCKS (≤ 3 s). No hace peticiones HTTP.
- `structuredContent` y `outputSchema` en `check_exit_ip` y `server_status`; el texto se mantiene para clientes sin soporte.
- `npm run doctor`: diagnóstico del entorno. Verifica Node.js, el directorio de descargas, que Tor escuche, que el tráfico salga realmente por Tor y que cada llamada use un circuito distinto.
- `npm run smoke`: prueba de punta a punta contra Tor real, con el servidor arrancado por stdio.
- `npm run lint` con ESLint, que se ejecuta en la CI como job previo a los tests.
- Workflow de release: al publicar un tag `v*` se ejecutan los tests y se crea la GitHub Release.

---

## [0.3.0] — 2026-10-03

Primera versión pública.

### Seguridad y privacidad
- **Sin fugas de DNS.** Los hostnames ya no se resuelven localmente; los resuelve Tor. El comportamiento anterior sigue disponible con `TOR_LOCAL_DNS_CHECK=true`, solo para proxies que no son Tor.
- **Las cookies de sesión se limitan a su dominio y su ruta** (tough-cookie, RFC 6265). Antes, una sesión enviaba todas sus cookies a cualquier host, incluso tras redirecciones a otros sitios.
- **`download_file` solo escribe dentro de `TOR_DOWNLOAD_DIR`** (por defecto `~/Downloads/tor-mcp-proxy`). Nunca sobrescribe archivos y rechaza las rutas ocultas y los symlinks que salen del directorio. Antes podía sobrescribir archivos del directorio de trabajo, incluido el propio código del servidor.
- `download_file` ya no acepta HTML ni SVG.
- El User-Agent por defecto es ahora el de Tor Browser, en lugar del de Chrome.
- Las redirecciones de `search_onion` pasan las mismas validaciones que el resto de peticiones.
- El log de auditoría se crea con permisos `0600`.
- undici se actualiza a 8.11.2 para corregir advisories publicados.

### Fixed
- Las redirecciones se comportan como en un navegador: un `POST` pasa a ser `GET`, sin cuerpo, con 301, 302 y 303.
- El TLS relajado para `.onion` funciona en todas las tools y en cada salto de redirección.
- `download_file` reintenta las respuestas bloqueadas. Antes, una página 403 se reportaba como tipo de contenido no permitido.
- En modo sesión ya no se reintentan los bloqueos con el mismo circuito.
- Las sesiones expiran tras 30 minutos **de inactividad**, como dice la documentación, y no 30 minutos después de crearse.
- Ahora se respeta `TOR_MAX_DOWNLOAD_BYTES`.
- La extracción de enlaces maneja etiquetas anidadas, entidades HTML, atributos sin comillas y enlaces relativos (con el nuevo parámetro `base_url`).
- Los enlaces de resultados de DuckDuckGo se desenvuelven a su URL real.

### Internal
- Arquitectura vertical slice: `lib/features/<tool>/` sobre un núcleo compartido (`lib/shared/`), con inyección de dependencias desde una única raíz de composición (`lib/app/`).
- El análisis de HTML es lineal, así que una página hostil ya no puede bloquear el servidor.
- Tests de punta a punta de cada tool contra un servidor HTTP local (sin Tor), un test del protocolo MCP y un test de arquitectura.
- La CI se ejecuta en Node 22 y 24 y corre `npm audit`.

---

## [0.2.0]

### Added
- Sesiones persistentes, `POST`/`PUT`/`PATCH`, y las tools `search_onion`, `download_file`, `extract_links` y `page_metadata`.

---

## [0.1.0]

### Added
- Primera versión: `fetch_page` y `check_exit_ip` por Tor, con aislamiento de circuito por petición, reintentos y soporte para `.onion`.
