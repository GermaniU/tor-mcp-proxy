# fetch_page con salida Markdown legible del contenido principal

## Objetivo
`fetch_page` acepta `format: "text" | "markdown" | "html"`; `markdown` devuelve el contenido principal con títulos, listas, código y enlaces absolutos, para ahorrar tokens y conservar la estructura.
Por defecto sigue siendo `text`, sin dependencias nuevas (reutiliza el parser de `lib/shared/html/`).

## Criterios de Aceptación
- [ ] Nuevo parámetro `format` (enum `text|markdown|html`, por defecto `text`). `raw:true` sigue funcionando como alias de `html`; `raw:true` con `format` distinto de `html` → error de validación.
- [ ] Sin `format` ni `raw`, la salida es byte a byte igual que hoy (test de regresión sobre los fixtures existentes).
- [ ] `markdown` usa el elemento `main`, después `article` y si no `body`, y descarta `script`, `style`, `noscript`, `nav`, `header`, `footer`, `aside`, `form` y `svg`.
- [ ] Conversión: `h1`–`h6` → `#`–`######`; `p` → párrafo; `ul/ol/li` → `-` / `1.`, con anidación por sangría; `a[href]` → `[texto](url absoluta)` resuelta contra la URL final tras redirecciones; `pre/code` → bloques de código con backticks; `strong/em` → `**`/`_`; `img[alt]` → `![alt](url absoluta)`; `blockquote` → `>`; tablas simples → tabla GFM; entidades decodificadas; nunca más de 2 saltos de línea seguidos.
- [ ] `javascript:`, `data:` y hrefs vacíos se emiten como texto plano, sin enlace.
- [ ] Respeta el límite de salida actual (`MAX_OUTPUT_CHARACTERS`) y `TOR_MAX_RESPONSE_BYTES`.
- [ ] Funciona igual en sesiones (`session_id`) y en `.onion`.
- [ ] Tests de unidad con fixtures HTML (página de noticias con nav/footer, documentación con código, tabla, enlaces relativos tras redirección, HTML malformado) y prueba de integración de la tool con `createTestContext()`.
- [ ] Docs en el mismo diff: `README.md`, `README.en.md`, `docs/CLIENTS.md` (parámetro `format` con ejemplo) y `CHANGELOG.md`.
- [ ] Sin regresiones: `npm test`, `npm run lint`, `npm run check` en verde con Node 24.22.1.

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
