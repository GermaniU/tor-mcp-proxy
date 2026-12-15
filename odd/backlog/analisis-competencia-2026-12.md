# Análisis de proyectos similares y backlog de mejoras — 2026-12-12

Origen: Germani (Desktop). Fuente: READMEs públicos leídos sin clonar. Base comparada: `origin/main` 16344e6 (v0.3.0 + PR #9).

## Proyectos revisados

| Proyecto | Stack | ⭐ | Qué es | Relación |
|---|---|---|---|---|
| rushikeshmore/tor-mcp | Python | 2 | Proxy Tor MCP, 4 tools (`tor_private_fetch`, `tor_check_anonymity`, `tor_new_identity`, `tor_privacy_status`) | Competidor directo |
| globalion/tor-mcp | TS/Docker | 1 | Igual, pero SaaS alojado (API key) | Directo; Glama lo lista como "Tor MCP Proxy" |
| TryCaspian/tor-for-agents | Python | 5 | Overlay de agentes: `.onion` por agente, grupos cifrados, fetch/browse, 14 tools MCP | Parcial |
| Boti-Ormandi/tor-browser-mcp | Python | 1 | Tor Browser real vía Marionette; NEWNYM, exit pinning, grupos de capacidades | Más pesado |
| maximilianromer/Onion-Search-MCP | Python | 29 | DDG + Tor Browser real (Selenium) + TUI; búsqueda en dos pasos | Búsqueda/fetch |
| badchars/darknet-mcp-server | TS (npm) | 562 | 66 tools de threat intel | Modelo de distribución |
| JacobJandon/OnionClaw | Python | 120 | 17 buscadores `.onion` + pipeline OSINT | Multi-buscador |
| apurvsinghgautam/robin | Python | — | OSINT dark web con LLM | Referencia |

## Lo que ya hacemos mejor

- Circuito aislado por llamada con reintento automático ante 403/429/5xx (los demás dependen de NEWNYM manual).
- Sesiones con cookie jar por dominio, protección SSRF, descargas confinadas, `npm run doctor`.
- Fail-closed: nunca hay ruta directa.

## Backlog priorizado

| # | Mejora | Inspiración | Estado |
|---|---|---|---|
| 1 | Anotaciones MCP (`readOnlyHint`, `openWorldHint`, …) en todas las tools | Spec MCP | Contrato `odd/tasks/tool-annotations-and-status.md` |
| 2 | `check_exit_ip` con confirmación Tor (check.torproject.org) y salida estructurada | rushikeshmore, tor-for-agents | Mismo contrato |
| 3 | Tool `server_status` (config efectiva saneada + SOCKS alcanzable) | `tor_privacy_status`, `darknet_list_sources` | Mismo contrato |
| 4 | `new_identity` vía ControlPort (SIGNAL NEWNYM), opt-in | 4 de 4 competidores directos | Contrato `odd/tasks/control-port-new-identity.md` |
| 5 | `fetch_page` con `format: markdown` (contenido principal, enlaces absolutos) | Onion-Search (Trafilatura), tor-for-agents | Contrato `odd/tasks/fetch-page-markdown-output.md` |
| 6 | Búsqueda en dos pasos (resultados indexados + fetch por índice) | Onion-Search `get_sources`/`fetch_pages` | Backlog |
| 7 | Grupos de capacidades (`TOR_TOOLS=core,download,…`) | tor-browser-mcp `--caps` | Backlog |
| 8 | Publicación npm (`npx`) + MCP Registry/Glama; reclamar el nombre | darknet-mcp-server | **Decisión de Germani**: `package.json` tiene `"private": true` |
| 9 | Modo CLI `--tool <name> '<json>'` | darknet-mcp-server | Backlog |
| 10 | Exit country pinning (`ExitNodes {cc}`) vía ControlPort, opt-in | tor-browser-mcp | Backlog, depende de #4 |
| 11 | Búsqueda multi-motor `.onion` (Ahmia, …) con detección de motores caídos | OnionClaw | Backlog |

## Descartado (contradice `SECURITY.md`)

- Routing directo por patrón de URL (rushikeshmore): rompe fail-closed.
- Comparar IP real vs. IP de salida: exige una petición directa fuera de Tor.
- Modelo SaaS (globalion): todo el tráfico pasa por un tercero.
- MITM / JS de chrome sin restricción (tor-browser-mcp `unsafe`).
- Tor Browser completo vía Selenium: otro producto; queda documentado como limitación de huella TLS.
