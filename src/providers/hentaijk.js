/*
 * HentaiJk — https://hentaijk.com
 * Fuente adulta. En el manifest va desactivada por defecto
 * ("enabled": false): actívala manualmente si la quieres usar.
 *
 * Flujo:
 *   TMDB -> títulos candidatos -> GET /buscar?q=... -> /<slug>/
 *   -> /<slug>/<n>
 *   -> var servers = [{remote: base64(url), server, lang}]
 *   -> NX.resolve (pack universal de resolvers)
 * La lógica vive en jkcommon.js (compartida con JkAnime).
 */

const { createProvider } = require("./jkcommon.js");

const provider = createProvider({
  name: "HentaiJk",
  base: "https://hentaijk.com"
});

module.exports = { getStreams: provider.getStreams };
