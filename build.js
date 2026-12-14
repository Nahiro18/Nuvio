#!/usr/bin/env node
/*
 * build.js — genera providers/*.js
 *
 * 1. Compila el pack universal de resolvers (src/pack/pack.js) a dist/pack.js
 * 2. Para cada provider existente: parte del bundle original (src/core/*.js),
 *    aplica parches puntuales y le inyecta el pack + el "hook" de detección.
 * 3. Compila los providers nuevos (src/providers/*.js) con esbuild.
 *
 * Uso: node build.js
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = __dirname;
const CORE = path.join(ROOT, "src", "core");
const OUT = path.join(ROOT, "providers");

function sh(cmd, args) {
  execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
}

function buildPack() {
  fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true });
  sh("npx", [
    "esbuild",
    "src/pack/pack.js",
    "--bundle",
    "--format=iife",
    "--global-name=__NXPACK",
    "--target=es2016",
    "--outfile=dist/pack.js",
    "--log-level=warning"
  ]);
}

function replaceOnce(source, from, to, label) {
  const index = source.indexOf(from);
  if (index < 0) {
    throw new Error(`[build] No se encontró el bloque a reemplazar (${label})`);
  }
  return source.slice(0, index) + to + source.slice(index + from.length);
}

/* ------------------------------------------------------------------ */
/* Parches comunes                                                     */
/* ------------------------------------------------------------------ */

function mapPatch(mapName, extra = "") {
  return `
/* ===================== NX: detección universal ===================== */
var NX = __NXPACK;
try {
  var __nxMap = NX.hostMap();
  for (var __nxKey in __nxMap) {
    if (${mapName} && !${mapName}[__nxKey]) ${mapName}[__nxKey] = __nxMap[__nxKey];
  }
  ${mapName}[""] = NX.resolveAny; // catch-all: cualquier host desconocido
  ${extra}
  var __nxOrigGetStreams = getStreams;
  getStreams = function (a, b, c, d) {
    return __nxOrigGetStreams(a, b, c, d).then(function (list) {
      return NX.postProcess(list);
    });
  };
  console.log("[NX] +" + Object.keys(__nxMap).length + " servidores compatibles");
} catch (__nxErr) {
  console.log("[NX] patch error: " + __nxErr.message);
}
`;
}

/* Los cores viejos devuelven `quality: smartQuality(url)` SIN await en
 * varios resolvers: queda un "[object Promise]" como título. Se corrige en
 * el post-proceso (enrichStream resuelve la calidad real y reescribe el
 * título) y también marcando el campo si llegara como Promise. */
const PROMISE_QUALITY_PATCH = `
try {
  var __nxOrigGetStreamsPQ = getStreams;
  getStreams = function (a, b, c, d) {
    return __nxOrigGetStreamsPQ(a, b, c, d).then(function (list) {
      return NX.postProcess(list);
    });
  };
} catch (__nxErr) {
  console.log("[NX] promise-quality postPatch error: " + __nxErr.message);
}
`;

/* Post-proceso universal para providers cuyo getStreams no pasa por mapPatch
 * (xupalace / seriesmetro / seriesflix): dedupe+orden y, sobre todo,
 * enriquecimiento de calidad/tamaño de los Unknown vía NX. */
function postPatch() {
  return `
/* ===================== NX: post-proceso universal ===================== */
var NX = __NXPACK;
try {
  var __nxOrigGetStreams = getStreams;
  getStreams = function (a, b, c, d) {
    return __nxOrigGetStreams(a, b, c, d).then(function (list) {
      return NX.postProcess(list);
    });
  };
} catch (__nxErr) {
  console.log("[NX] postPatch error: " + __nxErr.message);
}
`;
}

const NAME_PATCH = `
var __nxOldServerName = getServerName;
getServerName = function (url) {
  var name = __nxOldServerName(url);
  if (name && name !== "Online" && name !== "Desconocido") return name;
  return NX.serverName(url);
};
`;

/* Los cores viejos (lamovie/cinecalidad/hackstore) traen su propio resolver
 * Vimeos obsoleto (solo packer, sin pg_challenge) y una whitelist corta.
 * Antes de usar el mapa del core, forzamos el resolver del pack para los
 * hosts que el core ya no resuelve bien (clave "" = catch-all NX). */
const VIMEOS_FORCE_PATCH = `
try {
  if (typeof RESOLVERS !== "undefined" && RESOLVERS) {
    RESOLVERS["vimeos.net"] = NX.resolveVimeosFast;
    RESOLVERS["vimeos.zip"] = NX.resolveVimeosFast;
    RESOLVERS["videoapp.mov"] = NX.resolveAny;
    RESOLVERS["videoapp.zip"] = NX.resolveAny;
    RESOLVERS["videoapi.la"] = NX.resolveAny;
  }
} catch (__nxVimeosErr) {
  console.log("[NX] vimeos force patch error: " + __nxVimeosErr.message);
}
`;

/* ------------------------------------------------------------------ */
/* Configuración por provider                                          */
/* ------------------------------------------------------------------ */

const PATCHES = {
  lamovie: {
    replaces: [
      [
        `    try {
      return yield Promise.any(allCombinations);
    } catch (e) {
      return null;
    }`,
        `    try {
      return yield Promise.any(allCombinations.map((p) => p.then((v) => {
        if (!v) throw new Error("sin coincidencia");
        return v;
      })));
    } catch (e) {
      return null;
    }`,
        "lamovie/findBySlug (Promise.any con null)"
      ]
    ],
    append: mapPatch("RESOLVERS", NAME_PATCH + VIMEOS_FORCE_PATCH)
  },

  cinecalidad: {
    replaces: [
      [
        `        const html = yield fetch(url, { headers: HEADERS }).then((r) => r.text());
        const year = extractYearFromHtml(html);`,
        `        const html = yield fetch(url, { headers: HEADERS }).then((r) => r.text());
        if (!/data-src="[A-Za-z0-9+/=]{20,}"/.test(html)) continue;
        const year = extractYearFromHtml(html);`,
        "cinecalidad/getMovieUrl (validar embeds)"
      ],
      [
        `function isKnownEmbed(url) {
  return KNOWN_EMBED_DOMAINS.some((d) => url.includes(d));
}`,
        `function isKnownEmbed(url) {
  // Antes solo se aceptaban hosts de una lista fija; ahora cualquier host
  // http(s) es candidato y el pack universal intenta resolverlo.
  if (!url || !/^https?:/i.test(url)) return false;
  return true;
}`,
        "cinecalidad/isKnownEmbed"
      ]
    ],
    append: mapPatch("RESOLVERS", NAME_PATCH + VIMEOS_FORCE_PATCH)
  },

  hackstore: {
    replaces: [],
    append: mapPatch("RESOLVERS", NAME_PATCH + VIMEOS_FORCE_PATCH)
  },

  embed69: {
    replaces: [
      // Los resolvers viejos devuelven quality: smartQuality(url) sin await
      // (queda "[object Promise]"). Se fuerza la variante con yield; ambas
      // líneas son idénticas, por eso va con replaceAll=false sobre el bloque
      // completo de una de las dos rutas y el post-proceso corrige la otra.
      [
        `        return { url, quality: smartQuality(url), headers: { "User-Agent": UA3, "Referer": embedHost + "/" } };
      }
      const packMatch`,
        `        return { url, quality: yield smartQuality(url), headers: { "User-Agent": UA3, "Referer": embedHost + "/" } };
      }
      const packMatch`,
        "embed69/smartQuality await (file)"
      ],
      [
        `      let aesKey;
      try {
        const challenge = html.match(/POW_CHALLENGE = '([^']+)'/)[1];
        const difficulty = parseInt(html.match(/POW_DIFFICULTY = (\\d+)/)[1]);
        const salt = html.match(/POW_SALT = '([^']+)'/)[1];
        const prefix = "0".repeat(difficulty);
        let nonce = 0;
        console.log(\`[Embed69] Resolviendo PoW con CryptoJS (Dificultad: \${difficulty})...\`);
        while (true) {
          const hashHex = import_crypto_js.default.SHA256(challenge + nonce).toString(import_crypto_js.default.enc.Hex);
          if (hashHex.startsWith(prefix)) {
            aesKey = import_crypto_js.default.SHA256(challenge + nonce + salt);
            console.log(\`[Embed69] PoW Resuelto. Nonce: \${nonce}\`);
            break;
          }
          nonce++;
        }
      } catch (powError) {
        console.log(\`[Embed69] Error al resolver el PoW: \${powError.message}\`);
        return [];
      }`,
        `      let aesKey;
      try {
        // Formato actual de la ficha: la clave ya NO sale de un PoW; viene de
        // SHA256(LINK_CHALLENGE + LINK_SALT) en el propio HTML. Se soportan
        // ambos esquemas (el viejo PoW como fallback).
        const __linkChallenge = html.match(/LINK_CHALLENGE\\s*=\\s*"([^"]+)"/) || html.match(/LINK_CHALLENGE\\s*=\\s*'([^']+)'/);
        const __linkSalt = html.match(/LINK_SALT\\s*=\\s*"([^"]+)"/) || html.match(/LINK_SALT\\s*=\\s*'([^']+)'/);
        if (__linkChallenge && __linkSalt) {
          aesKey = import_crypto_js.default.SHA256(__linkChallenge[1] + __linkSalt[1]);
          console.log("[Embed69] Clave AES desde LINK_CHALLENGE/LINK_SALT");
        } else {
          const challenge = html.match(/POW_CHALLENGE = '([^']+)'/)[1];
          const difficulty = parseInt(html.match(/POW_DIFFICULTY = (\\d+)/)[1]);
          const salt = html.match(/POW_SALT = '([^']+)'/)[1];
          const prefix = "0".repeat(difficulty);
          let nonce = 0;
          console.log(\`[Embed69] Resolviendo PoW con CryptoJS (Dificultad: \${difficulty})...\`);
          while (true) {
            const hashHex = import_crypto_js.default.SHA256(challenge + nonce).toString(import_crypto_js.default.enc.Hex);
            if (hashHex.startsWith(prefix)) {
              aesKey = import_crypto_js.default.SHA256(challenge + nonce + salt);
              console.log(\`[Embed69] PoW Resuelto. Nonce: \${nonce}\`);
              break;
            }
            nonce++;
          }
        }
      } catch (powError) {
        console.log(\`[Embed69] Error al resolver la clave AES: \${powError.message}\`);
        return [];
      }`,
        "embed69/clave AES LINK_CHALLENGE+LINK_SALT"
      ],
      [
        `          console.log(\`[Embed69] \\u2713 Streams encontrados en \${lang}, omitiendo idiomas de menor prioridad\`);
          break;`,
        `          console.log(\`[Embed69] \\u2713 Streams encontrados en \${lang} (se siguen probando otros idiomas)\`);`,
        "embed69/getStreams no cortar tras primer idioma"
      ]
    ],
    append: mapPatch("RESOLVER_MAP")
  },

  detodopeliculas: {
    replaces: [
      [
        `        if (validStreams.length > 0) {
          const elapsed = ((Date.now() - startTime) / 1e3).toFixed(2);
          console.log(\`[DeTodoPeliculas] \\u2713 \${validStreams.length} streams encontrados en \${LANG_LABELS[lang]} (\${elapsed}s), omitiendo otros idiomas.\`);
          return validStreams;
        } else {`,
        `        __nxAllStreams.push(...validStreams);
        if (validStreams.length > 0) {
          console.log(\`[DeTodoPeliculas] \\u2713 \${validStreams.length} streams en \${LANG_LABELS[lang]} (se siguen probando otros idiomas)\`);
        } else {`,
        "detodopeliculas acumular idiomas"
      ],
      [
        `      for (const lang of LANG_PRIORITY) {`,
        `      var __nxAllStreams = [];
      for (const lang of LANG_PRIORITY) {`,
        "detodopeliculas init acumulador"
      ],
      [
        "      console.log(\"[DeTodoPeliculas] Agotada la b\\xFAsqueda en todos los idiomas sin \\xE9xito.\");\n      return [];",
        "      if (__nxAllStreams.length) {\n        const elapsed = ((Date.now() - startTime) / 1e3).toFixed(2);\n        console.log(\"[DeTodoPeliculas] \\u2713 \" + __nxAllStreams.length + \" streams en \" + elapsed + \"s\");\n        return __nxAllStreams;\n      }\n      console.log(\"[DeTodoPeliculas] Agotada la b\\xFAsqueda en todos los idiomas sin \\xE9xito.\");\n      return [];",
        "detodopeliculas return acumulado"
      ]
    ],
    append: mapPatch(
      "RESOLVER_MAP",
      `
var __nxOldResolverData = getResolverData;
getResolverData = function (url) {
  var data = __nxOldResolverData(url);
  if (!data || !data.resolver) {
    return { resolver: NX.resolveAny, serverName: NX.serverName(url) };
  }
  if (data.serverName === "Online" || data.serverName === "Desconocido") {
    data.serverName = NX.serverName(url);
  }
  return data;
};
`
    )
  },

  xupalace: {
    replaces: [
      [
        `      const matches = [...html.matchAll(/go_to_playerVast\\('(https?:\\/\\/[^']+)'[^)]+\\)[^<]*data-lang="(\\d+)"/g)];
      if (matches.length === 0) {
        const fallback = [...html.matchAll(/go_to_playerVast\\('(https?:\\/\\/[^']+)'/g)];
        return { 0: [...new Set(fallback.map((m) => m[1]))] };
      }`,
        `      const matches = [...html.matchAll(/go_to_playerVast\\('(https?:\\/\\/[^']+)'[^)]+\\)[^<]*data-lang="(\\d+)"/g)];
      if (matches.length === 0) {
        // La página actual (render Embed69) ya no trae go_to_playerVast con las
        // URLs: trae let dataLink = [{video_language, sortedEmbeds:[{servername,
        // link}]}] con enlaces CIFRADOS (AES). Ese descifrado vive en el core
        // de Embed69, así que aquí solo inyectamos el fallback genérico del pack.
        var __nxSrc = [];
        try {
          var __nxDl = html.match(/let\\s+dataLink\\s*=\\s*(\\[.+?\\]);/) || html.match(/dataLink\\s*=\\s*(\\[.+?\\]);/);
          if (__nxDl) {
            var __nxParsed = JSON.parse(__nxDl[1]);
            var __nxLangMap = { LAT: 0, ESP: 1, SUB: 2, VOSE: 2 };
            for (var __nxSi = 0; __nxSi < __nxParsed.length; __nxSi++) {
              var __nxSec = __nxParsed[__nxSi];
              var __nxLang = __nxLangMap[String(__nxSec.video_language || "").toUpperCase()];
              if (__nxLang == null) __nxLang = 0;
              var __nxList = __nxSec.sortedEmbeds || __nxSec.embeds || [];
              for (var __nxEi = 0; __nxEi < __nxList.length; __nxEi++) {
                var __nxLink = __nxList[__nxEi] && __nxList[__nxEi].link;
                if (typeof __nxLink === "string" && /^https?:/i.test(__nxLink)) {
                  (__nxSrc[__nxLang] = __nxSrc[__nxLang] || []).push(__nxLink);
                }
              }
            }
          }
        } catch (__nxE) {}
        if (__nxSrc.length) return __nxSrc;
        const fallback = [...html.matchAll(/go_to_playerVast\\('(https?:\\/\\/[^']+)'/g)];
        return { 0: [...new Set(fallback.map((m) => m[1]))] };
      }`,
        "xupalace/getEmbeds dataLink fallback"
      ],
      [
        `              const resolver = RESOLVER_MAP[domain];
              if (!resolver) {
                console.log(\`[XuPalace] Sin resolver para: \${domain} \\u2192 \${url}\`);
                return null;
              }`,
        `              const resolver = RESOLVER_MAP[domain] || { fn: NX.resolve, name: NX.serverName(url) };`,
        "xupalace/RESOLVER_MAP fallback"
      ],
      [
        `        const streams = results.filter((r) => r.status === "fulfilled" && r.value).map((r) => r.value);
        if (streams.length > 0) {
          console.log(\`[XuPalace] \\u2713 Streams encontrados en \${langName}, omitiendo idiomas de menor prioridad\`);
          const elapsed = ((Date.now() - startTime) / 1e3).toFixed(2);
          console.log(\`[XuPalace] \\u2713 \${streams.length} streams en \${elapsed}s\`);
          return streams;
        }`,
        `        const streams = results.filter((r) => r.status === "fulfilled" && r.value).map((r) => r.value);
        __nxAllStreams.push(...streams);
        if (streams.length > 0) {
          console.log(\`[XuPalace] \\u2713 \${streams.length} streams en \${langName} (se siguen probando otros idiomas)\`);
        }`,
        "xupalace/getStreams acumular todos los idiomas"
      ],
      [
        `      for (const lang of [0, 1, 2]) {`,
        `      var __nxAllStreams = [];
      for (const lang of [0, 1, 2]) {`,
        "xupalace/getStreams init acumulador"
      ],
      [
        "      console.log(\"[XuPalace] No se encontraron streams en ning\\xFAn idioma\");\n      return [];",
        "      if (__nxAllStreams.length) {\n        const elapsed = ((Date.now() - startTime) / 1e3).toFixed(2);\n        console.log(\"[XuPalace] \\u2713 \" + __nxAllStreams.length + \" streams en \" + elapsed + \"s\");\n        return __nxAllStreams;\n      }\n      console.log(\"[XuPalace] No se encontraron streams en ning\\xFAn idioma\");\n      return [];",
        "xupalace/getStreams return acumulado"
      ]
    ],
    // XuPalace comparte la ficha cifrada de Embed69: si el fallback no trae
    // URLs en claro, delega la extracción en el descifrado de Embed69.
    append: `var NX = __NXPACK;
try {
  var __nxOrigGetStreamsXu = getStreams;
  getStreams = function (a, b, c, d) {
    return __nxOrigGetStreamsXu(a, b, c, d).then(function (list) {
      if (list && list.length) return NX.postProcess(list);
      // Sin resultados con el extractor propio: la ficha de XuPalace hoy es
      // la misma página cifrada de Embed69; se resuelve vía su descifrado.
      try {
        var __nxEmb = require("./embed69.js");
        return __nxEmb.getStreams(a, b, c, d).then(function (embList) {
          return NX.postProcess((embList || []).map(function (s) {
            return Object.assign({}, s, { name: "XuPalace" });
          }));
        }).catch(function () { return NX.postProcess(list); });
      } catch (e) { return NX.postProcess(list); }
    });
  };
} catch (__nxErr) { console.log("[NX] xupalace postPatch error: " + __nxErr.message); }
`
  },

  seriesmetro: {
    replaces: [
      [
        `        const fastreamUrl = (_a = embedPage.match(/<iframe[^>]*src="(https?:\\/\\/fastream\\.to\\/[^"]+)"/i)) == null ? void 0 : _a[1];
        if (!fastreamUrl)
          continue;
        const stream = yield resolveFastream(fastreamUrl);
        if (!stream)
          continue;
        streams.push({
          name: "SeriesMetro",
          title: \`\${stream.quality} \\xB7 \${lang} \\xB7 Fastream\`,
          url: stream.url,
          quality: stream.quality,
          headers: stream.headers
        });`,
        `        const nxEmbed = NX.firstIframe(embedPage, BASE) || (NX.extractEmbeds(embedPage, BASE)[0] || "");
        if (!nxEmbed)
          continue;
        const stream = yield NX.resolve(nxEmbed);
        if (!stream || !stream.url)
          continue;
        streams.push({
          name: "SeriesMetro",
          title: \`\${stream.quality || "Unknown"} \\xB7 \${lang} \\xB7 \${NX.serverName(nxEmbed)}\`,
          url: stream.url,
          quality: stream.quality || "Unknown",
          headers: stream.headers || {}
        });`,
        "seriesmetro/embed genérico"
      ]
    ],
    append: postPatch()
  },

  seriesflix: {
    replaces: [
      [
        `.filter((u) => u.includes("nupload.me/watch/"));`,
        `.filter((u) => /^https?:/i.test(u));`,
        "seriesflix/filtro de hosts"
      ],
      [
        `const results = yield Promise.allSettled(urls.map((u) => resolveNupload(u)));
        const valid = results.filter((r) => r.status === "fulfilled" && r.value).map((r, i) => ({
          name: "SeriesFlixHD",
          title: \`\${r.value.quality} \\xB7 \${langLabel} \\xB7 Nupload\`,`,
        `const results = yield Promise.allSettled(urls.map((u) => NX.resolve(u)));
        const valid = results.filter((r) => r.status === "fulfilled" && r.value).map((r, i) => ({
          name: "SeriesFlixHD",
          title: \`\${r.value.quality || "Unknown"} \\xB7 \${langLabel} \\xB7 \${NX.serverName(urls[i])}\`,`,
        "seriesflix/resolver universal"
      ]
    ],
    append: postPatch()
  }
};

/* ------------------------------------------------------------------ */
/* Ejecución                                                           */
/* ------------------------------------------------------------------ */

function buildExisting(id, config) {
  const corePath = path.join(CORE, `${id}.js`);
  let source = fs.readFileSync(corePath, "utf8");

  for (const [from, to, label] of config.replaces || []) {
    source = replaceOnce(source, from, to, label);
  }

  const pack = fs.readFileSync(path.join(ROOT, "dist", "pack.js"), "utf8");
  source += `\n\n/* ===================== NX Resolver Pack ===================== */\n${pack}\n${config.append || ""}\n`;

  fs.writeFileSync(path.join(OUT, `${id}.js`), source);
  console.log(`  ✓ ${id}.js`);
}

function buildNew(id) {
  sh("npx", [
    "esbuild",
    `src/providers/${id}.js`,
    "--bundle",
    "--format=cjs",
    "--platform=node",
    "--target=es2016",
    `--outfile=providers/${id}.js`,
    "--log-level=warning"
  ]);
  console.log(`  ✓ ${id}.js (nuevo)`);
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  console.log("→ Compilando pack de resolvers...");
  buildPack();

  console.log("→ Parcheando providers existentes...");
  for (const id of Object.keys(PATCHES)) {
    buildExisting(id, PATCHES[id]);
  }

  console.log("→ Compilando providers nuevos...");
  for (const id of ["tioanime", "gnulahd", "allcalidad", "cuevana3", "jkanime", "hentaijk", "hentaila", "doramasflix", "tiodonghua", "mundodonghua", "pandrama", "doramasmp4", "dramachino", "onetouchtv"]) {
    buildNew(id);
  }

  console.log("Listo.");
}

main();
