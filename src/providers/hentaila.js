/*
 * HentaiLA — https://hentaila.com
 * Fuente adulta en español. Activa por defecto en el manifest.
 *
 * Flujo:
 *   TMDB -> títulos candidatos -> GET /catalogo?search=... -> /media/<slug>
 *   -> episodio /media/<slug>/<n>
 *   -> embeds:{SUB:[{server,url}, ...]} (VIP/VOE/YourUpload/MP4Upload/VidHide)
 *   -> NX.resolve (pack universal; VIP/dotaborito se resuelve a /m3u8/<hash>)
 */

const NX = require("../pack/pack.js");

const BASE = "https://hentaila.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

/* Servidores de descarga o no resolubles sin navegador */
const SKIP_SERVERS = ["netu", "mega", "mediafire", "1fichier", "fireload"];

const AUDIO_LABELS = {
  SUB: "Subtitulado",
  DUB: "Latino",
  LAT: "Latino",
  CAST: "Castellano",
  ES: "Español"
};

function log(msg) {
  console.log(`[HentaiLA] ${msg}`);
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
  // Con consultas cortas la subcadena da falsos positivos: exigir longitud
  if (Math.min(na.length, nb.length) >= 4 && (na.indexOf(nb) === 0 || nb.indexOf(na) === 0)) return 82;
  if (Math.min(na.length, nb.length) >= 4 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0)) return 70;
  const ta = na.split(" ").filter(Boolean);
  const tb = nb.split(" ").filter(Boolean);
  const setB = new Set(tb);
  let common = 0;
  for (const t of ta) if (setB.has(t)) common++;
  const ratio = common / Math.max(ta.length, tb.length, 1);
  return Math.round(ratio * 60);
}

async function httpGet(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }, headers || {}),
    redirect: "follow"
  });
  return r.ok ? r.text() : "";
}

async function getJSON(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json,text/plain,*/*" }
  });
  if (!r.ok) return null;
  try {
    return await r.json();
  } catch (e) {
    return null;
  }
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

  // Títulos alternativos (suele estar el romaji: "Shingeki no Kyojin"…)
  try {
    const alt = await fetch(
      `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/alternative_titles?api_key=${TMDB_API_KEY}`,
      { headers: { "User-Agent": UA } }
    ).then((r) => r.json());
    const altList = (alt.titles || alt.results || []).map((item, i) => ({ item, i }));
    const prio = { JP: 0, US: 1, GB: 2, ES: 3, MX: 4 };
    altList.sort((a, b) => {
      const pa = prio[a.item.iso_3166_1] != null ? prio[a.item.iso_3166_1] : 10;
      const pb = prio[b.item.iso_3166_1] != null ? prio[b.item.iso_3166_1] : 10;
      return pa !== pb ? pa - pb : a.i - b.i;
    });
    for (const entry of altList) push(entry.item.title);
  } catch (e) {}

  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4),
    totalSeasons: base.number_of_seasons || 0
  };
}

/* ------------------------------------------------------------------ */
/* Búsqueda en el sitio: GET /catalogo?search=<q>                      */
/* Tarjeta: <img alt="Portada de X"> ... badge ... <a href="/media/s"> */
/* ------------------------------------------------------------------ */

function parseCandidates(html) {
  const out = [];
  const seen = {};
  const re = /<img[^>]*alt="Portada de ([^"]+)"[\s\S]{0,1800}?href="\/media\/([a-z0-9-]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const title = decodeEntities(m[1]).replace(/!+$/, "").trim();
    const slug = m[2];
    if (!title || !slug || seen[slug]) continue;
    seen[slug] = 1;
    const seg = m[0];
    const badgeM =
      seg.match(/>(OVA|PEL[ÍI]CULA|SERIE|ONA|TV|MOVIE|ESPECIAL|OAV)<\//i) ||
      seg.match(/\b(OVA|PEL[ÍI]CULA|SERIE|ONA|ESPECIAL)\b/);
    out.push({ slug, title, type: badgeM ? badgeM[1] : "" });
  }
  if (!out.length) {
    const hrefRe = /href="\/media\/([a-z0-9-]+)"/g;
    while ((m = hrefRe.exec(html)) !== null) {
      if (seen[m[1]]) continue;
      seen[m[1]] = 1;
      out.push({ slug: m[1], title: m[1].replace(/-/g, " "), type: "" });
    }
  }
  return out;
}

async function searchSite(query) {
  try {
    const html = await httpGet(`${BASE}/catalogo?search=${encodeURIComponent(query)}`);
    return html ? parseCandidates(html) : [];
  } catch (e) {
    return [];
  }
}

function candidateType(cand) {
  const raw = normalize(cand.type);
  if (raw.indexOf("pelicula") >= 0 || raw.indexOf("movie") >= 0) return "movie";
  if (raw.indexOf("serie") >= 0 || raw.indexOf("tv") >= 0) return "tv";
  if (raw.indexOf("ova") >= 0 || raw.indexOf("oav") >= 0 || raw.indexOf("ona") >= 0) return "ova";
  const text = normalize(cand.title) + " " + cand.slug;
  if (text.indexOf("movie") >= 0 || text.indexOf("pelicula") >= 0) return "movie";
  return "unknown";
}

function seasonInfo(cand) {
  const slug = String(cand.slug || "");
  const numM = slug.match(/-season-(\d+)(?:-part-(\d+))?/i) || normalize(cand.title).match(/season (\d+)/);
  if (numM) return { num: parseInt(numM[1], 10), final: false };
  if (/final-season/i.test(slug)) return { num: null, final: true };
  return { num: null, final: false };
}

function scoreCandidate(query, cand, mediaType, season, totalSeasons) {
  let score = similarity(query, cand.title);
  if (normalize(cand.title) === normalize(query)) score += 10;

  const type = candidateType(cand);
  if (mediaType === "movie") {
    if (type === "movie") score += 15;
    else if (type === "tv") score -= 15;
    else if (type === "ova") score += 2;
  } else {
    if (type === "tv") score += 12;
    else if (type === "ova") score += 4;
    else if (type === "movie") score -= 20;
  }

  const q = normalize(query);
  const words = ["recap", "picture drama", "especial", "special"];
  const hay = normalize(cand.title) + " " + String(cand.slug).replace(/-/g, " ");
  for (const w of words) {
    if (hay.indexOf(w) >= 0 && q.indexOf(w) < 0) score -= 16;
  }

  const info = seasonInfo(cand);
  if (mediaType === "tv") {
    const req = parseInt(season, 10) || 1;
    if (info.num != null) {
      score += info.num === req ? 30 : -25;
    } else if (info.final) {
      if (totalSeasons && req === totalSeasons) score += 30;
      else if (totalSeasons && req < totalSeasons) score -= 5;
    } else {
      score += req === 1 ? 8 : -10;
    }
  } else if (info.num != null || info.final) {
    score -= 15;
  }
  return score;
}

async function pickCandidates(info, mediaType, season) {
  const bySlug = {};
  let weak = null;
  for (const title of info.titles) {
    const results = await searchSite(title);
    for (let i = 0; i < results.length; i++) {
      const item = results[i];
      if (!item || !item.slug) continue;
      let score = scoreCandidate(title, item, mediaType, season, info.totalSeasons);
      if (info.year && String(item.title).indexOf(info.year) >= 0) score += 4;
      const prev = bySlug[item.slug];
      if (!prev || score > prev.score) bySlug[item.slug] = { score, item };
      if (i === 0 && score >= 30 && normalize(title).length >= 4 && !weak) {
        weak = { score: 46, item };
      }
    }
    const current = Object.keys(bySlug).map((k) => bySlug[k]);
    if (current.some((c) => c.score >= 110)) break;
  }

  const candidates = Object.keys(bySlug).map((k) => bySlug[k]);
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] || null;
  if (!best || best.score < 45) {
    if (weak) {
      log(`Coincidencia débil: "${weak.item.title}" (${weak.item.slug})`);
      return [weak.item];
    }
    log(`Sin coincidencia fiable (mejor score: ${best ? best.score : 0})`);
    return [];
  }
  log(`Candidatos: ${candidates.slice(0, 3).map((c) => `${c.item.slug} (${c.score})`).join(", ")}`);
  return candidates.slice(0, 3).map((c) => c.item);
}

/* ------------------------------------------------------------------ */
/* Página de episodio/película                                         */
/* ------------------------------------------------------------------ */

function parseEpisodeList(html, slug) {
  const re = new RegExp(`href="/media/${slug}/(\\d+)"`, "g");
  const out = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (out.indexOf(n) < 0) out.push(n);
  }
  out.sort((a, b) => a - b);
  return out;
}

function parseEmbeds(html) {
  if (!html) return [];
  const start = html.indexOf("embeds:{");
  if (start < 0) return [];
  const dlPos = html.indexOf("},downloads:", start);
  const seg = html.slice(start, dlPos >= start ? dlPos : start + 8000);

  const out = [];
  const seenUrl = {};
  let audio = "";
  const re = /([A-Z]{2,5}):\[|\{server:"([^"]+)",url:"([^"]+)"\}/g;
  let m;
  while ((m = re.exec(seg)) !== null) {
    if (m[1]) {
      audio = m[1];
      continue;
    }
    const url = String(m[3] || "").trim();
    if (!/^https?:/i.test(url) || seenUrl[url]) continue;
    seenUrl[url] = 1;
    out.push({
      url,
      server: m[2] || "",
      audio: AUDIO_LABELS[audio] || audio || ""
    });
  }
  return out;
}

function episodeUrls(cand, mediaType, episode, absoluteEpisode, episodeList) {
  const urls = [];
  const allowed = (n) => !episodeList.length || episodeList.indexOf(n) >= 0;
  const pushUrl = (u) => { if (urls.indexOf(u) < 0) urls.push(u); };
  if (mediaType === "movie") {
    if (allowed(1)) pushUrl(`${BASE}/media/${cand.slug}/1`);
    pushUrl(`${BASE}/media/${cand.slug}`);
    return urls;
  }
  const ep = parseInt(episode, 10) || 1;
  const abs = parseInt(absoluteEpisode, 10) || ep;
  const info = seasonInfo(cand);
  const seasonSpecific = info.num != null || info.final;
  const order = seasonSpecific ? [ep, abs] : [abs, ep];
  for (const n of order) {
    if (allowed(n)) pushUrl(`${BASE}/media/${cand.slug}/${n}`);
  }
  if (!urls.length) pushUrl(`${BASE}/media/${cand.slug}/${order[0]}`);
  return urls;
}

async function seasonOffset(tmdbId, season) {
  if (!season || season <= 1) return 0;
  let total = 0;
  const max = Math.min(season - 1, 8);
  for (let s = 1; s <= max; s++) {
    const data = await getJSON(
      `https://api.themoviedb.org/3/tv/${tmdbId}/season/${s}?api_key=${TMDB_API_KEY}&language=es-MX`
    );
    total += (data && data.episodes ? data.episodes : []).length;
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

async function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !mediaType) return [];
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);

  try {
    const info = await getTmdbInfo(tmdbId, mediaType);
    if (!info || info.titles.length === 0) return [];

    const candidates = await pickCandidates(info, mediaType, season);
    if (!candidates.length) return [];

    let absoluteEpisode = parseInt(episode, 10) || 1;
    if (mediaType === "tv") {
      const ep = parseInt(episode, 10) || 1;
      absoluteEpisode = ep + (await seasonOffset(tmdbId, parseInt(season, 10) || 1));
    }

    let servers = null;
    let pageUrl = "";
    let picked = null;
    for (const cand of candidates) {
      const mediaHtml = await httpGet(`${BASE}/media/${cand.slug}`, { Referer: `${BASE}/catalogo` });
      const episodeList = mediaHtml ? parseEpisodeList(mediaHtml, cand.slug) : [];
      const urls = episodeUrls(cand, mediaType, episode, absoluteEpisode, episodeList);
      for (const url of urls) {
        const html = url === `${BASE}/media/${cand.slug}` ? mediaHtml : await httpGet(url, { Referer: `${BASE}/media/${cand.slug}` });
        if (!html) continue;
        const parsed = parseEmbeds(html).filter(
          (s) => SKIP_SERVERS.indexOf(normalize(s.server)) < 0
        );
        if (parsed.length) {
          servers = parsed;
          pageUrl = url;
          picked = cand;
          break;
        }
      }
      if (servers) break;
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
          : NX.inferQuality(result.url) || "Unknown";
      return {
        name: "HentaiLA",
        title: `${quality}${server.audio ? ` · ${server.audio}` : ""} · ${serverName}`,
        url: result.url,
        quality,
        headers: result.headers || { Referer: `${BASE}/` }
      };
    });

    const streams = NX.dedupe(resolved.filter(Boolean));
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    log(`✓ ${streams.length} streams (${picked.slug}) en ${elapsed}s`);
    return streams;
  } catch (e) {
    log(`Error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };
