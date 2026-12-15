# Tool new_identity vía ControlPort de Tor (SIGNAL NEWNYM), opt-in

## Objetivo
Nueva tool `new_identity` que envía `SIGNAL NEWNYM` al ControlPort de Tor para que las conexiones nuevas, incluidas las sesiones con `session_id`, usen circuitos nuevos.
Desactivada por defecto; solo ControlPort en loopback; sin dependencias nuevas (cliente mínimo del protocolo de control con `node:net`).

## Criterios de Aceptación
- [x] Nuevas variables: `TOR_CONTROL_PORT` (vacío por defecto = tool deshabilitada; formato `host:port` o `port`, host por defecto `127.0.0.1`), `TOR_CONTROL_PASSWORD` (opcional), `TOR_CONTROL_COOKIE_PATH` (opcional; si falta, se usa `COOKIEFILE` de `PROTOCOLINFO`). Solo `lib/app/config.js` lee el entorno.
- [x] Un host de control que no sea loopback (`127.0.0.0/8`, `::1`, `localhost`) se rechaza al cargar la configuración: la cookie o la contraseña nunca viajan por la red.
- [x] Secuencia: `PROTOCOLINFO 1` → `AUTHENTICATE` (cookie en hex, contraseña entre comillas con escape, o vacío si el método es NULL) → `SIGNAL NEWNYM` → `QUIT`; éxito solo con `250 OK`. Cualquier `5xx` se devuelve como `isError:true` con el código y un mensaje legible, sin incluir la contraseña ni la cookie.
- [x] Sin `TOR_CONTROL_PORT`, `new_identity` devuelve `isError:true` explicando cómo activarla (`ControlPort 9051` + `CookieAuthentication 1` en `torrc`, y `TOR_CONTROL_PORT`).
- [x] Rate limit: si la última NEWNYM exitosa fue hace < 10 s, se responde sin contactar a Tor indicando los segundos que faltan (Tor ignora NEWNYM más frecuentes).
- [x] Timeout de conexión/respuesta acotado (≤ 5 s); conexión rechazada → error legible.
- [x] Anotaciones: {readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:false}; estado de `new_identity` (habilitada sí/no, nunca credenciales) visible en `server_status`.
- [x] El audit log y los errores nunca incluyen la contraseña, la cookie ni su ruta.
- [x] Tests sin Tor: servidor de control falso con `net.createServer` que cubre cookie, contraseña, NULL, `515 Authentication failed`, `552`, timeout, conexión rechazada y rate limit.
- [x] Arquitectura: cliente de control en `lib/shared/net/`, la feature lo recibe por `context`; `test/architecture.test.js` en verde.
- [x] Docs en el mismo diff: `README.md`, `README.en.md`, `docs/CLIENTS.md`, `docs/INSTALL.md` (3 variables + configuración de `torrc`), `SECURITY.md` (superficie del ControlPort, solo loopback, manejo de credenciales) y `CHANGELOG.md`.
- [x] Sin regresiones: `npm test`, `npm run lint`, `npm run check` en verde con Node 24.22.1.

## Plan de Slices
1. Red→Green: parsing y validación de config (`lib/app/config.js` + `test/shared/config.test.js`), con rechazo de host no loopback.
2. Red→Green: cliente del protocolo de control (`lib/shared/net/control.js`) contra el servidor falso: autenticación, NEWNYM, errores y timeout.
3. Red→Green: feature `lib/features/new-identity/` con rate limit, cableado en `lib/app/server.js`, registro en `lib/features/index.js` y campo en `server_status`.
4. Docs + `SECURITY.md` + refactor con la suite en verde.

## Alcance de Archivos
- lib/app/config.js
- lib/app/server.js
- lib/shared/net/control.js
- lib/features/new-identity/index.js
- lib/features/index.js
- lib/features/server-status/index.js
- test/shared/config.test.js
- test/shared/control.test.js
- test/features/new-identity.test.js
- test/features/server.test.js
- test/features/server-status.test.js
- test/entrypoint.test.js
- test/support.js
- scripts/doctor.js
- README.md
- README.en.md
- docs/CLIENTS.md
- docs/INSTALL.md
- SECURITY.md
- CHANGELOG.md

## Evidencia de Pruebas
```bash
export PATH=$HOME/.nvm/versions/node/v24.22.1/bin:$PATH
npm test && npm run lint && npm run check
python3 ~/.hermes/skills/software-development/odd-protocol/scripts/odd_check.py gate --repo . --mode branch --base feat/tool-annotations-status --kind feature --task odd/tasks/control-port-new-identity.md
```

## Notas de Evidencia
- Suite con Node 24.22.1: 116/116 pass, 0 fail (base 90 de `feat/tool-annotations-status`); `npm run lint` y `npm run check` exit 0.
- Alcance ampliado (forzoso): `test/entrypoint.test.js` (7 a 8 tools) y `test/features/server-status.test.js` (nuevo campo `new_identity_enabled`).
- Verificado por stdio con el `index.js` real (sin Tor de control): sin `TOR_CONTROL_PORT` la tool devuelve `isError` con instrucciones; con `127.0.0.1:1` devuelve «connection refused» legible; con `10.0.0.5:9051` el proceso se niega a arrancar.
- NO probado: NEWNYM contra un ControlPort de Tor real (este host solo expone el SOCKS 9050); `SAFECOOKIE` (no implementado, error explícito); ControlPort escuchando en `::1`; CI remota de GitHub.
