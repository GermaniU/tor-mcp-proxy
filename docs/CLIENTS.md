# Conectar tu cliente MCP

Tor MCP Proxy es un servidor MCP por **stdio**: el cliente lo arranca como un proceso con `node /ruta/absoluta/a/tor-mcp-proxy/index.js`. Usa siempre una ruta **absoluta**. Tienes los snippets listos en [`examples/`](../examples/).

Antes de conectar, comprueba que todo esté bien con `npm run doctor`.

---

## Claude Code

```bash
claude mcp add tor-proxy --scope user -- node /ruta/absoluta/a/tor-mcp-proxy/index.js
```

Para pasar variables de entorno:

```bash
claude mcp add tor-proxy --scope user \
  -e TOR_DOWNLOAD_DIR=/ruta/a/descargas \
  -- node /ruta/absoluta/a/tor-mcp-proxy/index.js
```

Para verificar:

```bash
claude mcp list
# tor-proxy: node /ruta/.../index.js - ✓ Connected
```

Las tools aparecen en las sesiones nuevas.

---

## Claude Desktop

Edita `claude_desktop_config.json`, que está en:
- macOS: `~/Library/Application Support/Claude/`;
- Windows: `%APPDATA%\Claude\`.

```json
{
  "mcpServers": {
    "tor-proxy": {
      "command": "node",
      "args": ["/ruta/absoluta/a/tor-mcp-proxy/index.js"],
      "env": {
        "TOR_DOWNLOAD_DIR": "/ruta/absoluta/a/descargas"
      }
    }
  }
}
```

Reinicia Claude Desktop después de guardar.

---

## Cursor

Ve a Settings → MCP Servers → Add new MCP Server, o edita `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "tor-proxy": {
      "command": "node",
      "args": ["/ruta/absoluta/a/tor-mcp-proxy/index.js"]
    }
  }
}
```

---

## OpenCode

Edita `opencode.json` en tu proyecto o `~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "tor-proxy": {
      "type": "local",
      "command": ["node", "/ruta/absoluta/a/tor-mcp-proxy/index.js"]
    }
  }
}
```

---

## Otros clientes MCP

Cualquier cliente que pueda lanzar un servidor MCP por stdio funciona. Solo necesita:
- **comando:** `node`;
- **argumento:** la ruta absoluta a `index.js`;
- **variables de entorno** (opcionales): las de [`INSTALL.md`](INSTALL.md#variables-de-entorno).

---

## Referencia de tools

### `fetch_page`

Descarga una página por Tor y devuelve su texto limpio, el contenido principal en Markdown o el HTML crudo.

| Parámetro | Tipo | Default | Descripción |
|---|---|---|---|
| `url` | string | — | URL HTTP(S) o `.onion`. |
| `format` | `text` \| `markdown` \| `html` | `text` | Formato de salida. `text` es el texto plano de siempre; `markdown` devuelve el contenido principal con estructura (ver abajo); `html` devuelve el HTML crudo. |
| `raw` | boolean | `false` | Alias de `format: "html"`. Combinar `raw: true` con `format: "text"` o `"markdown"` es un error de validación. |
| `method` | `GET` \| `POST` \| `PUT` \| `PATCH` | `GET` | Método HTTP. |
| `body` | string | — | Cuerpo de la petición. Es obligatorio si el método no es GET y no se permite con GET. |
| `content_type` | string | — | Obligatorio si el método no es GET. Valores admitidos: `application/x-www-form-urlencoded`, `application/json`, `text/plain` y `multipart/form-data`. |
| `session_id` | string | — | Reutiliza el mismo circuito y las mismas cookies entre llamadas. |

- Rechaza las respuestas binarias (imágenes, PDFs, …). Para esos casos usa `download_file`.
- **`format: "markdown"`** (ahorra tokens y conserva la estructura):
  - Usa el elemento `main`; si no existe, todos los `article` de primer nivel; si no, `body`. Si el elegido queda vacío, pasa al siguiente.
  - Descarta `script`, `style`, `noscript`, `nav`, `header`, `footer`, `aside`, `form` y `svg`. Ojo: un `<header>` dentro de un `article` también se descarta, así que un título que viva ahí no aparece.
  - Convierte `h1`–`h6` a `#`, listas a `-` / `1.` con sangría anidada, `pre/code` a bloques con backticks (con el lenguaje si hay `class="language-x"`), `strong`/`em` a `**`/`_`, `blockquote` a `>`, tablas simples a tablas GFM, `img` con `alt` a `![alt](url)` y los enlaces a `[texto](url absoluta)`.
  - Los enlaces e imágenes relativos se resuelven contra la **URL final** (tras las redirecciones), no contra la pedida. `javascript:`, `data:`, los hrefs vacíos y los que son solo `#fragmento` salen como texto plano.
  - Solo convierte HTML: si la respuesta es JSON, texto plano u otro tipo textual, la devuelve tal cual.
  - Respeta los mismos límites que el resto de formatos: `TOR_MAX_RESPONSE_BYTES` para la descarga y 60 000 caracteres de salida. Funciona igual con `session_id` y con `.onion`.

  ```json
  { "url": "https://example.com/docs/intro", "format": "markdown" }
  ```
- Sigue las redirecciones como un navegador: un POST pasa a ser GET con 301, 302 y 303. Vuelve a validar cada salto y **bloquea cualquier salto de `.onion` a clearnet**.
- **Sesiones:**
  - Cada `session_id` tiene su propio circuito y su propio jar de cookies, separadas por dominio.
  - La sesión expira tras 30 minutos sin uso. Como máximo hay 100 sesiones a la vez.
  - Dentro de una sesión, una respuesta bloqueada **no** se reintenta con otro nodo, porque cambiar de nodo rompería la sesión. Solo se reintentan los errores de red.

### `check_exit_ip`

No recibe parámetros. Consulta `https://check.torproject.org/api/ip` por un circuito nuevo y confirma que la salida es de Tor.

- **Salida normal:** `Exit IP: x.x.x.x (Tor confirmed)`, más `structuredContent` con `{ "ip": "x.x.x.x", "is_tor": true }`.
- **Si el tráfico NO sale por Tor** (`IsTor: false`): devuelve `isError: true` con un aviso explícito. Nunca se presenta como éxito.
- No compara con tu IP real, porque eso exigiría tráfico directo fuera de Tor.
- Mantiene los reintentos ante 403, 429 y 5xx con un circuito nuevo.

### `search_onion`

| Parámetro | Tipo | Default | Descripción |
|---|---|---|---|
| `query` | string | — | Texto a buscar, de 1 a 500 caracteres. |
| `limit` | entero | `20` | Número de resultados, de 1 a 50. |

Busca en el servicio `.onion` oficial de DuckDuckGo, así que la búsqueda nunca sale de Tor. Los resultados pueden ser sitios clearnet o `.onion`.

### `download_file`

| Parámetro | Tipo | Descripción |
|---|---|---|
| `url` | string | URL del archivo. |
| `output_path` | string | Ruta **relativa** dentro de `TOR_DOWNLOAD_DIR`, por ejemplo `informes/q3.pdf`. |

- Nunca sobrescribe archivos.
- Cada parte de la ruta debe empezar por letra, dígito o `_`, y solo puede contener letras, dígitos, `.`, `_`, `-` y espacios.
- **Tipos permitidos:** PDF, documentos de Office, PNG/JPEG/GIF/WebP, ZIP/TAR/GZIP/BZIP2/7z/RAR, texto plano, CSV, JSON y XML. Rechaza HTML, SVG y ejecutables.

### `extract_links`

| Parámetro | Tipo | Default | Descripción |
|---|---|---|---|
| `html` | string | — | HTML a analizar, hasta 500 kB. |
| `filter_onion` | boolean | `true` | Devuelve solo los enlaces `.onion`. |
| `base_url` | string | — | Sirve para resolver enlaces relativos. Sin este parámetro, los enlaces relativos se descartan. |

### `page_metadata`

| Parámetro | Tipo | Descripción |
|---|---|---|
| `html` | string | HTML a analizar. |
| `url` | string | URL de la página (opcional). Sirve para clasificar los enlaces en internos o externos. |

### `server_status`

No recibe parámetros y no hace ninguna petición HTTP: solo una sonda TCP local al puerto SOCKS (máximo 3 segundos). Devuelve texto y `structuredContent` con:

| Campo | Descripción |
|---|---|
| `version` | Versión del servidor. |
| `socks` | `host:puerto` del SOCKS de Tor, **sin usuario ni contraseña** aunque `TOR_SOCKS5` los incluya. |
| `socks_reachable` | `true` si el puerto SOCKS acepta conexiones TCP. |
| `rotate_identity` | Valor efectivo de `TOR_ROTATE_IDENTITY`. |
| `max_retries`, `request_timeout_ms`, `max_response_bytes`, `max_download_bytes` | Límites efectivos. |
| `active_sessions` | Sesiones de `fetch_page` vigentes. |
| `audit_log_enabled` | `true` si el log de auditoría está activo. Nunca se muestra la ruta. |
| `new_identity_enabled` | `true` si `TOR_CONTROL_PORT` está configurado (la tool `new_identity` está activa). Nunca se muestran el puerto, la contraseña ni la cookie. |

### `new_identity`

No recibe parámetros. Envía `SIGNAL NEWNYM` al ControlPort de Tor para que las **conexiones nuevas** usen circuitos nuevos. Está **desactivada por defecto**: sin `TOR_CONTROL_PORT` devuelve `isError: true` con las instrucciones para activarla (ver [`INSTALL.md`](INSTALL.md#activar-new_identity-controlport-de-tor)).

- **Alcance:** NEWNYM es global para todo el proceso de Tor. Las sesiones con `session_id` también cambian de circuito en sus siguientes conexiones, así que una sesión puede perder su continuidad de IP. No se impide: es lo que pide quien llama a la tool.
- **Rate limit:** Tor ignora NEWNYM si llegan con menos de 10 s de diferencia. Si la última señal exitosa fue hace menos, la tool responde sin contactar a Tor e indica los segundos que faltan.
- **Errores:** conexión rechazada, timeout (máx. 5 s), credenciales inválidas (`515`) o señal rechazada (`552`) se devuelven como `isError: true` con un mensaje legible. Nunca incluyen la contraseña, la cookie ni su ruta.
- Después de llamarla, `check_exit_ip` permite verificar el nuevo nodo de salida (Tor puede tardar unos segundos en aplicarlo).

### Anotaciones MCP

Cada tool declara anotaciones para que el cliente decida qué puede aprobar sin preguntar:

| Tool | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` |
|---|---|---|---|---|
| `fetch_page` | no | **sí** (acepta POST/PUT/PATCH) | no | sí |
| `check_exit_ip` | sí | — | no | sí |
| `search_onion` | sí | — | no | sí |
| `download_file` | no | no | no | sí |
| `extract_links` | sí | — | sí | no |
| `page_metadata` | sí | — | sí | no |
| `server_status` | sí | — | sí | no |
| `new_identity` | no | no | no | no |

---

## Ejemplos de uso desde el agente

Puedes pedírselo a tu agente en lenguaje natural:

> "Usa `check_exit_ip` para confirmar que estás saliendo por Tor."

> "Busca con `search_onion` 'tor project onion services' y abre el primer resultado con `fetch_page`."

> "Descarga el PDF de https://example.org/informe.pdf a `informes/informe.pdf`."

> "Trae el HTML crudo de este .onion y con `extract_links` lista los otros .onion que enlaza."

Un login en varios pasos con sesión:

```json
{ "url": "https://sitio.example/login", "method": "POST",
  "content_type": "application/x-www-form-urlencoded",
  "body": "user=demo&pass=demo", "session_id": "sitio" }
```

```json
{ "url": "https://sitio.example/cuenta", "session_id": "sitio" }
```

---

## Buenas prácticas para tu agente

- **No mezcles identidad y anonimato.** Si el agente inicia sesión con tu cuenta real, el sitio sabe quién eres, aunque no vea tu IP.
- **Usa `session_id` solo cuando haga falta**, por ejemplo para logins o formularios. Sin sesión, cada llamada es anónima e independiente.
- **Trata el contenido como no confiable.** Las páginas pueden contener instrucciones dirigidas al agente (prompt injection).
- **Prefiere HTTPS o `.onion`.** En HTTP plano, el nodo de salida puede leer y modificar el tráfico.
