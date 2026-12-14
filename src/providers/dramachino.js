/*
 * DramaChino — https://dramachino.com
 * Dramas chinos (y otros) en español. Tema Dooplay (WordPress), estructura
 * propia (distinta a DoramasFlix/SeriesAPI):
 *
 * Flujo:
 *   TMDB -> títulos -> GET /?s=<q> (búsqueda WP) -> /drama/<slug>/
 *   -> episodio /episodios/<slug>-<S>x<E>/ (o la ficha misma si es película)
 *   -> opción dooplay (data-post/data-nume/data-type)
 *   -> POST /wp-admin/admin-ajax.php action=doo_player_ajax
 *      -> {embed_url: "https://pkaa.top/embed.php?id=..."}
 *   -> la página pkaa trae los mirrors reales (go_to_player('URL')):
 *      VOE/OkRu/Byse... etiquetados por idioma ("Audio Chino - Sub Español")
 *   -> NX.resolve (pack universal)
 * Solo se entregan variantes subtituladas si existen (audio de origen +
 * subtítulo ES); el doblado latino queda como respaldo.
 */

const NX = require("../pack/pack.js");

const BASE = "https://dramachino.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

const SKIP_HOSTS = [
  "googleapis.com", "gstatic.com", "image.tmdb.org", "facebook.com",
  "twitter.com", "youtube.com", "googletagmanager", "cloudflare"
];

function log(msg) {
  console.log(`[DramaChino] ${msg}`);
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

  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4)
  };
}

/* ------------------------------------------------------------------ */
/* Búsqueda WP: GET /?s=<q> → tarjetas /drama/<slug>/                 */
/* ------------------------------------------------------------------ */

function parseCandidates(html) {
  const out = [];
  const seen = {};
  const re = /href="(https:\/\/dramachino\.com\/drama\/([a-z0-9-]+)\/)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[2];
    if (!slug || seen[slug]) continue;
    const body = m[3] || "";
    const altM = body.match(/\balt="([^"]+)"/);
    const titleM = body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || body.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || body.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const card = html.slice(Math.max(0, m.index - 200), m.index + 1400);
    const title = stripTags((titleM && titleM[1]) || (altM && altM[1]) || slug.replace(/-/g, " "));
    if (!title) continue;
    seen[slug] = 1;
    out.push({ slug, title, type: /película|pelicula|movie/i.test(card) ? "Pelicula" : "" });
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

function scoreCandidate(query, cand, mediaType) {
  let score = similarity(query, cand.title);
  if (normalize(cand.title) === normalize(query)) score += 10;
  const isMovie = /pelicula|movie/i.test(cand.type || "");
  if (mediaType === "movie") score += isMovie ? 10 : -5;
  else score += isMovie ? -12 : 4;
  const q = normalize(query);
  const hay = normalize(cand.title) + " " + String(cand.slug).replace(/-/g, " ");
  for (const w of ["recap", "trailer", "making"]) {
    if (hay.indexOf(w) >= 0 && q.indexOf(w) < 0) score -= 14;
  }
  // Homonimas (2022 larga vs remake 2025 corta): sin "world" en la query,
  // penalizar el slug largo; con "world", leve penalizacion a la corta.
  const slug = String(cand.slug || "");
  if (slug.indexOf("from-the-world") >= 0 && q.indexOf("world") < 0) score -= 25;
  if (slug.indexOf("from-the-world") < 0 && q.indexOf("world") >= 0) score -= 8;
  return score;
}

/** Año de la ficha: el detalle trae el año en el bloque de datos; si no,
 *  se infiere del slug (sufijo -AAAA). Solo para desempate de homónimas. */
function parseDetailYear(html, slug) {
  if (!html) return "";
  const t = String(html);
  const slugIdx = t.indexOf(`"${slug}"`);
  const win = slugIdx >= 0 ? t.slice(Math.max(0, slugIdx - 200), slugIdx + 4200) : t.slice(0, 4200);
  const yM = win.match(/"release_date"\s*:\s*"(\d{4})/) || win.match(/"firstAirDate"\s*:\s*"(\d{4})/) || win.match(/>(\d{4})</);
  if (yM) return yM[1];
  const sM = String(slug).match(/-(\d{4})$/);
  return sM ? sM[1] : "";
}

async function pickCandidates(info, mediaType) {
  const bySlug = {};
  for (const title of info.titles) {
    const results = await searchSite(title);
    for (const item of results) {
      if (!item || !item.slug) continue;
      let score = scoreCandidate(title, item, mediaType);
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
/* Episodio/película: dooplay_player_ajax -> pkaa -> mirrors reales   */
/* ------------------------------------------------------------------ */

function parsePlayerOptions(html) {
  const out = [];
  const re = /data-type=["']([^"']+)["'][^>]*data-post=["']([^"']+)["'][^>]*data-nume=["']([^"']+)["']/gi;
  let m;
  const seen = {};
  while ((m = re.exec(html)) !== null) {
    const key = `${m[1]}|${m[2]}|${m[3]}`;
    if (seen[key]) continue;
    seen[key] = 1;
    out.push({ type: m[1], post: m[2], nume: m[3] });
  }
  if (!out.length) {
    // Orden alternativo de atributos
    const re2 = /data-post=["']([^"']+)["'][^>]*data-nume=["']([^"']+)["'][^>]*data-type=["']([^"']+)["']/gi;
    while ((m = re2.exec(html)) !== null) {
      const key = `${m[3]}|${m[1]}|${m[2]}`;
      if (seen[key]) continue;
      seen[key] = 1;
      out.push({ type: m[3], post: m[1], nume: m[2] });
    }
  }
  return out;
}

async function fetchEmbedUrl(option, pageUrl) {
  try {
    const body = [
      "action=doo_player_ajax",
      `post=${encodeURIComponent(option.post)}`,
      `nume=${encodeURIComponent(option.nume)}`,
      `type=${encodeURIComponent(option.type)}`
    ].join("&");
    const r = await fetch(`${BASE}/wp-admin/admin-ajax.php`, {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: pageUrl,
        Origin: BASE
      },
      body
    });
    if (!r.ok) return "";
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) {}
    const raw = (data && (data.embed_url || data.url || data.embed)) || text;
    const m = String(raw).match(/https?:\/\/[^\s"'<>\\]+/);
    return m ? m[0] : "";
  } catch (e) {
    return "";
  }
}

/** Mirrors dentro de la pagina del embed (pkaa): bloques go_to_player('URL')
 *  con servidor e idioma ("Audio Chino - Sub Español | ..."). */
function parsePkaaMirrors(html) {
  const out = [];
  const seen = {};
  // Cada mirror es un <li onclick="go_to_player('URL')"> con <img>, <span>
  // (servidor) y <p> (idioma: "Audio Chino - Sub Español | ..."). Hay que
  // capturar el bloque completo hasta </li>: entre el onclick y el <span>
  // va la imagen, por eso un regex directo )[^<]*<span> no matchea.
  const re = /go_to_player\(\s*['"]([^'"]+)['"]\s*\)([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = decodeEntities(m[1]).trim();
    if (!/^https?:/i.test(url) || seen[url]) continue;
    seen[url] = 1;
    const block = m[2] || "";
    const spanM = block.match(/<span[^>]*>([\s\S]*?)<\/span>/i);
    const pM = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({
      url,
      server: stripTags((spanM && spanM[1]) || ""),
      label: stripTags((pM && pM[1]) || "")
    });
  }
  return out;
}

function classifyMirrorLang(label, server) {
  const t = normalize(`${label || ""} ${server || ""}`);
  // pkaa: "Audio Chino - Sub Español | ..." es subtitulado (audio de origen
  // + sub ES), NO doblaje. Solo "Latino"/"Castellano" a secas es doblado.
  const hasSubEs = /(sub|subtitul)/.test(t) && /(espanol|espanol|espa|cc)/.test(t);
  if (hasSubEs) return "Subtitulado";
  if (/latino/.test(t)) return "Latino";
  if (/castellano/.test(t)) return "Castellano";
  if (/(sub|subtitul)/.test(t)) return "Subtitulado";
  return "";
}

function preferSubtitled(jobs) {
  const subs = (jobs || []).filter((j) => j.lang === "Subtitulado");
  return subs.length ? subs : jobs || [];
}

function episodeUrl(slug, season, episode) {
  const s = parseInt(season, 10) || 1;
  const e = parseInt(episode, 10) || 1;
  return `${BASE}/episodios/${slug}-${s}x${e}`;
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

async function collectJobsFromPage(pageUrl) {
  const html = await httpGet(pageUrl, { Referer: `${BASE}/` });
  if (!html) return null;
  const options = parsePlayerOptions(html);
  if (!options.length) return null;

  const jobs = [];
  const seen = {};
  for (const opt of options.slice(0, 4)) {
    const embedUrl = await fetchEmbedUrl(opt, pageUrl);
    if (!embedUrl) continue;
    // El embed_url puede ser la pagina pkaa o un mirror directo.
    const isPkaa = /embed\.php|pkaa\.top/i.test(embedUrl);
    if (!isPkaa) {
      if (!seen[embedUrl]) {
        seen[embedUrl] = 1;
        jobs.push({ url: embedUrl, server: NX.serverName(embedUrl), lang: "Subtitulado" });
      }
      continue;
    }
    const pkaaHtml = await httpGet(embedUrl, { Referer: pageUrl });
    const mirrors = pkaaHtml ? parsePkaaMirrors(pkaaHtml) : [];
    for (const mir of mirrors) {
      if (seen[mir.url]) continue;
      seen[mir.url] = 1;
      jobs.push({
        url: mir.url,
        server: mir.server || NX.serverName(mir.url),
        lang: classifyMirrorLang(mir.label, mir.server)
      });
    }
    // Fallback: cualquier embed conocido en la pagina del embed
    if (pkaaHtml) {
      for (const u of NX.extractEmbeds(pkaaHtml, embedUrl)) {
        if (seen[u]) continue;
        let host = "";
        try { host = new URL(u).hostname.toLowerCase(); } catch (e) { continue; }
        if (host.indexOf("dramachino.com") >= 0) continue;
        if (SKIP_HOSTS.some((h) => host.indexOf(h) >= 0)) continue;
        seen[u] = 1;
        jobs.push({ url: u, server: NX.serverName(u), lang: "Subtitulado" });
      }
    }
  }
  return jobs.length ? preferSubtitled(jobs) : null;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !mediaType) return [];
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);

  try {
    const info = await getTmdbInfo(tmdbId, mediaType);
    if (!info || info.titles.length === 0) return [];

    const candidates = await pickCandidates(info, mediaType);
    if (!candidates.length) return [];

    let jobs = null;
    let pageUrl = "";
    let picked = null;
    for (const cand of candidates) {
      const urls = [];
      if (mediaType === "movie") {
        urls.push(`${BASE}/drama/${cand.slug}/`);
      } else {
        urls.push(episodeUrl(cand.slug, season, episode));
      }
      for (const url of urls) {
        const found = await collectJobsFromPage(url);
        if (!found || !found.length) continue;
        jobs = found;
        pageUrl = url;
        picked = cand;
        break;
      }
      if (jobs) break;
    }
    if (!jobs) {
      log("Sin reproductores en ninguna ficha candidata");
      return [];
    }
    log(`Reproductores en ${pageUrl}: ${jobs.map((j) => `${j.server} [${j.lang || "?"}]`).join(", ")}`);

    const resolved = await mapLimit(jobs, MAX_CONCURRENCY, async (job) => {
      const result = await NX.resolve(job.url, 0, { referer: pageUrl });
      if (!result || !result.url || result.url === job.url) {
        log(`Sin URL para ${job.server} (${job.url.substring(0, 60)})`);
        return null;
      }
      const serverName = job.server || NX.serverName(job.url);
      const quality =
        result.quality && result.quality !== "Unknown"
          ? result.quality
          : NX.inferQuality(result.url) || "Unknown";
      return {
        name: "DramaChino",
        title: `${quality}${job.lang ? ` · ${job.lang}` : ""} · ${serverName}`,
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
