# fetch_page con salida Markdown legible del contenido principal

## Objetivo
`fetch_page` acepta `format: "text" | "markdown" | "html"`; `markdown` devuelve el contenido principal con títulos, listas, código y enlaces absolutos, para ahorrar tokens y conservar la estructura.
Por defecto sigue siendo `text`, sin dependencias nuevas (reutiliza el parser de `lib/shared/html/`).

## Criterios de Aceptación
- [x] Nuevo parámetro `format` (enum `text|markdown|html`, por defecto `text`). `raw:true` sigue funcionando como alias de `html`; `raw:true` con `format` distinto de `html` → error de validación.
- [x] Sin `format` ni `raw`, la salida es byte a byte igual que hoy (test de regresión sobre los fixtures existentes).
- [x] `markdown` usa el elemento `main`, después `article` y si no `body`, y descarta `script`, `style`, `noscript`, `nav`, `header`, `footer`, `aside`, `form` y `svg`.
- [x] Conversión: `h1`–`h6` → `#`–`######`; `p` → párrafo; `ul/ol/li` → `-` / `1.`, con anidación por sangría; `a[href]` → `[texto](url absoluta)` resuelta contra la URL final tras redirecciones; `pre/code` → bloques de código con backticks; `strong/em` → `**`/`_`; `img[alt]` → `![alt](url absoluta)`; `blockquote` → `>`; tablas simples → tabla GFM; entidades decodificadas; nunca más de 2 saltos de línea seguidos.
- [x] `javascript:`, `data:` y hrefs vacíos se emiten como texto plano, sin enlace.
- [x] Respeta el límite de salida actual (`MAX_OUTPUT_CHARACTERS`) y `TOR_MAX_RESPONSE_BYTES`.
- [x] Funciona igual en sesiones (`session_id`) y en `.onion`.
- [x] Tests de unidad con fixtures HTML (página de noticias con nav/footer, documentación con código, tabla, enlaces relativos tras redirección, HTML malformado) y prueba de integración de la tool con `createTestContext()`.
- [x] Docs en el mismo diff: `README.md`, `README.en.md`, `docs/CLIENTS.md` (parámetro `format` con ejemplo) y `CHANGELOG.md`.
- [x] Sin regresiones: `npm test`, `npm run lint`, `npm run check` en verde con Node 24.22.1.

## Plan de Slices
1. Red→Green: `lib/shared/html/markdown.js` (`htmlToMarkdown(html, baseUrl)`) con los fixtures de unidad.
2. Red→Green: parámetro `format` en `lib/features/fetch-page/schema.js` e `index.js`, con alias `raw` y regresión de `text`; la URL final se toma de la respuesta para resolver los enlaces.
3. Docs + refactor con la suite en verde.

## Alcance de Archivos
- lib/shared/html/markdown.js
- lib/shared/html/elements.js
- lib/shared/html/text.js
- lib/features/fetch-page/index.js
- lib/features/fetch-page/schema.js
- test/shared/markdown.test.js
- test/features/network-tools.test.js
- test/features/schemas.test.js
- test/features/server.test.js
- README.md
- README.en.md
- docs/CLIENTS.md
- CHANGELOG.md

## Evidencia de Pruebas
```bash
export PATH=$HOME/.nvm/versions/node/v24.22.1/bin:$PATH
npm test && npm run lint && npm run check
python3 ~/.hermes/skills/software-development/odd-protocol/scripts/odd_check.py gate --repo . --mode branch --base feat/control-port-new-identity --kind feature --task odd/tasks/fetch-page-markdown-output.md
```

## Evidencia de implementación
- Slice 1 `06b019f`: `lib/shared/html/markdown.js` + `test/shared/markdown.test.js` (17 tests: noticias, documentación, tabla, enlaces tras redirección, `.onion`, malformado, lineal con 9 entradas patológicas).
- Slice 2: `format` en `schema.js`/`index.js`; tests en `network-tools.test.js` (regresión de `text`/`raw`, redirección, sesión, JSON, límites), `schemas.test.js` y `server.test.js` (tools/list expone el enum).
- Smoke real por Tor (stdio, `index.js`): `format: "markdown"` sobre check.torproject.org devuelve Markdown con enlaces absolutos; `raw: true` + `format: "markdown"` → `isError` de validación.
- Decisiones propias dentro del contrato: respuestas no HTML (JSON, texto plano) se devuelven sin convertir; si `main` (o `article`) queda vacío se pasa al siguiente candidato; varios `article` de primer nivel se renderizan todos; enlaces solo `#fragmento` salen como texto plano; solo se enlazan `http(s):` y `mailto:`.
- No probado: fetch real a un `.onion` con `format: "markdown"` (solo la resolución de URL base `.onion` en unitario); páginas reales grandes más allá de check.torproject.org; CI remota de GitHub.
- Limitación conocida (decisión cerrada del contrato): `header` se descarta incluso dentro de `article`/`main`, por lo que un `h1` que viva en un elemento `header` no aparece.
