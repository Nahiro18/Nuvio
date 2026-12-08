/*
 * AllCalidad — https://allcalidad.cc
 * Películas y series en español. Usa la API REST del sitio:
 *   /api/rest/v1/search?q=...
 *   /api/rest/v1/content/<movie|serie>/<slug>
 *   /api/rest/v1/episodes?item_id=...&season=...
 * El reproductor del sitio es videoapp.mov; se resuelve con el pack universal.
 */

const NX = require("../pack/pack.js");

const BASE = "https://allcalidad.cc";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[AllCalidad] ${msg}`);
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
  const setB = new Set(nb.split(" ").filter(Boolean));
  let common = 0;
  for (const t of ta) if (setB.has(t)) common++;
  return Math.round((common / Math.max(ta.length, setB.size, 1)) * 60);
}

async function getJSON(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ "User-Agent": UA, Accept: "application/json,text/plain,*/*", Referer: `${BASE}/` }, headers || {}),
    redirect: "follow"
  });
  if (!r.ok) return null;
  try {
    return await r.json();
  } catch (e) {
    return null;
  }
}

async function getTmdbTitles(tmdbId, mediaType) {
  const path = mediaType === "tv" ? "tv" : "movie";
  const key = mediaType === "tv" ? "name" : "title";
  const originalKey = mediaType === "tv" ? "original_name" : "original_title";
  const langs = ["es-MX", "es-ES", "en-US"];
  const results = await Promise.all(
    langs.map((lang) =>
      getJSON(`https://api.themoviedb.org/3/${path}/${tmdbId}?api_key=${TMDB_API_KEY}&language=${lang}`)
    )
  );
  const out = [];
  const push = (t) => {
    if (!t) return;
    const clean = String(t).trim();
    if (clean && !out.some((x) => normalize(x) === normalize(clean))) out.push(clean);
  };
  for (const d of results) {
    push(d && d[key]);
    push(d && d[originalKey]);
  }
  try {
    const alt = await getJSON(`https://api.themoviedb.org/3/${path}/${tmdbId}/alternative_titles?api_key=${TMDB_API_KEY}`);
    for (const item of (alt && (alt.titles || alt.results)) || []) push(item.title);
  } catch (e) {}
  return out;
}

async function searchSite(query) {
  const data = await getJSON(`${BASE}/api/rest/v1/search?q=${encodeURIComponent(query)}&limit=12`);
  return (data && data.items) || [];
}

async function pickItem(tmdbId, mediaType, titles) {
  const wantedKind = mediaType === "tv" ? "serie" : "movie";
  const seen = new Set();
  let best = null;
  for (const title of titles) {
    const items = await searchSite(title);
    for (const item of items) {
      if (!item || !item.slug || seen.has(item.slug)) continue;
      seen.add(item.slug);
      if (String(item.tmdb_id) === String(tmdbId) && item.kind === wantedKind) {
        log(`Elegido por TMDB: "${item.title}" (${item.slug})`);
        return item;
      }
      if (item.kind !== wantedKind) continue;
      const score = similarity(title, item.title) + (String(item.year || "").length ? 2 : 0);
      if (!best || score > best.score) best = { score, item };
    }
    if (best && best.score >= 95) break;
  }
  if (best && best.score >= 55) {
    log(`Elegido por título: "${best.item.title}" (${best.item.slug}) score=${best.score}`);
    return best.item;
  }
  log(`Sin coincidencia (mejor score: ${best ? best.score : 0})`);
  return null;
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let index = 0;
  const workers = new Array(Math.min(limit, list.length)).fill(0).map(async () => {
    while (index < list.length) {
      const i = index++;
      out[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);
  try {
    const titles = await getTmdbTitles(tmdbId, mediaType);
    if (!titles.length) return [];
    const item = await pickItem(tmdbId, mediaType, titles);
    if (!item) return [];

    const detail = await getJSON(`${BASE}/api/rest/v1/content/${item.kind}/${item.slug}`);
    if (!detail || !detail.item) return [];

    let playerUrls = [];
    if (mediaType === "movie") {
      if (detail.item.player_url) playerUrls = [detail.item.player_url];
    } else {
      const eps = await getJSON(
        `${BASE}/api/rest/v1/episodes?item_id=${item.catalog_item_id}&season=${season || 1}&limit=60&page=1`
      );
      const found = ((eps && eps.episodes) || []).find((e) => Number(e.episode) === Number(episode));
      if (found && found.player_url) playerUrls = [found.player_url];
      else log(`Episodio ${season}x${episode} no disponible`);
    }
    if (!playerUrls.length) return [];

    const resolved = await mapLimit(playerUrls, MAX_CONCURRENCY, async (playerUrl) => {
      const result = await NX.resolve(playerUrl, 0, { referer: `${BASE}/` });
      if (!result || !result.url) {
        log(`Sin URL para ${playerUrl}`);
        return null;
      }
      return {
        name: "AllCalidad",
        title: `${result.quality || "Unknown"} · ${NX.serverName(playerUrl)}`,
        url: result.url,
        quality: result.quality || "Unknown",
        headers: result.headers || { Referer: `${BASE}/` }
      };
    });

    const streams = await NX.postProcess(resolved.filter(Boolean));
    log(`✓ ${streams.length} streams en ${((Date.now() - start) / 1000).toFixed(2)}s`);
    return streams;
  } catch (e) {
    log(`Error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };
