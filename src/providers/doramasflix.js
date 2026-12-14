/*
 * DoramasFlix — https://doramasflix.io
 * Doramas en español (Latino/Castellano/Subtitulado).
 *
 * Flujo:
 *   TMDB -> títulos -> GET /buscar?q=... -> /doramas/<slug>
 *   -> /capitulos/<slug>-<S>x<E> -> initialLinks en el RSC (self.__next_f):
 *      {server:<code_flix>, lang:<code>, link:"https://embedshortener.co/e/<JWT>"}
 *      El JWT trae {link: <base64(url real del hosting)>}; el pack entra
 *      directo a esa URL (sin pasar por embedshortener) y resuelve con NX.
 *      Varios reproductores por episodio: se prueban TODOS.
 */

const NX = require("../pack/pack.js");

const BASE = "https://doramasflix.io";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[DoramasFlix] ${msg}`);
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

function b64decode(str) {
  const s0 = String(str || "").trim();
  if (!s0) return "";
  if (/^https?:/i.test(s0)) return s0;
  try {
    let s = s0.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    try {
      let pct = "";
      for (let i = 0; i < bin.length; i++) {
        const hex = bin.charCodeAt(i).toString(16);
        pct += "%" + (hex.length < 2 ? "0" + hex : hex);
      }
      return decodeURIComponent(pct);
    } catch (e) {
      return bin;
    }
  } catch (e) {
    return "";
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
    const prio = { US: 0, GB: 1, ES: 2, MX: 3, KR: 4 };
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
/* Búsqueda: GET /buscar?q=... → tarjetas /doramas/<slug>              */
/* ------------------------------------------------------------------ */

function parseCandidates(html) {
  const out = [];
  const seen = {};
  // Doramas en /doramas/<slug> y películas en /peliculas/<slug>: ambas rutas
  // aparecen en el buscador; la ficha de película no trae initialLinks
  // (los pide por server action), pero el slug sí sirve para enlazarla.
  const re = /href="\/(doramas|peliculas)\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[2];
    if (!slug || seen[slug]) continue;
    const body = m[3] || "";
    const ariaM = body.match(/aria-label="Ver ([^"]+)"/i);
    const altLabelM = (m[0] || "").match(/aria-label="Ver ([^"]+)"/i);
    const altM = body.match(/\balt="([^"]+)"/);
    const titleM = body.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i) || body.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const cardTitleM = html.slice(Math.max(0, m.index - 200), m.index + 1400);
    const pTitleM = cardTitleM.match(/<p class="line-clamp-2[^>]*>([\s\S]*?)<\/p>/);
    const title = stripTags(
      (titleM && titleM[1]) || (ariaM && ariaM[1]) || (altLabelM && altLabelM[1]) ||
      (pTitleM && pTitleM[1]) || (altM && altM[1]) || slug.replace(/-/g, " ")
    );
    const type = m[1] === "peliculas" ? "Pelicula" :
      /película|pelicula|movie/i.test(cardTitleM) ? "Pelicula" : "";
    seen[slug] = 1;
    out.push({ slug, title, type, section: m[1] });
  }
  return out;
}

async function searchSite(query) {
  try {
    const html = await httpGet(`${BASE}/buscar?q=${encodeURIComponent(query)}`);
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
  // Homonimas (2022 vs remake 2025): el slug con "from-the-world" es la
  // japonesa; sin ese segmento, la coreana. Si la query trae "world", no
  // penalizar la variante larga; si no lo trae, penalizarla fuerte.
  const slug = String(cand.slug || "");
  if (slug.indexOf("from-the-world") >= 0 && q.indexOf("world") < 0) score -= 25;
  if (slug.indexOf("from-the-world") < 0 && q.indexOf("world") >= 0) score -= 8;
  return score;
}

/** Año/país reales de una ficha de película en el RSC ya descargado.
 *  El objeto principal trae "release_date" y country_pt/country_en;
 *  se buscan anclados al slug para no mezclar con tarjetas similares. */
function parseDetailYearCountry(html, slug) {
  if (!html || !slug) return { year: "", country: "" };
  const t = String(html).replace(/\\"/g, '"');
  let year = "";
  let country = "";
  const slugIdx = t.indexOf(`"slug":"${slug}"`);
  if (slugIdx >= 0) {
    const win = t.slice(Math.max(0, slugIdx - 200), slugIdx + 4200);
    const yM = win.match(/"release_date"\s*:\s*"(\d{4})/) || win.match(/"firstAirDate"\s*:\s*"(\d{4})/);
    if (yM) year = yM[1];
    const cM =
      win.match(/"country_en"\s*:\s*\{\s*"value"\s*:\s*"([^"]+)"/i) ||
      win.match(/"country"\s*:\s*"([^"]+)"/i);
    if (cM) country = cM[1];
  }
  return { year, country };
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

  // Desempate de homonimas por año real de la ficha: la tarjeta no trae el
  // año, pero /peliculas/<slug> si (release_date en el RSC). Solo se aplica
  // entre candidatos de pelicula con scores pegados (<= 35 de diferencia):
  // mismo año +25, otro año -30. Asi la japonesa de 2022 no cae en el
  // remake coreano de 2025 (ni viceversa) aunque el slug corto puntue mas.
  if (mediaType === "movie" && info.year) {
    const movies = Object.keys(bySlug).map((k) => bySlug[k]).filter((c) => c.item.section === "peliculas");
    if (movies.length > 1) {
      const top = Math.max.apply(null, movies.map((c) => c.score));
      const close = movies.filter((c) => top - c.score <= 35);
      for (const cand of close) {
        const html = await httpGet(`${BASE}/peliculas/${cand.item.slug}`, { Referer: `${BASE}/buscar` });
        if (!html) continue;
        const meta = parseDetailYearCountry(html, cand.item.slug);
        if (meta.year) {
          cand.item.year = meta.year;
          cand.score += meta.year === info.year ? 25 : -30;
        }
        if (meta.country) cand.item.country = meta.country;
      }
    }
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
/* GraphQL interno (SeriesAPI): getMovieLinks / getEpisodeLinks        */
/* La ficha de película no trae initialLinks en el HTML: los links se   */
/* piden a https://user-api.fluxcedene.net/graphql con el _id interno  */
/* de la película (sale en el RSC de /peliculas/<slug>). Para episodios */
/* el initialLinks del RSC ya alcanza, pero la misma query sirve igual. */
/* ------------------------------------------------------------------ */

const GQL_URL = "https://user-api.fluxcedene.net/graphql";
const GQL_APP = "com.asiaapp.doramasgo";

async function gqlPost(query, variables) {
  try {
    const r = await fetch(GQL_URL, {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/json",
        Accept: "application/json",
        Origin: BASE,
        Referer: BASE + "/"
      },
      body: JSON.stringify({ query, variables })
    });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  }
}

const Q_MOVIE_LINKS = `query MovieLinksOnline($movie_id: ID!) { getMovieLinks(id: $movie_id, app: "${GQL_APP}") { links_online { server lang link _id is_recommended subtitles { language_code type label origin } } } }`;
const Q_EPISODE_LINKS = `query EpisodeLinksOnline($episode_id: ID!) { getEpisodeLinks(id: $episode_id, app: "${GQL_APP}") { links_online { server lang link _id is_recommended subtitles { language_code type label origin } } } }`;

/** _id interno (24 hex) de la ficha: viene como "_id":"<24hex>" pegado al
 *  slug/nombre en el push RSC del detalle. */
function parseInternalId(html, slug) {
  if (!html || !slug) return "";
  const decoded = String(html).replace(/\\"/g, '"');
  const patterns = [
    new RegExp(`"_id"\\s*:\\s*"([0-9a-f]{24})"[^}]{0,120}"slug"\\s*:\\s*"${slug}"`),
    new RegExp(`"slug"\\s*:\\s*"${slug}"[^}]{0,120}"_id"\\s*:\\s*"([0-9a-f]{24})"`)
  ];
  for (const re of patterns) {
    const m = decoded.match(re);
    if (m) return m[1];
  }
  return "";
}

/* El campo `lang` de cada link es el idioma de ORIGEN del audio, no el
 * apartado de la web: 38=Latino (doblado), 37=Castellano (doblado ES),
 * 192=Subtitulado generico, y 13109/13110/13111... = Coreano/Japones/
 * Mandarin/etc. Esos ultimos solo son "subtitulados" si traen subtitulo
 * en espanol (subtitles[].language_code == "es", tipo HARDSUB/SOFTSUB).
 * Los defaults anteriores etiquetaban 13110 (Japones) como "Latino" y
 * 13109 (Coreano) siempre como "Subtitulado": eso mezclaba apartados. */
const LANG_BY_CODE = {
  "38": "Latino",
  "37": "Castellano",
  "192": "Subtitulado"
};
const ORIGIN_BY_CODE = {
  "13109": "Coreano",
  "13110": "Japones",
  "13111": "Mandarin",
  "13112": "Tailandes",
  "13113": "Filipino",
  "13114": "Indones"
};

function classifyJobLang(entry, catalogs) {
  const code = String(entry.lang || "");
  const catName = catalogs && catalogs.langs[entry.lang];
  const subs = entry.subtitles || [];
  const hasEsSub = subs.some((s) => s && String(s.language_code || "").toLowerCase() === "es");
  // 13109/13110 son idioma de ORIGEN + subtitulo ES quemado (HARDSUB): el
  // apartado "Subtitulado" de la web, no doblaje. 38/37 son doblados.
  if (hasEsSub) return "Subtitulado";
  if (code === "38") return "Latino";
  if (code === "37") return "Castellano";
  if (/^Latino$/i.test(catName || "")) return "Latino";
  if (/^Castellano$/i.test(catName || "")) return "Castellano";
  if (code === "192") return "Subtitulado";
  if (ORIGIN_BY_CODE[code]) return ORIGIN_BY_CODE[code] + " (sin sub ES)";
  if (catName) return catName;
  return entry.lang || "";
}

function preferSubtitled(jobs) {
  const subs = (jobs || []).filter((j) => j.lang === "Subtitulado");
  return subs.length ? subs : jobs || [];
}

function linksOnlineToJobs(links, catalogs) {
  const out = [];
  const seenDirect = {};
  for (const entry of links || []) {
    if (!entry || !entry.link) continue;
    const direct = directUrlFromShortener(entry.link);
    const target = direct || entry.link;
    if (!/^https?:/i.test(target) || seenDirect[target]) continue;
    seenDirect[target] = 1;
    out.push({
      url: target,
      viaShortener: !direct,
      server: (catalogs && catalogs.servers[entry.server]) || NX.serverName(target),
      lang: classifyJobLang(entry, catalogs)
    });
  }
  return preferSubtitled(out);
}

async function fetchMovieJobs(html, slug, pageUrl) {
  const internalId = parseInternalId(html, slug);
  if (!internalId) return null;
  const data = await gqlPost(Q_MOVIE_LINKS, { movie_id: internalId });
  const links = data && data.data && data.data.getMovieLinks && data.data.getMovieLinks.links_online;
  if (!links || !links.length) return null;
  const catalogs = parseCatalogs(html);
  return linksOnlineToJobs(links, catalogs);
}

/* ------------------------------------------------------------------ */
/* Episodio: /capitulos/<slug>-<S>x<E> → initialLinks (RSC)            */
/* ------------------------------------------------------------------ */

function parseCatalogs(html) {
  const servers = {};
  const langs = {};
  let m;
  const srvRe = /\\"name\\":\\"([^"]+)\\",\\"code_flix\\":\\"(\d+)\\"/g;
  while ((m = srvRe.exec(html)) !== null) {
    const name = decodeEntities(m[1]);
    const code = m[2];
    if (!servers[code]) servers[code] = name;
  }
  const langRe = /\\"name\\":\\"([^"]+)\\"[\\s\\S]{0,300}?\\"code_flix\\":\\"(\d+)\\"/g;
  while ((m = langRe.exec(html)) !== null) {
    const seg = html.slice(Math.max(0, m.index - 60), m.index + 80);
    if (seg.indexOf("Language") >= 0 || /Latino|Castellano|Subtitulado/i.test(m[1])) {
      const name = decodeEntities(m[1]);
      if (!langs[m[2]]) langs[m[2]] = name;
    }
  }
  // Fallback si el catalogo no vino en esta pagina. OJO: 13109/13110 NO son
  // "Subtitulado"/"Latino": son el idioma de origen (Coreano/Japones); el
  // subtitulado en espanol se decide por subtitles[].language_code === "es"
  // en classifyJobLang, no por el codigo solo.
  const defaults = { "38": "Latino", "37": "Castellano", "192": "Subtitulado", "13109": "Coreano", "13110": "Japones", "13111": "Mandarin", "13112": "Tailandes" };
  for (const k in defaults) if (!langs[k]) langs[k] = defaults[k];
  return { servers, langs };
}

function parseInitialLinks(html) {
  const out = [];
  const seen = {};
  const re = /server\\":\\"([^"\\]+)\\",\\"lang\\":\\"([^"\\]+)\\",\\"link\\":\\"([^"\\]+)\\"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const link = decodeEntities(m[3]);
    if (!link || seen[link]) continue;
    seen[link] = 1;
    out.push({ serverCode: m[1], langCode: m[2], link });
  }
  return out;
}

function directUrlFromShortener(link) {
  const seg = String(link || "").split("/e/").pop() || "";
  const parts = seg.split(".");
  if (parts.length < 2) return "";
  try {
    const payloadSeg = parts[1] + "=".repeat((4 - (parts[1].length % 4)) % 4);
    const payload = JSON.parse(b64decode(payloadSeg));
    if (payload && payload.link) {
      return b64decode(payload.link).trim();
    }
  } catch (e) {}
  return "";
}

function episodeUrl(slug, season, episode) {
  const s = parseInt(season, 10) || 1;
  const e = parseInt(episode, 10) || 1;
  return `${BASE}/capitulos/${slug}-${s}x${e}`;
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

    const candidates = await pickCandidates(info, mediaType);
    if (!candidates.length) return [];

    let jobs = null;
    let pageUrl = "";
    let picked = null;
    for (const cand of candidates) {
      const urls = [];
      const section = cand.section || (mediaType === "movie" ? "peliculas" : "doramas");
      if (mediaType === "movie") {
        urls.push(`${BASE}/${section}/${cand.slug}`);
        urls.push(`${BASE}/capitulos/${cand.slug}-1x1`);
      } else {
        urls.push(episodeUrl(cand.slug, season, episode));
      }
      for (const url of urls) {
        const html = await httpGet(url, { Referer: `${BASE}/${section}/${cand.slug}` });
        if (!html) continue;
        let parsed = null;
        if (mediaType === "movie") {
          // La ficha de película no trae initialLinks: van por GraphQL.
          parsed = await fetchMovieJobs(html, cand.slug, url);
        }
        if (!parsed || !parsed.length) {
          const raw = parseInitialLinks(html);
          if (!raw.length) continue;
          const catalogs = parseCatalogs(html);
          parsed = linksOnlineToJobs(
            raw.map((e) => ({ server: e.serverCode, lang: e.langCode, link: e.link })),
            catalogs
          );
        }
        if (parsed && parsed.length) {
          jobs = parsed;
          pageUrl = url;
          picked = cand;
          break;
        }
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
        name: "DoramasFlix",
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
