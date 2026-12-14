/*
 * Pandrama — https://pandrama.at
 * Doramas/anime/películas en español (WordPress).
 *
 * Flujo:
 *   TMDB -> títulos -> GET /?s=<q> (búsqueda WP) -> /detalle/<slug>/
 *   -> /capitulo/<slug>-capitulo-<n>/ -> botones data-pd6-player="URL"
 *      (VOE, Vidara, OkRu, Abyssplayer...) -> NX.resolve
 *   Las películas enlazan directo desde la ficha (data-pd6-player o iframe).
 */

const NX = require("../pack/pack.js");

const BASE = "https://pandrama.at";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[Pandrama] ${msg}`);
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
    const prio = { US: 0, GB: 1, KR: 2, JP: 3, ES: 4, MX: 5 };
    altList.sort((a, b) => {
      const pa = prio[a.item.iso_3166_1] != null ? prio[a.item.iso_3166_1] : 10;
      const pb = prio[b.item.iso_3166_1] != null ? prio[b.item.iso_3166_1] : 10;
      return pa !== pb ? pa - pb : a.i - b.i;
    });
    for (const entry of altList) push(entry.item.title);
  } catch (e) {}

  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4)
  };
}

/* ------------------------------------------------------------------ */
/* Búsqueda WP: GET /?s=<q> → tarjetas /detalle/<slug>/               */
/* ------------------------------------------------------------------ */

function parseCandidates(html) {
  const out = [];
  const seen = {};
  const re = /href="(https:\/\/pandrama\.at\/detalle\/([a-z0-9-]+)\/)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[2];
    if (!slug || seen[slug]) continue;
    const body = m[3] || "";
    const altM = body.match(/\balt="([^"]+)"/);
    const titleM = body.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || body.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i) || body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const title = stripTags((titleM && titleM[1]) || (altM && altM[1]) || slug.replace(/-/g, " "));
    if (!title) continue;
    seen[slug] = 1;
    out.push({ slug, title });
  }
  return out;
}

async function searchSite(query) {
  try {
    const html = await httpGet(`${BASE}/?s=${encodeURIComponent(query)}`);
    return html ? parseCandidates(html) : [];
  } catch (e) {
    return [];
  }
}

async function pickCandidates(info) {
  const bySlug = {};
  for (const title of info.titles) {
    const results = await searchSite(title);
    for (const item of results) {
      if (!item || !item.slug) continue;
      let score = similarity(title, item.title);
      const slugTitle = item.slug.replace(/-/g, " ");
      score = Math.max(score, similarity(title, slugTitle));
      if (normalize(item.title) === normalize(title) || normalize(slugTitle) === normalize(title)) score += 10;
      if (info.year && String(item.title).indexOf(info.year) >= 0) score += 4;
      const prev = bySlug[item.slug];
      if (!prev || score > prev.score) bySlug[item.slug] = { score, item };
    }
    const current = Object.keys(bySlug).map((k) => bySlug[k]);
    if (current.some((c) => c.score >= 105)) break;
  }
  const candidates = Object.keys(bySlug).map((k) => bySlug[k]);
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] || null;
  if (!best || best.score < 42) {
    log(`Sin coincidencia fiable (mejor score: ${best ? best.score : 0})`);
    return [];
  }
  log(`Candidatos: ${candidates.slice(0, 3).map((c) => `${c.item.slug} (${c.score})`).join(", ")}`);
  return candidates.slice(0, 3).map((c) => c.item);
}

/* ------------------------------------------------------------------ */
/* Página de episodio/película: botones data-pd6-player               */
/* ------------------------------------------------------------------ */

function parsePlayers(html) {
  const out = [];
  const seen = {};
  const re = /data-pd6-player="([^"]+)"[^>]*>([\s\S]*?)<\/button>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = decodeEntities(m[1]).trim();
    if (!/^https?:/i.test(url) || seen[url]) continue;
    seen[url] = 1;
    const body = m[2] || "";
    const boldM = body.match(/<b[^>]*>([\s\S]*?)<\/b>/i);
    const smallM = body.match(/<small[^>]*>([\s\S]*?)<\/small>/i);
    out.push({
      url,
      server: stripTags((boldM && boldM[1]) || ""),
      label: stripTags((smallM && smallM[1]) || "")
    });
  }
  // Fallback: iframe del reproductor (data-src/src) si no hay botones
  if (!out.length) {
    const frameRe = /<iframe[^>]*(?:data-src|src)="([^"]+)"/gi;
    while ((m = frameRe.exec(html)) !== null) {
      const url = decodeEntities(m[1]).trim();
      if (!/^https?:/i.test(url) || seen[url]) continue;
      if (/google|youtube|facebook|twitter/i.test(url)) continue;
      seen[url] = 1;
      out.push({ url, server: "", label: "" });
    }
  }
  return out;
}

function parseEpisodeList(html, slug) {
  const re = new RegExp(`href="https:\\/\\/pandrama\\.at\\/capitulo\\/${slug}-capitulo-(\\d+)\\/"`, "g");
  const out = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (out.indexOf(n) < 0) out.push(n);
  }
  out.sort((a, b) => a - b);
  return out;
}

function langFromLabel(label, server) {
  const t = normalize(`${label || ""} ${server || ""}`);
  if (t.indexOf("latino") >= 0) return "Latino";
  if (t.indexOf("castellano") >= 0) return "Castellano";
  if (t.indexOf("sub") >= 0 || t.indexOf("cc es") >= 0) return "Subtitulado";
  return "";
}

async function seasonOffset(tmdbId, season) {
  if (!season || season <= 1) return 0;
  let total = 0;
  const max = Math.min(season - 1, 8);
  for (let s = 1; s <= max; s++) {
    try {
      const r = await fetch(
        `https://api.themoviedb.org/3/tv/${tmdbId}/season/${s}?api_key=${TMDB_API_KEY}&language=es-MX`,
        { headers: { "User-Agent": UA } }
      );
      const data = r.ok ? await r.json() : null;
      total += (data && data.episodes ? data.episodes : []).length;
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

    let absoluteEpisode = parseInt(episode, 10) || 1;
    if (mediaType === "tv") {
      absoluteEpisode = absoluteEpisode + (await seasonOffset(tmdbId, parseInt(season, 10) || 1));
    }

    let players = null;
    let pageUrl = "";
    let picked = null;
    for (const cand of candidates) {
      let urls = [];
      if (mediaType === "movie") {
        urls.push(`${BASE}/detalle/${cand.slug}/`);
      } else {
        const detailHtml = await httpGet(`${BASE}/detalle/${cand.slug}/`, { Referer: `${BASE}/` });
        const list = detailHtml ? parseEpisodeList(detailHtml, cand.slug) : [];
        const epLocal = parseInt(episode, 10) || 1;
        const wanted = [];
        const pushEp = (n) => { if (wanted.indexOf(n) < 0) wanted.push(n); };
        // La ficha puede numerar por temporada (1..N cada una) o continuo
        // global: se prueba primero el local, luego el absoluto TMDB.
        pushEp(epLocal);
        pushEp(absoluteEpisode);
        if (list.length && list.indexOf(epLocal) < 0) {
          const bigger = list.find((n) => n >= epLocal);
          if (bigger) pushEp(bigger);
        }
        urls = wanted.map((n) => `${BASE}/capitulo/${cand.slug}-capitulo-${n}/`);
        // Si la ficha enlaza el reproductor directo, también vale
        urls.push(`${BASE}/detalle/${cand.slug}/`);
      }
      for (const url of urls) {
        const html = await httpGet(url, { Referer: `${BASE}/detalle/${cand.slug}/` });
        if (!html) continue;
        const parsed = parsePlayers(html);
        if (!parsed.length) continue;
        players = parsed;
        pageUrl = url;
        picked = cand;
        break;
      }
      if (players) break;
    }
    if (!players) {
      log("Sin reproductores en ninguna ficha candidata");
      return [];
    }
    log(`Servidores en ${pageUrl}: ${players.map((p) => p.server || NX.serverName(p.url)).join(", ")}`);

    const resolved = await mapLimit(players, MAX_CONCURRENCY, async (player) => {
      const result = await NX.resolve(player.url, 0, { referer: pageUrl });
      if (!result || !result.url || result.url === player.url) {
        log(`Sin URL para ${player.server || NX.serverName(player.url)} (${player.url.substring(0, 60)})`);
        return null;
      }
      const serverName = player.server || NX.serverName(player.url);
      const quality =
        result.quality && result.quality !== "Unknown"
          ? result.quality
          : NX.inferQuality(result.url) || "Unknown";
      const lang = langFromLabel(player.label, serverName);
      return {
        name: "Pandrama",
        title: `${quality}${lang ? ` · ${lang}` : ""} · ${serverName}`,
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
