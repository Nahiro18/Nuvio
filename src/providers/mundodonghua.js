/*
 * MundoDonghua — https://www.mundodonghua.com
 * Donghuas (animación china) en español.
 *
 * Flujo:
 *   TMDB -> títulos -> GET /busquedas/?donghua=... -> /donghua/<slug>
 *   -> /ver/<slug>/<ep> -> script empaquetado que asigna la URL del embed
 *      según el servidor (dmpro/fmoon/amagi/vhide...) vía /api_donghua.php
 *   -> NX.unpackAll revela las URLs reales (VOE, Filemoon/byse, VidHide...)
 *   -> NX.resolve (pack universal)
 */

const NX = require("../pack/pack.js");

const BASE = "https://www.mundodonghua.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

function log(msg) {
  console.log(`[MundoDonghua] ${msg}`);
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
/* Búsqueda: GET /busquedas/?donghua=... → tarjetas /donghua/<slug>   */
/* ------------------------------------------------------------------ */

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

function parseCandidates(html) {
  const out = [];
  const seen = {};
  const re = /href="\/donghua\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[1];
    if (!slug || seen[slug] || slug.indexOf("lista") === 0) continue;
    const body = m[2] || "";
    const titleM = body.match(/md-card-title[^>]*>([\s\S]*?)<\//i);
    const altM = body.match(/\balt="([^"]+)"/);
    const title = stripTags((titleM && titleM[1]) || (altM && altM[1]) || slug.replace(/-/g, " "));
    if (!title) continue;
    seen[slug] = 1;
    out.push({ slug, title });
  }
  return out;
}

async function searchSite(query) {
  try {
    const html = await httpGet(`${BASE}/busquedas/?donghua=${encodeURIComponent(query)}`);
    return html ? parseCandidates(html) : [];
  } catch (e) {
    return [];
  }
}

async function pickCandidates(info, mediaType) {
  const bySlug = {};
  for (const title of info.titles) {
    const results = await searchSite(title);
    for (const item of results) {
      if (!item || !item.slug) continue;
      let score = similarity(title, item.title);
      if (normalize(item.title) === normalize(title)) score += 10;
      // Secuelas/spin-offs con el mismo título base: penalizar sufijos
      const slugTail = String(item.slug).replace(/^[a-z-]+?-(2|3|4|5|6|7|8|9|10)$/, "extra");
      if (slugTail !== item.slug) score -= 14;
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
/* Episodio: /ver/<slug>/<n> → packer con las URLs reales             */
/* ------------------------------------------------------------------ */

function parseEpisodeList(html, slug) {
  const re = new RegExp(`href="/ver/${slug}/(\\d+)"`, "g");
  const out = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (out.indexOf(n) < 0) out.push(n);
  }
  out.sort((a, b) => a - b);
  return out;
}

function parseServerTabs(html) {
  const tabs = [];
  const re = /data-target="([^"]+)"[^>]*>([\s\S]*?)<\/button>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const label = stripTags(m[2]).replace(/\bADS\b/i, "").trim();
    tabs.push({ key: m[1], label });
  }
  return tabs;
}

function parseEmbedUrls(html) {
  // Las URLs viven dentro de bloques eval(packer) del script de la página:
  // se desempaquetan y se extraen todas las http(s) de reproductor conocidas.
  const unpacked = NX.unpackAll(html);
  // unpackAll devuelve SOLO los bloques desempaquetados (mucho más cortos que
  // la página completa): hay que concatenar, no elegir el más largo.
  const text = (unpacked || "") + "\n" + html;
  const wanted = [
    "voe.sx", "voe.to", "vidhide", "streamwish", "hlswish", "filemoon",
    "bysedikamoum", "bysekoze", "bysefujedu", "byselapuix", "morencius",
    "ryderjet", "dintezuvio", "minochinos", "dramiyos", "dood",
    "mixdrop", "mxdrop", "streamtape", "uqload", "vidmoly", "yourupload",
    "mp4upload", "ok.ru", "fastream", "goodstream", "vimeos", "vidara",
    "vabiou", "hgcloud", "playerp2p", "dmpro", "embedwish", "filelions"
  ];
  const out = [];
  const seen = {};
  const re = /https?:\/\/[^\s"'<>\\]+/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const u = m[0].replace(/[),;]+$/, "");
    if (!u || seen[u]) continue;
    let host = "";
    try { host = new URL(u).hostname.toLowerCase(); } catch (e) { continue; }
    if (host.indexOf("mundodonghua.com") >= 0) continue;
    if (wanted.some((w) => host.indexOf(w) >= 0)) {
      seen[u] = 1;
      out.push(u);
    }
  }
  // Fallback genérico del pack (iframes/data-url) si el desempaquetado no trajo nada
  if (!out.length) {
    for (const u of NX.extractEmbeds(html, BASE)) {
      if (!seen[u]) { seen[u] = 1; out.push(u); }
    }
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

    const candidates = await pickCandidates(info, mediaType);
    if (!candidates.length) return [];

    const ep = parseInt(episode, 10) || 1;
    let embeds = null;
    let pageUrl = "";
    let picked = null;
    for (const cand of candidates) {
      const detailHtml = await httpGet(`${BASE}/donghua/${cand.slug}`, { Referer: `${BASE}/busquedas/` });
      const episodeList = detailHtml ? parseEpisodeList(detailHtml, cand.slug) : [];
      const order = [];
      const pushEp = (n) => { if (order.indexOf(n) < 0) order.push(n); };
      if (mediaType === "movie") {
        pushEp(1);
      } else {
        pushEp(ep);
        // Si la ficha numera continuo (1..N global), el ep local puede no
        // existir para temporadas >1: se prueba también.. no, aquí la ruta
        // es /ver/<slug>/<n> con numeración de la ficha; se intenta el ep
        // pedido y, si no está en la lista, el primero disponible mayor.
        if (episodeList.indexOf(ep) < 0 && episodeList.length) {
          const bigger = episodeList.find((n) => n >= ep);
          if (bigger) pushEp(bigger);
        }
      }
      for (const n of order) {
        const url = `${BASE}/ver/${cand.slug}/${n}`;
        const html = await httpGet(url, { Referer: `${BASE}/donghua/${cand.slug}` });
        if (!html) continue;
        const urls = parseEmbedUrls(html);
        if (!urls.length) continue;
        const tabs = parseServerTabs(html);
        embeds = urls.map((u) => ({ url: u, tabs }));
        pageUrl = url;
        picked = cand;
        break;
      }
      if (embeds) break;
    }
    if (!embeds) {
      log("Sin reproductores en ninguna ficha candidata");
      return [];
    }
    log(`Reproductores en ${pageUrl}: ${embeds.map((e) => NX.serverName(e.url)).join(", ")}`);

    const resolved = await mapLimit(embeds, MAX_CONCURRENCY, async (embed) => {
      const result = await NX.resolve(embed.url, 0, { referer: pageUrl });
      if (!result || !result.url || result.url === embed.url) {
        log(`Sin URL para ${NX.serverName(embed.url)} (${embed.url.substring(0, 60)})`);
        return null;
      }
      const quality =
        result.quality && result.quality !== "Unknown"
          ? result.quality
          : NX.inferQuality(result.url) || "Unknown";
      return {
        name: "MundoDonghua",
        title: `${quality} · Subtitulado · ${NX.serverName(embed.url)}`,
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
