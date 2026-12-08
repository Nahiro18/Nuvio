/*
 * JkAnime — https://jkanime.net
 * Anime en español (Subtitulado/Latino según la ficha).
 *
 * Flujo:
 *   TMDB -> títulos candidatos -> GET /buscar?q=... -> /<slug>/
 *   -> /<slug>/<n> (películas: /<slug>/pelicula/)
 *   -> var servers = [{remote: base64(url), server, lang}]
 *   -> NX.resolve (pack universal de resolvers)
 * La lógica vive en jkcommon.js (compartida con HentaiJk).
 */

const { createProvider } = require("./jkcommon.js");

const provider = createProvider({
  name: "JkAnime",
  base: "https://jkanime.net"
});

module.exports = { getStreams: provider.getStreams };
