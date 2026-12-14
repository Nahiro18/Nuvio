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

> **Cambios 2.7.1** — Fix donghuas (Swallowed Star y Link Click): en TioDonghua la mayoría de mirrors no resuelve sin navegador (Byse/Filemoon captcha+socket, StreamP2P, Rumble caído, Google Drive carpeta), pero **Dailymotion** (`/player/metadata/video/<id>` → `qualities.auto`, nuevo resolver en el pack) y **OkRu** (mejor variante por altura real + fallback `ondemandHls`) sí entregan vídeo. En MundoDonghua, **VidHide** (`morencius.com`): se prefiere el tier `.m3u8` sobre el `master.txt`, con `Referer` de la página del embed y reintento al siguiente tier si el primero cae; y 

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
