/*
 * Cuevana3 — https://wv3.cuevana3.eu
 * Películas y series en Latino. El sitio guarda sus servidores en __NEXT_DATA__
 * como URLs de player.php que redirigen al reproductor real (VOE, DoodStream,
 * StreamWish, VidHide, Filemoon, StreamTape...). Se resuelven con el pack universal.
 */

const NX = require("../pack/pack.js");

const BASE = "https://wv3.cuevana3.eu";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[Cuevana3] ${msg}`);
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

async function httpGet(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }, headers || {}),
    redirect: "follow"
  });
  return r.ok ? r.text() : "";
}

async function getJSON(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ "User-Agent": UA, Accept: "application/json,text/plain,*/*" }, headers || {}),
    redirect: "follow"
  });
  if (!r.ok) return null;
  try {
    return await r.json();
  } catch (e) {
    return null;
  }
}

function nextData(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
}

/** El slug del search viene como "movies/899112/noche-sin-paz"; la ficha solo necesita el último segmento. */
function cleanSlug(name) {
  const s = String(name || "");
  const parts = s.split("/").filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : s;
}

async function getTmdbTitles(tmdbId, mediaType) {
  const path = mediaType === "tv" ? "tv" : "movie";
  const key = mediaType === "tv" ? "name" : "title";
  const originalKey = mediaType === "tv" ? "original_name" : "original_title";
  const langs = ["es-MX", "es-ES", "en-US"];
  const results = await Promise.all(
    langs.map((lang) => getJSON(`https://api.themoviedb.org/3/${path}/${tmdbId}?api_key=${TMDB_API_KEY}&language=${lang}`))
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
  const html = await httpGet(`${BASE}/search?q=${encodeURIComponent(query)}`);
  const data = nextData(html);
  return ((data && data.props && data.props.pageProps && data.props.pageProps.movies) || []);
}

async function pickItem(tmdbId, mediaType, titles) {
  const wanted = mediaType === "tv" ? "series" : "movies";
  const seen = new Set();
  let best = null;
  for (const title of titles) {
    const items = await searchSite(title);
    for (const item of items) {
      const slug = item && item.url && item.url.slug;
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      if (!slug.startsWith(wanted + "/")) continue;
      if (String(item.TMDbId) === String(tmdbId)) {
        log(`Elegido por TMDB: "${item.titles.name}" (${slug})`);
        return item;
      }
      const score = similarity(title, item.titles && item.titles.name);
      if (!best || score > best.score) best = { score, item };
    }
    if (best && best.score >= 95) break;
  }
  if (best && best.score >= 50) {
    log(`Elegido por título: "${best.item.titles.name}" score=${best.score}`);
    return best.item;
  }
  log(`Sin coincidencia (mejor score: ${best ? best.score : 0})`);
  return null;
}

async function movieVideos(slug) {
  const html = await httpGet(`${BASE}/ver-pelicula/${cleanSlug(slug)}`);
  const data = nextData(html);
  const movie = data && data.props && data.props.pageProps && data.props.pageProps.thisMovie;
  return (movie && movie.videos) || null;
}

async function episodeVideos(slug, season, episode) {
  const html = await httpGet(`${BASE}/ver-serie/${cleanSlug(slug)}`);
  const data = nextData(html);
  const serie = data && data.props && data.props.pageProps && data.props.pageProps.thisSerie;
  if (!serie || !serie.seasons) return null;
  const s = serie.seasons.find((x) => Number(x.number) === Number(season));
  if (!s) return null;
  const e = (s.episodes || []).find((x) => Number(x.number) === Number(episode));
  if (!e || !e.slug) return null;
  const url = `${BASE}/episodio/${e.slug.name}-temporada-${e.slug.season}-episodio-${e.slug.episode}`;
  const epHtml = await httpGet(url);
  const epData = nextData(epHtml);
  const found = epData && epData.props && epData.props.pageProps && epData.props.pageProps.episode;
  return (found && found.videos) || null;
}

const ALT_HOSTS = {
  "vidhidepro.com": ["vidhideplus.com"],
  "vidhide.com": ["vidhideplus.com"],
  "doodstream.com": ["dood.la", "playmogo.com"],
  "streamwish.to": ["streamwish.com", "filelions.to"]
};

async function resolvePlayer(playerUrl) {
  const html = await httpGet(playerUrl, { Referer: `${BASE}/` });
  if (!html) return null;
  const m = html.match(/var\s+url\s*=\s*["']([^"']+)["']/i);
  if (!m || !/^https?:/i.test(m[1])) return null;
  const embed = m[1];
  const candidates = [embed];
  try {
    const u = new URL(embed);
    for (const alt of ALT_HOSTS[u.hostname] || []) {
      const copy = new URL(embed);
      copy.hostname = alt;
      candidates.push(copy.toString());
    }
  } catch (e) {}
  for (const candidate of candidates) {
    const result = await NX.resolve(candidate, 0, { referer: playerUrl });
    if (result && result.url) return result;
  }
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

const LANG_LABEL = {
  latino: "Latino",
  spanish: "Español",
  english: "VOSE",
  japanese: "Japonés",
  portuguese: "Portugués"
};

async function getStreams(tmdbId, mediaType, season, episode) {
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);
  try {
    const titles = await getTmdbTitles(tmdbId, mediaType);
    if (!titles.length) return [];
    const item = await pickItem(tmdbId, mediaType, titles);
    if (!item || !item.slug || !item.slug.name) return [];

    const videos =
      mediaType === "movie"
        ? await movieVideos(item.slug.name)
        : await episodeVideos(item.slug.name, season, episode);
    if (!videos) {
      log("Sin servidores en la ficha");
      return [];
    }

    const jobs = [];
    for (const lang of Object.keys(videos)) {
      for (const entry of videos[lang] || []) {
        if (entry && entry.result && /^https?:/i.test(entry.result)) {
          jobs.push({ playerUrl: entry.result, server: entry.cyberlocker || "Cuevana", lang: LANG_LABEL[lang] || lang, quality: entry.quality });
        }
      }
    }
    if (!jobs.length) return [];

    const resolved = await mapLimit(jobs, MAX_CONCURRENCY, async (job) => {
      const result = await resolvePlayer(job.playerUrl);
      if (!result || !result.url) {
        log(`Sin URL para ${job.server} (${job.lang})`);
        return null;
      }
      const quality = result.quality && result.quality !== "Unknown" ? result.quality : job.quality || "HD";
      return {
        name: "Cuevana3",
        title: `${quality} · ${job.lang} · ${NX.serverName(job.playerUrl)}`,
        url: result.url,
        quality,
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
