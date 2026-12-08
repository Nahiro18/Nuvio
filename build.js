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
      return NX.dedupe(list);
    });
  };
  console.log("[NX] +" + Object.keys(__nxMap).length + " servidores compatibles");
} catch (__nxErr) {
  console.log("[NX] patch error: " + __nxErr.message);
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
    append: mapPatch("RESOLVERS", NAME_PATCH)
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
    append: mapPatch("RESOLVERS", NAME_PATCH)
  },

  hackstore: {
    replaces: [],
    append: mapPatch("RESOLVERS", NAME_PATCH)
  },

  embed69: {
    replaces: [],
    append: mapPatch("RESOLVER_MAP")
  },

  detodopeliculas: {
    replaces: [],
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
        `              const resolver = RESOLVER_MAP[domain];
              if (!resolver) {
                console.log(\`[XuPalace] Sin resolver para: \${domain} \\u2192 \${url}\`);
                return null;
              }`,
        `              const resolver = RESOLVER_MAP[domain] || { fn: NX.resolve, name: NX.serverName(url) };`,
        "xupalace/RESOLVER_MAP fallback"
      ]
    ],
    append: `var NX = __NXPACK;`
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
    append: `var NX = __NXPACK;`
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
    append: `var NX = __NXPACK;`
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
  for (const id of ["tioanime", "gnulahd", "allcalidad", "cuevana3", "jkanime", "hentaijk", "hentaila"]) {
    buildNew(id);
  }

  console.log("Listo.");
}

main();
