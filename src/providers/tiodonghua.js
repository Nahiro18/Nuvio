/*
 * TioDonghua — https://tiodonghua.lat
 * Donghuas en HD con subtítulos en español.
 *
 * Flujo:
 *   TMDB -> títulos -> catálogo RSC de la home (links /donghua/<slug>)
 *   -> /donghua/<slug> (seasons[].episodes[] con id + episode_number)
 *   -> /ver/<id> (RSC: servers con name/server/quality/url)
 *   -> NX.resolve (pack universal; Vidara entra por su API /api/stream)
 */

const NX = require("../pack/pack.js");

const BASE = "https://tiodonghua.lat";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[TioDonghua] ${msg}`);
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
  if (Math.min(na.length, nb.length) >= 4 && (na.indexOf(nb) === 0 || nb.indexOf(na) === 0)) return 82;
  if (Math.min(na.length, nb.length) >= 4 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0)) return 70;
  const ta = na.split(" ").filter(Boolean);
  const tb = nb.split(" ").filter(Boolean);
  const setB = new Set(tb);
  let common = 0;
  for (const t of ta) if (setB.has(t)) common++;
  return Math.round((common / Math.max(ta.length, tb.length, 1)) * 60);
}

async function httpGet(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }, headers || {}),
    redirect: "follow"
  });
  return r.ok ? r.text() : "";
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(parseInt(n, 10)));
}

function stripTags(html) {
  return decodeEntities(String(html || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

async function getTmdbInfo(tmdbId, mediaType) {
  const langs = ["es-MX", "es-ES", "en-US"];
  const results = await Promise.all(
    langs.map((lang) =>
      fetch(`https://api.themoviedb.org/3/${mediaType}/${tmdbId}?api_key=${TMDB_API_KEY}&language=${lang}&include_adult=true`, {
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
    if (!normalize(clean)) return;
    if (!titles.some((x) => normalize(x) === normalize(clean))) titles.push(clean);
  };
  for (const d of results) {
    if (!d) continue;
    push(mediaType === "movie" ? d.title : d.name);
    push(mediaType === "movie" ? d.original_title : d.original_name);
  }
  try {
    const alt = await fetch(
      `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/alternative_titles?api_key=${TMDB_API_KEY}`,
      { headers: { "User-Agent": UA } }
    ).then((r) => r.json());
    const altList = (alt.titles || alt.results || []).map((item, i) => ({ item, i }));
    const prio = { CN: 0, US: 1, GB: 2, ES: 3, MX: 4 };
    altList.sort((a, b) => {
      const pa = prio[a.item.iso_3166_1] != null ? prio[a.item.iso_3166_1] : 10;
      const pb = prio[b.item.iso_3166_1] != null ? prio[b.item.iso_3166_1] : 10;
      return pa !== pb ? pa - pb : a.i - b.i;
    });
    for (const entry of altList) push(entry.item.title);
  } catch (e) {}

  // Temporadas TMDB para mapear índice de episodio (donghuas suelen venir
  // en una sola temporada continua del sitio)
  const seasonCounts = [];
  if (mediaType === "tv") {
    const seasonTotal = base.number_of_seasons || 0;
    for (let s = 1; s <= Math.min(seasonTotal, 12); s++) {
      try {
        const data = await fetch(
          `https://api.themoviedb.org/3/tv/${tmdbId}/season/${s}?api_key=${TMDB_API_KEY}&language=es-MX`,
          { headers: { "User-Agent": UA } }
        ).then((r) => r.json());
        seasonCounts.push((data && data.episodes ? data.episodes : []).length);
      } catch (e) {
        seasonCounts.push(0);
      }
    }
  }

  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4),
    seasonCounts
  };
}

/* ------------------------------------------------------------------ */
/* Catálogo: la home trae las fichas /donghua/<slug> en el RSC         */
/* ------------------------------------------------------------------ */

function parseCatalog(html) {
  const out = [];
  const seen = {};
  const re = /href="\/donghua\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[1];
    if (!slug || seen[slug]) continue;
    const body = m[2] || "";
    const altM = body.match(/\balt="([^"]+)"/);
    const title = stripTags((altM && altM[1]) || slug.replace(/-/g, " "));
    seen[slug] = 1;
    out.push({ slug, title });
  }
  // Slugs sueltos en el RSC cuando no hay <a> visible en el HTML servido
  const re2 = /"slug"\s*:\s*"([a-z0-9-]+)"/gi;
  while ((m = re2.exec(html)) !== null) {
    if (seen[m[1]]) continue;
    seen[m[1]] = 1;
    out.push({ slug: m[1], title: m[1].replace(/-/g, " ") });
  }
  return out;
}

async function pickCandidates(info) {
  let catalog = [];
  const knownReal = {};
  try {
    const home = await httpGet(`${BASE}/`);
    catalog = home ? parseCatalog(home) : [];
    catalog.forEach((c) => { knownReal[c.slug] = 1; });
    // La home solo trae destacados: se prueban también los slugs derivados
    // de los títulos TMDB directamente (p. ej. "Link Click" ->
    // /donghua/link-click). Esos puntúan 110 por construcción, así que van
    // con score capado: solo ganan si ningún slug real matchea mejor.
    const slugOf = (t) => normalize(t).replace(/\s+/g, "-");
    const known = Object.assign({}, knownReal);
    for (const title of info.titles) {
      const derived = slugOf(title);
      if (derived && !known[derived]) {
        known[derived] = 1;
        catalog.push({ slug: derived, title, derivedOnly: true });
      }
    }
  } catch (e) {}
  if (!catalog.length) return [];

  const bySlug = {};
  for (const title of info.titles) {
    for (const item of catalog) {
      let score = similarity(title, item.title);
      // El slug también cuenta: a veces el título visible viene localizado
      // y el slug trae el romaji ("link-click" en vez de otro título)
      const slugTitle = item.slug.replace(/-/g, " ");
      score = Math.max(score, similarity(title, slugTitle));
      if (normalize(item.title) === normalize(title) || normalize(slugTitle) === normalize(title)) score += 10;
      if (item.derivedOnly) score = Math.min(score, 40);
      const prev = bySlug[item.slug];
      if (!prev || score > prev.score) bySlug[item.slug] = { score, item };
    }
    const current = Object.keys(bySlug).map((k) => bySlug[k]);
    if (current.some((c) => c.score >= 105)) break;
  }
  const candidates = Object.keys(bySlug).map((k) => bySlug[k]);
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] || null;
  // Un slug derivado perfecto (score capado a 40) sigue siendo candidato
  // válido: la ficha se verifica en vivo al cargar /donghua/<slug>; si da
  // 404 se descarta sola. Exigir 42 dejaba fuera justo esos casos.
  const bestOk = best && (best.score >= 42 || (best.item.derivedOnly && best.score >= 40));
  if (!bestOk) {
    log(`Sin coincidencia fiable en el catálogo (mejor score: ${best ? best.score : 0})`);
    return [];
  }
  log(`Candidatos: ${candidates.slice(0, 3).map((c) => `${c.item.slug} (${c.score})`).join(", ")}`);
  return candidates.slice(0, 3).map((c) => c.item);
}

/* ------------------------------------------------------------------ */
/* Detalle: seasons[].episodes[] {id, episode_number}                 */
/* ------------------------------------------------------------------ */

function parseSeasons(html) {
  const seasons = [];
  const re = /\\"season_number\\":(\d+)[\s\S]{0,80}?\\"episodes\\":\[([\s\S]*?)\](?=\]|,"title|,"description)/g;
  let m;
  // El corte anterior es frágil; si no matchea, se extrae por id de episodio
  while ((m = re.exec(html)) !== null) {
    const eps = [];
    const epRe = /\\"id\\":(\d+),\\"episode_number\\":(\d+)/g;
    let em;
    const block = m[2];
    while ((em = epRe.exec(block)) !== null) {
      eps.push({ id: parseInt(em[1], 10), number: parseInt(em[2], 10) });
    }
    if (eps.length) seasons.push({ number: parseInt(m[1], 10), episodes: eps });
  }
  if (seasons.length) return seasons;

  // Fallback: todos los episodios del RSC en orden, como una sola temporada
  const all = [];
  const epRe2 = /\\"id\\":(\d+),\\"episode_number\\":(\d+)/g;
  let em2;
  while ((em2 = epRe2.exec(html)) !== null) {
    all.push({ id: parseInt(em2[1], 10), number: parseInt(em2[2], 10) });
  }
  if (all.length) seasons.push({ number: 1, episodes: all });
  return seasons;
}

function pickEpisodeId(seasons, mediaType, season, episode, seasonCounts) {
  if (!seasons.length) return null;
  const ep = parseInt(episode, 10) || 1;
  const reqSeason = parseInt(season, 10) || 1;

  if (mediaType === "movie") {
    return seasons[0].episodes[0] ? seasons[0].episodes[0].id : null;
  }

  // 1) Temporada explícita del sitio, episodio local
  const bySeason = seasons.find((s) => s.number === reqSeason);
  if (bySeason) {
    const found = bySeason.episodes.find((e) => e.number === ep);
    if (found) return found.id;
  }

  // 2) Número absoluto dentro de la ficha (muy común en donghuas: un solo
  //    "temporada" del sitio con episode_number continuo)
  for (const s of seasons) {
    const found = s.episodes.find((e) => e.number === ep);
    if (found) return found.id;
  }

  // 3) Offset TMDB (S1E1 de la temporada 2 = absoluto N en la ficha)
  let offset = 0;
  for (let i = 0; i < reqSeason - 1 && i < (seasonCounts || []).length; i++) offset += seasonCounts[i] || 0;
  const absolute = offset + ep;
  for (const s of seasons) {
    const found = s.episodes.find((e) => e.number === absolute);
    if (found) return found.id;
  }

  // 4) Posición en la lista plana (por si episode_number no calza)
  const flat = [];
  seasons.forEach((s) => s.episodes.forEach((e) => flat.push(e)));
  if (flat[absolute - 1]) return flat[absolute - 1].id;
  if (flat[ep - 1]) return flat[ep - 1].id;
  return flat.length ? flat[0].id : null;
}

/* ------------------------------------------------------------------ */
/* /ver/<id>: servers RSC {name, server, quality, url}                */
/* ------------------------------------------------------------------ */

function parseServers(html) {
  const out = [];
  const seen = {};
  const re = /\\"name\\":\\"([^"]+)\\",\\"server\\":\\"([^"]+)\\",\\"type\\":\\"[^"]*\\",\\"quality\\":\\"([^"]*)\\",\\"url\\":\\"(https?:\/\/[^"\\]+)\\"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = decodeEntities(m[4]);
    if (!/^https?:/i.test(url) || seen[url]) continue;
    seen[url] = 1;
    out.push({ name: decodeEntities(m[1]), server: decodeEntities(m[2]), quality: decodeEntities(m[3] || ""), url });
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
      } catch (err) {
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

    const candidates = await pickCandidates(info);
    if (!candidates.length) return [];

    let servers = null;
    let pageUrl = "";
    let picked = null;
    for (const cand of candidates) {
      const detailHtml = await httpGet(`${BASE}/donghua/${cand.slug}`, { Referer: `${BASE}/` });
      if (!detailHtml) continue;
      const epId = pickEpisodeId(parseSeasons(detailHtml), mediaType, season, episode, info.seasonCounts);
      if (!epId) continue;
      const url = `${BASE}/ver/${epId}`;
      const html = await httpGet(url, { Referer: `${BASE}/donghua/${cand.slug}` });
      if (!html) continue;
      const parsed = parseServers(html);
      if (!parsed.length) continue;
      servers = parsed;
      pageUrl = url;
      picked = cand;
      break;
    }
    if (!servers) {
      log("Sin servidores en ninguna ficha candidata");
      return [];
    }
    log(`Servidores en ${pageUrl}: ${servers.map((s) => s.server).join(", ")}`);

    const resolved = await mapLimit(servers, MAX_CONCURRENCY, async (server) => {
      const result = await NX.resolve(server.url, 0, { referer: pageUrl });
      if (!result || !result.url || result.url === server.url) {
        log(`Sin URL para ${server.server} (${server.url.substring(0, 60)})`);
        return null;
      }
      const serverName = server.server || NX.serverName(server.url);
      const quality =
        result.quality && result.quality !== "Unknown"
          ? result.quality
          : server.quality && server.quality !== "Unknown"
            ? server.quality
            : NX.inferQuality(result.url) || "Unknown";
      return {
        name: "TioDonghua",
        title: `${quality} · Subtitulado · ${serverName}`,
        url: result.url,
        quality,
        headers: result.headers || { Referer: `${BASE}/` }
      };
    });

    const streams = await NX.postProcess(resolved.filter(Boolean));
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    log(`✓ ${streams.length} streams (${picked.slug}) en ${elapsed}s`);
    return streams;
  } catch (e) {
    log(`Error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };
