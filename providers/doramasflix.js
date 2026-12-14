var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};

// src/pack/pack.js
var require_pack = __commonJS({
  "src/pack/pack.js"(exports2, module2) {
    var UA2 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    var TIER_MAPS = {
      vimeos: { x: "1080p", o: "1080p", h: "720p", n: "480p", l: "360p" },
      goodstream: { x: "1080p", h: "720p", n: "480p", l: "360p" },
      vidhide: { x: "1080p", h: "720p", n: "720p", l: "480p" },
      streamwish: { x: "1080p", h: "1080p", n: "720p", l: "480p" },
      voe: { n: "720p", l: "360p" },
      filemoon: { x: "1080p", h: "720p", n: "480p", l: "360p" }
    };
    var TIER_PRIORITY = ["x", "o", "h", "n", "l"];
    function tierMapFor(url) {
      var u = String(url || "").toLowerCase();
      if (u.indexOf("vimeos") >= 0) return TIER_MAPS.vimeos;
      if (u.indexOf("goodstream") >= 0) return TIER_MAPS.goodstream;
      if (u.indexOf("cloudwindow-route") >= 0 || u.indexOf("voe.") >= 0) return TIER_MAPS.voe;
      if (u.indexOf("minochinos") >= 0 || u.indexOf("vidhide") >= 0 || u.indexOf("dintezuvio") >= 0 || u.indexOf("dramiyos") >= 0) return TIER_MAPS.vidhide;
      if (u.indexOf("premilkyway") >= 0 || u.indexOf("hlswish") >= 0 || u.indexOf("vibuxer") >= 0 || u.indexOf("streamwish") >= 0) return TIER_MAPS.streamwish;
      if (u.indexOf("filemoon") >= 0 || u.indexOf("moonembed") >= 0) return TIER_MAPS.filemoon;
      return null;
    }
    function inferQuality(url) {
      if (!url) return "Unknown";
      var map = tierMapFor(url);
      if (map) {
        var tier = String(url).match(/_,([a-z,]+),\.urlset/);
        if (tier) {
          var tiers = tier[1].split(",").filter(Boolean);
          for (var i = 0; i < TIER_PRIORITY.length; i++) {
            if (tiers.indexOf(TIER_PRIORITY[i]) >= 0 && map[TIER_PRIORITY[i]]) return map[TIER_PRIORITY[i]];
          }
        }
        var single = String(url).match(/[_,\/]([a-z])\.(?:urlset|m3u8)/i);
        if (single && map[single[1].toLowerCase()]) return map[single[1].toLowerCase()];
      }
      var num = String(url).match(/[_\-\/\.](\d{3,4})p(?:[_\-\/\.]|$)/i);
      if (num) return num[1] + "p";
      if (/(?:^|[_\-\/.])2160p(?:[_\-\/.]|$)/i.test(url) || /(?:^|[_\-\/.])4k(?:[_\-\/.]|$)/i.test(url)) return "4K";
      return "Unknown";
    }
    function normalizeRes(w, h) {
      if (w >= 3840 || h >= 2160) return "4K";
      if (w >= 1920 || h >= 1080) return "1080p";
      if (w >= 1280 || h >= 720) return "720p";
      if (w >= 854 || h >= 480) return "480p";
      if (h > 0) return "360p";
      return "Unknown";
    }
    function parseMaster(data) {
      if (!data || data.indexOf("#EXT-X-STREAM-INF") < 0) return "Unknown";
      var lines = data.split("\n");
      var bestH = 0;
      var bestW = 0;
      for (var i = 0; i < lines.length; i++) {
        var m = lines[i].match(/RESOLUTION=(\d+)x(\d+)/);
        if (m) {
          var h = parseInt(m[2], 10);
          if (h > bestH) {
            bestH = h;
            bestW = parseInt(m[1], 10);
          }
        }
      }
      return bestH > 0 ? normalizeRes(bestW, bestH) : "Unknown";
    }
    function realQualityOf(url, headers) {
      if (!url || String(url).indexOf(".m3u8") < 0) return Promise.resolve("Unknown");
      return httpGet2(url, headers, 12e3).then(function(r) {
        if (!r || !r.text) return "Unknown";
        return parseMaster(r.text);
      }).catch(function() {
        return "Unknown";
      });
    }
    function qualityOf(url, headers) {
      var guessed = inferQuality(url);
      if (guessed !== "Unknown") return Promise.resolve(guessed);
      return realQualityOf(url, headers).then(function(realQ) {
        return realQ && realQ !== "Unknown" ? realQ : guessed;
      });
    }
    function refOf(url, ctx, fallback) {
      if (ctx && ctx.referer) return ctx.referer;
      if (fallback) return fallback;
      return url;
    }
    function hostOf(url) {
      var m = String(url || "").match(/^https?:\/\/([^\/:?#]+)/i);
      return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
    }
    function abs(u, base) {
      if (!u) return "";
      u = String(u).trim();
      if (/^https?:\/\//i.test(u)) return u;
      if (/^\/\//.test(u)) return "https:" + u;
      var origin = String(base || "").match(/^(https?:\/\/[^\/]+)/i);
      var root = origin ? origin[1] : "";
      if (u.charAt(0) === "/") return root + u;
      var path = String(base || "").replace(/[?#].*$/, "");
      path = path.replace(/\/[^\/]*$/, "/");
      return path + u;
    }
    var B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    function b64Binary(str) {
      var s = String(str || "").replace(/[^A-Za-z0-9+/=]/g, "");
      var out = "";
      var buffer = 0;
      var bits = 0;
      for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i);
        if (c === "=") break;
        var idx = B64_CHARS.indexOf(c);
        if (idx < 0) continue;
        buffer = buffer << 6 | idx;
        bits += 6;
        if (bits >= 8) {
          bits -= 8;
          out += String.fromCharCode(buffer >> bits & 255);
        }
      }
      return out;
    }
    function b64d(str) {
      try {
        var s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
        while (s.length % 4) s += "=";
        var bin;
        if (typeof atob === "function") {
          try {
            bin = atob(s);
          } catch (e) {
            bin = b64Binary(s);
          }
        } else {
          bin = b64Binary(s);
        }
        try {
          return decodeURIComponent(bin.split("").map(function(c) {
            return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
          }).join(""));
        } catch (e) {
          return bin;
        }
      } catch (e) {
        return "";
      }
    }
    function escapeRe(s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    function unpack(payload, radix, symtab) {
      var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
      var unbase = function(str) {
        var result = 0;
        for (var i = 0; i < str.length; i++) {
          var pos = chars.indexOf(str.charAt(i));
          if (pos < 0) return NaN;
          result = result * radix + pos;
        }
        return result;
      };
      return String(payload).replace(/\b([0-9a-zA-Z]+)\b/g, function(match) {
        var idx = unbase(match);
        if (isNaN(idx) || idx >= symtab.length) return match;
        return symtab[idx] && symtab[idx] !== "" ? symtab[idx] : match;
      });
    }
    function unpackAll(html) {
      var out = "";
      var re = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\s*\(\s*'([\s\S]*?)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'([\s\S]*?)'\s*\.split\(\s*'\|'\s*\)/g;
      var m;
      while ((m = re.exec(html)) !== null) {
        try {
          out += "\n" + unpack(m[1], parseInt(m[2], 10), m[4].split("|"));
        } catch (e) {
        }
      }
      return out;
    }
    function withTimeout(p, timeout) {
      if (!timeout || typeof setTimeout !== "function") return p;
      return Promise.race([
        p,
        new Promise(function(resolve) {
          setTimeout(function() {
            resolve(null);
          }, timeout);
        })
      ]);
    }
    function httpGet2(url, headers, timeout) {
      var opts = {
        headers: Object.assign({ "User-Agent": UA2, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }, headers || {}),
        redirect: "follow"
      };
      var p = fetch(url, opts).then(function(res) {
        return res.text().then(function(text) {
          return { status: res.status, ok: res.ok, url: res.url || url, text };
        });
      });
      if (!timeout) return p;
      try {
        return withTimeout(p, timeout);
      } catch (e) {
        return p;
      }
    }
    function httpPost(url, fields, headers, timeout) {
      var body = "";
      for (var k in fields) {
        if (!Object.prototype.hasOwnProperty.call(fields, k)) continue;
        if (body) body += "&";
        body += encodeURIComponent(k) + "=" + encodeURIComponent(fields[k]);
      }
      var opts = {
        method: "POST",
        headers: Object.assign({
          "User-Agent": UA2,
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
          "Content-Type": "application/x-www-form-urlencoded",
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
          "Upgrade-Insecure-Requests": "1"
        }, headers || {}),
        body,
        redirect: "follow"
      };
      var p = fetch(url, opts).then(function(res) {
        return res.text().then(function(text) {
          return { status: res.status, ok: res.ok, url: res.url || url, text };
        });
      });
      if (!timeout) return p;
      try {
        return withTimeout(p, timeout);
      } catch (e) {
        return p;
      }
    }
    function parseForm(html, id) {
      var form = id ? (html.match(new RegExp(`<form[^>]*id=["']` + escapeRe(id) + `["'][^>]*>[\\s\\S]*?</form>`, "i")) || [])[0] : (html.match(/<form[\s\S]*?<\/form>/i) || [])[0];
      if (!form) return null;
      var action = (form.match(/action=["']([^"']+)["']/i) || [])[1] || "";
      var fields = {};
      var re = /<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi;
      var m;
      while ((m = re.exec(form)) !== null) {
        fields[m[1]] = m[2].replace(/&amp;/g, "&");
      }
      return { action, fields };
    }
    var DEMO_HOSTS = ["test-videos.co.uk", "bigbuckbunny", "sample-videos", "placehold", "w3schools"];
    function isDemoUrl(url) {
      var u = String(url || "").toLowerCase();
      for (var i = 0; i < DEMO_HOSTS.length; i++) {
        if (u.indexOf(DEMO_HOSTS[i]) >= 0) return true;
      }
      return false;
    }
    var AD_HOSTS = ["youtube.com", "youtu.be", "googletagmanager", "google-analytics", "doubleclick", "facebook.com", "twitter.com", "disqus", "adsco", "popads", "onclickalgo", "propellerads"];
    function isAdUrl(url) {
      var h = hostOf(url);
      if (!h) return true;
      for (var i = 0; i < AD_HOSTS.length; i++) {
        if (h.indexOf(AD_HOSTS[i]) >= 0) return true;
      }
      return false;
    }
    function cleanUrl(u) {
      if (!u) return "";
      return String(u).replace(/\\\//g, "/").replace(/\\u002F/gi, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&").replace(/\\/g, "").trim();
    }
    function findMedia(html, base) {
      if (!html) return "";
      var text = String(html);
      var found = findMediaRaw(text, base);
      if (found && isDemoUrl(found)) return "";
      return found;
    }
    function findMediaRaw(text, base) {
      var srcArr = text.match(/sources\s*:\s*\[\s*\{[^}]*?(?:file|src)\s*:\s*["']([^"']+)["']/i);
      if (srcArr) return abs(cleanUrl(srcArr[1]), base);
      var streamUrls = text.match(/stream_urls?\s*[:=]\s*\[?\s*["']([^"']+)["']/i);
      if (streamUrls) return abs(cleanUrl(streamUrls[1]), base);
      var xvsUrl = text.match(/XVSPlaybackGuard\.create\(\s*\{[^}]*["']url["']\s*:\s*["']([^"']+)["']/i);
      if (xvsUrl) return abs(cleanUrl(xvsUrl[1]), base);
      var urlField = text.match(/["']url["']\s*:\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i);
      if (urlField) return abs(cleanUrl(urlField[1]), base);
      var fileM = text.match(/\bfile\s*[:=]\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/i);
      if (fileM) return abs(cleanUrl(fileM[1]), base);
      var hlsTierRe = /["']hls([234])["']\s*:\s*["']([^"']+)["']/gi;
      var hlsM;
      var hlsCandidates = [];
      while ((hlsM = hlsTierRe.exec(text)) !== null) {
        hlsCandidates.push({ tier: parseInt(hlsM[1], 10), url: cleanUrl(hlsM[2]) });
      }
      if (hlsCandidates.length) {
        hlsCandidates.sort(function(a, b) {
          var aM3 = /\.m3u8(?:[?#]|$)/i.test(a.url) ? 0 : 1;
          var bM3 = /\.m3u8(?:[?#]|$)/i.test(b.url) ? 0 : 1;
          if (aM3 !== bM3) return aM3 - bM3;
          return b.tier - a.tier;
        });
        return abs(hlsCandidates[0].url, base);
      }
      var master = text.match(/https?:\\?\/\\?\/[^"'\s<>]+?master\.m3u8[^"'\s<>]*/i);
      if (master) return cleanUrl(master[0]);
      var m3u8 = text.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/i);
      if (m3u8) return cleanUrl(m3u8[0]);
      var wurlM = text.match(/\bwurl\s*[:=]\s*["']([^"']+)["']/i);
      if (wurlM) {
        var wu = cleanUrl(wurlM[1]);
        if (wu.indexOf("//") === 0) wu = "https:" + wu;
        if (/^https?:/i.test(wu)) return wu;
        if (wu.charAt(0) === "/") return abs(wu, base);
      }
      var mp4Re = /https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/gi;
      var mp4m;
      while ((mp4m = mp4Re.exec(text)) !== null) {
        var mp4url = cleanUrl(mp4m[0]);
        var mp4path = mp4url.replace(/^https?:\/\/[^\/]+/i, "");
        if (/\.(mp4|m3u8)(\?|#|$)/i.test(mp4path)) return mp4url;
        if (mp4Re.lastIndex === mp4m.index) mp4Re.lastIndex++;
      }
      var og = text.match(/property=["']og:video(?::url)?["'][^>]*content=["']([^"']+)["']/i);
      if (og) return abs(cleanUrl(og[1]), base);
      return "";
    }
    function firstIframe(html, base) {
      var re = /<iframe[^>]+src=["']([^"']+)["']/gi;
      var m;
      while ((m = re.exec(html)) !== null) {
        var url = abs(cleanUrl(m[1]), base);
        if (!url || isAdUrl(url)) continue;
        if (/^about:|^javascript:/i.test(url)) continue;
        return url;
      }
      return "";
    }
    function extractEmbeds(html, base) {
      var found = [];
      var seen = {};
      var push = function(u) {
        u = abs(cleanUrl(u), base);
        if (!u || !/^https?:/i.test(u) || isAdUrl(u) || seen[u]) return;
        seen[u] = 1;
        found.push(u);
      };
      var re = /<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/gi;
      var m;
      while ((m = re.exec(html)) !== null) push(m[1]);
      re = /data-url=["']([^"']+)["']/gi;
      while ((m = re.exec(html)) !== null) push(m[1]);
      re = /data-src=["']([A-Za-z0-9+/=]{24,})["']/gi;
      while ((m = re.exec(html)) !== null) {
        var dec = b64d(m[1]);
        if (dec && /^https?:/i.test(dec)) push(dec);
      }
      re = /go_to_player\w*\(\s*['"]([^'"]+)['"]/gi;
      while ((m = re.exec(html)) !== null) push(m[1]);
      return found;
    }
    function resolveVoe(url, ctx) {
      return new Promise(function(resolve) {
        var finishFallback = function(html, target) {
          var m = html.match(/(?:mp4|hls)['"]\s*:\s*['"]([^'"]+)['"]/i);
          if (m) {
            var u = cleanUrl(m[1]);
            if (u.charAt(0) === "a" && u.length > 40) u = b64d(u) || u;
            if (u && !isDemoUrl(u)) {
              return resolve({ url: abs(u, target), quality: inferQuality(u), headers: { Referer: target } });
            }
          }
          var media = findMedia(html, target);
          if (media) return resolve({ url: media, quality: inferQuality(media), headers: { Referer: target } });
          resolve(null);
        };
        var decodeArray = function(encoded, loaderJs) {
          var luts = loaderJs.match(/(\[(?:'[^']{1,10}'[\s,]*){4,12}\])/i) || loaderJs.match(/(\[(?:"[^"]{1,10}"[,\s]*){4,12}\])/i);
          if (!luts) return null;
          try {
            var rawLuts = luts[1].replace(/^\[|\]$/g, "").split("','").map(function(s) {
              return s.replace(/^'+|'+$/g, "").replace(/^"+|"+$/g, "");
            });
            var txt = "";
            for (var i = 0; i < encoded.length; i++) {
              var x = encoded.charCodeAt(i);
              if (x > 64 && x < 91) x = (x - 52) % 26 + 65;
              else if (x > 96 && x < 123) x = (x - 84) % 26 + 97;
              txt += String.fromCharCode(x);
            }
            for (var j = 0; j < rawLuts.length; j++) {
              txt = txt.replace(new RegExp(escapeRe(rawLuts[j]), "g"), "_");
            }
            txt = txt.split("_").join("");
            var d1 = b64d(txt);
            if (!d1) return null;
            var step = "";
            for (var k = 0; k < d1.length; k++) step += String.fromCharCode((d1.charCodeAt(k) - 3 + 256) % 256);
            var finalStr = b64d(step.split("").reverse().join(""));
            if (!finalStr) return null;
            return JSON.parse(finalStr);
          } catch (e) {
            return null;
          }
        };
        var attempt = function(target, hops) {
          httpGet2(target, { Referer: target }, 15e3).then(function(r) {
            if (!r || !r.ok || !r.text) return resolve(null);
            var html = r.text;
            var redirect = html.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i);
            if (redirect && hops < 3) return attempt(abs(redirect[1], target), hops + 1);
            var encodedList = [];
            var jsonRe = /type=["']application\/json["'][^>]*>\s*\[\s*["']([^"']+)["']\s*\]/gi;
            var jm;
            while ((jm = jsonRe.exec(html)) !== null) encodedList.push(jm[1]);
            var loaderUrls = [];
            var scriptRe = /<script[^>]*src=["']([^"']+)["']/gi;
            var sm;
            while ((sm = scriptRe.exec(html)) !== null) {
              var src = sm[1];
              if (/sdkloader|ima3|googletag|googleapis|ads/i.test(src)) continue;
              if (/loader\.[a-z0-9]+\.js/i.test(src)) loaderUrls.push(abs(src, target));
            }
            if (encodedList.length === 0 || loaderUrls.length === 0) return finishFallback(html, target);
            var index = 0;
            var tryNext = function() {
              if (index >= encodedList.length) return finishFallback(html, target);
              var encoded = encodedList[index++];
              var loaderUrl = loaderUrls[0];
              httpGet2(loaderUrl, { Referer: target }, 12e3).then(function(lr) {
                var decoded = lr && lr.text ? decodeArray(encoded, lr.text) : null;
                if (decoded && (decoded.source || decoded.direct_access_url)) {
                  var srcUrl = decoded.source || decoded.direct_access_url;
                  if (!isDemoUrl(srcUrl)) {
                    return resolve({ url: srcUrl, quality: inferQuality(srcUrl), headers: { Referer: target, "User-Agent": UA2 } });
                  }
                }
                tryNext();
              }).catch(function() {
                tryNext();
              });
            };
            tryNext();
          }).catch(function() {
            resolve(null);
          });
        };
        attempt(url, 0);
      });
    }
    function resolveAndromedans(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text.replace(/\\u002F/gi, "/").replace(/\\\//g, "/");
        var m = html.match(/https?:\/\/stream\.[^"'\s<>]+?master\.m3u8[^"'\s<>]*/i);
        if (!m) m = html.match(/https?:\/\/[^"'\s<>]+?master\.m3u8[^"'\s<>]*/i);
        if (!m) return null;
        var streamUrl = cleanUrl(m[0]);
        return qualityOf(streamUrl, { Referer: "https://iframe.andromedans.live/" }).then(function(q) {
          return { url: streamUrl, quality: q, headers: { Referer: "https://iframe.andromedans.live/", "User-Agent": UA2 } };
        });
      }).catch(function() {
        return null;
      });
    }
    function resolveGoodstream(url, ctx) {
      return httpGet2(url, { Referer: "https://goodstream.one/", Origin: "https://goodstream.one" }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var m = html.match(/file\s*:\s*["']([^"']+)["']/i);
        var media = m ? abs(cleanUrl(m[1]), url) : findMedia(html, url);
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx), Origin: "https://goodstream.one", "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveVimeos(url, ctx) {
      var origin = (url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || "https://vimeos.net";
      var referer = refOf(url, ctx);
      var vHeaders = { Referer: referer, "Accept-Language": "es-MX,es;q=0.9,en;q=0.8" };
      var finish = function(html, target) {
        var guard = String(html || "").match(/XVSPlaybackGuard\.create\(\s*\{([\s\S]*?)\}\s*\)/);
        var media = "";
        var cred = "";
        if (guard) {
          var credM = guard[1].match(/["']credential["']\s*:\s*["']([^"']+)["']/i);
          var urlM = guard[1].match(/["']url["']\s*:\s*["']([^"']+)["']/i);
          if (credM) cred = credM[1];
          if (urlM) media = cleanUrl(urlM[1]);
        }
        if (!cred) {
          var anyCred = String(html || "").match(/["']credential["']\s*:\s*["']([^"']+)["']/i);
          if (anyCred) cred = anyCred[1];
        }
        if (!media) {
          var unpacked = unpackAll(html);
          media = findMedia(unpacked, target) || findMedia(html, target);
        }
        if (!media) return null;
        var outHeaders = { Referer: origin + "/", "User-Agent": UA2 };
        if (cred) outHeaders["X-XVS-Playback"] = cred;
        return { url: media, quality: inferQuality(media), headers: outHeaders };
      };
      return httpGet2(url, vHeaders, 15e3).then(function(r) {
        if (!r || !r.text) return null;
        var html = r.text;
        if (!/pg_challenge/i.test(html)) return finish(html, url);
        var form = parseForm(html, "playback");
        if (!form || !form.fields || !form.fields.pg_challenge) return finish(html, url);
        var action = abs(form.action || url, url);
        var postHeaders = {
          Referer: url,
          Origin: origin,
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document"
        };
        return httpPost(action, form.fields, postHeaders, 15e3).then(function(pr) {
          if (!pr || !pr.text) return null;
          return finish(pr.text, action);
        });
      }).catch(function() {
        return null;
      });
    }
    function resolveVidara(url, ctx) {
      var m = String(url || "").match(/\/(?:e|embed|player)\/([A-Za-z0-9_-]+)/);
      if (!m) return Promise.resolve(null);
      var origin = (url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || "https://vidara.to";
      var body = JSON.stringify({ filecode: m[1], device: "desktop", codecs: [] });
      return fetch(origin + "/api/stream", {
        method: "POST",
        headers: {
          "User-Agent": UA2,
          "Content-Type": "application/json",
          Referer: origin + "/e/" + m[1],
          Origin: origin
        },
        body
      }).then(function(r) {
        return r.text().then(function(text) {
          return { status: r.status, text };
        });
      }).then(function(pr) {
        if (!pr || !pr.text) return null;
        var media = findMedia(pr.text, url);
        var data = null;
        try {
          data = JSON.parse(pr.text);
        } catch (e) {
        }
        if (data && data.streaming_url) media = data.streaming_url;
        if (!media) return null;
        return {
          url: media,
          quality: inferQuality(media),
          headers: { Referer: origin + "/e/" + m[1], "User-Agent": UA2 }
        };
      }).catch(function() {
        return null;
      });
    }
    function resolveStreamwish(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var m = html.match(/file\s*:\s*["']([^"']+)["']/i);
        if (m) {
          var u = abs(cleanUrl(m[1]), url);
          return { url: u, quality: inferQuality(u), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
        }
        var media = findMedia(unpackAll(html) || html, url);
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveVidhide(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var unpacked = unpackAll(r.text);
        var text = unpacked && unpacked.length ? unpacked + "\n" + r.text : r.text;
        var cands = [];
        var mm;
        var re = /"hls([234])"\s*:\s*"(https?:[^"]+)"/gi;
        while ((mm = re.exec(text)) !== null) {
          cands.push({ tier: parseInt(mm[1], 10), url: cleanUrl(mm[2]) });
        }
        cands.sort(function(a, b) {
          var aM3 = /\.m3u8(?:[?#]|$)/i.test(a.url) ? 0 : 1;
          var bM3 = /\.m3u8(?:[?#]|$)/i.test(b.url) ? 0 : 1;
          if (aM3 !== bM3) return aM3 - bM3;
          return b.tier - a.tier;
        });
        if (!cands.length) {
          var media0 = findMedia(unpacked, url) || findMedia(r.text, url);
          if (!media0) return null;
          cands = [{ tier: 2, url: media0 }];
        }
        var origin = (url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || "";
        var ref = refOf(url, ctx);
        if (!/^https?:/i.test(ref)) ref = url;
        var headers = { Referer: ref, Origin: origin, "User-Agent": UA2 };
        var tryNext = function(idx) {
          if (idx >= cands.length) return Promise.resolve(null);
          var cand = cands[idx];
          var res = { url: cand.url, quality: inferQuality(cand.url), headers };
          return validateStream(res, ref).then(function(kept) {
            return kept || tryNext(idx + 1);
          }).catch(function() {
            return tryNext(idx + 1);
          });
        };
        return tryNext(0);
      }).catch(function() {
        return null;
      });
    }
    function resolveFilemoon(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var unpacked = unpackAll(html);
        var media = findMedia(unpacked, url) || findMedia(html, url);
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveDood(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var pass = html.match(/\/pass_md5\/[^"'\s]+/);
        if (!pass) {
          var media = findMedia(html, url);
          if (media) return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx) } };
          return null;
        }
        var origin = (url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || "";
        var passUrl = abs(pass[0], url);
        return httpGet2(passUrl, { Referer: refOf(url, ctx) }, 12e3).then(function(pr) {
          if (!pr || !pr.text) return null;
          var token = pr.text.trim();
          var chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
          var rnd = "";
          for (var i = 0; i < 10; i++) rnd += chars.charAt(Math.floor(Math.random() * chars.length));
          var videoUrl = token + rnd + "?token=" + (pass[0].split("/").pop() || "") + "&expiry=" + Date.now();
          return { url: videoUrl, quality: inferQuality(videoUrl), headers: { Referer: origin + "/", "User-Agent": UA2 } };
        });
      }).catch(function() {
        return null;
      });
    }
    function resolveStreamtape(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) {
          var bare = String(url || "").match(/^(https?:\/\/[^\/]+\/e\/[A-Za-z0-9_-]+)\//);
          var base = bare ? bare[1] : "";
          if (base && base !== url) {
            return httpGet2(base, { Referer: refOf(url, ctx) }, 15e3).then(function(r2) {
              if (!r2 || !r2.ok || !r2.text) return null;
              var robot2 = r2.text.match(/id=["']robotlink["'][^>]*>([^<]+)</i);
              if (!robot2) return null;
              var link2 = robot2[1].trim();
              var token2 = r2.text.match(/id=["']robotlink["'][\s\S]{0,400}?\+\s*'([^']+)'/i);
              if (token2) link2 += token2[1];
              var full2 = link2.indexOf("//") === 0 ? "https:" + link2 : link2;
              return full2.indexOf("http") === 0 ? { url: full2, quality: inferQuality(full2), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } } : null;
            }).catch(function() {
              return null;
            });
          }
          return null;
        }
        var html = r.text;
        var robot = html.match(/id=["']robotlink["'][^>]*>([^<]+)</i);
        if (robot) {
          var link = robot[1].trim();
          var token = html.match(/id=["']robotlink["'][\s\S]{0,400}?\+\s*'([^']+)'/i);
          if (token) link += token[1];
          var full = link.indexOf("//") === 0 ? "https:" + link : link;
          if (full.indexOf("http") === 0) {
            return { url: full, quality: inferQuality(full), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
          }
        }
        var media = findMedia(html, url);
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx) } };
      }).catch(function() {
        return null;
      });
    }
    function resolveMixdrop(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var unpacked = unpackAll(html);
        var m = unpacked.match(/\bwurl\s*[:=]\s*["']([^"']+)["']/i) || html.match(/(?:MDCore\.)?wurl\s*[:=]\s*["']([^"']+)["']/i);
        var media = "";
        if (m) {
          media = cleanUrl(m[1]);
          if (media.indexOf("//") === 0) media = "https:" + media;
          else if (media.charAt(0) === "/") media = abs(media, url);
          else if (!/^https?:/i.test(media)) media = abs(media, url);
        }
        if (!media) media = findMedia(unpacked, url) || findMedia(html, url);
        if (!media) return null;
        var embedPage = url;
        return { url: media, quality: inferQuality(media), headers: { Referer: embedPage, "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveOkru(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 8e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var meta = html.match(/data-module=["']OKVideo["'][^>]*data-options=["']([^"']+)["']/i) || html.match(/flashvars\s*=\s*["']([^"']+)["']/i);
        var options = null;
        if (meta) {
          try {
            options = JSON.parse(meta[1].replace(/&quot;/g, '"').replace(/\\&/g, "&").replace(/\\"/g, '"'));
          } catch (e) {
            var jsonM = meta[1].replace(/&quot;/g, '"').match(/\{[\s\S]*\}/);
            if (jsonM) {
              try {
                options = JSON.parse(jsonM[0]);
              } catch (e2) {
              }
            }
          }
        }
        if (options && options.flashvars && options.flashvars.metadata) {
          try {
            var metaData = JSON.parse(options.flashvars.metadata.replace(/\\&/g, "&").replace(/\\"/g, '"'));
            var videos = metaData.videos || [];
            var best = null;
            var bestH = -1;
            for (var i = 0; i < videos.length; i++) {
              var nm = String(videos[i].name || "").toLowerCase();
              var numM = nm.match(/(\d{3,4})/);
              var hh = numM ? parseInt(numM[1], 10) : nm.indexOf("full") >= 0 ? 1080 : nm.indexOf("hd") >= 0 ? 720 : nm.indexOf("sd") >= 0 ? 480 : 0;
              if (hh > bestH) {
                bestH = hh;
                best = videos[i];
              }
            }
            if (best && best.url) {
              var vurl = best.url.replace(/\\&/g, "&").replace(/\\/g, "");
              var bq = bestH >= 1080 ? "1080p" : bestH >= 720 ? "720p" : bestH >= 480 ? "480p" : inferQuality(vurl);
              return { url: vurl, quality: bq, headers: { Referer: "https://ok.ru/", "User-Agent": UA2 } };
            }
          } catch (e) {
          }
        }
        var hlsM = html.match(/ondemandHls[^"']*["'](https?:[^"']+?\.m3u8[^"']*)["']/i) || html.match(/["'](https?:[^"']*ondemand[^"']*\.m3u8[^"']*)["']/i);
        if (hlsM) {
          var hu = cleanUrl(hlsM[1]).replace(/&quot;/g, "&");
          return { url: hu, quality: inferQuality(hu), headers: { Referer: "https://ok.ru/", "User-Agent": UA2 } };
        }
        var direct = html.match(/["'](https?:[^"']+?\.m3u8[^"']*)["']/i);
        if (direct) {
          var du = cleanUrl(direct[1]).replace(/\\&/g, "&");
          return { url: du, quality: inferQuality(du), headers: { Referer: "https://ok.ru/" } };
        }
        return null;
      }).catch(function() {
        return null;
      });
    }
    function resolveDailymotion(url, ctx) {
      var ref = refOf(url, ctx);
      var fetchMeta = function(videoId) {
        return httpGet2("https://www.dailymotion.com/player/metadata/video/" + videoId, { Referer: ref, Accept: "application/json" }, 15e3).then(function(r) {
          if (!r || !r.text) return null;
          var data = null;
          try {
            data = JSON.parse(r.text);
          } catch (e) {
            return null;
          }
          var auto = data && data.qualities && data.qualities.auto && data.qualities.auto[0];
          var mediaUrl = auto && auto.url ? cleanUrl(auto.url) : "";
          if (!mediaUrl) {
            var qs = data && data.qualities || {};
            for (var k in qs) {
              if (qs[k] && qs[k][0] && qs[k][0].url) {
                mediaUrl = cleanUrl(qs[k][0].url);
                break;
              }
            }
          }
          if (!mediaUrl) return null;
          return { url: mediaUrl, quality: inferQuality(mediaUrl), headers: { Referer: "https://www.dailymotion.com/", "User-Agent": UA2 } };
        }).catch(function() {
          return null;
        });
      };
      var directId = String(url || "").match(/\/video\/([A-Za-z0-9]+)/);
      if (directId) return fetchMeta(directId[1]);
      return httpGet2(url, { Referer: ref }, 15e3).then(function(r) {
        if (!r || !r.text) return null;
        var idM = r.text.match(/player\/metadata\/video\/([A-Za-z0-9]+)/) || r.text.match(/"id"\s*:\s*"(x[A-Za-z0-9]+)"/) || r.text.match(/og:video[^>]*content="[^"]*\/video\/([A-Za-z0-9]+)/i);
        if (!idM) return null;
        return fetchMeta(idM[1]);
      }).catch(function() {
        return null;
      });
    }
    function resolvePacked(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var unpacked = unpackAll(html);
        var media = findMedia(unpacked, url) || findMedia(html, url);
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveMp4upload(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var media = "";
        var vm = html.match(/<video[^>]*\ssrc=["']([^"']+)["']/i);
        if (vm) media = abs(cleanUrl(vm[1]), url);
        if (!media || !/\.(mp4|m3u8)(\?|#|$)/i.test(media.split("?")[0])) {
          media = "";
          var re = /https?:\/\/[^"'\s<>\\]+/gi;
          var um;
          while (!media && (um = re.exec(html)) !== null) {
            var cand = cleanUrl(um[0]);
            var path = cand.replace(/^https?:\/\/[^\/]+/i, "");
            if (/\.(mp4|m3u8)(\?|#|$)/i.test(path)) media = cand;
          }
        }
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: url, "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveDotanborito(url, ctx) {
      var m = String(url || "").match(/\/play\/([A-Za-z0-9_-]+)/);
      if (!m) return Promise.resolve(null);
      var media = "https://cdn.dotanborito.net/m3u8/" + m[1];
      return httpGet2(media, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text || r.text.indexOf("#EXTM3U") !== 0) return null;
        var resM = r.text.match(/RESOLUTION=(\d+)x(\d+)/i);
        var quality = resM ? resM[2] + "p" : "Unknown";
        return { url: media, quality, headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveYourupload(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var m = html.match(/<meta[^>]+property=["']og:video(?::url)?["'][^>]+content=["']([^"']+)["']/i) || html.match(/file\s*:\s*["']([^"']+)["']/i) || html.match(/["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
        if (!m) return null;
        var u = abs(cleanUrl(m[1]), url);
        return { url: u, quality: inferQuality(u), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    function resolveVidguard(url, ctx) {
      var idMatch = String(url).match(/\/(?:e|embed|v)\/([A-Za-z0-9_-]+)/);
      var id = idMatch ? idMatch[1] : "";
      var host = (url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || "";
      return httpGet2(url, { Referer: "https://tioanime.com/" }, 8e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var direct = html.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i);
        if (direct) {
          var du = cleanUrl(direct[1]);
          return { url: du, quality: inferQuality(du), headers: { Referer: refOf(url, ctx) } };
        }
        if (!id) return null;
        var api = host + "/api/v1/video?id=" + encodeURIComponent(id) + "&w=1920&h=1080";
        return httpGet2(api, { Referer: refOf(url, ctx), Accept: "application/json" }, 12e3).then(function(ar) {
          if (!ar || !ar.text) return null;
          try {
            var data = JSON.parse(ar.text);
            var streamUrl = data.stream || data.url || data.data && data.data.stream;
            if (!streamUrl) return null;
            return { url: streamUrl, quality: inferQuality(streamUrl), headers: { Referer: refOf(url, ctx) } };
          } catch (e) {
            return null;
          }
        });
      }).catch(function() {
        return null;
      });
    }
    function resolveFastream(url, ctx) {
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        var media = findMedia(unpackAll(html) || html, url);
        if (!media) {
          var m = html.match(/src\s*:\s*["']([^"']+)["']/i);
          if (m) media = abs(cleanUrl(m[1]), url);
        }
        if (!media) return null;
        return { url: media, quality: inferQuality(media), headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
      }).catch(function() {
        return null;
      });
    }
    var RESOLVERS = [
      { hosts: ["andromedans.live", "ufoload.com", "iframe.andromedans"], fn: resolveAndromedans, name: "UFOLoad" },
      { hosts: ["voe.sx", "voe.to", "loritrainingstate.com", "cloudwindow-route", "voe."], fn: resolveVoe, name: "VOE" },
      { hosts: ["goodstream.one", "goodstream"], fn: resolveGoodstream, name: "GoodStream" },
      { hosts: ["vimeos.net", "vimeos.zip"], fn: resolveVimeos, name: "Vimeos" },
      { hosts: ["hlswish.com", "streamwish.com", "streamwish.to", "strwish.com", "vibuxer.com", "premilkyway.com", "embedwish.com", "wishembed.online", "filelions.com", "hglink.to", "swdyu.com", "awish.pro", "sfastwish.com", "playerwish.com", "hgcloud.to"], fn: resolveStreamwish, name: "StreamWish" },
      { hosts: ["vidhide.com", "vidhide.pro", "vidhidepro.com", "vidhideplus.com", "vidhidepre.com", "finoofy.com", "minochinos.com", "dintezuvio.com", "dramiyos.com", "callistanise.com", "smoothpre.com", "ryderjet.com", "morencius.com"], fn: resolveVidhide, name: "VidHide" },
      { hosts: ["filemoon.sx", "filemoon.to", "filemoon.com", "filemoon.link", "moonembed.pro", "bysedikamoum.com", "bysekoze.com"], fn: resolveFilemoon, name: "Filemoon" },
      { hosts: ["dood.to", "dood.ws", "dood.yt", "dood.la", "dooood.com", "doodstream.com", "doo.lat", "dood.pm", "playmogo.com", "ds2play.com", "dsvplay.com", "d000d.com", "d-s.io"], fn: resolveDood, name: "DoodStream" },
      { hosts: ["streamtape.com", "streamtape.to", "streamtape.net", "streamtape.xyz", "stape.fun", "shodh"], fn: resolveStreamtape, name: "StreamTape" },
      { hosts: ["mixdrop.co", "mixdrop.to", "mixdrop.bz", "mixdroop.bz", "mixdrop.si", "mixdrop.ch", "m1xdrop.net", "mixdrop.ag", "mixdrop.top", "mxdrop", "mdbekjwqa"], fn: resolveMixdrop, name: "MixDrop" },
      { hosts: ["mp4upload.com"], fn: resolveMp4upload, name: "Mp4upload" },
      { hosts: ["dotanborito.net"], fn: resolveDotanborito, name: "VIP" },
      { hosts: ["ok.ru", "odnoklassniki.ru"], fn: resolveOkru, name: "OkRu" },
      { hosts: ["dailymotion.com"], fn: resolveDailymotion, name: "Dailymotion" },
      { hosts: ["uqload.com", "uqload.to", "uqload.co", "uqload.sbs", "uqload.cx"], fn: resolvePacked, name: "Uqload" },
      { hosts: ["lulustream.com", "luluvdo.com", "lulu.sh", "luluvid.com"], fn: resolvePacked, name: "LuluStream" },
      { hosts: ["vidmoly.to", "vidmoly.me", "vidmoly.net", "vidmoly.biz"], fn: resolvePacked, name: "Vidmoly" },
      { hosts: ["vgfplay.com", "v6embed.com", "vidguard.to", "vidguard.xyz", "vembed.net", "vid-guard.com"], fn: resolveVidguard, name: "VidGuard" },
      { hosts: ["yourupload.com", "yourupload.to"], fn: resolveYourupload, name: "YourUpload" },
      { hosts: ["vidara.to", "vidara.so", "vabiou.com"], fn: resolveVidara, name: "Vidara" },
      { hosts: ["fastream.to", "fastream.sx", "fastream.cc"], fn: resolveFastream, name: "Fastream" },
      { hosts: ["videoapp.zip", "videoapi.la", "videoapp.mov"], fn: null, name: "VideoApp" },
      { hosts: ["hqq.tv", "netu.tv", "netu.ac", "waaw.tv"], fn: null, name: "Netu", skip: true },
      { hosts: ["mega.nz", "mega.co.nz"], fn: null, name: "Mega", skip: true },
      { hosts: ["my.mail.ru", "mail.ru"], fn: null, name: "MailRu", skip: true },
      { hosts: ["embedsb.com", "streamsb.net", "sbplay"], fn: null, name: "StreamSB", skip: true },
      { hosts: ["v.tioanime.com"], fn: null, name: "Amus", skip: true }
    ];
    function matchResolver(url) {
      var h = hostOf(url);
      if (!h) return null;
      for (var i = 0; i < RESOLVERS.length; i++) {
        var entry = RESOLVERS[i];
        for (var j = 0; j < entry.hosts.length; j++) {
          if (h === entry.hosts[j] || h.indexOf(entry.hosts[j]) >= 0) return entry;
        }
      }
      return null;
    }
    function serverName(url) {
      var entry = matchResolver(url);
      if (entry) return entry.name;
      var h = hostOf(url);
      if (!h) return "Online";
      var parts = h.split(".");
      var base = parts.length > 1 ? parts[parts.length - 2] : parts[0];
      return base.charAt(0).toUpperCase() + base.slice(1);
    }
    function resolveGeneric(url, depth, ctx) {
      depth = depth || 0;
      return httpGet2(url, { Referer: refOf(url, ctx) }, 15e3).then(function(r) {
        if (!r || !r.ok || !r.text) return null;
        var html = r.text;
        if (/pg_challenge/i.test(html)) {
          var gForm = parseForm(html, "playback") || parseForm(html);
          if (gForm && gForm.fields && gForm.fields.pg_challenge) {
            var gOrigin = (url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || "";
            return httpPost(abs(gForm.action || url, url), gForm.fields, {
              Referer: url,
              Origin: gOrigin,
              "Sec-Fetch-Site": "same-origin",
              "Sec-Fetch-Mode": "navigate",
              "Sec-Fetch-Dest": "document"
            }, 15e3).then(function(pr) {
              if (!pr || !pr.text) return null;
              var gm = findMedia(unpackAll(pr.text), url) || findMedia(pr.text, url);
              if (!gm) return null;
              var gh = { Referer: gOrigin + "/", "User-Agent": UA2 };
              var gc = (pr.text.match(/"credential"\s*:\s*"([a-f0-9]{32,64})"/i) || [])[1] || "";
              if (gc) gh["X-XVS-Playback"] = gc;
              return { url: gm, quality: inferQuality(gm), headers: gh };
            });
          }
        }
        if (depth < 2) {
          var iframe = firstIframe(html, url);
          if (iframe && hostOf(iframe) !== hostOf(url)) {
            var inner = matchResolver(iframe);
            var childCtx = { referer: url };
            if (inner && inner.fn) {
              return inner.fn(iframe, childCtx).then(function(res) {
                return res || resolveGeneric(iframe, depth + 1, childCtx);
              });
            }
            return resolveGeneric(iframe, depth + 1, childCtx).then(function(res) {
              return res;
            });
          }
        }
        var unpacked = unpackAll(html);
        var media = findMedia(unpacked, url) || findMedia(html, url);
        if (media) {
          return qualityOf(media, { Referer: refOf(url, ctx) }).then(function(q) {
            return { url: media, quality: q, headers: { Referer: refOf(url, ctx), "User-Agent": UA2 } };
          });
        }
        var b64 = html.match(/["']([A-Za-z0-9+/=]{60,})["']/);
        if (b64) {
          var dec = b64d(b64[1]);
          if (dec && /\.(m3u8|mp4)/i.test(dec)) {
            var found = findMedia(dec, url);
            if (found) return { url: found, quality: inferQuality(found), headers: { Referer: refOf(url, ctx) } };
          }
        }
        return null;
      }).catch(function() {
        return null;
      });
    }
    var STREAM_HOST_HINTS = [
      "cloudwindow-route",
      "vidhide",
      "streamwish",
      "hlswish",
      "filemoon",
      "dood",
      "mixdrop",
      "uqload",
      "lulustream",
      "vidmoly",
      "vidguard",
      "yourupload",
      "mp4upload",
      "fastream",
      "goodstream",
      "vimeos",
      "dotanborito",
      "ryderjet",
      "tapecontent",
      "streamtape",
      "ok.ru",
      "andromedans",
      "vf-mirror",
      "c1.jkplayers",
      "vidcache"
    ];
    function looksLikeMedia(u) {
      var s = String(u || "").toLowerCase();
      if (/\.(m3u8|mp4|mkv|webm)(?:[?#]|$)/.test(s)) return true;
      for (var i = 0; i < STREAM_HOST_HINTS.length; i++) {
        if (s.indexOf(STREAM_HOST_HINTS[i]) >= 0) return true;
      }
      return false;
    }
    function validateStream(res, ref) {
      if (!res || !res.url) return Promise.resolve(null);
      if (!looksLikeMedia(res.url)) return Promise.resolve(res);
      var hdrs = {};
      if (res.headers) {
        for (var k in res.headers) {
          if (Object.prototype.hasOwnProperty.call(res.headers, k)) hdrs[k] = res.headers[k];
        }
      }
      if (!hdrs.Referer && ref) hdrs.Referer = ref;
      if (!hdrs["User-Agent"]) hdrs["User-Agent"] = UA2;
      return fetch(res.url, { method: "HEAD", headers: hdrs, redirect: "follow" }).then(function(hr) {
        var st = hr && hr.status;
        if (st === 405 || st === 501) {
          return res;
        }
        if (st >= 200 && st < 400) return res;
        if (st === 502 || st === 503 || st === 504) {
          return res;
        }
        var q0 = String(res.quality || "");
        var unknownQ = !q0 || q0 === "Unknown" || q0.indexOf("[object") >= 0;
        if (!unknownQ) return null;
        var hdrs2 = Object.assign({}, hdrs, { Range: "bytes=0-0" });
        return fetch(res.url, { method: "GET", headers: hdrs2, redirect: "follow" }).then(function(gr) {
          var gst = gr && gr.status;
          if (gst >= 200 && gst < 400) return res;
          if (gst === 502 || gst === 503 || gst === 504) return res;
          return null;
        }).catch(function() {
          return res;
        });
      }).catch(function() {
        return res;
      });
    }
    function retitleQuality(title, detected) {
      var t = String(title || "");
      if (!t) return t;
      if (/^(Unknown|\[object Promise\])/.test(t)) {
        return t.replace(/^(Unknown|\[object Promise\])/, detected);
      }
      if (/^(4K|2160p|1440p|1080p|720p|480p|360p|240p|HD|CAM|TS|HDR)\b/i.test(t)) {
        return t.replace(/^(4K|2160p|1440p|1080p|720p|480p|360p|240p|HD|CAM|TS|HDR)\b/i, detected);
      }
      return t;
    }
    function enrichStream(res) {
      if (!res || !res.url) return Promise.resolve(res);
      var out = res;
      var q = String(res.quality || "");
      var qBad = !q || q === "Unknown" || q.indexOf("[object") >= 0 || typeof res.quality !== "string";
      var isM3u8 = /\.m3u8(?:[?#]|$)/i.test(String(res.url));
      var isDirect = /\.(mp4|mkv|webm)(?:[?#]|$)/i.test(String(res.url));
      var headers = res.headers || {};
      if (isM3u8) {
        return realQualityOf(res.url, headers).then(function(detected) {
          var inferred = inferQuality(res.url);
          var finalQ = detected && detected !== "Unknown" ? detected : qBad ? inferred : q;
          if (finalQ && finalQ !== "Unknown" && finalQ !== res.quality) {
            out = Object.assign({}, res, { quality: finalQ });
            if (out.title) out.title = retitleQuality(out.title, finalQ);
          } else if (qBad && inferred && inferred !== "Unknown") {
            out = Object.assign({}, res, { quality: inferred });
            if (out.title) out.title = retitleQuality(out.title, inferred);
          }
          return out;
        }).catch(function() {
          return out;
        });
      }
      if (isDirect && !res.size && typeof fetch === "function") {
        var hdrs = {};
        for (var k in headers) {
          if (Object.prototype.hasOwnProperty.call(headers, k)) hdrs[k] = headers[k];
        }
        if (!hdrs["User-Agent"]) hdrs["User-Agent"] = UA2;
        return fetch(res.url, { method: "HEAD", headers: hdrs, redirect: "follow" }).then(function(hr) {
          var len = hr && hr.headers && typeof hr.headers.get === "function" ? hr.headers.get("content-length") : null;
          var n = len ? parseInt(len, 10) : 0;
          if (n > 0) {
            var copy = Object.assign({}, res);
            copy.size = n >= 1073741824 ? (n / 1073741824).toFixed(2) + "GB" : n >= 1048576 ? (n / 1048576).toFixed(1) + "MB" : n + "B";
            return copy;
          }
          return out;
        }).catch(function() {
          return out;
        });
      }
      return Promise.resolve(out);
    }
    function resolveAny(url, depth, ctx) {
      if (!url || !/^https?:/i.test(url)) return Promise.resolve(null);
      var ref = ctx && ctx.referer ? ctx.referer : null;
      var entry = matchResolver(url);
      if (entry && entry.skip) return Promise.resolve(null);
      if (entry && entry.fn) {
        return entry.fn(url, ctx).then(function(res) {
          if (res && res.url) return validateStream(res, ref).then(enrichStream);
          return resolveGeneric(url, depth || 0, ctx).then(function(g) {
            return g && g.url ? validateStream(g, ref).then(enrichStream) : g;
          });
        }).catch(function() {
          return resolveGeneric(url, depth || 0, ctx).then(function(g) {
            return g && g.url ? validateStream(g, ref).then(enrichStream) : g;
          });
        });
      }
      return resolveGeneric(url, depth || 0, ctx).then(function(g) {
        return g && g.url ? validateStream(g, ref).then(enrichStream) : g;
      });
    }
    function postProcess(list) {
      (list || []).forEach(function(it2) {
        if (!it2) return;
        if (typeof it2.quality !== "string" || String(it2.quality).indexOf("[object") >= 0) {
          it2.quality = "Unknown";
        }
        if (typeof it2.title === "string") {
          it2.title = it2.title.replace(/^\[object Promise\]/, "Unknown");
        }
      });
      var base = dedupe(list);
      if (!base || !base.length || typeof fetch !== "function") return Promise.resolve(base);
      var jobs = [];
      for (var i = 0; i < base.length && jobs.length < 4; i++) {
        var it = base[i];
        if (/\.m3u8(?:[?#]|$)/i.test(String(it.url))) jobs.push(it);
      }
      var directJobs = [];
      for (var j = 0; j < base.length && directJobs.length < 2; j++) {
        var dj = base[j];
        if (!dj.size && /\.(mp4|mkv|webm)(?:[?#]|$)/i.test(String(dj.url))) directJobs.push(dj);
      }
      if (!jobs.length && !directJobs.length) return Promise.resolve(base);
      var work = [];
      jobs.forEach(function(it2) {
        work.push(it2);
      });
      directJobs.forEach(function(it2) {
        if (work.indexOf(it2) < 0) work.push(it2);
      });
      return Promise.all(work.map(function(it2) {
        return enrichStream(it2).then(function(enriched) {
          if (enriched && enriched !== it2) {
            var idx = base.indexOf(it2);
            if (idx >= 0) base[idx] = enriched;
          }
        }).catch(function() {
        });
      })).then(function() {
        return dedupe(base);
      });
    }
    function dedupe(list) {
      var seen = {};
      var out = [];
      (list || []).forEach(function(item) {
        if (!item || !item.url) return;
        var u = String(item.url);
        if (u.indexOf("[object") >= 0 || u === "undefined" || u === "null") return;
        var key = u.split("?")[0];
        if (seen[key]) return;
        seen[key] = 1;
        out.push(item);
      });
      function score(it) {
        var q = String(it.quality || "");
        var t = String(it.title || "");
        var s = 0;
        if (q && q !== "Unknown") s += 40;
        if (/1080p|4K/i.test(q + " " + t)) s += 20;
        else if (/720p/i.test(q + " " + t)) s += 15;
        else if (/480p/i.test(q + " " + t)) s += 8;
        if (/\.m3u8(?:[?#]|$)/i.test(it.url)) s += 10;
        if (/\.(mp4|mkv|webm)(?:[?#]|$)/i.test(it.url)) s += 5;
        return -s;
      }
      out.sort(function(a, b) {
        return score(a) - score(b);
      });
      return out;
    }
    function hostMap() {
      var map = {};
      for (var i = 0; i < RESOLVERS.length; i++) {
        var entry = RESOLVERS[i];
        if (!entry.fn) continue;
        for (var j = 0; j < entry.hosts.length; j++) map[entry.hosts[j]] = entry.fn;
      }
      return map;
    }
    function labelMap() {
      var map = {};
      for (var i = 0; i < RESOLVERS.length; i++) {
        var entry = RESOLVERS[i];
        for (var j = 0; j < entry.hosts.length; j++) map[entry.hosts[j]] = entry.name;
      }
      return map;
    }
    module2.exports = {
      resolve: resolveAny,
      hostMap,
      dedupe,
      labelMap,
      resolveAny,
      resolveVimeosFast: resolveVimeos,
      serverName,
      qualityOf,
      inferQuality,
      findMedia,
      extractEmbeds,
      firstIframe,
      unpackAll,
      hostOf,
      abs,
      validateStream,
      enrichStream,
      realQualityOf,
      postProcess,
      resolvers: RESOLVERS
    };
  }
});

// src/providers/doramasflix.js
var NX = require_pack();
var BASE = "https://doramasflix.io";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var MAX_CONCURRENCY = 6;
function log(msg) {
  console.log(`[DoramasFlix] ${msg}`);
}
function normalize(str) {
  return String(str || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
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
  return Math.round(common / Math.max(ta.length, tb.length, 1) * 60);
}
function httpGet(url, headers) {
  return __async(this, null, function* () {
    const r = yield fetch(url, {
      headers: Object.assign({ "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }, headers || {}),
      redirect: "follow"
    });
    return r.ok ? r.text() : "";
  });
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
  return String(text || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(parseInt(n, 10)));
}
function stripTags(html) {
  return decodeEntities(String(html || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}
function getTmdbInfo(tmdbId, mediaType) {
  return __async(this, null, function* () {
    const langs = ["es-MX", "es-ES", "en-US"];
    const results = yield Promise.all(
      langs.map(
        (lang) => fetch(`https://api.themoviedb.org/3/${mediaType}/${tmdbId}?api_key=${TMDB_API_KEY}&language=${lang}&include_adult=true`, {
          headers: { "User-Agent": UA }
        }).then((r) => r.json()).catch(() => null)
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
      const alt = yield fetch(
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
    } catch (e) {
    }
    return {
      titles,
      year: (base.release_date || base.first_air_date || "").substring(0, 4)
    };
  });
}
function parseCandidates(html) {
  const out = [];
  const seen = {};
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
      titleM && titleM[1] || ariaM && ariaM[1] || altLabelM && altLabelM[1] || pTitleM && pTitleM[1] || altM && altM[1] || slug.replace(/-/g, " ")
    );
    const type = m[1] === "peliculas" ? "Pelicula" : /película|pelicula|movie/i.test(cardTitleM) ? "Pelicula" : "";
    seen[slug] = 1;
    out.push({ slug, title, type, section: m[1] });
  }
  return out;
}
function searchSite(query) {
  return __async(this, null, function* () {
    try {
      const html = yield httpGet(`${BASE}/buscar?q=${encodeURIComponent(query)}`);
      return html ? parseCandidates(html) : [];
    } catch (e) {
      return [];
    }
  });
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
  const slug = String(cand.slug || "");
  if (slug.indexOf("from-the-world") >= 0 && q.indexOf("world") < 0) score -= 25;
  if (slug.indexOf("from-the-world") < 0 && q.indexOf("world") >= 0) score -= 8;
  return score;
}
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
    const cM = win.match(/"country_en"\s*:\s*\{\s*"value"\s*:\s*"([^"]+)"/i) || win.match(/"country"\s*:\s*"([^"]+)"/i);
    if (cM) country = cM[1];
  }
  return { year, country };
}
function pickCandidates(info, mediaType) {
  return __async(this, null, function* () {
    const bySlug = {};
    for (const title of info.titles) {
      const results = yield searchSite(title);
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
    if (mediaType === "movie" && info.year) {
      const movies = Object.keys(bySlug).map((k) => bySlug[k]).filter((c) => c.item.section === "peliculas");
      if (movies.length > 1) {
        const top = Math.max.apply(null, movies.map((c) => c.score));
        const close = movies.filter((c) => top - c.score <= 35);
        for (const cand of close) {
          const html = yield httpGet(`${BASE}/peliculas/${cand.item.slug}`, { Referer: `${BASE}/buscar` });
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
  });
}
var GQL_URL = "https://user-api.fluxcedene.net/graphql";
var GQL_APP = "com.asiaapp.doramasgo";
function gqlPost(query, variables) {
  return __async(this, null, function* () {
    try {
      const r = yield fetch(GQL_URL, {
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
      return yield r.json();
    } catch (e) {
      return null;
    }
  });
}
var Q_MOVIE_LINKS = `query MovieLinksOnline($movie_id: ID!) { getMovieLinks(id: $movie_id, app: "${GQL_APP}") { links_online { server lang link _id is_recommended subtitles { language_code type label origin } } } }`;
var Q_EPISODE_LINKS = `query EpisodeLinksOnline($episode_id: ID!) { getEpisodeLinks(id: $episode_id, app: "${GQL_APP}") { links_online { server lang link _id is_recommended subtitles { language_code type label origin } } } }`;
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
var ORIGIN_BY_CODE = {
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
      server: catalogs && catalogs.servers[entry.server] || NX.serverName(target),
      lang: classifyJobLang(entry, catalogs)
    });
  }
  return preferSubtitled(out);
}
function fetchMovieJobs(html, slug, pageUrl) {
  return __async(this, null, function* () {
    const internalId = parseInternalId(html, slug);
    if (!internalId) return null;
    const data = yield gqlPost(Q_MOVIE_LINKS, { movie_id: internalId });
    const links = data && data.data && data.data.getMovieLinks && data.data.getMovieLinks.links_online;
    if (!links || !links.length) return null;
    const catalogs = parseCatalogs(html);
    return linksOnlineToJobs(links, catalogs);
  });
}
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
    const payloadSeg = parts[1] + "=".repeat((4 - parts[1].length % 4) % 4);
    const payload = JSON.parse(b64decode(payloadSeg));
    if (payload && payload.link) {
      return b64decode(payload.link).trim();
    }
  } catch (e) {
  }
  return "";
}
function episodeUrl(slug, season, episode) {
  const s = parseInt(season, 10) || 1;
  const e = parseInt(episode, 10) || 1;
  return `${BASE}/capitulos/${slug}-${s}x${e}`;
}
function mapLimit(items, limit, fn) {
  return __async(this, null, function* () {
    const results = new Array(items.length);
    let index = 0;
    const workers = new Array(Math.min(limit, items.length)).fill(0).map(() => __async(null, null, function* () {
      while (index < items.length) {
        const current = index++;
        try {
          results[current] = yield fn(items[current], current);
        } catch (err) {
          results[current] = null;
        }
      }
    }));
    yield Promise.all(workers);
    return results;
  });
}
function getStreams(tmdbId, mediaType, season, episode) {
  return __async(this, null, function* () {
    if (!tmdbId || !mediaType) return [];
    const start = Date.now();
    log(`Buscando TMDB ${tmdbId} (${mediaType})${mediaType === "tv" ? ` S${season}E${episode}` : ""}`);
    try {
      const info = yield getTmdbInfo(tmdbId, mediaType);
      if (!info || info.titles.length === 0) return [];
      const candidates = yield pickCandidates(info, mediaType);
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
          const html = yield httpGet(url, { Referer: `${BASE}/${section}/${cand.slug}` });
          if (!html) continue;
          let parsed = null;
          if (mediaType === "movie") {
            parsed = yield fetchMovieJobs(html, cand.slug, url);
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
      const resolved = yield mapLimit(jobs, MAX_CONCURRENCY, (job) => __async(null, null, function* () {
        const result = yield NX.resolve(job.url, 0, { referer: pageUrl });
        if (!result || !result.url || result.url === job.url) {
          log(`Sin URL para ${job.server} (${job.url.substring(0, 60)})`);
          return null;
        }
        const serverName = job.server || NX.serverName(job.url);
        const quality = result.quality && result.quality !== "Unknown" ? result.quality : NX.inferQuality(result.url) || "Unknown";
        return {
          name: "DoramasFlix",
          title: `${quality}${job.lang ? ` \xB7 ${job.lang}` : ""} \xB7 ${serverName}`,
          url: result.url,
          quality,
          headers: result.headers || { Referer: `${BASE}/` }
        };
      }));
      const streams = yield NX.postProcess(resolved.filter(Boolean));
      const elapsed = ((Date.now() - start) / 1e3).toFixed(2);
      log(`\u2713 ${streams.length} streams (${picked.slug}) en ${elapsed}s`);
      return streams;
    } catch (e) {
      log(`Error: ${e.message}`);
      return [];
    }
  });
}
module.exports = { getStreams };
