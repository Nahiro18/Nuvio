/*
 * OneTouchTV — https://onetouchtv.xyz (API: https://api3.devcorp.me)
 * Dramas/películas asiáticos subtitulados en español (catálogo estilo
 * MyDramaList). La web es una app Flutter: los datos vienen de su API con
 * respuestas cifradas (base64 a medida + AES-256-CBC), descifrables porque
 * la clave va embebida en el propio bundle de la app.
 *
 * Flujo:
 *   TMDB -> títulos -> GET vod/search?page=1&keyword=<q>
 *      -> web/vod/<id>/detail (episodes[] con identifier/playId)
 *      -> web/vod/<identifier>/episode/<playId>
 *         { sources:[{url .m3u8/.mpd, name, quality}],
 *           track:[{file .vtt, code:"es", name:"Española", ...}] }
 * El servidor devuelve el episodio 1 si el playId no existe, así que solo
 * se pide el playId real de la ficha (nunca números adivinos).
 * Se adjunta la pista "Española" (code "es") en subtitles[].
 */

const NX = require("../pack/pack.js");
const CryptoJS = require("crypto-js");

const API = "https://api3.devcorp.me";
const WEB = "https://onetouchtv.xyz";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";

// Secreto embebido en main.dart.js de la app (clase ZL):
// clave = frase completa (32 bytes → AES-256), IV = primeros 16 bytes.
const SECRET = "im72charPasswordofdInitVectorStm";
const AES_KEY = CryptoJS.enc.Utf8.parse(SECRET);
const AES_IV = CryptoJS.enc.Utf8.parse(SECRET.slice(0, 16));

function log(msg) {
  console.log(`[OneTouchTV] ${msg}`);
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

/* ------------------------------------------------------------------ */
/* API cifrada: restore "@"->"+" y "-_." (trío literal) ->"/", base64, */
/* AES-256-CBC/PKCS7 con la clave/IV del bundle                        */
/* ------------------------------------------------------------------ */

function decryptApiText(raw) {
  const restored = String(raw).replace(/@/g, "+").replace(/-_\./g, "/");
  const pad = "=".repeat((4 - (restored.length % 4)) % 4);
  const words = CryptoJS.enc.Base64.parse(restored + pad);
  const dec = CryptoJS.AES.decrypt(
    { ciphertext: words },
    AES_KEY,
    { iv: AES_IV, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }
  );
  return dec.toString(CryptoJS.enc.Utf8);
}

function parseApiText(text) {
  try {
    return JSON.parse(text);
  } catch (e) {}
  try {
    return JSON.parse(decryptApiText(text));
  } catch (e) {
    return null;
  }
}

async function apiGet(path) {
  try {
    const r = await fetch(`${API}/${path}`, {
      headers: { "User-Agent": UA, Accept: "application/json,text/plain,*/*" }
    });
    const text = await r.text();
    return text ? parseApiText(text) : null;
  } catch (e) {
    return null;
  }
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
    const prio = { US: 0, GB: 1, KR: 2, JP: 3, CN: 4, ES: 5, MX: 6 };
    altList.sort((a, b) => {
      const pa = prio[a.item.iso_3166_1] != null ? prio[a.item.iso_3166_1] : 10;
      const pb = prio[b.item.iso_3166_1] != null ? prio[b.item.iso_3166_1] : 10;
      return pa !== pb ? pa - pb : a.i - b.i;
    });
    for (const entry of altList) push(entry.item.title);
  } catch (e) {}

  const seasons = {};
  if (Array.isArray(base.seasons)) {
    for (const s of base.seasons) {
      if (s && s.season_number != null) seasons[s.season_number] = s.episode_count || 0;
    }
  }
  return {
    titles,
    year: (base.release_date || base.first_air_date || "").substring(0, 4),
    seasons
  };
}

/* ------------------------------------------------------------------ */
/* Búsqueda: vod/search?page=1&keyword= → [{id,title,year,type}]       */
/* ------------------------------------------------------------------ */

function cleanCandTitle(title) {
  return String(title || "").replace(/\s*\(\d{4}\)\s*/g, " ").replace(/\s+/g, " ").trim();
}

async function searchSite(keyword) {
  const j = await apiGet(`vod/search?page=1&keyword=${encodeURIComponent(keyword)}`);
  const arr = j && Array.isArray(j.result) ? j.result : [];
  return arr
    .filter((x) => x && x.id)
    .map((x) => ({
      id: String(x.id),
      title: cleanCandTitle(x.title),
      rawTitle: String(x.title || ""),
      year: String(x.year || ""),
      type: String(x.type || ""),
      isSub: x.isSub === true
    }));
}

function scoreCandidate(query, cand, mediaType, season, infoYear) {
  let score = similarity(query, cand.title);
  if (normalize(cand.title) === normalize(query)) score += 10;

  if (infoYear && cand.year) {
    const diff = Math.abs(parseInt(cand.year, 10) - parseInt(infoYear, 10));
    if (diff === 0) score += 10;
    else if (diff === 1) score += 3;
    else score -= 18;
  }

  const isMovieCand = /movie/i.test(cand.type || "");
  if (mediaType === "movie") score += isMovieCand ? 10 : -12;
  else score += isMovieCand ? -14 : 6;

  if (mediaType === "tv") {
    // La ficha puede ser de otra temporada ("... Season 2: ...", "Part 2").
    const m = `${cand.rawTitle} ${cand.id}`.match(/(?:season|temporada|part)\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+season/i);
    const candSeason = m ? parseInt(m[1] || m[2], 10) : null;
    const wanted = parseInt(season, 10) || 1;
    if (candSeason != null) {
      if (wanted > 1 && candSeason === wanted) score += 12;
      else if (wanted === 1 && candSeason > 1) score -= 15;
      else if (wanted > 1 && candSeason !== wanted) score -= 25;
    } else if (wanted > 1) {
      // Sin marcador suele ser la ficha de S1: no debe ganar a la de la
      // temporada pedida solo por coincidencia exacta de título.
      score -= 25;
    }
  }

  const q = normalize(query);
  const hay = normalize(cand.title) + " " + String(cand.id).replace(/-/g, " ");
  for (const w of ["recap", "trailer", "making"]) {
    if (hay.indexOf(w) >= 0 && q.indexOf(w) < 0) score -= 14;
  }
  return score;
}

async function pickCandidates(info, mediaType, season) {
  const byId = {};
  for (const title of info.titles) {
    const results = await searchSite(title);
    for (const item of results) {
      const score = scoreCandidate(title, item, mediaType, season, info.year);
      const prev = byId[item.id];
      if (!prev || score > prev.score) byId[item.id] = { score, item };
    }
    const current = Object.keys(byId).map((k) => byId[k]);
    if (current.some((c) => c.score >= 108)) break;
  }
  const candidates = Object.keys(byId).map((k) => byId[k]);
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] || null;
  if (!best || best.score < 45) {
    log(`Sin coincidencia fiable (mejor score: ${best ? best.score : 0})`);
    return [];
  }
  log(`Candidatos: ${candidates.slice(0, 3).map((c) => `${c.item.id} (${c.score})`).join(", ")}`);
  return candidates.slice(0, 3).map((c) => c.item);
}

/* ------------------------------------------------------------------ */
/* Detalle/episodio                                                    */
/* ------------------------------------------------------------------ */

function playIdOf(entry) {
  if (!entry) return "first";
  if (entry.playId != null && String(entry.playId) !== "") return String(entry.playId);
  // Mismo fallback que la app: id "<vod>-episode-<playId>" o "first".
  if (entry.id && String(entry.id).indexOf("-episode") >= 0) {
    const parts = String(entry.id).split("-episode-");
    if (parts[1]) return parts[1];
  }
  return "first";
}

function pickEpisodeEntry(detailRes, mediaType, season, episode, absoluteEpisode) {
  const eps = (detailRes && Array.isArray(detailRes.episodes) && detailRes.episodes) || [];
  if (!eps.length) return null;
  if (mediaType === "movie") return eps[0];

  const epNum = parseInt(episode, 10) || 1;
  const wanted = [];
  // Si la ficha numera continuo (S1+S2 juntas) y contiene el absoluto, ese
  // manda; si numera por temporada, el absoluto no existe y cae al local.
  if (absoluteEpisode && String(absoluteEpisode) !== String(epNum)) wanted.push(String(absoluteEpisode));
  wanted.push(String(epNum));

  for (const w of wanted) {
    const found = eps.find(
      (e) => String(e.episode) === w || (e.playId != null && String(e.playId) === w)
    );
    if (found) return found;
  }
  // Respaldo por posición en la lista ordenada (numeración continua).
  const sorted = eps.slice().sort((a, b) => {
    const na = parseInt(a.episode != null ? a.episode : a.playId, 10) || 0;
    const nb = parseInt(b.episode != null ? b.episode : b.playId, 10) || 0;
    return na - nb;
  });
  return sorted[epNum - 1] || null;
}

async function fetchDetail(id) {
  const j = await apiGet(`web/vod/${encodeURIComponent(id)}/detail`);
  return j && j.result && typeof j.result === "object" ? j.result : null;
}

async function fetchEpisode(vodId, playId) {
  const j = await apiGet(
    `web/vod/${encodeURIComponent(vodId)}/episode/${encodeURIComponent(playId)}`
  );
  if (!j || j.success === false || !j.result || typeof j.result !== "object") return null;
  return j.result;
}

function isSpanishTrack(t) {
  if (!t) return false;
  const code = String(t.code || "").toLowerCase();
  if (code === "es" || code.indexOf("es-") === 0 || code.indexOf("es_") === 0) return true;
  return /espanol|spanish|castellano/i.test(normalize(t.name || ""));
}

function capServer(name) {
  const s = String(name || "").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

async function streamsFromResult(res) {
  const sources = (res && Array.isArray(res.sources) && res.sources) || [];
  const tracks = (res && Array.isArray(res.track) && res.track) || [];
  const subtitles = tracks
    .filter((t) => t && t.file)
    .map((t) => ({
      url: String(t.file),
      language: String(t.code || t.name || "es"),
      name: String(t.name || t.code || "Española")
    }));
  const hasEs = tracks.some(isSpanishTrack);
  const lang = hasEs ? "Subtitulado" : "";

  const streams = [];
  for (const src of sources) {
    if (!src || !src.url) continue;
    const rawUrl = String(src.url);
    const serverName = capServer(src.name || "") || NX.serverName(rawUrl);
    let url = rawUrl;
    let headers = { Referer: `${WEB}/`, "User-Agent": UA };
    let quality =
      src.quality && !/^auto$/i.test(String(src.quality))
        ? String(src.quality)
        : NX.inferQuality(rawUrl) || "Unknown";

    const isDirect = /\.(m3u8|mpd|mp4|mkv|webm)(?:[?#]|$)/i.test(rawUrl);
    if (src.type === "webpage" || !isDirect) {
      const resolved = await NX.resolve(rawUrl, 0, { referer: `${WEB}/` });
      if (!resolved || !resolved.url || resolved.url === rawUrl) continue;
      url = resolved.url;
      headers = resolved.headers || headers;
      if (resolved.quality && resolved.quality !== "Unknown") quality = resolved.quality;
    }

    const stream = {
      name: "OneTouchTV",
      title: `${quality}${lang ? ` · ${lang}` : ""} · ${serverName}`,
      url,
      quality,
      headers
    };
    if (subtitles.length) stream.subtitles = subtitles;
    streams.push(stream);
  }
  return streams;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !mediaType) return [];
  const start = Date.now();
  log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);

  try {
    const info = await getTmdbInfo(tmdbId, mediaType);
    if (!info || info.titles.length === 0) return [];

    let absoluteEpisode = null;
    if (mediaType === "tv") {
      const epNum = parseInt(episode, 10) || 1;
      const sNum = parseInt(season, 10) || 1;
      let prev = 0;
      for (const key of Object.keys(info.seasons || {})) {
        const sn = parseInt(key, 10);
        if (sn >= 1 && sn < sNum) prev += info.seasons[key] || 0;
      }
      if (prev > 0) absoluteEpisode = prev + epNum;
    }

    const candidates = await pickCandidates(info, mediaType, season);
    if (!candidates.length) return [];

    let streams = [];
    let picked = null;
    for (const cand of candidates) {
      const detail = await fetchDetail(cand.id);
      if (!detail) continue;

      // Algunas fichas traen las fuentes en el propio detalle.
      if (Array.isArray(detail.sources) && detail.sources.length) {
        streams = await streamsFromResult(detail);
        if (streams.length) { picked = cand; break; }
      }

      const entry = pickEpisodeEntry(detail, mediaType, season, episode, absoluteEpisode);
      const detailId = detail.id || cand.id;
      const vodId = entry ? entry.identifier || detailId : detailId;
      const playId = entry ? playIdOf(entry) : "1";

      let epRes = await fetchEpisode(vodId, playId);
      if (epRes) streams = await streamsFromResult(epRes);

      // La app usa entry.identifier; si esa ruta no tiene archivo, se
      // reintenta con el id de la ficha antes de rendirse.
      if (!streams.length && entry && vodId !== detailId) {
        const retry = await fetchEpisode(detailId, playId);
        if (retry) streams = await streamsFromResult(retry);
      }
      if (!streams.length && !entry && mediaType === "movie") {
        const retry = await fetchEpisode(cand.id, "first");
        if (retry) streams = await streamsFromResult(retry);
      }

      if (streams.length) {
        picked = cand;
        break;
      }
      log(`Sin fuentes reproducibles en ${cand.id}`);
    }

    if (!streams.length) {
      log("Sin streams en ninguna ficha candidata");
      return [];
    }

    const finalStreams = await NX.postProcess(streams);
    const elapsed = ((Date.now() - start) / 1000).toFixed(2);
    log(`✓ ${finalStreams.length} streams (${picked.id}) en ${elapsed}s`);
    return finalStreams;
  } catch (e) {
    log(`Error: ${e.message}`);
    return [];
  }
}

module.exports = { getStreams };
