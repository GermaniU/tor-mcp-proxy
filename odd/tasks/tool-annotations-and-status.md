# Anotaciones MCP, check_exit_ip con confirmación Tor y tool server_status

## Objetivo
Las 6 tools declaran anotaciones MCP honestas; `check_exit_ip` confirma que la salida es Tor y devuelve salida estructurada; nueva tool `server_status` informa la configuración efectiva saneada y si el SOCKS de Tor es alcanzable.
Sin tráfico fuera de Tor, sin nuevas dependencias y sin variables `TOR_*` nuevas.

## Criterios de Aceptación
- [x] Cada tool en `lib/features/*/index.js` declara `definition.annotations` con estos valores exactos:
      `fetch_page` {readOnlyHint:false, destructiveHint:true, idempotentHint:false, openWorldHint:true} (acepta POST/PUT/PATCH);
      `check_exit_ip` {readOnlyHint:true, openWorldHint:true, idempotentHint:false};
      `search_onion` {readOnlyHint:true, openWorldHint:true, idempotentHint:false};
      `download_file` {readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:true};
      `extract_links` y `page_metadata` {readOnlyHint:true, openWorldHint:false, idempotentHint:true};
      `server_status` {readOnlyHint:true, openWorldHint:false, idempotentHint:true}.
- [x] Un test de protocolo (`tools/list` vía `startServer()`) verifica las anotaciones de las 7 tools.
- [x] `check_exit_ip` consulta `https://check.torproject.org/api/ip` (respuesta `{"IsTor":bool,"IP":string}`) por Tor; con `IsTor:true` devuelve éxito con texto `Exit IP: 185.220.101.20 (Tor confirmed)` (IP de ejemplo) y `structuredContent: {ip, is_tor:true}` + `outputSchema`.
- [x] Con `IsTor:false` devuelve `isError:true` con un aviso explícito de que el tráfico NO sale por Tor (fail-closed: nunca se presenta como éxito).
- [x] JSON inválido o con forma incorrecta sigue devolviendo los errores actuales; el reintento ante 403/429/5xx se conserva.
- [x] `server_status` devuelve texto + `structuredContent` con: `version`, `socks` (`host:port`, SIN usuario/contraseña aunque `TOR_SOCKS5` los traiga), `socks_reachable` (bool, sonda TCP local con timeout ≤ 3 s), `rotate_identity`, `max_retries`, `request_timeout_ms`, `max_response_bytes`, `max_download_bytes`, `active_sessions`, `audit_log_enabled` (bool, nunca la ruta).
- [x] `server_status` no realiza ninguna petición HTTP ni por Tor ni directa; solo la sonda TCP al SOCKS.
- [x] Arquitectura intacta: la feature recibe datos y sonda por `context` (composition root en `lib/app/server.js`), no lee `process.env`, no importa `undici`, `node:net` ni otra feature; `test/architecture.test.js` en verde.
- [x] Regla anti-drift: `README.md`, `README.en.md`, `docs/CLIENTS.md` (referencia de `server_status` y del nuevo comportamiento de `check_exit_ip`) y `CHANGELOG.md` (`[Unreleased]`) actualizados en el mismo diff.
- [x] Sin regresiones: `npm test`, `npm run lint`, `npm run check` en verde con Node 24.22.1.

## Plan de Slices
1. Red→Green: test de protocolo de anotaciones; añadir `annotations` a las 6 tools existentes.
2. Red→Green: helper `structuredSuccess(text, data)` en `lib/shared/mcp/results.js`; `check_exit_ip` sobre check.torproject.org con `outputSchema`; tests con `createTestContext()` para IsTor true/false/JSON inválido/403 con reintento.
3. Red→Green: sonda TCP del SOCKS en `lib/shared/net/tor.js` (o módulo nuevo en `lib/shared/net/`) inyectada desde `lib/app/server.js` junto al resumen saneado de config; feature `lib/features/server-status/`; tests de saneado de credenciales y de no-HTTP.
4. Docs (README ES/EN, CLIENTS, CHANGELOG) + refactor con la suite en verde.

## Alcance de Archivos
- lib/features/index.js
- lib/features/fetch-page/index.js
- lib/features/check-exit-ip/index.js
- lib/features/search-onion/index.js
- lib/features/download-file/index.js
- lib/features/extract-links/index.js
- lib/features/page-metadata/index.js
- lib/features/server-status/index.js
- lib/shared/mcp/results.js
- lib/shared/net/tor.js
- lib/app/server.js
- test/support.js
- test/features/server.test.js
- test/features/network-tools.test.js
- test/features/server-status.test.js
- test/shared/tor.test.js
- test/shared/results.test.js
- test/entrypoint.test.js
- scripts/smoke.js
- README.md
- README.en.md
- docs/CLIENTS.md
- CHANGELOG.md
- odd/tasks/tool-annotations-and-status.md
- odd/tasks/control-port-new-identity.md
- odd/tasks/fetch-page-markdown-output.md
- odd/backlog/analisis-competencia-2026-12.md

## Evidencia de Pruebas
```bash
export PATH=$HOME/.nvm/versions/node/v24.22.1/bin:$PATH
npm test && npm run lint && npm run check
python3 ~/.hermes/skills/software-development/odd-protocol/scripts/odd_check.py gate --repo . --mode branch --base origin/main --kind feature --task odd/tasks/tool-annotations-and-status.md
```
