/*
 * GnulaHD — https://gnulahd.cam
 * Cine y series en HD (Latino / Castellano / Subtitulado).
 *
 * Flujo:
 *   TMDB -> títulos -> POST /index.php?do=search -> <article> (href + título + año)
 *   -> página de película/episodio
 *      · películas: div[data-url] por idioma
 *      · series:    var playlist_lang = {"links":{"latino":"<id>",...}}
 *   -> NX.resolve (pack universal de resolvers)
 */

const NX = require("../pack/pack.js");

const BASE = "https://gnulahd.cam";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

const LANG_MAP = {
  latino: "Latino",
  lat: "Latino",
  espanol: "Español",
  espanola: "Español",
  castellano: "Español",
  esp: "Español",
  sub: "Subtitulado",
  subtitle: "Subtitulado",
  subtitulado: "Subtitulado",
  ingles: "Inglés",
  original: "Original"
};

function log(msg) {
  console.log(`[GnulaHD] ${msg}`);
}

function normalize(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function similarity(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;
  if (na.indexOf(nb) === 0 || nb.indexOf(na) === 0) return 84;
  if (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0) return 72;
  const ta = na.split(" ").filter(Boolean);
  const tb = nb.split(" ").filter(Boolean);
  const setB = new Set(tb);
  let common = 0;
  for (const t of ta) if (setB.has(t)) common++;
  return Math.round((common / Math.max(ta.length, tb.length, 1)) * 62);
}

async function getTmdbInfo(tmdbId, mediaType) {
  const langs = ["es-MX", "es-ES", "en-US"];
  const results = await Promise.all(
    langs.map((lang) =>
      fetch(`https://api.themoviedb.org/3/${mediaType}/${tmdbId}?api_key=${TMDB_API_KEY}&language=${lang}`, {
        headers: { "User-Agent": UA }
      })
        .then((r) => r.json())
        .catch(() => null)
    )
  );
  const base = results.find((d) => d && d.id) || null;
  if (!base) return null;

  const titles = [];
  const push = (t) => {
    if (!t) return;
    const clean = String(t).trim();
    if (!clean) return;
    if (/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(clean)) return;
    if (!titles.some((x) => normalize(x) === normalize(clean))) titles.push(clean);
  };
  for (const d of results) {
    if (!d) continue;
    push(mediaType === "movie" ? d.title : d.name);
    push(mediaType === "movie" ? d.original_title : d.original_name);
  }

  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4)
  };
}

function httpGet(url, headers) {
  return fetch(url, {
    headers: Object.assign({ "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "es-MX,es;q=0.9" }, headers || {}),
    redirect: "follow"
  }).then((r) => (r.ok ? r.text() : ""));
}

async function search(query) {
  try {
    const body = [
      "do=search",
      "subaction=search",
      `story=${encodeURIComponent(query)}`,
      "search_start=0",
      "full_search=0",
      "result_from=1"
    ].join("&");
    const res = await fetch(`${BASE}/index.php?do=search`, {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept-Language": "es-MX,es;q=0.9",
        Referer: `${BASE}/`,
        Origin: BASE
      },
      body
    });
    if (!res.ok) return [];
    return parseSearch(await res.text());
  } catch (e) {
    return [];
  }
}

function parseSearch(html) {
  const items = [];
  const blocks = html.split(/<article[\s>]/i).slice(1);
  for (const block of blocks) {
    const hrefMatch = block.match(/<a[^>]+href="(\/[0-9]+-[^"]+)"/i);
    const titleMatch = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (!hrefMatch || !titleMatch) continue;
    const yearMatch = block.match(/<span>\s*(\d{4})\s*<\/span>/);
    items.push({
      href: hrefMatch[1],
      title: titleMatch[1].replace(/<[^>]+>/g, "").trim(),
      year: yearMatch ? yearMatch[1] : ""
    });
  }
  return items;
}

async function pickItem(info, mediaType) {
  const seen = new Set();
  let best = null;
  for (const title of info.titles) {
    const items = await search(title);
    for (const item of items) {
      if (seen.has(item.href)) continue;
      seen.add(item.href);
      const isEpisode = /-temporada-\d+-episodio/i.test(item.href);
      let score = similarity(title, item.title);
      if (mediaType === "tv" && !isEpisode) score -= 25;
      if (mediaType === "movie" && isEpisode) score -= 25;
      // Homonimas (p. ej. la japonesa 2022 vs el remake coreano 2025 con
      // casi el mismo titulo): el año manda. Anio distinto = otra pelicula,
      // no una coincidencia floja: se descarta salvo que no haya ninguna
      // del año correcto en el catalogo.
      const yearMismatch = info.year && item.year && item.year !== info.year;
      if (info.year && item.year) {
        score += item.year === info.year ? 12 : -8;
      }
      if (yearMismatch) score = Math.min(score, 30);
      if (!best || score > best.score) best = { score, item, yearMismatch };
    }
    if (best && best.score >= 100) break;
  }
  if (!best || best.score < 40) {
    log(`Sin coincidencia fiable (mejor score: ${best ? best.score : 0}${best && best.yearMismatch ? ", año distinto (" + best.item.year + " vs " + info.year + ")" : ""})`);
    return null;
  }
  log(`Elegido: "${best.item.title}" (${best.item.year}) ${best.item.href}`);
  return best.item;
}

function episodeUrl(href, season, episode) {
  const s = parseInt(season, 10) || 1;
  const e = parseInt(episode, 10) || 1;
  if (/-(\d+)-temporada-(\d+)-episodio/i.test(href)) {
    return href.replace(/-(\d+)-temporada-(\d+)-episodio/i, `-${s}-temporada-${e}-episodio`);
  }
  return href;
}

function cleanServerLabel(label) {
  const clean = String(label || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[•·|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean || "Online";
}

function langName(raw) {
  const key = normalize(raw).replace(/\s+/g, "");
  return LANG_MAP[key] || (raw ? String(raw).trim() : "Latino");
}

function parseMovieEmbeds(html) {
  const out = [];
  const seen = new Set();
  const re = /<div[^>]+data-url="([^"]+)"[^>]*>([\s\S]{0,400}?)<\/div>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = m[1].trim();
    if (!/^https?:/i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const inner = m[2];
    const spans = inner.match(/<span[^>]*>([^<]+)<span[^>]*>([^<]*)<\/span>/i);
    let lang = "Latino";
    let server = "Online";
    if (spans) {
      lang = langName(spans[1]);
      server = cleanServerLabel(spans[2]);
    }
    out.push({ url, lang, server });
  }
  return out;
}

function parsePlaylistEmbeds(html) {
  const out = [];
  const match = html.match(/var\s+playlist_lang\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (!match) return out;
  let data;
  try {
    data = JSON.parse(match[1]);
  } catch (e) {
    return out;
  }
  const links = data && data.links ? data.links : {};
  for (const key of Object.keys(links)) {
    const id = String(links[key] || "").trim();
    if (!id) continue;
    out.push({
      url: `https://iframe.andromedans.live/e/${id}`,
      lang: langName(key),
      server: "UFOLoad"
    });
  }
  return out;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (index < items.length) {
      const current = index++;
      try {
        results[current] = await fn(items[current], current);
      } catch (e) {
        results[current] = null;
      }
    }
  });
  await Promise.all(workers);
  return results;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !mediaType) return [];
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);

  try {
    const info = await getTmdbInfo(tmdbId, mediaType);
    if (!info || info.titles.length === 0) return [];

    const picked = await pickItem(info, mediaType);
    if (!picked) return [];

    let target = picked.href;
    if (mediaType === "tv") target = episodeUrl(picked.href, season, episode);

    const pageUrl = `${BASE}${target}`;
    log(`Página: ${pageUrl}`);
    const html = await httpGet(pageUrl, { Referer: `${BASE}/` });
    if (!html) {
      log("No se pudo cargar la página");
      return [];
    }

    let embeds = parseMovieEmbeds(html);
    if (embeds.length === 0) embeds = parsePlaylistEmbeds(html);

    if (embeds.length === 0) {
      log("Sin servidores detectados");
      return [];
    }
    log(`${embeds.length} servidores detectados`);

    const resolved = await mapLimit(embeds, MAX_CONCURRENCY, async (embed) => {
      const result = await NX.resolve(embed.url);
      if (!result || !result.url) return null;
      const server = embed.server && embed.server !== "Online" ? embed.server : NX.serverName(embed.url);
      const quality = result.quality || NX.inferQuality(result.url) || "Unknown";
      return {
        name: "GnulaHD",
        title: `${quality} · ${embed.lang} · ${server}`,
        url: result.url,
        quality,
        headers: result.headers || { Referer: `${BASE}/` }
      };
    });

    const streams = await NX.postProcess(resolved.filter(Boolean));
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    log(`✓ ${streams.length} streams en ${elapsed}s`);
    return streams;
  } catch (e) {
    log(`Error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };
