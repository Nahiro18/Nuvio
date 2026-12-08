/*
 * TioAnime — https://tioanime.com
 * Anime en español (Latino/Subtitulado).
 *
 * Flujo:
 *   TMDB -> títulos candidatos -> POST /api/search -> /anime/<slug>
 *   -> lista de episodios -> /ver/<slug>-<n> -> var videos = [[servidor, url, ...]]
 *   -> NX.resolve (pack universal de resolvers)
 */

const NX = require("../pack/pack.js");

const BASE = "https://tioanime.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[TioAnime] ${msg}`);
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
  if (na.indexOf(nb) === 0 || nb.indexOf(na) === 0) return 82;
  if (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0) return 70;
  const ta = na.split(" ").filter(Boolean);
  const tb = nb.split(" ").filter(Boolean);
  const setB = new Set(tb);
  let common = 0;
  for (const t of ta) if (setB.has(t)) common++;
  const ratio = common / Math.max(ta.length, tb.length, 1);
  return Math.round(ratio * 60);
}

function httpGet(url, headers) {
  return fetch(url, {
    headers: Object.assign({ "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8" }, headers || {}),
    redirect: "follow"
  }).then((r) => (r.ok ? r.text() : ""));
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
  if (base.original_name || base.original_title) push(base.original_name || base.original_title);

  // Títulos alternativos: resuelven el salto entre el título localizado y el romaji
  // (p. ej. TMDB "Attack on Titan" -> TioAnime "Shingeki no Kyojin")
  try {
    const alt = await fetch(
      `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/alternative_titles?api_key=${TMDB_API_KEY}`,
      { headers: { "User-Agent": UA } }
    ).then((r) => r.json());
    for (const item of alt.titles || alt.results || []) push(item.title);
  } catch (e) {}

  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4),
    totalSeasons: base.number_of_seasons || 0
  };
}

async function searchAnime(query) {
  try {
    const res = await fetch(`${BASE}/api/search`, {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${BASE}/`,
        Origin: BASE
      },
      body: `value=${encodeURIComponent(query)}`
    });
    if (!res.ok) return [];
    const text = await res.text();
    try {
      const data = JSON.parse(text);
      return Array.isArray(data) ? data : [];
    } catch (e) {
      return [];
    }
  } catch (e) {
    return [];
  }
}

function typeScore(item, mediaType) {
  const t = String(item.type == null ? "" : item.type).toLowerCase();
  if (mediaType === "movie") return t === "1" || t === "movie" || t === "pelicula" ? 12 : 0;
  return t === "0" || t === "anime" || t === "series" ? 12 : 0;
}

/** Penaliza "Season 2", "Final Season", "Movie", "OVA"... si el usuario no los pidió */
function qualifierPenalty(itemTitle, query, season) {
  const it = normalize(itemTitle);
  const q = normalize(query);
  const words = ["final season", "season", "part", "movie", "ova", "special", "recap", "dub"];
  let penalty = 0;
  for (const w of words) {
    if (it.indexOf(w) >= 0 && q.indexOf(w) < 0) penalty += 16;
  }
  const s = parseInt(season, 10) || 1;
  const seasonMatch = it.match(/season (\d+)/) || it.match(/(\d+)(?:nd|rd|th|st) season/);
  if (seasonMatch) {
    const num = parseInt(seasonMatch[1], 10);
    if (s >= 2 && num === s) penalty -= 30;
    else if (num !== s) penalty += 12;
  } else if (s >= 2) {
    penalty += 6;
  }
  return penalty;
}

async function pickAnime(info, mediaType, season) {
  const seen = new Set();
  const candidates = [];
  let weak = null;
  for (const title of info.titles) {
    const results = await searchAnime(title);
    for (let i = 0; i < results.length; i++) {
      const item = results[i];
      if (!item || !item.slug || seen.has(item.slug)) continue;
      seen.add(item.slug);
      let score = similarity(title, item.title);
      if (normalize(item.title) === normalize(title)) score += 10;
      score += typeScore(item, mediaType);
      score -= qualifierPenalty(item.title, title, season);
      if (info.year && String(item.title).indexOf(info.year) >= 0) score += 4;
      candidates.push({ score, item });
      // Coincidencia débil: el buscador del sitio ya emparejó el título
      // (p. ej. "My Hero Academia" -> "Boku no Hero Academia")
      if (i === 0 && score >= 30 && normalize(title).length >= 4 && !weak) {
        weak = { score: 46, item };
      }
    }
    if (candidates.some((c) => c.score >= 95)) break;
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] || null;

  if (!best || best.score < 45) {
    if (weak) {
      log(`Coincidencia débil: "${weak.item.title}" (${weak.item.slug})`);
      return weak.item;
    }
    log(`Sin coincidencia fiable (mejor score: ${best ? best.score : 0})`);
    return null;
  }

  // TioAnime no siempre devuelve la ficha "base" en el buscador (solo temporadas/OVAs).
  // Para temporada 1 intentamos la ficha base recortando el sufijo.
  const s = parseInt(season, 10) || 1;
  if (mediaType === "tv" && s <= 1) {
    for (const cand of candidates.slice(0, 4)) {
      const base = baseSlug(cand.item.slug);
      if (!base || base === cand.item.slug) continue;
      const html = await httpGet(`${BASE}/anime/${base}`, { Referer: `${BASE}/directorio` });
      if (html && /var\s+anime_info/.test(html)) {
        log(`Ficha base encontrada: "${base}" (desde ${cand.item.slug})`);
        return { slug: base, title: cand.item.title, type: cand.item.type };
      }
    }
  }

  log(`Elegido: "${best.item.title}" (${best.item.slug}) score=${best.score}`);
  return best.item;
}

function baseSlug(slug) {
  return String(slug || "")
    .replace(/-season-\d+(-part-\d+)?$/i, "")
    .replace(/-the-final-season.*$/i, "")
    .replace(/-final-season.*$/i, "")
    .replace(/-ova$/i, "")
    .replace(/-movie.*$/i, "")
    .replace(/-live-action$/i, "")
    .replace(/-part-\d+$/i, "");
}

function parseEpisodes(html) {
  const info = html.match(/var\s+anime_info\s*=\s*\[([^\]]*)\]/);
  const eps = html.match(/var\s+episodes\s*=\s*\[([^\]]*)\]/);
  const details = html.match(/var\s+episodes_details\s*=\s*\[([^\]]*)\]/);
  let slug = "";
  let title = "";
  if (info) {
    const parts = info[1].split(",").map((p) => p.trim().replace(/^["']|["']$/g, ""));
    slug = parts[1] || "";
    title = parts[2] || "";
  }
  const episodes = eps
    ? eps[1]
        .split(",")
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => !isNaN(n))
    : [];
  const episodeDetails = details
    ? details[1].split(",").map((p) => p.trim().replace(/^["']|["']$/g, ""))
    : [];
  return { slug, title, episodes, episodeDetails };
}

function parseVideos(html) {
  const out = [];
  const block = html.match(/var\s+videos\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!block) return out;
  const re = /\[\s*"([^"]*)"\s*,\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(block[1])) !== null) {
    let url = m[2];
    try {
      url = JSON.parse(`"${url}"`);
    } catch (e) {
      url = url.replace(/\\\//g, "/");
    }
    if (!/^https?:/i.test(url)) continue;
    out.push({ server: m[1], url });
  }
  return out;
}

async function seasonOffset(tmdbId, season) {
  if (!season || season <= 1) return 0;
  let total = 0;
  const max = Math.min(season - 1, 4);
  for (let s = 1; s <= max; s++) {
    try {
      const data = await fetch(
        `https://api.themoviedb.org/3/tv/${tmdbId}/season/${s}?api_key=${TMDB_API_KEY}&language=es-MX`,
        { headers: { "User-Agent": UA } }
      ).then((r) => r.json());
      total += (data.episodes || []).length;
    } catch (e) {}
  }
  return total;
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

function langLabel(serverName) {
  const n = String(serverName || "").toLowerCase();
  if (n.indexOf("latino") >= 0 || n.indexOf("dub") >= 0) return "Latino";
  return "Subtitulado";
}

async function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !mediaType) return [];
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);

  try {
    const info = await getTmdbInfo(tmdbId, mediaType);
    if (!info || info.titles.length === 0) return [];

    const anime = await pickAnime(info, mediaType, season);
    if (!anime) return [];

    const animeUrl = `${BASE}/anime/${anime.slug}`;
    const animeHtml = await httpGet(animeUrl, { Referer: `${BASE}/directorio` });
    const parsed = parseEpisodes(animeHtml);
    const episodeList = parsed.episodes.length > 0 ? parsed.episodes : [1];

    let target = 1;
    if (mediaType === "tv") {
      const ep = parseInt(episode, 10) || 1;
      if (episodeList.indexOf(ep) >= 0) {
        target = ep;
      } else {
        const offset = await seasonOffset(tmdbId, parseInt(season, 10) || 1);
        const absolute = offset + ep;
        if (episodeList.indexOf(absolute) >= 0) target = absolute;
        else target = ep;
        log(`Episodio ${ep} no listado; probando absoluto ${absolute}`);
      }
    }

    const watchUrl = `${BASE}/ver/${anime.slug}-${target}`;
    log(`Reproduciendo: ${watchUrl}`);
    const watchHtml = await httpGet(watchUrl, { Referer: animeUrl });
    if (!watchHtml) {
      log("No se pudo cargar la página del episodio");
      return [];
    }

    const videos = parseVideos(watchHtml);
    if (videos.length === 0) {
      log("Sin servidores en la página");
      return [];
    }
    log(`${videos.length} servidores detectados: ${videos.map((v) => v.server).join(", ")}`);

    const resolved = await mapLimit(videos, MAX_CONCURRENCY, async (video) => {
      const result = await NX.resolve(video.url);
      if (!result || !result.url) {
        log(`Sin URL para ${video.server} (${video.url.substring(0, 60)})`);
        return null;
      }
      const server = video.server || NX.serverName(video.url);
      const quality = result.quality || NX.inferQuality(result.url) || "Unknown";
      return {
        name: "TioAnime",
        title: `${quality} · ${langLabel(server)} · ${server}`,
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
