/*
 * jkcommon — lógica compartida de JkAnime (https://jkanime.net) y
 * HentaiJk (https://hentaijk.com), que comparten backend y estructura.
 *
 * Flujo:
 *   TMDB -> títulos candidatos -> GET /buscar?q=... -> ficha /<slug>/
 *   -> episodio /<slug>/<n> (o /pelicula/ en películas)
 *   -> var servers = [{remote: base64(url), server, lang, ...}]
 *   -> NX.resolve (pack universal de resolvers)
 *
 * Este archivo no se compila solo: lo requieren jkanime.js y hentaijk.js,
 * y esbuild lo inlinea en cada bundle (ver build.js/buildNew).
 */

const NX = require("../pack/pack.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const MAX_CONCURRENCY = 6;

/* Servidores de descarga (no embed): el pack tampoco resuelve Mega. */
const SKIP_SERVERS = ["mediafire", "mega", "1fichier"];

const NAV_SLUGS = {
  directorio: 1, top: 1, buscar: 1, estrenos: 1, horario: 1, genero: 1,
  generos: 1, pagina: 1, dash: 1, guardado: 1, historial: 1,
  notificaciones: 1, aplicacion: 1, comunidad: 1, pedidos: 1,
  login: 1, registro: 1, usuario: 1, contacto: 1
};

function createProvider(site) {
  const BASE = site.base;
  const NAME = site.name;

  function log(msg) {
    console.log(`[${NAME}] ${msg}`);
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
    // Con consultas cortas ("AOT", "SNK") la subcadena da falsos positivos
    // (p. ej. "aot" está dentro de "dadao chaotian"): exigir longitud mínima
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
      // Títulos en escrituras no latinas (cirílico, árabe, hangul…) se quedan
      // vacíos al normalizar: no sirven para buscar en el sitio
      if (!normalize(clean)) return;
      if (!titles.some((x) => normalize(x) === normalize(clean))) titles.push(clean);
    };
    for (const d of results) {
      if (!d) continue;
      push(mediaType === "movie" ? d.title : d.name);
      push(mediaType === "movie" ? d.original_title : d.original_name);
    }

    // Títulos alternativos: resuelven el salto entre el título localizado
    // y el romaji (p. ej. TMDB "Attack on Titan" -> "Shingeki no Kyojin")
    try {
      const alt = await fetch(
        `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/alternative_titles?api_key=${TMDB_API_KEY}`,
        { headers: { "User-Agent": UA } }
      ).then((r) => r.json());
      // Priorizar JP/US/GB: ahí suele estar el romaji ("Shingeki no Kyojin")
      // que es como titulan estos sitios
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

  /* ---------------------------------------------------------------- */
  /* Búsqueda en el sitio                                              */
  /* ---------------------------------------------------------------- */

  function addCandidate(out, seen, slug, title, type) {
    if (!slug || NAV_SLUGS[slug]) return;
    if (seen[slug]) return;
    const cleanTitle = stripTags(title);
    if (!cleanTitle) return;
    seen[slug] = 1;
    out.push({ slug, title: cleanTitle, type: stripTags(type || "") });
  }

  function parseCandidates(html) {
    const out = [];
    const seen = {};
    const baseRe = BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // Patrón JkAnime: tarjetas .anime__item con <h5><a> y <li> de tipo
    if (html.indexOf("anime__item") >= 0) {
      const cards = html.split('<div class="anime__item">');
      for (let i = 1; i < cards.length; i++) {
        const card = cards[i];
        const slugM = card.match(new RegExp(`href="${baseRe}/([a-z0-9-]+)/"`));
        const titleM = card.match(/<h5><a[^>]*>([\s\S]*?)<\/a>/i);
        const altM = card.match(/\balt="([^"]+)"/);
        const lis = card.match(/<li[^>]*>([^<]+)<\/li>/g) || [];
        let type = "";
        for (const li of lis) {
          const t = stripTags(li);
          if (/serie|pelicula|ova|especial|movie|tv/i.test(t)) { type = t; break; }
        }
        addCandidate(out, seen, slugM && slugM[1], (titleM && titleM[1]) || (altM && altM[1]) || "", type);
      }
    }

    // Patrón HentaiJk: tarjetas .dir-card con .dir-card-title y alt=""
    const dirRe = new RegExp(`<a\\s+href="${baseRe}/([a-z0-9-]+)/"[^>]*class="[^"]*dir-card[^"]*"[^>]*>([\\s\\S]*?)</a>`, "gi");
    let m;
    while ((m = dirRe.exec(html)) !== null) {
      const body = m[2] || "";
      const titleM = body.match(/dir-card-title[^>]*>([\s\S]*?)<\//i);
      const altM = body.match(/\balt="([^"]+)"/);
      const metaM = body.match(/dir-card-meta[^>]*>([\s\S]*?)<\//i);
      addCandidate(out, seen, m[1], (titleM && titleM[1]) || (altM && altM[1]) || "", (metaM && metaM[1]) || "");
    }

    // Fallback genérico: enlaces dentro de <h5>
    const h5Re = new RegExp(`<h5><a\\s+href="${baseRe}/([a-z0-9-]+)/"[^>]*>([\\s\\S]*?)</a>`, "gi");
    while ((m = h5Re.exec(html)) !== null) {
      addCandidate(out, seen, m[1], m[2], "");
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

  function candidateType(cand) {
    const raw = normalize(cand.type);
    if (raw.indexOf("pelicula") >= 0 || raw.indexOf("movie") >= 0) return "movie";
    if (raw.indexOf("serie") >= 0) return "tv";
    if (raw.indexOf("ova") >= 0) return "ova";
    if (raw.indexOf("especial") >= 0 || raw.indexOf("special") >= 0) return "special";
    const text = normalize(cand.title) + " " + cand.slug;
    if (text.indexOf("movie") >= 0 || text.indexOf("pelicula") >= 0) return "movie";
    if (text.indexOf("ova") >= 0) return "ova";
    return "unknown";
  }

  /** Temporada "implícita" del slug/título: -season-2, the-final-season-part-2… */
  function seasonInfo(cand) {
    const slug = String(cand.slug || "");
    const numM = slug.match(/-season-(\d+)(?:-part-(\d+))?/i) || normalize(cand.title).match(/season (\d+)/);
    if (numM) return { num: parseInt(numM[1], 10), part: numM[2] ? parseInt(numM[2], 10) : 0, final: false };
    const finM = slug.match(/final-season(?:-part-(\d+))?/i);
    if (finM) return { num: null, part: finM[1] ? parseInt(finM[1], 10) : 0, final: true };
    return { num: null, part: 0, final: false };
  }

  function scoreCandidate(query, cand, mediaType, season, totalSeasons) {
    let score = similarity(query, cand.title);
    if (normalize(cand.title) === normalize(query)) score += 10;

    const type = candidateType(cand);
    if (mediaType === "movie") {
      if (type === "movie") score += 15;
      else if (type === "tv") score -= 15;
      else if (type === "ova" || type === "special") score -= 10;
    } else {
      if (type === "tv") score += 12;
      else if (type === "movie") score -= 20;
      else if (type === "ova" || type === "special") score -= 8;
    }

    // Penaliza OVA/especiales/recaps no pedidos
    const q = normalize(query);
    const words = ["ova", "special", "recap", "picture drama", "especial"];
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
    // Mejor score por slug: el buscador del sitio es difuso y puede devolver
    // la ficha correcta para un título localizado (score bajo) mucho antes
    // de que llegue el romaji que sí matchea (score alto)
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
        // El buscador del sitio ya emparejó el título (relevancia propia)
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

  /* ---------------------------------------------------------------- */
  /* Página de episodio/película                                       */
  /* ---------------------------------------------------------------- */

  function langLabels(html) {
    const labels = {};
    const m = html.match(/<select[^>]*id="deflang"[^>]*>([\s\S]*?)<\/select>/i);
    if (!m) return labels;
    const optRe = /<option\s+value="([^"]+)"[^>]*>([^<]*)<\/option>/gi;
    let o;
    while ((o = optRe.exec(m[1])) !== null) {
      labels[o[1]] = stripTags(o[2]);
    }
    return labels;
  }

  function parseServers(html) {
    if (!html) return [];
    const labels = langLabels(html);
    let list = null;

    const idx = html.indexOf("var servers");
    if (idx >= 0) {
      const start = html.indexOf("[", idx);
      const end = start >= 0 ? html.indexOf("];", start) : -1;
      if (start >= 0 && end > start) {
        try {
          list = JSON.parse(html.slice(start, end + 1));
        } catch (e) {
          list = null;
        }
      }
    }
    if (!Array.isArray(list)) {
      // Fallback: extraer los objetos uno a uno sin depender del JSON completo
      list = [];
      const objRe = /\{\s*"remote"\s*:\s*"([^"]*)"[\s\S]*?\}/g;
      let om;
      while ((om = objRe.exec(html)) !== null) {
        const chunk = om[0];
        const serverM = chunk.match(/"server"\s*:\s*"([^"]*)"/);
        const langM = chunk.match(/"lang"\s*:\s*(\d+)/);
        list.push({
          remote: om[1],
          server: serverM ? serverM[1] : "",
          lang: langM ? parseInt(langM[1], 10) : 1
        });
      }
    }

    const out = [];
    const seenUrl = {};
    for (const entry of list || []) {
      if (!entry || !entry.remote) continue;
      const url = b64decode(entry.remote).trim();
      if (!/^https?:/i.test(url) || seenUrl[url]) continue;
      seenUrl[url] = 1;
      out.push({
        url,
        server: entry.server || "",
        lang: entry.lang,
        label: labels[String(entry.lang)] || "",
        size: entry.size || ""
      });
    }
    return out;
  }

  function langLabel(server) {
    const raw = String(server.label || "");
    const n = normalize(raw);
    if (n.indexOf("latino") >= 0) return "Latino";
    if (n.indexOf("sub") >= 0 || n.indexOf("espanol") >= 0) return "Subtitulado";
    if (raw) return raw;
    return "";
  }

  function episodeUrls(cand, mediaType, episode, absoluteEpisode) {
    const urls = [];
    const pushUrl = (u) => { if (urls.indexOf(u) < 0) urls.push(u); };
    if (mediaType === "movie") {
      pushUrl(`${BASE}/${cand.slug}/pelicula/`);
      pushUrl(`${BASE}/${cand.slug}/1`);
      pushUrl(`${BASE}/${cand.slug}/`);
      return urls;
    }
    const ep = parseInt(episode, 10) || 1;
    const abs = parseInt(absoluteEpisode, 10) || ep;
    const info = seasonInfo(cand);
    const seasonSpecific = info.num != null || info.final;
    if (seasonSpecific) {
      pushUrl(`${BASE}/${cand.slug}/${ep}`);
      pushUrl(`${BASE}/${cand.slug}/${abs}`);
    } else {
      pushUrl(`${BASE}/${cand.slug}/${abs}`);
      pushUrl(`${BASE}/${cand.slug}/${ep}`);
    }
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
        const urls = episodeUrls(cand, mediaType, episode, absoluteEpisode);
        for (const url of urls) {
          const html = await httpGet(url, { Referer: `${BASE}/${cand.slug}/` });
          if (!html) continue;
          const parsed = parseServers(html).filter(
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
        const lang = langLabel(server);
        return {
          name: NAME,
          title: `${quality}${lang ? ` · ${lang}` : ""} · ${serverName}`,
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

  return { getStreams };
}

module.exports = { createProvider };
