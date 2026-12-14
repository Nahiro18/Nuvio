# Nuvio-Providers-Latino

Addon de providers de contenido en español para **Nuvio Media Hub**. Proporciona streams de películas y series desde fuentes latinoamericanas y españolas, con soporte completo para FireTV (Hermes JS engine).

---

## Providers incluidos

| Provider | Películas | Series | Web |
|---|---|---|---|
| `lamovie` | ✅ | ✅ | lamovie.org |
| `cinecalidad` | ✅ | ❌ | cinecalidad.vg |
| `embed69` | ✅ | ✅ | embed69.org |
| `xupalace` | ✅ | ✅ | xupalace.org |
| `seriesmetro` | ✅ | ✅ | seriesmetro.net |
| `detodopeliculas` | ✅ | ✅ | detodopeliculas.nu |
| `hackstore` | ✅ | ✅ | hackstore2.com |
| `seriesflix` | ❌ | ✅ | seriesflixhd.best |
| **`tioanime`** | ✅ | ✅ | tioanime.com |
| **`gnulahd`** | ✅ | ✅ | gnulahd.cam |
| **`allcalidad`** | ✅ | ✅ | allcalidad.cc |
| **`cuevana3`** | ✅ | ✅ | wv3.cuevana3.eu |
| **`jkanime`** | ✅ | ✅ | jkanime.net |
| **`hentaijk`** | ✅ | ✅ | hentaijk.com |
| **`hentaila`** | ✅ | ✅ | hentaila.com |
| **`doramasflix`** | ✅ | ✅ | doramasflix.io |
| **`tiodonghua`** | ✅ | ✅ | tiodonghua.lat |
| **`mundodonghua`** | ✅ | ✅ | mundodonghua.com |
| **`pandrama`** | ✅ | ✅ | pandrama.at |
| **`doramasmp4`** | ✅ | ✅ | doramasmp4.io |
| **`dramachino`** | ✅ | ✅ | dramachino.com |
| **`onetouchtv`** | ✅ | ✅ | onetouchtv.xyz |

> **Cambios 2.9.1** — OneTouchTV: detección de calidad real. Su API marca `quality:"auto"`, así que ahora se mide del propio stream: `.mpd` por sus Representation, master HLS por `RESOLUTION` (Weak Hero Class → 1080p) y playlist de media parseando el SPS H.264 del primer segmento TS (My Summer of You S1E1 → 640×360 = 360p; Alchemy of Souls S1E1 → 854×480 = 480p vía MPD). Si la sonda falla, queda Unknown como antes.
>
> **Cambios 2.9.0** — Nuevo provider **OneTouchTV** (activo por defecto): su API (`api3.devcorp.me`) cifra las respuestas (base64 a medida + AES-256-CBC con clave embebida en su bundle Flutter), así que el provider replica ese descifrado: `vod/search` → `web/vod/<id>/detail` → `web/vod/<identifier>/episode/<playId>` con el `playId` real de la ficha (el servidor devuelve el episodio 1 si el id no existe). Fuentes HLS/DASH directas (`moviebox`, `myasiantv.es`…) con la pista en español (`code:"es"`, "Española", .vtt real) adjunta en `subtitles[]` y etiqueta Subtitulado. Verificado: My Summer of You (322072) S1E1 → m3u8 + Española; Your Name Engraved Herein (película) → m3u8 + Española. Nota: parte del catálogo está sin archivo (la API responde 404) y en esos casos devuelve 0 sin inventar.
>
> **Cambios 2.8.0** — Nuevo provider **DramaChino** (activo por defecto), con estructura propia (WordPress/Dooplay, distinta a DoramasFlix): buscador WP `/?s=` → `/drama/<slug>/` → `/episodios/<slug>-<S>x<E>/` con opción `doo_player_ajax` (data-post/nume/type) → página `pkaa.top/embed.php` con mirrors `go_to_player(URL)` etiquetados por idioma (“Audio Chino - Sub Español…”). Solo subtitulados cuando existen (el doblado queda de respaldo). Verificado: Hate Me Love Me (319022) S1E1 → VOE 720p Subtitulado. Nota: su catálogo es de dramas chinos recientes; Swallowed Star/Link Click no están ahí.
>
> **Cambios 2.7.7** — GnulaHD ya no entrega la homónima equivocada: si la ficha trae año distinto al de TMDB, se descarta (score capado a 30 < umbral 40) en vez de elegirla solo porque el título matchea. Verificado: para la japonesa 2022 GnulaHD devuelve 0 (no tiene esa ficha; solo la coreana 2025), y para la coreana sigue entregando su 1080p. Además `validateStream` ya no deja pasar streams “Unknown” muertos: tras un HEAD fallido reintenta con GET Range y, si tampoco responde, los descarta (los de calidad conocida y los 502/503/504 intermitentes se conservan).
>
> **Cambios 2.7.6** — DoramasFlix/DoramasMP4: desempate de homónimas por año real. El buscador de la web devuelve el remake coreano primero para “Even If This Love Disappears…”, así que al pedir la japonesa de 2022 salía la coreana. Ahora, entre candidatas película con scores pegados, se lee el `release_date` de cada ficha (`parseDetailYearCountry`): mismo año +25, otro año −30. Verificado: 977871 (2022) va a `/peliculas/even-if-this-love-disappears-from-the-world-tonight`; 1466115 (2025) ya no cae en la japonesa.
>
> **Cambios 2.7.5** — DoramasFlix/DoramasMP4: solo subtitulado cuando existe. El campo `lang` del link es el idioma de **origen** (38=Latino doblado, 37=Castellano, 13109=Coreano, 13110=Japonés…): ahora se clasifica como **Subtitulado** solo si trae subtítulo en español (`es/HARDSUB`), se corrigen los defaults mal puestos (13110 ya no es “Latino”) y `preferSubtitled` descarta el doblado si hay subtitulado resoluble (si no, queda de respaldo). Verificado: 2022 y remake 2025 entregan solo variantes Subtitulado (VOE/Streamwish).
>
> **Cambios 2.7.4** — Fix películas en DoramasFlix/DoramasMP4: la búsqueda ahora incluye `/peliculas/<slug>` (antes solo `/doramas/`), y los links de película se piden a su GraphQL interno (`getMovieLinks` en `user-api.fluxcedene.net/graphql` con el `_id` del RSC), porque la ficha de película no trae `initialLinks` precargados como los episodios. Verificado: “Even If This Love Disappears…” 2022 (977871) y remake 2025 (1466115) → VOE/Streamwish; regresión Familiar Wife (80741) OK.
>
> **Cambios 2.7.3** — Nuevo provider **DoramasMP4** (activo por defecto): mismo backend que DoramasFlix (`/buscar` → `/doramas/<slug>` → `/capitulos/<slug>-<S>x<E>` con `initialLinks` JWT de embedshortener decodificados a la URL real). Verificado: Familiar Wife (80741) S1E1 → VOE 1080p + VidHide (y en otra pasada, Uqload 720p: los mirrors rotan).
>
> **Cambios 2.7.2** — Nuevo provider **Pandrama** (activo por defecto): WordPress con buscador `/?s=` → `/detalle/<slug>/` → `/capitulo/<slug>-capitulo-<n>/`; los reproductores vienen en botones `data-pd6-player` (VOE, Vidmoly, Vidara, OkRu, Abyssplayer) y se resuelven con el pack (Vidmoly/VOE verificados). Verificado: Fight for My Way (70813) S1E1 → Vidmoly 720p + VOE 720p. Familiar Wife no está en su catálogo.
>
> **Cambios 2.7.1** — Fix donghuas (Swallowed Star y Link Click): en TioDonghua la mayoría de mirrors no resuelve sin navegador (Byse/Filemoon captcha+socket, StreamP2P, Rumble caído, Google Drive carpeta), pero **Dailymotion** (`/player/metadata/video/<id>` → `qualities.auto`, nuevo resolver en el pack) y **OkRu** (mejor variante por altura real + fallback `ondemandHls`) sí entregan vídeo. En MundoDonghua, **VidHide** (`morencius.com`): se prefiere el tier `.m3u8` sobre el `master.txt`, con `Referer` de la página del embed y reintento al siguiente tier si el primero cae; y `validateStream` ya no descarta por 502/503/504 intermitentes de CDN.
>
> **Cambios 2.7.0** — Nuevos sources **DoramasFlix**, **TioDonghua** y **MundoDonghua** (activos por defecto). DoramasFlix: buscador `/buscar` → `/doramas/<slug>` → `/capitulos/<slug>-<S>x<E>`; los enlaces vienen en `initialLinks` como JWT de `embedshortener.co` cuyo payload trae la URL real en base64 — se decodifica y se resuelve directo (varios reproductores por episodio, se prueban todos). TioDonghua: catálogo RSC de la home + slugs derivados de TMDB → ficha con `seasons[].episodes[]` → `/ver/<id>` con servers RSC; el pack suma el resolver **Vidara** (`POST /api/stream` → `streaming_url` HLS) y el alias VidHide `ryderjet.com`/`morencius.com`. MundoDonghua: buscador `/busquedas/?donghua=` → `/donghua/<slug>` → `/ver/<slug>/<n>`; las URLs viven en bloques packer del script de la página (se desempaquetan y se resuelven: Filemoon/VOE/VidHide). Verificado: Familiar Wife (80741) en DoramasFlix, Link Click (123542) en MundoDonghua, Master of Martial Arts (109862) en TioDonghua. Nota: TioDonghua no cataloga Link Click (su ficha da 404); ahí sí funciona MundoDonghua.
>
> **Cambios 2.6.2** — Calidad verificada contra la playlist: la etiqueta ya no se confía a `inferQuality()` (adivina desde la URL con mapas de tiers por host). Esos mapas mienten en casos reales (p. ej. VidHide/StreamWish sirven 480p aunque la URL marque tier "h", o el master no trae variante 1080p): ahora `enrichStream`/`postProcess` leen siempre la mejor `RESOLUTION` real del `.m3u8` cuando se puede, reetiquetan `quality` **y el frente del título**, y solo caen al guess de la URL si la playlist no se pudo leer. Verificado: Gnula 1080p/720p y Embed69 1080p confirman contra su master (no se inventa el downgrade).
>
> **Cambios 2.6.1** — Fix MixDrop en JkAnime/HentaiJk: la URL real viene como `MDCore.wurl="//host/v2/<id>.mp4?..."` *dentro del packer*, y el pack no la alcanzaba (solo VOE sobrevivía → "1 solo vídeo"). Ahora `findMedia` reconoce `wurl` (con o sin protocolo) y `resolveMixdrop` desempaqueta antes de buscar; además el dominio rotativo (`mdbekjwqa.pw`, `mxdrop.*`) entra por el patrón `mxdrop`/`mdbekjwqa` y el CDN exige `Referer` = la página del embed tal cual (con otro Referer da 403 y `validateStream` lo descartaba). Verificado: Kaifuku Jutsushi S1E1 pasa de 1 a 2 streams (VOE 720p + Mixdrop). StreamWish (hgcloud, página-loading JS), Filemoon (bysekoze, token en JS), Mp4upload ("Video removed") y Streamtape (404) siguen sin resolverse desde Node por diseño de esos hosts.
>
> **Cambios 2.6.0** — Auditoría completa de scrapers (excepto hentai). **Vimeos** cambió su respuesta a `XVSPlaybackGuard.create({"credential","url"})`: el pack lo parsea y fuerza su resolver en LaMovie/CineCalidad/HackStore (antes el core viejo solo buscaba packer y devolvía 0). **VideoApp** (`videoapp.mov/.zip`) se sigue hasta Vimeos (arregla AllCalidad). **Embed69/XuPalace** comparten la ficha cifrada `dataLink`: la clave AES ahora sale de `SHA256(LINK_CHALLENGE+LINK_SALT)` (con fallback al PoW viejo) — XuPalace delega en ese descifrado si su extractor no encuentra URLs. **SeriesMetro/SeriesFlix/Embed69/DeTodoPeliculas** ya no cortan al primer idioma: acumulan todos los mirrors (más opciones HD). El pack **enriquece calidad/tamaño** de los `Unknown` (lee `RESOLUTION` de la playlist / `Content-Length` del MP4), **valida con HEAD llevando todos los headers** del resolver (p. ej. `X-XVS-Playback`, sin eso se descartaba el único mirror bueno) y el dedupe limpia calidades rotas (`[object Promise]`). Verificado en Avatar 3 (83533) en los 11 providers + regresiones (Interestelar, Breaking Bad S1E1, Attack on Titan, My Hero Academia). DeTodoPeliculas responde 403 desde Node (anti-bot del origen); queda cubierto por el resto.
>
> **Cambios 2.5.1** — Fix QuickJS: el pack usaba `setTimeout` para los timeouts, y el runtime de plugins de Nuvio (QuickJS) **no lo expone**, así que los resolvers morían en silencio (en móvil se veía como "sin streams"; en otros casos quedaba solo el mirror roto). `withTimeout` ahora degrada sin timeout propio si no hay `setTimeout` (manda el timeout nativo de OkHttp). Además el pack **valida cada stream con un HEAD** antes de entregarlo (descarta los que dan 500/404, p. ej. YourUpload/vidcache) y **ordena** los resultados con los de calidad conocida primero, para que el que sí reproduce (VOE 720p) quede arriba.
>
> **Cambios 2.5.0** — Añadido **HentaiLA** (`src/providers/hentaila.js`, activo por defecto): buscador `/catalogo?search=`, fichas `/media/<slug>`, episodios `/media/<slug>/<n>` y objeto `embeds:{SUB:[...]}`. El pack suma el resolver **VIP/dotaborito** (`cdn.dotanborito.net/play/<hash>` → `/m3u8/<hash>` verificado) y el host `ryderjet.com` (VidHide) ya resuelve vía genérico.
>
> **Cambios 2.4.0** — Añadidos **JkAnime** y **HentaiJk** (comparten lógica en `src/providers/jkcommon.js`: buscador `/buscar`, `var servers` con URLs en base64, películas en `/pelicula/` y temporadas por slug). El pack suma hosts de estos sitios (`hgcloud.to`, `bysekoze.com`, `mixdrop.top`, `d-s.io`) y un resolver específico para **Mp4upload** (su embed trae el `<video src>` directo; el genérico confundía la extensión de la ruta con el `.mp4` del dominio). Verificado end-to-end en ambos sitios (VOE/Mp4upload; algunos mirrors como hgcloud/bysekoze/playmogo no resuelven desde Node).
>
> **Cambios 2.3.0** — Reparación de streams. **Vimeos** ahora resuelve su desafío anti-bot (form `pg_challenge` + cabeceras `Sec-Fetch`) y envía el credential `X-XVS-Playback` que exige su HLS; esto devuelve la reproducción en **LaMovie, CineCalidad, HackStore y AllCalidad**. **Cuevana 3** corregido (el slug del buscador incluía `movies/<id>/`; la ficha solo necesita el último segmento). **HackStore** prueba varias variantes de slug (con/sin año, título original). Resolver genérico con soporte para el mismo patrón de desafío y nuevos alias (`doo.lat`, `dood.pm`). Verificado end-to-end: HLS 200 con 4 variantes de calidad y audio español.
>
> **Cambios 2.2.0** — Añadidos **AllCalidad** (API REST + reproductor VideoApp) y **Cuevana 3** (fichas `__NEXT_DATA__` con VOE/Dood/StreamWish/VidHide/Filemoon). El pack también conoce `vidhidepro.com`, `vidhideplus.com` y `playmogo.com`.
>
> **Cambios 2.1.0** — Se retiraron `peliserieshoy` (el dominio redirige a Google) y `zoowomaniacos` (su API `alternativo3/server.php` devuelve 500 en el dominio nuevo). En su lugar se añadieron **TioAnime** y **GnulaHD**.

---

## Detección universal de servidores (nuevo)

Antes cada provider tenía una lista blanca de 3-5 hosts: si el reproductor usaba cualquier otro servidor, el stream se descartaba en silencio.

Ahora todos los providers comparten un **pack universal de resolvers** (`src/pack/pack.js`) que se inyecta en cada bundle. Consecuencias:

- **Cualquier host desconocido** se intenta resolver con heurísticas genéricas (iframe envoltorio, packer `eval(function(p,a,c,k,e,d))`, `sources[].file`, `file:`, `hls4`, `master.m3u8`, `stream_urls`, base64).
- **Los servidores nuevos aparecen automáticamente**: si una web añade OkRu, Filemoon o DoodStream, se resuelven sin tocar el provider.
- **Wrappers encadenados**: reproductores que solo envuelven a otro (p. ej. `videoapp.zip` → `vimeos.net`) se siguen hasta el vídeo real.
- **Deduplicado**: si dos servidores apuntan al mismo archivo final, se muestra uno solo.

### Resolvers incluidos

| Familia | Hosts |
|---|---|
| VOE | `voe.sx`, `voe.to`, `loritrainingstate.com`, `cloudwindow-route` |
| UFOLoad | `iframe.andromedans.live`, `stream.andromedans.live`, `ufoload.com` |
| StreamWish | `hlswish.com`, `streamwish.com/.to`, `strwish.com`, `vibuxer.com`, `premilkyway.com`, `embedwish.com`, `filelions.com`, `hglink.to`, `playerwish.com`, `hgcloud.to` |
| VidHide | `vidhide.com/.pro/.plus`, `vidhidepro.com`, `finoofy.com`, `minochinos.com`, `dintezuvio.com`, `dramiyos.com`, `callistanise.com` |
| Filemoon | `filemoon.sx/.to/.com`, `moonembed.pro`, `bysedikamoum.com`, `bysekoze.com` |
| DoodStream | `dood.to/.ws/.yt`, `doodstream.com`, `playmogo.com`, `dooood.com`, `ds2play.com`, `dsvplay.com`, `d000d.com`, `d-s.io` |
| StreamTape | `streamtape.com/.to/.net`, `stape.fun` |
| MixDrop | `mixdrop.co/.to/.bz/.si/.ch/.top`, `mixdroop.bz` |
| Mp4upload | `mp4upload.com` |
| VIP (Dotanborito) | `dotanborito.net` |
| OkRu | `ok.ru`, `odnoklassniki.ru` |
| Uqload / LuluStream / Vidmoly | `uqload.*`, `lulustream.com`, `luluvdo.com`, `vidmoly.*` |
| VidGuard | `vgfplay.com`, `v6embed.com`, `vidguard.to`, `vembed.net` |
| YourUpload | `yourupload.com` |
| Fastream | `fastream.to/.sx` |
| Vimeos | `vimeos.net`, `vimeos.zip` |
| GoodStream | `goodstream.one` |
| VideoApp | `videoapp.zip` (wrapper → sigue al hijo) |
| Genérico | cualquier otro host con `m3u8`/`mp4` en el HTML o JS |

> No resolubles sin navegador (se omiten rápido): `hqq.tv`/Netu, `mega.nz`, `my.mail.ru`, StreamSB. OkRu suele requerir sesión: se intenta, pero puede fallar.

---

## Testing

```bash
node --dns-result-order=ipv4first test.js [tmdbId] [tipo] [temporada] [episodio] [provider]
```

### Ejemplos

```bash
# Película
node --dns-result-order=ipv4first test.js 550 movie lamovie

# Serie con temporada y episodio
node --dns-result-order=ipv4first test.js 1402 tv 3 5 seriesmetro

# Anime (TioAnime)
node --dns-result-order=ipv4first test.js 209867 tv 1 1 tioanime

# GnulaHD
node --dns-result-order=ipv4first test.js 550 movie gnulahd

# JkAnime
node --dns-result-order=ipv4first test.js 1429 tv 1 1 jkanime
```

> El flag `--dns-result-order=ipv4first` es necesario para evitar problemas de resolución DNS en Windows.

---

## Build

Los bundles de `providers/` se generan, no se editan a mano:

```bash
npm install          # esbuild
node build.js
```

- `src/core/*.js` — bundles originales de cada web (capa de scraping, sin tocar).
- `src/pack/pack.js` — pack universal de resolvers (se compila a `dist/pack.js` y se inyecta).
- `src/providers/*.js` — providers nuevos escritos desde cero (TioAnime, GnulaHD, AllCalidad, Cuevana3, JkAnime, HentaiJk, HentaiLA). JkAnime y HentaiJk comparten `src/providers/jkcommon.js` (no se compila solo; esbuild lo inlinea en cada uno).
- `build.js` — compila el pack, aplica parches puntuales y regenera `providers/*.js`.

Parches aplicados a los bundles originales:

| Provider | Parche |
|---|---|
| `lamovie` | Corregido `Promise.any` que resolvía con `null` (rompía la búsqueda por slug) |
| `cinecalidad` | Se aceptan todos los embeds, no solo los de la lista blanca; se valida que la página tenga reproductor |
| `xupalace` | Fallback a resolver universal cuando el host no está en `RESOLVER_MAP` |
| `seriesmetro` | Se resuelve cualquier iframe del reproductor (antes solo Fastream) |
| `seriesflix` | Se resuelven todos los hosts (antes solo Nupload) |
| `embed69`, `detodopeliculas`, `hackstore` | Mapa de resolvers ampliado + catch-all |

---

## Compatibilidad con Nuvio / FireTV

Todos los providers están diseñados para funcionar con el engine **Hermes** de React Native usado en FireTV. Las restricciones aplicadas:

- Sin `axios` — todo usa `fetch` nativo
- Sin `AbortController` ni timeouts por signal (se usa `Promise.race` con `setTimeout`)
- Sin `Buffer` de Node.js — se usa `atob`/`btoa` nativo
- Sin `require()` dinámico — imports estáticos en todos los resolvers
- Build en formato CJS con target `es2016` vía esbuild
- `XMLHttpRequest` como fallback para requests que causan OOM en Hermes (gdtvid, nupload)
