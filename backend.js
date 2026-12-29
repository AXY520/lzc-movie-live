"use strict";

// YourOwn Live v2 plugin backend for lzc-movie (QuickJS-WASM sandbox, zero Node dependencies).
// Supports:
//   - Plaza & search: Bilibili, Huya, Douyu (+ "All" aggregated view & "Favorites" live status)
//   - Direct playback & link/short-link resolution: Bilibili, Huya, Douyu, Douyin, Xiaohongshu
//   - Signed stream proxy (FLV passthrough + HLS m3u8 rewrite/segment proxy)
//   - Per-user favorites, platform cookies, and Bilibili QR code login via host.kv

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DOUYIN_WEB_BROWSER_VERSION = "136.0.0.0";
const DOUYIN_WEB_UA = DESKTOP_UA;
const XHS_APP_UA = "ios/7.830 (ios 17.0; ; iPhone 15 (A2846/A3089/A3090/A3092))";
const XHS_APP_REFERER = "https://app.xhs.cn/";

const PLATFORMS = {
  bilibili: { id: "bilibili", name: "B站", fullName: "B站直播", referer: "https://live.bilibili.com/", plaza: true, search: true },
  huya: { id: "huya", name: "虎牙", fullName: "虎牙直播", referer: "https://www.huya.com/", plaza: true, search: true },
  douyu: { id: "douyu", name: "斗鱼", fullName: "斗鱼直播", referer: "https://www.douyu.com/", plaza: true, search: true },
  douyin: { id: "douyin", name: "抖音", fullName: "抖音直播", referer: "https://live.douyin.com/", plaza: false, search: false },
  xiaohongshu: { id: "xiaohongshu", name: "小红书", fullName: "小红书直播", referer: "https://www.xiaohongshu.com/", plaza: false, search: false },
};
const ALL_PLATFORM_IDS = ["bilibili", "huya", "douyu", "douyin", "xiaohongshu"];
const PLAZA_PLATFORM_IDS = ["bilibili", "huya", "douyu"];

const KV_COOKIES = "cookies:v1";
const KV_FAVORITES = "favorites:v1";
const KV_USER_PREFS = "prefs:v1";
const KV_BILI_WBI = "cache:bili-wbi:v1";
const KV_BILI_SEARCH_COOKIE = "cache:bili-search-cookie:v1";
const KV_DOUYIN_TTWID = "cache:douyin-ttwid:v1";
const KV_CAT_BILI = "cache:cat-bili:v1";
const KV_CAT_HUYA = "cache:cat-huya:v1";
const KV_CAT_DOUYU = "cache:cat-douyu:v1";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// ==================== Binary / Crypto / KV Helpers ====================

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x4000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const end = Math.min(i + chunk, bytes.length);
    for (let j = i; j < end; j++) {
      bin += String.fromCharCode(bytes[j]);
    }
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function utf8ToBase64(str) {
  return bytesToBase64(textEncoder.encode(String(str == null ? "" : str)));
}

function base64ToUtf8(b64) {
  return textDecoder.decode(base64ToBytes(b64));
}

function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function md5Hex(input) {
  const b64 = host.crypto.hash("md5", utf8ToBase64(String(input == null ? "" : input)));
  return bytesToHex(base64ToBytes(b64));
}

function sha256Hex(input) {
  const b64 = host.crypto.hash("sha256", utf8ToBase64(String(input == null ? "" : input)));
  return bytesToHex(base64ToBytes(b64));
}

function kvGet(key, fallback) {
  try {
    const res = host.kv.get(key);
    return res && res.found ? res.value : fallback;
  } catch {
    return fallback;
  }
}

function kvSet(key, value, ttlSec) {
  const opts = ttlSec && ttlSec > 0 ? { ttlSec } : undefined;
  host.kv.set(key, value, opts);
}

function kvDelete(key) {
  try {
    host.kv.delete(key);
  } catch {
    // Ignore missing key
  }
}

function getSetting(key, fallback) {
  try {
    const val = host.settings.get(key);
    return val === undefined || val === null || val === "" ? fallback : val;
  } catch {
    return fallback;
  }
}

function toHttps(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (s.startsWith("//")) return "https:" + s;
  return s.replace(/^http:\/\//i, "https://");
}

function normalizeRoomCover(platform, cover) {
  const url = toHttps(cover);
  if (platform !== "bilibili") return url;
  // The CDN serves cover thumbnails under these two live image prefixes.
  return url.replace(
    /^(https:\/\/i[012]\.hdslb\.com\/bfs\/(?:live|live-key-frame)\/[^@?#\s]+\.(?:jpe?g|png))(?=[?#]|$)/i,
    "$1@640w_360h_1c.webp"
  );
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function stripHtml(value) {
  return decodeHtml(String(value || "").replace(/<[^>]*>/g, "")).trim();
}

function parseOnlineCount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const match = String(value || "").match(/([\d.]+)\s*(亿|万)?/);
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return 0;
  if (match[2] === "亿") return Math.round(amount * 100000000);
  if (match[2] === "万") return Math.round(amount * 10000);
  return Math.round(amount);
}

function canonicalRoomUrl(platform, roomId) {
  const id = String(roomId || "").trim();
  switch (platform) {
    case "bilibili":
      return `https://live.bilibili.com/${id}`;
    case "huya":
      return `https://www.huya.com/${id}`;
    case "douyu":
      return `https://www.douyu.com/${id}`;
    case "douyin":
      return `https://live.douyin.com/${id}`;
    case "xiaohongshu":
      return `https://www.xiaohongshu.com/livestream/${id}`;
    default:
      return "";
  }
}

function makeRoomCard(platform, roomId, title, anchor, cover, category, online, extra) {
  const rid = String(roomId || "").trim();
  const base = {
    id: `${platform}:${rid}`,
    platform,
    platformName: PLATFORMS[platform] ? PLATFORMS[platform].name : platform,
    roomId: rid,
    title: String(title || "").trim() || `直播间 ${rid}`,
    anchor: String(anchor || "").trim(),
    cover: normalizeRoomCover(platform, cover),
    category: String(category || "").trim(),
    online: parseOnlineCount(online),
    live: true,
    roomUrl: canonicalRoomUrl(platform, rid),
  };
  return extra ? Object.assign(base, extra) : base;
}

async function fetchJson(url, init) {
  const opts = Object.assign({ timeoutMs: 12000 }, init || {});
  const res = await host.fetch(url, opts);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return await res.json();
}

async function fetchText(url, init) {
  const opts = Object.assign({ timeoutMs: 12000 }, init || {});
  const res = await host.fetch(url, opts);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return await res.text();
}

// ==================== Cookie Store (Per-User KV) ====================

function loadAllCookies() {
  const raw = kvGet(KV_COOKIES, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function parseCookiePairs(rawCookie) {
  const map = new Map();
  for (const seg of String(rawCookie || "").split(";")) {
    const trimmed = seg.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (name && value) map.set(name, value);
  }
  return map;
}

function normalizeCookieString(rawCookie) {
  const map = parseCookiePairs(rawCookie);
  const parts = [];
  for (const [k, v] of map) {
    parts.push(`${k}=${v}`);
  }
  return parts.join("; ");
}

const SETTING_COOKIE_KEYS = {
  bilibili: "bilibiliCookie",
  douyu: "douyuCookie",
  huya: "huyaCookie",
};

function getSettingCookie(platform) {
  const key = SETTING_COOKIE_KEYS[platform];
  if (!key) return "";
  return normalizeCookieString(getSetting(key, ""));
}

function getPlatformCookie(platform) {
  const store = loadAllCookies();
  const entry = store[platform];
  if (entry) {
    const kvCookie = typeof entry === "string" ? entry : String(entry.cookie || "");
    if (kvCookie) return kvCookie;
  }
  return getSettingCookie(platform);
}

function setPlatformCookie(platform, rawCookie, accountHint, profile) {
  const store = loadAllCookies();
  const normalized = normalizeCookieString(rawCookie);
  if (!normalized) {
    delete store[platform];
  } else {
    store[platform] = {
      cookie: normalized,
      accountHint: accountHint || deriveCookieHint(platform, normalized),
      updatedAt: Date.now(),
      ...profile,
    };
  }
  kvSet(KV_COOKIES, store);
  return store[platform] || null;
}

function clearPlatformCookie(platform) {
  if (!platform) {
    kvDelete(KV_COOKIES);
    return;
  }
  const store = loadAllCookies();
  delete store[platform];
  kvSet(KV_COOKIES, store);
}

function deriveCookieHint(platform, rawCookie) {
  const map = parseCookiePairs(rawCookie);
  if (platform === "bilibili") {
    const uid = map.get("DedeUserID");
    return uid ? `UID ${uid}` : "";
  } else if (platform === "douyu") {
    const nick = map.get("acf_nickname") || map.get("acf_username");
    if (nick) {
      try {
        return decodeURIComponent(nick);
      } catch {
        return nick;
      }
    }
    const uid = map.get("acf_uid");
    if (uid) return `UID ${uid}`;
  } else if (platform === "huya") {
    const uid = map.get("yyuid") || map.get("udb_uid");
    if (uid) return `UID ${uid}`;
  }
  return map.size > 0 ? `已保存 ${map.size} 项` : "";
}

function getAuthStatusPayload() {
  const store = loadAllCookies();
  const platforms = ALL_PLATFORM_IDS.map((pid) => {
    const entry = store[pid];
    const kvCookie = typeof entry === "string" ? entry : String((entry && entry.cookie) || "");
    const settingCookie = getSettingCookie(pid);
    const cookie = kvCookie || settingCookie;
    const fromSettings = !kvCookie && Boolean(settingCookie);
    const loggedIn = Boolean(cookie);
    const hasStoredProfile = pid === "bilibili" && kvCookie && typeof entry === "object";
    const fallbackHint = fromSettings && pid !== "bilibili" ? "已在插件设置中配置" : "";
    const hint =
      (!fromSettings && entry && typeof entry === "object" && entry.accountHint) ||
      (loggedIn ? deriveCookieHint(pid, cookie) || fallbackHint : "");
    return {
      platform: pid,
      name: PLATFORMS[pid].name,
      fullName: PLATFORMS[pid].fullName,
      loggedIn,
      fromSettings,
      accountHint: hint,
      updatedAt: (entry && typeof entry === "object" && entry.updatedAt) || 0,
      ...(hasStoredProfile && entry.uname ? { uname: entry.uname } : {}),
      ...(hasStoredProfile && entry.face ? { face: entry.face } : {}),
    };
  });
  return {
    platforms,
    loggedInCount: platforms.filter((p) => p.loggedIn).length,
  };
}

// ==================== Favorites Store (Per-User KV) ====================

function loadFavorites() {
  const list = kvGet(KV_FAVORITES, []);
  return Array.isArray(list) ? list : [];
}

function saveFavorites(list) {
  kvSet(KV_FAVORITES, list.slice(0, 200));
}

function isRoomFavorited(platform, roomId) {
  const id = `${platform}:${roomId}`;
  return loadFavorites().some((item) => item.id === id);
}

// ==================== Live Input & Short-Link Parser ====================

function isValidXhsRoomId(roomId) {
  return /^\d{12,21}$/.test(String(roomId || "").trim());
}

function extractFirstUrl(text) {
  const s = String(text || "");
  const m = s.match(/https?:\/\/[^\s"'<>]+/i);
  if (m) return m[0].replace(/[),.;!?，。；！？、\]）】》]+$/, "");
  const bare = s.match(
    /(?:^|[\s(（【\[])((?:(?:live|www|m)\.)?(?:bilibili\.com|b23\.tv|huya\.com|douyu\.com|douyin\.com|iesdouyin\.com|xiaohongshu\.com|xhslink\.com)\/[^\s"'<>]+)/i
  );
  if (bare && bare[1]) {
    return "https://" + bare[1].replace(/[),.;!?，。；！？、\]）】》]+$/, "");
  }
  return "";
}

function isDirectLinkOrPrefixedQuery(keyword) {
  const s = String(keyword || "").trim();
  if (!s) return false;
  if (extractFirstUrl(s)) return true;
  if (detectPlatformPrefix(s)) return true;
  return false;
}

async function resolveDirectSearchRoom(keyword, platformHint, favIds) {
  const parsed = await resolveLiveInput(
    keyword,
    PLATFORMS[platformHint] ? platformHint : undefined
  );
  if (!parsed.ok) {
    return {
      handled: true,
      items: [],
      hasMore: false,
      notice: parsed.reason || "未能识别该直播间链接",
    };
  }
  const resolved = await resolveStream({
    platform: parsed.platform,
    roomId: parsed.roomId,
    roomUrl: parsed.roomUrl || canonicalRoomUrl(parsed.platform, parsed.roomId),
    autoHighestQuality: false,
    protocol: String(getSetting("streamProtocol", "flv")),
  });
  const finalRoomId = resolved.roomId || parsed.roomId;
  const platName = PLATFORMS[parsed.platform] ? PLATFORMS[parsed.platform].name : parsed.platform;
  const card = makeRoomCard(
    parsed.platform,
    finalRoomId,
    resolved.title || `${platName}直播间 ${finalRoomId}`,
    resolved.anchor || "",
    resolved.cover || "",
    resolved.category || "",
    0,
    {
      live: Boolean(resolved.ok),
      roomUrl: parsed.roomUrl || canonicalRoomUrl(parsed.platform, finalRoomId),
      favorited: favIds.has(`${parsed.platform}:${finalRoomId}`),
      directMatch: true,
    }
  );
  const notice = resolved.ok
    ? `已识别 ${platName} 直播间（${finalRoomId}），点击卡片即可播放`
    : `已识别 ${platName} 直播间（${finalRoomId}）：${resolved.error || "当前未开播"}`;
  return {
    handled: true,
    items: [card],
    hasMore: false,
    notice,
  };
}

async function lookupNumericRoomIdMatches(roomId, platform, favIds) {
  const rid = String(roomId || "").trim();
  if (!/^\d{2,15}$/.test(rid)) return [];
  const targets =
    platform === "all"
      ? PLAZA_PLATFORM_IDS
      : PLAZA_PLATFORM_IDS.includes(platform)
        ? [platform]
        : [];
  if (!targets.length) return [];

  const reqs = targets.map((pid) => {
    if (pid === "bilibili") {
      return {
        url: `https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${encodeURIComponent(rid)}`,
        headers: { "User-Agent": DESKTOP_UA, Referer: "https://live.bilibili.com/" },
        timeoutMs: 5000,
      };
    }
    if (pid === "huya") {
      return {
        url: `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(rid)}`,
        headers: { "User-Agent": MOBILE_UA, Referer: "https://m.huya.com/" },
        timeoutMs: 5000,
      };
    }
    return {
      url: `https://www.douyu.com/betard/${encodeURIComponent(rid)}`,
      headers: { "User-Agent": DESKTOP_UA, Referer: `https://www.douyu.com/${rid}` },
      timeoutMs: 5000,
    };
  });

  const resList = await host.fetch(reqs);
  const matches = [];
  for (let i = 0; i < targets.length; i++) {
    const pid = targets[i];
    const res = resList[i];
    if (!res || !res.ok) continue;
    try {
      const json = await res.json();
      if (pid === "bilibili" && json && json.code === 0 && json.data && json.data.room_id) {
        const d = json.data;
        const isLive = Number(d.live_status) === 1;
        if (isLive || platform === "bilibili") {
          const finalId = String(d.room_id);
          matches.push(
            makeRoomCard("bilibili", finalId, d.title, "", d.user_cover || d.keyframe, d.area_name, d.online, {
              live: isLive,
              favorited: favIds.has(`bilibili:${finalId}`),
              directMatch: true,
            })
          );
        }
      } else if (pid === "huya" && json && json.data && json.data.profileInfo) {
        const d = json.data;
        const isLive = String(d.liveStatus || "").toUpperCase() === "ON";
        const finalId = String(d.profileInfo.profileRoom || rid);
        if (isLive || platform === "huya") {
          matches.push(
            makeRoomCard(
              "huya",
              finalId,
              (d.liveData && d.liveData.introduction) || "",
              d.profileInfo.nick || "",
              (d.liveData && d.liveData.screenshot) || d.profileInfo.avatar180 || "",
              (d.liveData && d.liveData.gameFullName) || "",
              (d.liveData && d.liveData.totalCount) || 0,
              {
                live: isLive,
                favorited: favIds.has(`huya:${finalId}`),
                directMatch: true,
              }
            )
          );
        }
      } else if (pid === "douyu" && json && json.room && json.room.room_id) {
        const r = json.room;
        const isLive = Number(r.show_status) === 1 && Number(r.videoLoop) !== 1;
        const finalId = String(r.room_id);
        if (isLive || platform === "douyu") {
          matches.push(
            makeRoomCard(
              "douyu",
              finalId,
              r.room_name || "",
              r.nickname || "",
              r.room_pic || "",
              r.second_lvl_name || r.cate_name || "",
              (r.room_biz_all && r.room_biz_all.hot) || 0,
              {
                live: isLive,
                favorited: favIds.has(`douyu:${finalId}`),
                directMatch: true,
              }
            )
          );
        }
      }
    } catch {
      // Skip invalid room check
    }
  }
  matches.sort((a, b) => Number(b.live) - Number(a.live) || (b.online || 0) - (a.online || 0));
  return matches;
}

function detectPlatformPrefix(raw) {
  const s = String(raw || "").trim();
  const patterns = [
    { re: /^(?:b站|bilibili|bili|哔哩哔哩)\s*[:：\s]\s*(.+)$/i, platform: "bilibili" },
    { re: /^(?:虎牙|huya)\s*[:：\s]\s*(.+)$/i, platform: "huya" },
    { re: /^(?:斗鱼|douyu)\s*[:：\s]\s*(.+)$/i, platform: "douyu" },
    { re: /^(?:抖音|douyin)\s*[:：\s]\s*(.+)$/i, platform: "douyin" },
    { re: /^(?:小红书|xiaohongshu|xhs)\s*[:：\s]\s*(.+)$/i, platform: "xiaohongshu" },
  ];
  for (const { re, platform } of patterns) {
    const m = s.match(re);
    if (m && m[1]) {
      return { platform, rest: m[1].trim() };
    }
  }
  return null;
}

function parseLiveInputSync(rawInput, fallbackPlatform) {
  const text = String(rawInput || "").trim();
  if (!text) return { ok: false, reason: "请输入直播间链接或房间号" };

  const prefixed = detectPlatformPrefix(text);
  if (prefixed) {
    return parseLiveInputSync(prefixed.rest, prefixed.platform);
  }

  const embeddedUrl = extractFirstUrl(text);
  if (embeddedUrl) {
    let parsed;
    try {
      parsed = new URL(embeddedUrl);
    } catch {
      return { ok: false, reason: "链接格式无效" };
    }
    const hostLower = parsed.hostname.toLowerCase();
    const path = parsed.pathname;

    // Short links requiring redirect resolution
    if (
      hostLower === "b23.tv" ||
      hostLower.endsWith(".b23.tv") ||
      hostLower === "v.douyin.com" ||
      hostLower === "xhslink.com" ||
      hostLower.endsWith(".xhslink.com") ||
      (hostLower.endsWith("douyu.com") && /\/topic\/|\/s\//i.test(path))
    ) {
      const hint =
        hostLower.includes("b23")
          ? "bilibili"
          : hostLower.includes("douyin")
            ? "douyin"
            : hostLower.includes("xhs")
              ? "xiaohongshu"
              : "douyu";
      return { ok: false, needsShortResolve: true, shortUrl: embeddedUrl, platformHint: hint };
    }

    // Bilibili
    if (hostLower.endsWith("live.bilibili.com")) {
      const m = path.match(/\/(?:h5\/|blanc\/)?(\d+)/i);
      if (m) {
        return { ok: true, platform: "bilibili", roomId: m[1], roomUrl: canonicalRoomUrl("bilibili", m[1]) };
      }
    }

    // Huya
    if (hostLower.endsWith("huya.com")) {
      const qRid = parsed.searchParams.get("roomid") || parsed.searchParams.get("rid");
      const m = path.match(/^\/(?:m\/)?([A-Za-z0-9_-]{1,32})\/?$/);
      const rid = qRid || (m && !["g", "l", "search", "cache.php"].includes(m[1].toLowerCase()) ? m[1] : "");
      if (rid) {
        return { ok: true, platform: "huya", roomId: rid, roomUrl: canonicalRoomUrl("huya", rid) };
      }
    }

    // Douyu
    if (hostLower.endsWith("douyu.com")) {
      const qRid = parsed.searchParams.get("rid") || parsed.searchParams.get("roomId");
      const m = path.match(/^\/(?:beta\/)?(\d+)(?:\/|$)/);
      const rid = qRid || (m ? m[1] : "");
      if (rid) {
        return { ok: true, platform: "douyu", roomId: rid, roomUrl: canonicalRoomUrl("douyu", rid) };
      }
      return { ok: false, needsShortResolve: true, shortUrl: embeddedUrl, platformHint: "douyu" };
    }

    // Douyin
    if (hostLower.endsWith("douyin.com") || hostLower.endsWith("iesdouyin.com") || hostLower.endsWith("amemv.com")) {
      const qWebRid = parsed.searchParams.get("web_rid");
      const m = path.match(/^\/(\d{4,20})(?:\/|$)/);
      if (qWebRid && /^\d+$/.test(qWebRid)) {
        return { ok: true, platform: "douyin", roomId: qWebRid, roomUrl: canonicalRoomUrl("douyin", qWebRid) };
      }
      if (hostLower.startsWith("live.") && m) {
        return { ok: true, platform: "douyin", roomId: m[1], roomUrl: canonicalRoomUrl("douyin", m[1]) };
      }
      return { ok: false, needsShortResolve: true, shortUrl: embeddedUrl, platformHint: "douyin" };
    }

    // Xiaohongshu
    if (hostLower.endsWith("xiaohongshu.com")) {
      const m = path.match(/\/livestream\/(?:[^/]+\/)?(\d{12,21})/i);
      const qRid = parsed.searchParams.get("room_id") || parsed.searchParams.get("roomId");
      const rid = (m && m[1]) || (qRid && isValidXhsRoomId(qRid) ? qRid : "");
      if (rid) {
        return { ok: true, platform: "xiaohongshu", roomId: rid, roomUrl: embeddedUrl };
      }
    }

    return { ok: false, reason: "暂不支持该链接，请粘贴 B站 / 虎牙 / 斗鱼 / 抖音 / 小红书直播间链接" };
  }

  // Raw room ID with selected platform
  if (/^[A-Za-z0-9_-]{1,32}$/.test(text)) {
    const plat = PLATFORMS[fallbackPlatform] ? fallbackPlatform : "bilibili";
    if (plat === "xiaohongshu" && !isValidXhsRoomId(text)) {
      return { ok: false, reason: "小红书请粘贴包含 xsec_token 的直播间完整链接或 12~21 位房间号" };
    }
    return { ok: true, platform: plat, roomId: text, roomUrl: canonicalRoomUrl(plat, text) };
  }

  return { ok: false, reason: "无法识别该输入，请粘贴直播间链接或选择平台后输入房间号" };
}

async function resolveLiveInput(rawInput, fallbackPlatform) {
  const initial = parseLiveInputSync(rawInput, fallbackPlatform);
  if (initial.ok) return initial;
  if (!initial.needsShortResolve || !initial.shortUrl) return initial;

  let current = initial.shortUrl;
  const visited = [current];
  const seen = new Set(visited);
  let lastRes = null;
  let appSchemeUrl = null;

  for (let hop = 0; hop < 8; hop++) {
    let res;
    try {
      res = await host.fetch(current, {
        redirect: "manual",
        timeoutMs: 8000,
        headers: {
          "User-Agent": MOBILE_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });
    } catch {
      break;
    }
    lastRes = res;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) break;
      let nextParsed;
      try {
        nextParsed = new URL(loc, current);
      } catch {
        break;
      }
      if (nextParsed.protocol !== "http:" && nextParsed.protocol !== "https:") {
        appSchemeUrl = nextParsed;
        break;
      }
      const nextStr = nextParsed.toString();
      if (seen.has(nextStr)) break;
      seen.add(nextStr);
      visited.push(nextStr);
      current = nextStr;
      continue;
    }
    break;
  }

  // Deep link from xhsdiscover:// or snssdk1128://
  if (appSchemeUrl) {
    const rid = (appSchemeUrl.searchParams.get("room_id") || appSchemeUrl.searchParams.get("roomId") || "").trim();
    if (appSchemeUrl.protocol === "xhsdiscover:" && isValidXhsRoomId(rid)) {
      return { ok: true, platform: "xiaohongshu", roomId: rid, roomUrl: canonicalRoomUrl("xiaohongshu", rid) };
    }
  }

  // Check visited URLs from newest to oldest
  for (let i = visited.length - 1; i >= 0; i--) {
    const cand = parseLiveInputSync(visited[i], initial.platformHint);
    if (cand.ok) return cand;
  }

  const html = lastRes ? await lastRes.text().catch(() => "") : "";

  // Douyin reflow fallback
  if (initial.platformHint === "douyin" || visited.some((u) => /douyin|iesdouyin|amemv/i.test(u))) {
    let roomId = "";
    let webRid = "";
    for (const u of visited) {
      if (!webRid) {
        const m = u.match(/[?&]web_rid=(\d+)/) || u.match(/live\.douyin\.com\/(\d+)/);
        if (m) webRid = m[1];
      }
      if (!roomId) {
        const m = u.match(/\/reflow\/(\d+)/) || u.match(/\/share\/live\/(\d+)/) || u.match(/[?&]room_id=(\d+)/);
        if (m) roomId = m[1];
      }
    }
    if (!webRid && roomId) {
      try {
        const info = await fetchJson(
          `https://webcast.amemv.com/webcast/room/reflow/info/?type_id=0&live_id=1&room_id=${encodeURIComponent(roomId)}&app_id=1128`,
          { headers: { "User-Agent": MOBILE_UA }, timeoutMs: 8000 }
        );
        webRid = (info && info.data && info.data.room && info.data.room.owner && info.data.room.owner.web_rid) || "";
      } catch {
        // Ignore
      }
    }
    if (!webRid && html) {
      const m = html.match(/"web_rid"\s*:\s*"(\d+)"/) || html.match(/web_rid=(\d+)/);
      if (m) webRid = m[1];
    }
    if (webRid) {
      return { ok: true, platform: "douyin", roomId: webRid, roomUrl: canonicalRoomUrl("douyin", webRid) };
    }
    return { ok: false, reason: "未能从该抖音分享链接解析出房间号，请粘贴 live.douyin.com/房间号" };
  }

  // Douyu HTML fallback
  if (initial.platformHint === "douyu" || visited.some((u) => /douyu\.com/i.test(u))) {
    const ridMatch =
      html.match(/"rid"\s*:\s*(\d+)/) ||
      html.match(/room_id["']?\s*[:=]\s*["']?(\d+)/) ||
      html.match(/\$ROOM\.room_id\s*=\s*(\d+)/);
    if (ridMatch) {
      return { ok: true, platform: "douyu", roomId: ridMatch[1], roomUrl: canonicalRoomUrl("douyu", ridMatch[1]) };
    }
  }

  return { ok: false, reason: "短链未能解析出有效直播间，请直接粘贴直播间网页链接或房间号" };
}

// ==================== 1. Bilibili Extractor ====================

const BILI_WBI_MIXIN = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54,
  21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

function biliHeaders(referer, cookie) {
  const headers = {
    "User-Agent": DESKTOP_UA,
    Referer: referer || "https://live.bilibili.com/",
    Origin: "https://live.bilibili.com",
    Accept: "application/json, text/plain, */*",
  };
  if (cookie) headers.Cookie = cookie;
  return headers;
}

async function getBilibiliWbiKeys(cookie) {
  const cached = kvGet(KV_BILI_WBI, null);
  if (cached && cached.imgKey && cached.subKey && Date.now() < (cached.expiresAt || 0)) {
    return cached;
  }
  try {
    const json = await fetchJson("https://api.bilibili.com/x/web-interface/nav", {
      headers: biliHeaders("https://www.bilibili.com/", cookie),
      timeoutMs: 5000,
    });
    const imgUrl = (json && json.data && json.data.wbi_img && json.data.wbi_img.img_url) || "";
    const subUrl = (json && json.data && json.data.wbi_img && json.data.wbi_img.sub_url) || "";
    const imgKey = imgUrl.split("/").pop().split(".")[0] || "";
    const subKey = subUrl.split("/").pop().split(".")[0] || "";
    if (imgKey && subKey) {
      const value = { imgKey, subKey, expiresAt: Date.now() + 25 * 60 * 1000 };
      kvSet(KV_BILI_WBI, value, 1800);
      return value;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function buildBilibiliWbiQuery(params, wbi) {
  if (!wbi) {
    return Object.keys(params)
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
      .join("&");
  }
  const raw = wbi.imgKey + wbi.subKey;
  const mixinKey = BILI_WBI_MIXIN.map((i) => raw[i] || "").join("").slice(0, 32);
  const all = Object.assign({}, params, { wts: Math.floor(Date.now() / 1000) });
  const query = Object.keys(all)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(all[k]).replace(/[!'()*]/g, ""))}`)
    .join("&");
  return `${query}&w_rid=${md5Hex(query + mixinKey)}`;
}

function scoreBilibiliHost(hostStr) {
  const h = String(hostStr || "").toLowerCase();
  if (h.includes("mcdn") || h.includes("p2p") || h.includes("szbdyd")) return 10;
  if (h.includes("gotcha04") || h.includes("gotcha05") || h.includes("gotcha07")) return 95;
  if (h.includes("gotcha")) return 85;
  if (h.includes("bilivideo")) return 75;
  return 50;
}

function labelBilibiliLine(urlStr, idx) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    if (h.includes("mcdn") || h.includes("p2p")) return `备用节点 ${idx + 1}`;
    const m = h.match(/gotcha(\d+)/);
    if (m) return `官方线路 G${m[1]}`;
    const c = h.match(/cn-([a-z]+)/);
    if (c) return `主线路 ${idx + 1} (${c[1].toUpperCase()})`;
  } catch {
    // Ignore
  }
  return `线路 ${idx + 1}`;
}

async function extractBilibili(req) {
  const cookie = getPlatformCookie("bilibili");
  const roomKey = String(req.roomId || "").trim();
  const initJson = await fetchJson(
    `https://api.live.bilibili.com/room/v1/Room/room_init?id=${encodeURIComponent(roomKey)}`,
    { headers: biliHeaders("https://live.bilibili.com/", cookie), timeoutMs: 8000 }
  );
  if (!initJson || initJson.code !== 0 || !initJson.data) {
    return { ok: false, status: "error", error: (initJson && initJson.message) || "B站直播间不存在或已失效" };
  }

  const realRoomId = String(initJson.data.room_id || roomKey);
  const referer = `https://live.bilibili.com/${realRoomId}`;
  const liveStatusNum = Number(initJson.data.live_status);

  let title = req.title || `B站直播间 ${realRoomId}`;
  let anchor = req.anchor || "";
  let cover = normalizeRoomCover("bilibili", req.cover);
  let category = req.category || "";
  let uid = Number(initJson.data.uid || 0);

  try {
    const infoJson = await fetchJson(
      `https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${encodeURIComponent(realRoomId)}`,
      { headers: biliHeaders(referer, cookie), timeoutMs: 6000 }
    );
    const d = infoJson && infoJson.data;
    if (d) {
      if (d.title) title = d.title;
      if (d.user_cover || d.keyframe) cover = normalizeRoomCover("bilibili", d.user_cover || d.keyframe);
      if (d.area_name || d.parent_area_name) category = d.area_name || d.parent_area_name;
      if (d.uid) uid = Number(d.uid);
    }
  } catch {
    // Optional metadata
  }

  if (!anchor && uid > 0) {
    try {
      const mJson = await fetchJson(
        `https://api.live.bilibili.com/live_user/v1/Master/info?uid=${uid}`,
        { headers: biliHeaders(referer, cookie), timeoutMs: 4000 }
      );
      anchor = (mJson && mJson.data && mJson.data.info && mJson.data.info.uname) || "";
    } catch {
      // Optional
    }
  }

  if (liveStatusNum !== 1) {
    const isReplay = liveStatusNum === 2;
    return {
      ok: false,
      platform: "bilibili",
      roomId: realRoomId,
      status: isReplay ? "replay" : "offline",
      title,
      anchor,
      cover,
      category,
      error: isReplay ? "主播当前正在轮播" : "主播暂未开播",
    };
  }

  const hasAuth = Boolean(parseCookiePairs(cookie).get("SESSDATA"));
  const wbi = await getBilibiliWbiKeys(cookie);
  const desiredQn = req.qualityId
    ? Number(req.qualityId)
    : req.autoHighestQuality === false
      ? 250
      : hasAuth
        ? 10000
        : 400;

  const queryParams = {
    room_id: realRoomId,
    protocol: "0,1",
    format: "0,1,2",
    codec: "0",
    qn: Number.isFinite(desiredQn) && desiredQn > 0 ? desiredQn : 10000,
    ptype: 8,
    platform: "web",
    dolby: 5,
    panorama: 1,
  };
  const playUrl = `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${buildBilibiliWbiQuery(queryParams, wbi)}`;
  const playJson = await fetchJson(playUrl, { headers: biliHeaders(referer, cookie), timeoutMs: 9000 });
  if (!playJson || playJson.code !== 0) {
    return { ok: false, status: "error", title, anchor, cover, category, error: (playJson && playJson.message) || "获取B站直播流失败" };
  }

  const playurl = playJson.data && playJson.data.playurl_info && playJson.data.playurl_info.playurl;
  const gQnDesc = (playurl && Array.isArray(playurl.g_qn_desc) && playurl.g_qn_desc) || [];
  const qnLabelMap = new Map();
  for (const item of gQnDesc) {
    if (item && item.qn != null) qnLabelMap.set(Number(item.qn), String(item.desc || item.qn));
  }

  const flvCandidates = [];
  const hlsTsCandidates = [];
  const hlsFmp4Candidates = [];
  let acceptQn = [];
  let currentQn = 0;

  for (const stream of (playurl && playurl.stream) || []) {
    for (const fmt of stream.format || []) {
      for (const codec of fmt.codec || []) {
        if (!codec || !codec.base_url || !Array.isArray(codec.url_info)) continue;
        if (!acceptQn.length && Array.isArray(codec.accept_qn) && codec.accept_qn.length) {
          acceptQn = codec.accept_qn.map(Number);
        }
        if (!currentQn && codec.current_qn) {
          currentQn = Number(codec.current_qn);
        }
        for (const ui of codec.url_info) {
          if (!ui || !ui.host) continue;
          const fullUrl = toHttps(`${ui.host}${codec.base_url}${ui.extra || ""}`);
          const entry = { url: fullUrl, host: ui.host, score: scoreBilibiliHost(ui.host) };
          if (stream.protocol_name === "http_stream" && fmt.format_name === "flv") {
            flvCandidates.push(entry);
          } else if (stream.protocol_name === "http_hls" && fmt.format_name === "ts") {
            hlsTsCandidates.push(entry);
          } else if (stream.protocol_name === "http_hls" && fmt.format_name === "fmp4") {
            hlsFmp4Candidates.push(entry);
          }
        }
      }
    }
  }

  flvCandidates.sort((a, b) => b.score - a.score);
  const hlsCandidates = hlsTsCandidates.length ? hlsTsCandidates : hlsFmp4Candidates;
  hlsCandidates.sort((a, b) => b.score - a.score);

  if (!flvCandidates.length && !hlsCandidates.length) {
    return { ok: false, status: "error", title, anchor, cover, category, error: "未解析到B站可用直播流" };
  }

  // Build line list based on primary protocol candidates
  const preferHls = req.protocol === "hls" && hlsCandidates.length > 0;
  const primaryList = preferHls ? hlsCandidates : flvCandidates.length ? flvCandidates : hlsCandidates;
  const lineIdx = Math.max(0, Math.min(primaryList.length - 1, Number(req.lineId) || 0));

  const flvUrl = flvCandidates.length
    ? (flvCandidates[Math.min(lineIdx, flvCandidates.length - 1)] || flvCandidates[0]).url
    : "";
  const hlsUrl = hlsCandidates.length
    ? (hlsCandidates[Math.min(lineIdx, hlsCandidates.length - 1)] || hlsCandidates[0]).url
    : "";

  const sortedQn = Array.from(new Set(acceptQn.length ? acceptQn : [currentQn].filter(Boolean))).sort((a, b) => b - a);
  const qualities = sortedQn.map((qn) => ({
    id: String(qn),
    label: qnLabelMap.get(qn) || `画质 ${qn}`,
    active: qn === currentQn,
    locked: !hasAuth && qn > 400,
  }));

  const lines = primaryList.slice(0, 6).map((c, idx) => ({
    id: String(idx),
    label: labelBilibiliLine(c.url, idx),
    active: idx === lineIdx,
  }));

  const streamHeaders = {
    "User-Agent": DESKTOP_UA,
    Referer: referer,
    Origin: "https://live.bilibili.com",
  };
  if (cookie) streamHeaders.Cookie = cookie;

  return {
    ok: true,
    platform: "bilibili",
    roomId: realRoomId,
    status: "live",
    title,
    anchor,
    cover,
    category,
    flvUrl,
    hlsUrl,
    referer,
    headers: streamHeaders,
    qualities,
    lines,
  };
}

// ==================== 2. Huya Extractor ====================

const HUYA_CDN_LABELS = {
  AL: "阿里线路",
  AL13: "阿里线路 13",
  TX: "腾讯线路",
  TX15: "腾讯线路 15",
  HW: "华为线路",
  WS: "网宿线路",
  BD: "百度线路",
  HS: "火山线路",
  JS: "金山线路",
};

function buildHuyaAntiCode(streamName, rawAntiCode, bitrate, codec) {
  const params = new URLSearchParams(String(rawAntiCode || "").replace(/&amp;/g, "&"));
  const fmEncoded = params.get("fm");
  const ctype = params.get("ctype") || "huya_live";
  const t = params.get("t") || "100";
  const fs = params.get("fs") || "";
  if (!fmEncoded) return String(rawAntiCode || "");

  const uid = 1460000000000 + Math.floor(Math.random() * 9999999);
  const seqid = String(uid + Date.now());
  const wsTime = Math.floor(Date.now() / 1000 + 21600).toString(16);
  const ss = md5Hex(`${seqid}|${ctype}|${t}`);

  let fmDecoded;
  try {
    fmDecoded = decodeURIComponent(fmEncoded);
  } catch {
    fmDecoded = fmEncoded;
  }
  const fm = base64ToUtf8(fmDecoded);
  const wsSecret = md5Hex(
    fm.replace("$0", String(uid)).replace("$1", streamName).replace("$2", ss).replace("$3", wsTime)
  );

  const out = new URLSearchParams({
    wsSecret,
    wsTime,
    seqid,
    ctype,
    ver: "1",
    fs,
    t,
    u: String(uid),
  });
  if (bitrate && bitrate !== "0") {
    out.set("ratio", String(bitrate));
  }
  if (codec) {
    out.set("codec", String(codec));
  }
  return out.toString();
}

async function resolveHuyaNumericRid(roomId) {
  const clean = String(roomId || "").trim();
  if (/^\d+$/.test(clean)) return clean;
  try {
    const html = await fetchText(`https://www.huya.com/${encodeURIComponent(clean)}`, {
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.huya.com/" },
      timeoutMs: 7000,
    });
    const m =
      html.match(/"lProfileRoom"\s*:\s*(\d+)/) ||
      html.match(/"profileRoom"\s*:\s*(\d+)/) ||
      html.match(/"lp"\s*:\s*(\d+)/);
    if (m && m[1]) return m[1];
  } catch {
    // Fallback to raw slug
  }
  return clean;
}

async function extractHuya(req) {
  const cookie = getPlatformCookie("huya");
  const numericRid = await resolveHuyaNumericRid(req.roomId);
  const referer = "https://www.huya.com/";
  const json = await fetchJson(
    `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(numericRid)}`,
    {
      headers: Object.assign(
        { "User-Agent": MOBILE_UA, Referer: "https://m.huya.com/" },
        cookie ? { Cookie: cookie } : {}
      ),
      timeoutMs: 9000,
    }
  );

  const data = json && json.data;
  const liveData = (data && data.liveData) || {};
  const profileInfo = (data && data.profileInfo) || {};
  const title = liveData.introduction || req.title || profileInfo.nick || `虎牙直播间 ${numericRid}`;
  const anchor = profileInfo.nick || liveData.nick || req.anchor || "";
  const cover = toHttps(liveData.screenshot || req.cover || "");
  const category = String(liveData.gameFullName || req.category || "").trim();

  const liveStatus = String((data && data.liveStatus) || "").toUpperCase();
  const realLiveStatus = String((data && data.realLiveStatus) || "").toUpperCase();
  if (!data || (liveStatus !== "ON" && realLiveStatus !== "ON")) {
    const isReplay = liveStatus === "REPLAY";
    return {
      ok: false,
      platform: "huya",
      roomId: numericRid,
      status: isReplay ? "replay" : "offline",
      title,
      anchor,
      cover,
      category,
      error: isReplay ? "主播当前正在轮播" : "主播暂未开播",
    };
  }

  const baseList = (data.stream && Array.isArray(data.stream.baseSteamInfoList) && data.stream.baseSteamInfoList) || [];
  const cdnList = baseList.filter(
    (c) =>
      (c.sFlvUrl && c.sFlvUrlSuffix && c.sFlvAntiCode) ||
      (c.sHlsUrl && c.sHlsUrlSuffix && c.sHlsAntiCode)
  );
  if (!cdnList.length) {
    return { ok: false, status: "error", title, anchor, cover, category, error: "未获取到虎牙直播流地址" };
  }

  // Prefer AL / TX / HW CDNs
  const cdnPriority = { AL: 1, TX: 2, HW: 3, AL13: 4, TX15: 5, WS: 6, BD: 7 };
  cdnList.sort((a, b) => (cdnPriority[a.sCdnType] || 99) - (cdnPriority[b.sCdnType] || 99));

  const rateArray =
    (data.stream && data.stream.flv && Array.isArray(data.stream.flv.rateArray) && data.stream.flv.rateArray) || [];
  const tierMap = new Map();
  const rawQualities = [];
  for (const r of rateArray) {
    const id = String(r.iBitRate);
    if (!tierMap.has(id)) {
      const item = { id, label: String(r.sDisplayName || (id === "0" ? "原画" : `${id}K`)) };
      tierMap.set(id, item);
      rawQualities.push(item);
    }
  }
  if (!rawQualities.length) {
    rawQualities.push({ id: "0", label: "原画" });
  }

  const defaultQualityId =
    req.autoHighestQuality === false && rawQualities.length > 1 ? rawQualities[1].id : rawQualities[0].id;
  const selectedQualityId = rawQualities.some((q) => q.id === req.qualityId) ? req.qualityId : defaultQualityId;

  const selectedCdn = cdnList.find((c) => c.sCdnType === req.lineId) || cdnList[0];
  const streamName = String(selectedCdn.sStreamName || "").replace(/-imgplus$/, "");
  const effectiveStreamName = selectedCdn.sStreamName || streamName;

  let flvUrl = "";
  if (selectedCdn.sFlvUrl && selectedCdn.sFlvUrlSuffix && selectedCdn.sFlvAntiCode) {
    const anti = buildHuyaAntiCode(effectiveStreamName, selectedCdn.sFlvAntiCode, selectedQualityId, "264");
    flvUrl = `${toHttps(selectedCdn.sFlvUrl)}/${effectiveStreamName}.${selectedCdn.sFlvUrlSuffix}?${anti}`;
  }

  let hlsUrl = "";
  if (selectedCdn.sHlsUrl && selectedCdn.sHlsUrlSuffix && selectedCdn.sHlsAntiCode) {
    const anti = buildHuyaAntiCode(effectiveStreamName, selectedCdn.sHlsAntiCode, selectedQualityId, "264");
    hlsUrl = `${toHttps(selectedCdn.sHlsUrl)}/${effectiveStreamName}.${selectedCdn.sHlsUrlSuffix}?${anti}`;
  }

  if (!flvUrl && !hlsUrl) {
    return { ok: false, status: "error", title, anchor, cover, category, error: "未获取到虎牙可用协议流地址" };
  }

  const qualities = rawQualities.map((q) => ({ id: q.id, label: q.label, active: q.id === selectedQualityId }));
  const seenCdns = new Set();
  const lines = [];
  for (const c of cdnList) {
    if (!c.sCdnType || seenCdns.has(c.sCdnType)) continue;
    seenCdns.add(c.sCdnType);
    lines.push({
      id: c.sCdnType,
      label: HUYA_CDN_LABELS[c.sCdnType] || c.sCdnType,
      active: c.sCdnType === selectedCdn.sCdnType,
    });
  }

  const streamHeaders = {
    "User-Agent": DESKTOP_UA,
    Referer: referer,
  };
  if (cookie) streamHeaders.Cookie = cookie;

  return {
    ok: true,
    platform: "huya",
    roomId: numericRid,
    status: "live",
    title,
    anchor,
    cover,
    category,
    flvUrl,
    hlsUrl,
    referer,
    headers: streamHeaders,
    qualities,
    lines,
  };
}

// ==================== 3. Douyu Extractor (QuickJS Function Signer) ====================

function runDouyuSignCode(jsCode, rid, did, tt) {
  const CryptoJS = {
    MD5: (s) => ({
      toString: () => md5Hex(String(s == null ? "" : s)),
    }),
  };
  const factory = new Function("CryptoJS", `${jsCode}\nreturn ub98484234;`);
  const ubFn = factory(CryptoJS);
  if (typeof ubFn !== "function") {
    throw new Error("斗鱼签名函数解析失败");
  }
  return String(ubFn(String(rid), String(did), Number(tt)) || "");
}

async function getDouyuEncCode(rid, referer, cookie, forceRefresh) {
  const cacheKey = `cache:douyu-enc:${rid}`;
  if (!forceRefresh) {
    const cached = kvGet(cacheKey, null);
    if (cached && typeof cached === "string") return cached;
  }
  const encRes = await fetchJson(`https://www.douyu.com/swf_api/homeH5Enc?rids=${encodeURIComponent(rid)}`, {
    headers: Object.assign({ "User-Agent": DESKTOP_UA, Referer: referer }, cookie ? { Cookie: cookie } : {}),
    timeoutMs: 8000,
  });
  const code = (encRes && encRes.data && encRes.data[`room${rid}`]) || "";
  if (code) {
    kvSet(cacheKey, code, 900);
  }
  return code;
}

async function extractDouyu(req) {
  const cookie = getPlatformCookie("douyu");
  const cookieMap = parseCookiePairs(cookie);
  const hasAuth = Boolean(cookieMap.get("acf_auth") || cookieMap.get("dy_auth") || cookieMap.get("acf_uid"));
  const did = cookieMap.get("dy_did") || cookieMap.get("acf_did") || "10000000000000000000000000001501";

  let rid = String(req.roomId || "").trim();
  let title = req.title || `斗鱼直播间 ${rid}`;
  let anchor = req.anchor || "";
  let cover = req.cover || "";
  let category = req.category || "";
  let roomStatus = "unknown";

  try {
    const betard = await fetchJson(`https://www.douyu.com/betard/${encodeURIComponent(rid)}`, {
      headers: Object.assign(
        { "User-Agent": DESKTOP_UA, Referer: `https://www.douyu.com/${rid}` },
        cookie ? { Cookie: cookie } : {}
      ),
      timeoutMs: 7000,
    });
    const room = betard && betard.room;
    if (room) {
      if (room.room_id) rid = String(room.room_id);
      if (room.room_name) title = room.room_name;
      if (room.nickname) anchor = room.nickname;
      if (room.room_pic) cover = toHttps(room.room_pic);
      if (room.second_lvl_name || room.cate_name) category = room.second_lvl_name || room.cate_name;
      if (Number(room.show_status) === 1 && Number(room.videoLoop) !== 1) roomStatus = "live";
      else if (Number(room.videoLoop) === 1) roomStatus = "replay";
      else roomStatus = "offline";
    }
  } catch {
    // Continue and let getH5Play confirm status
  }

  const referer = `https://www.douyu.com/${rid}`;
  if (roomStatus === "offline") {
    return { ok: false, platform: "douyu", roomId: rid, status: "offline", title, anchor, cover, category, error: "主播暂未开播" };
  }

  const requestPlay = async (signQuery, rateVal, cdnVal) => {
    const body = `${signQuery}&cdn=${encodeURIComponent(cdnVal || "")}&rate=${encodeURIComponent(rateVal)}&ver=Douyu_223061205&iar=0&ive=0&hevc=0&fa=0`;
    return await fetchJson(`https://www.douyu.com/lapi/live/getH5Play/${encodeURIComponent(rid)}`, {
      method: "POST",
      headers: Object.assign(
        {
          "User-Agent": DESKTOP_UA,
          Referer: referer,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        cookie ? { Cookie: cookie } : {}
      ),
      body,
      timeoutMs: 8000,
    });
  };

  let jsCode = await getDouyuEncCode(rid, referer, cookie, false);
  if (!jsCode) {
    return { ok: false, status: "error", title, anchor, cover, category, error: "未获取到斗鱼签名脚本" };
  }

  let signQuery = "";
  try {
    signQuery = runDouyuSignCode(jsCode, rid, did, Math.floor(Date.now() / 1000));
  } catch (err) {
    return {
      ok: false,
      status: "error",
      title,
      anchor,
      cover,
      category,
      error: `斗鱼签名执行失败：${err && err.message ? err.message : String(err)}`,
    };
  }

  const targetRate = req.qualityId != null && req.qualityId !== "" ? String(req.qualityId) : req.autoHighestQuality === false ? "2" : "0";
  const targetCdn = String(req.lineId || "");
  let playRes = await requestPlay(signQuery, targetRate, targetCdn);

  // Retry once with fresh enc script if cached script expired
  if (!playRes || (playRes.error !== 0 && playRes.error !== -5)) {
    jsCode = await getDouyuEncCode(rid, referer, cookie, true);
    if (jsCode) {
      signQuery = runDouyuSignCode(jsCode, rid, did, Math.floor(Date.now() / 1000));
      playRes = await requestPlay(signQuery, targetRate, targetCdn);
    }
  }

  if (!playRes || playRes.error !== 0 || !playRes.data || !playRes.data.rtmp_url || !playRes.data.rtmp_live) {
    const isOffline = playRes && playRes.error === -5;
    const isReplay = isOffline && roomStatus === "replay";
    return {
      ok: false,
      platform: "douyu",
      roomId: rid,
      status: isReplay ? "replay" : isOffline ? "offline" : "error",
      title,
      anchor,
      cover,
      category,
      error: isReplay ? "主播当前正在轮播" : (playRes && playRes.msg) || "获取斗鱼直播流失败",
    };
  }

  // Probe sharpest unauthenticated bitrate when rate=0 was dropped down
  if (!req.qualityId && req.autoHighestQuality !== false && targetRate === "0") {
    const initialRates = playRes.data.multirates || [];
    const curIdx = initialRates.findIndex((m) => m.rate === playRes.data.rate);
    if (curIdx > 1) {
      const candidates = initialRates.slice(0, curIdx).filter((m) => m.rate !== 0).slice(0, 2);
      for (const cand of candidates) {
        try {
          const retry = await requestPlay(signQuery, String(cand.rate), targetCdn);
          if (retry && retry.error === 0 && retry.data && retry.data.rtmp_url && retry.data.rtmp_live) {
            const retryIdx = (retry.data.multirates || initialRates).findIndex((m) => m.rate === retry.data.rate);
            if (retryIdx >= 0 && retryIdx < curIdx) {
              playRes = retry;
              break;
            }
          }
        } catch {
          // Try next tier
        }
      }
    }
  }

  const d = playRes.data;
  const flvUrl = toHttps(`${d.rtmp_url}/${d.rtmp_live}`);
  const multirates = Array.isArray(d.multirates) ? d.multirates : [];
  const activeIdx = multirates.findIndex((m) => m.rate === d.rate);

  const qualities = multirates.map((m, idx) => ({
    id: String(m.rate),
    label: String(m.name || `清晰度 ${m.rate}`),
    active: m.rate === d.rate,
    locked: !hasAuth && ((activeIdx > 0 && idx < activeIdx) || (m.rate === 0 && d.rate !== 0)),
  }));
  const lines = (Array.isArray(d.cdnsWithName) ? d.cdnsWithName : []).map((c) => ({
    id: String(c.cdn || ""),
    label: String(c.name || c.cdn || "默认线路"),
    active: c.cdn === d.rtmp_cdn,
  }));

  const streamHeaders = {
    "User-Agent": DESKTOP_UA,
    Referer: referer,
  };
  if (cookie) streamHeaders.Cookie = cookie;

  return {
    ok: true,
    platform: "douyu",
    roomId: rid,
    status: roomStatus === "replay" ? "replay" : "live",
    title,
    anchor,
    cover,
    category,
    flvUrl,
    hlsUrl: "",
    referer,
    headers: streamHeaders,
    qualities,
    lines,
  };
}

// ==================== 4. Douyin Extractor (Pure JS SM3 + a_bogus) ====================

const DY_SALT = "dhzx";
const DY_PAYLOAD_KEY = 0xd3;
const DY_PAGE_ID = 6241;
const DY_AID = 6383;
const DY_FORTNIGHT_EPOCH = 1721836800000;
const DY_FORTNIGHT_MS = 1000 * 60 * 60 * 24 * 14;
const DY_ALPHABET_S3 = "ckdp1h4ZKsUB80/Mfvw36XIgR25+WQAlEi7NLboqYTOPuzmFjJnryx9HVGDaStCe";
const DY_ALPHABET_S4 = "Dkdpgh2ZmsQB80/MfvV36XI1R45-WUAlEixNLwoqYTOPuzKFjJnry79HbGcaStCe";
const DY_BROWSER_INFO = "1920|947|1920|1032|1920|1032|1920|1080|Win32";
const DY_NOISE_MASKS = [0x91, 0x42, 0x2c];
const DY_DATA_MASKS = [0x6e, 0xbd, 0xd3];
const DY_FIELD_ORDER = [
  34, 44, 56, 61, 73, 29, 70, 45, 35, 49, 38, 66, 51, 68, 28, 48, 64, 47, 30, 71,
  26, 55, 31, 69, 59, 40, 62, 63, 27, 72, 41, 74, 57, 52, 42, 39, 33, 67, 53, 43,
  65, 46, 36, 24, 60, 32, 79, 80, 84, 85,
];

function rotl32(x, k) {
  const n = k & 31;
  return n === 0 ? x >>> 0 : ((x << n) | (x >>> (32 - n))) >>> 0;
}

function sm3(msg) {
  const state = new Uint32Array([
    0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600,
    0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e,
  ]);
  const rem = (msg.length + 1) % 64;
  const zeroPad = rem <= 56 ? 56 - rem : 64 - rem + 56;
  const padded = new Uint8Array(msg.length + 1 + zeroPad + 8);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;
  const bitLen = BigInt(msg.length) * 8n;
  const dv = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  dv.setBigUint64(padded.length - 8, bitLen, false);

  const w = new Uint32Array(68);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let j = 16; j < 68; j++) {
      const x = (w[j - 16] ^ w[j - 9] ^ rotl32(w[j - 3], 15)) >>> 0;
      const p1 = (x ^ rotl32(x, 15) ^ rotl32(x, 23)) >>> 0;
      w[j] = (p1 ^ rotl32(w[j - 13], 7) ^ w[j - 6]) >>> 0;
    }
    let a = state[0], b = state[1], c = state[2], d = state[3];
    let e = state[4], f = state[5], g = state[6], h = state[7];
    for (let j = 0; j < 64; j++) {
      const t = j < 16 ? 0x79cc4519 : 0x7a879d8a;
      const ff = j < 16 ? (a ^ b ^ c) >>> 0 : ((a & b) | (a & c) | (b & c)) >>> 0;
      const gg = j < 16 ? (e ^ f ^ g) >>> 0 : ((e & f) | ((~e >>> 0) & g)) >>> 0;
      const a12 = rotl32(a, 12);
      const ss1 = rotl32((a12 + e + rotl32(t, j)) >>> 0, 7);
      const ss2 = (ss1 ^ a12) >>> 0;
      const tt1 = (ff + d + ss2 + ((w[j] ^ w[j + 4]) >>> 0)) >>> 0;
      const tt2 = (gg + h + ss1 + w[j]) >>> 0;
      d = c;
      c = rotl32(b, 9);
      b = a;
      a = tt1;
      h = g;
      g = rotl32(f, 19);
      f = e;
      e = (tt2 ^ rotl32(tt2, 9) ^ rotl32(tt2, 17)) >>> 0;
    }
    state[0] = (state[0] ^ a) >>> 0;
    state[1] = (state[1] ^ b) >>> 0;
    state[2] = (state[2] ^ c) >>> 0;
    state[3] = (state[3] ^ d) >>> 0;
    state[4] = (state[4] ^ e) >>> 0;
    state[5] = (state[5] ^ f) >>> 0;
    state[6] = (state[6] ^ g) >>> 0;
    state[7] = (state[7] ^ h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outDv.setUint32(i * 4, state[i], false);
  return out;
}

function dyJsBytes(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const u = s.charCodeAt(i);
    if ((u & 0xff00) !== 0) out.push((u >>> 8) & 0xff);
    out.push(u & 0xff);
  }
  return Uint8Array.from(out);
}

function dyRc4Variant(key, data) {
  const box = new Int32Array(256);
  for (let i = 0; i < 256; i++) box[255 - i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j * box[i] + j + key[i % key.length]) % 256;
    const tmp = box[i];
    box[i] = box[j];
    box[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let ii = 0, jj = 0;
  for (let n = 0; n < data.length; n++) {
    ii = (ii + 1) % 256;
    jj = (jj + box[ii]) % 256;
    const tmp = box[ii];
    box[ii] = box[jj];
    box[jj] = tmp;
    out[n] = (data[n] ^ box[(box[ii] + box[jj]) % 256]) & 0xff;
  }
  return out;
}

function dyCustomBase64(data, alphabet) {
  const shifts = [18, 12, 6, 0];
  let out = "";
  for (let off = 0; off < data.length; off += 3) {
    const chunkLen = Math.min(3, data.length - off);
    const b0 = data[off] || 0;
    const b1 = chunkLen > 1 ? data[off + 1] : 0;
    const b2 = chunkLen > 2 ? data[off + 2] : 0;
    const v = (b0 << 16) | (b1 << 8) | b2;
    for (let i = 0; i < 4; i++) {
      if (i <= chunkLen) out += alphabet[(v >>> shifts[i]) & 0x3f];
    }
  }
  while (out.length % 4 !== 0) out += "=";
  return out;
}

function signDouyinAbogus(query, body) {
  const nowMs = Date.now();
  const digestTwice = (text) => sm3(sm3(textEncoder.encode(text + DY_SALT)));
  const canaryOf = (d, sentinel, offset, fallback) => {
    for (let i = offset; i < d.length; i++) if (d[i] !== sentinel) return d[i];
    return fallback & 0xff;
  };
  const randInt = (n) => Math.floor(Math.random() * n);
  const probeNoise = () => {
    let v = randInt(240);
    if (v > 109) v += (v % 2) + 1;
    return v & 0xff;
  };
  const maskPair = (a, b, low, high) => {
    const noise = randInt(65535);
    const l = (low < 0 ? noise & 0xff : low) & 0xff;
    const h = (high < 0 ? (noise >>> 8) & 0xff : high) & 0xff;
    return [
      (l & 0xaa) | (a & 0x55),
      (l & 0x55) | (a & 0xaa),
      (h & 0xaa) | (b & 0x55),
      (h & 0x55) | (b & 0xaa),
    ];
  };
  const expandNoise = (bytes) => {
    const out = [];
    for (let off = 0; off < bytes.length; off += 3) {
      const rem = bytes.length - off;
      if (rem < 3) {
        out.push(bytes[off]);
        if (rem > 1 && bytes[off + 1] !== 0) out.push(bytes[off + 1]);
        continue;
      }
      const g0 = bytes[off], g1 = bytes[off + 1], g2 = bytes[off + 2];
      const noise = randInt(1000) & 0xff;
      out.push((noise & DY_NOISE_MASKS[0]) | (g0 & DY_DATA_MASKS[0]));
      out.push((noise & DY_NOISE_MASKS[1]) | (g1 & DY_DATA_MASKS[1]));
      out.push((noise & DY_NOISE_MASKS[2]) | (g2 & DY_DATA_MASKS[2]));
      out.push((g0 & DY_NOISE_MASKS[0]) | (g1 & DY_NOISE_MASKS[1]) | (g2 & DY_NOISE_MASKS[2]));
    }
    return out;
  };

  const qd = digestTwice(query);
  const bd = digestTwice(body || "");
  const uaSealed = dyRc4Variant(new Uint8Array([0, 1, 14]), dyJsBytes(DOUYIN_WEB_UA.trim()));
  const ud = sm3(textEncoder.encode(dyCustomBase64(uaSealed, DY_ALPHABET_S3)));
  const infoBytes = dyJsBytes(DY_BROWSER_INFO);
  const tailBytes = dyJsBytes(`${(nowMs + 3) & 0xff},`);

  const f = new Map([
    [24, 41],
    [26, Math.floor((nowMs - DY_FORTNIGHT_EPOCH) / DY_FORTNIGHT_MS) & 0xff],
    [27, 6],
    [28, 3],
    [35, 1],
    [36, 0],
    [38, 0x21],
    [39, 0],
    [66, 3],
    [79, infoBytes.length & 0xff],
    [80, (infoBytes.length >>> 8) & 0xff],
    [84, tailBytes.length & 0xff],
    [85, (tailBytes.length >>> 8) & 0xff],
  ]);

  const setLE = (first, val, count) => {
    let big = BigInt(Math.trunc(val));
    for (let i = 0; i < count; i++) {
      f.set(first + i, Number(big & 0xffn));
      big >>= 8n;
    }
  };
  setLE(29, nowMs, 6);
  setLE(44, 14, 4);
  setLE(40, 0, 4);
  setLE(60, nowMs - 1, 6);
  setLE(67, DY_PAGE_ID, 4);
  setLE(71, DY_AID, 4);

  const chain = (d, slots, i0, i1, canary) => {
    f.set(slots[0], d[i0]);
    f.set(slots[1], d[i1]);
    f.set(slots[2], canaryOf(d, canary[1], canary[0], canary[2]));
  };
  chain(qd, [48, 49, 51], 9, 18, [3, 11, 12]);
  chain(bd, [52, 53, 55], 10, 19, [4, 8, 9]);
  chain(ud, [56, 57, 59], 11, 21, [5, 12, 13]);

  const version = [
    ...maskPair(1, 0, -1, -1),
    ...maskPair(1, 0, probeNoise(), (randInt(255) & 0x4d) | 0xb2),
  ];
  let checksum = 0;
  for (const b of version) checksum ^= b;

  const plain = [];
  for (const n of DY_FIELD_ORDER) {
    const val = (f.get(n) || 0) & 0xff;
    checksum ^= val;
    plain.push(val);
  }
  for (const b of infoBytes) plain.push(b);
  for (const b of tailBytes) plain.push(b);
  plain.push(checksum & 0xff);

  const header = maskPair(3, 82, -1, randInt(40));
  const frame = expandNoise(Uint8Array.from(plain));
  const sealed = dyRc4Variant(new Uint8Array([DY_PAYLOAD_KEY]), Uint8Array.from([...version, ...frame]));
  const combined = new Uint8Array(header.length + sealed.length);
  combined.set(header, 0);
  combined.set(sealed, header.length);
  return dyCustomBase64(combined, DY_ALPHABET_S4);
}

async function getDouyinTtwid(forceRefresh) {
  if (!forceRefresh) {
    const cached = kvGet(KV_DOUYIN_TTWID, "");
    if (cached) return cached;
  }
  try {
    const res = await host.fetch("https://live.douyin.com/", {
      headers: { "User-Agent": DOUYIN_WEB_UA, Accept: "text/html,*/*" },
      timeoutMs: 8000,
    });
    const setCookies = (res.headers && typeof res.headers.setCookies === "function" ? res.headers.setCookies() : res.setCookies) || [];
    for (const c of setCookies) {
      const m = String(c || "").match(/ttwid=([^;]+)/);
      if (m && m[1]) {
        const val = `ttwid=${m[1]}`;
        kvSet(KV_DOUYIN_TTWID, val, 3600);
        return val;
      }
    }
  } catch {
    // Fallback below
  }
  return "";
}

const DOUYIN_QUALITY_ORDER = ["origin", "uhd", "full_hd1", "hd1", "sd1", "sd2", "ld"];
const DOUYIN_QUALITY_LABELS = {
  origin: "原画",
  uhd: "蓝光",
  full_hd1: "超清",
  hd1: "高清",
  sd1: "标清",
  sd2: "流畅",
  ld: "极速",
};

async function extractDouyin(req) {
  const webRid = String(req.roomId || "").trim();
  const referer = `https://live.douyin.com/${webRid}`;

  const fetchEnter = async (forceTtwid) => {
    const ttwid = await getDouyinTtwid(forceTtwid);
    const cookie = [ttwid, "__ac_nonce=063b51155007d27728929"].filter(Boolean).join("; ");
    const query =
      "aid=6383&app_name=douyin_web&live_id=1" +
      "&device_platform=web&language=zh-CN&enter_from=web_live&cookie_enabled=true" +
      "&screen_width=1920&screen_height=1080&browser_language=zh-CN&browser_platform=Win32" +
      `&browser_name=Chrome&browser_version=${DOUYIN_WEB_BROWSER_VERSION}` +
      `&web_rid=${encodeURIComponent(webRid)}`;
    const aBogus = signDouyinAbogus(query, "");
    const url = `https://live.douyin.com/webcast/room/web/enter/?${query}&a_bogus=${encodeURIComponent(aBogus)}`;
    const res = await host.fetch(url, {
      headers: {
        "User-Agent": DOUYIN_WEB_UA,
        Referer: referer,
        Accept: "application/json, text/plain, */*",
        Cookie: cookie,
      },
      timeoutMs: 9000,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  let json = await fetchEnter(false);
  if (!json || !json.data) {
    json = await fetchEnter(true);
  }
  if (!json || !json.data) {
    return { ok: false, status: "error", error: "抖音接口返回为空或触发风控，请稍后重试" };
  }

  const room = Array.isArray(json.data.data) ? json.data.data[0] : null;
  const anchor =
    (room && room.owner && room.owner.nickname) ||
    (json.data.user && json.data.user.nickname) ||
    req.anchor ||
    "";
  const title = (room && room.title) || req.title || (anchor ? `${anchor}的抖音直播` : `抖音直播间 ${webRid}`);
  const cover = toHttps((room && room.cover && room.cover.url_list && room.cover.url_list[0]) || req.cover || "");
  const partMap = json.data.partition_road_map || {};
  const category =
    (partMap.sub_partition && partMap.sub_partition.title) ||
    (partMap.partition && partMap.partition.title) ||
    req.category ||
    "";

  const roomStatusNum = room ? Number(room.status) : Number(json.data.room_status);
  if (!room || roomStatusNum !== 2) {
    return { ok: false, platform: "douyin", roomId: webRid, status: "offline", title, anchor, cover, category, error: "主播暂未开播" };
  }

  const flvMain = new Map();
  const flvBak = new Map();
  const hlsMain = new Map();
  const hlsBak = new Map();
  const levelMap = new Map();
  const labelMap = new Map();

  const streamUrl = room.stream_url || {};
  const sdkOptions = (streamUrl.live_core_sdk_data && streamUrl.live_core_sdk_data.pull_data && streamUrl.live_core_sdk_data.pull_data.options && streamUrl.live_core_sdk_data.pull_data.options.qualities) || [];
  for (const q of sdkOptions) {
    if (!q || !q.sdk_key || q.sdk_key === "ao" || q.disable === 1) continue;
    if (typeof q.level === "number") levelMap.set(q.sdk_key, q.level);
    if (q.name) labelMap.set(q.sdk_key, String(q.name).trim());
  }

  const sdkRaw = streamUrl.live_core_sdk_data && streamUrl.live_core_sdk_data.pull_data && streamUrl.live_core_sdk_data.pull_data.stream_data;
  if (sdkRaw) {
    try {
      const parsed = JSON.parse(sdkRaw);
      for (const [key, val] of Object.entries((parsed && parsed.data) || {})) {
        if (key === "ao" || !val) continue;
        if (val.main && val.main.flv) flvMain.set(key, toHttps(val.main.flv));
        if (val.backup && val.backup.flv) flvBak.set(key, toHttps(val.backup.flv));
        if (val.main && val.main.hls) hlsMain.set(key, toHttps(val.main.hls));
        if (val.backup && val.backup.hls) hlsBak.set(key, toHttps(val.backup.hls));
      }
    } catch {
      // Fall through to legacy maps
    }
  }

  if (!flvMain.size && !hlsMain.size) {
    for (const [k, v] of Object.entries(streamUrl.flv_pull_url || {})) {
      if (v) flvMain.set(k.toLowerCase(), toHttps(v));
    }
    for (const [k, v] of Object.entries(streamUrl.hls_pull_url_map || {})) {
      if (v) hlsMain.set(k.toLowerCase(), toHttps(v));
    }
  }

  const allKeys = Array.from(new Set([...flvMain.keys(), ...hlsMain.keys()])).sort((a, b) => {
    const la = levelMap.get(a);
    const lb = levelMap.get(b);
    if (la != null && lb != null && la !== lb) return lb - la;
    const ia = DOUYIN_QUALITY_ORDER.indexOf(a);
    const ib = DOUYIN_QUALITY_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  if (!allKeys.length) {
    return { ok: false, status: "error", title, anchor, cover, category, error: "未解析到抖音可用直播流" };
  }

  const selectedKey = allKeys.includes(req.qualityId)
    ? req.qualityId
    : req.autoHighestQuality === false && allKeys.length > 1
      ? allKeys[1]
      : allKeys[0];

  const useBackup = req.lineId === "backup";
  const flvUrl = useBackup ? flvBak.get(selectedKey) || flvMain.get(selectedKey) || "" : flvMain.get(selectedKey) || flvBak.get(selectedKey) || "";
  const hlsUrl = useBackup ? hlsBak.get(selectedKey) || hlsMain.get(selectedKey) || "" : hlsMain.get(selectedKey) || hlsBak.get(selectedKey) || "";

  const qualities = allKeys.map((k) => ({
    id: k,
    label: labelMap.get(k) || DOUYIN_QUALITY_LABELS[k] || k,
    active: k === selectedKey,
  }));
  const lines = [{ id: "main", label: "主线路", active: !useBackup }];
  if (flvBak.has(selectedKey) || hlsBak.has(selectedKey)) {
    lines.push({ id: "backup", label: "备用线路", active: useBackup });
  }

  return {
    ok: true,
    platform: "douyin",
    roomId: webRid,
    status: "live",
    title,
    anchor,
    cover,
    category,
    flvUrl,
    hlsUrl,
    referer: "https://live.douyin.com/",
    headers: { "User-Agent": DOUYIN_WEB_UA, Referer: "https://live.douyin.com/" },
    qualities,
    lines,
  };
}

// ==================== 5. Xiaohongshu Extractor ====================

function parseXiaohongshuInitialState(html) {
  const marker = "window.__INITIAL_STATE__=";
  const startIdx = html.indexOf(marker);
  if (startIdx < 0) return null;
  let i = startIdx + marker.length;
  while (i < html.length && html[i] !== "{") i++;
  if (i >= html.length) return null;

  let depth = 0;
  let inStr = false;
  let escaped = false;
  let endIdx = -1;
  for (let j = i; j < html.length; j++) {
    const ch = html[j];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        endIdx = j + 1;
        break;
      }
    }
  }
  if (endIdx < 0) return null;
  const raw = html.slice(i, endIdx).replace(/:\s*undefined\b/g, ":null");
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeXhsCdnUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const hostLower = u.hostname.toLowerCase();
    if (hostLower !== "xhscdn.com" && !hostLower.endsWith(".xhscdn.com")) return "";
    u.protocol = "https:";
    return u.toString();
  } catch {
    return "";
  }
}

async function extractXiaohongshu(req) {
  const roomId = String(req.roomId || "").trim();
  if (!isValidXhsRoomId(roomId)) {
    return { ok: false, status: "error", error: "无效的小红书直播房间号" };
  }
  const pageUrl = req.roomUrl && req.roomUrl.includes("xiaohongshu.com")
    ? req.roomUrl
    : canonicalRoomUrl("xiaohongshu", roomId);

  const sid = `session.${Date.now()}${host.crypto.randomHex(4)}`;
  const res = await host.fetch(pageUrl, {
    timeoutMs: 9000,
    headers: {
      "User-Agent": XHS_APP_UA,
      "xy-common-params": `platform=iOS&sid=${sid}`,
      Referer: XHS_APP_REFERER,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9",
    },
  });
  if (res.status === 429 || res.status === 461) {
    return { ok: false, status: "error", error: `小红书触发频控保护 (HTTP ${res.status})，请稍后重试` };
  }
  if (res.status === 404 || res.status === 410) {
    return { ok: false, platform: "xiaohongshu", roomId, status: "offline", error: "小红书直播间已结束" };
  }
  if (!res.ok) {
    return { ok: false, status: "error", error: `小红书页面请求失败 (HTTP ${res.status})` };
  }

  const html = await res.text();
  const state = parseXiaohongshuInitialState(html);
  const liveStream = state && state.liveStream;
  if (!liveStream || typeof liveStream !== "object") {
    return { ok: false, status: "error", error: "未能解析小红书直播间状态，请确保粘贴包含 xsec_token 的完整链接" };
  }

  const roomData = liveStream.roomData || {};
  const roomInfo = roomData.roomInfo || {};
  const hostInfo = roomData.hostInfo || {};
  const title = roomInfo.roomTitle || req.title || `小红书直播间 ${roomId}`;
  const anchor = hostInfo.nickName || req.anchor || "";
  const cover = normalizeXhsCdnUrl(roomInfo.roomCover) || req.cover || "";
  const liveStatus = String(liveStream.liveStatus || "").toLowerCase();

  if (["end", "ended", "close"].includes(liveStatus) || roomInfo.status === 3 || roomInfo.status === 4) {
    return { ok: false, platform: "xiaohongshu", roomId, status: "offline", title, anchor, cover, error: "当前小红书直播已结束" };
  }
  if (liveStatus !== "success") {
    return { ok: false, status: "error", title, anchor, cover, error: liveStream.errorMessage || "小红书直播暂不可用" };
  }

  let h264Streams = [];
  if (typeof roomInfo.pullConfig === "string" && roomInfo.pullConfig.trim()) {
    try {
      const cfg = JSON.parse(roomInfo.pullConfig);
      if (Array.isArray(cfg && cfg.h264)) h264Streams = cfg.h264;
    } catch {
      // Ignore
    }
  } else if (roomInfo.pullConfig && Array.isArray(roomInfo.pullConfig.h264)) {
    h264Streams = roomInfo.pullConfig.h264;
  }

  const XHS_RANK = { ORIGIN: 500, OD: 500, UHD: 450, HD: 400, SD: 250, LD: 150 };
  const XHS_LABELS = { ORIGIN: "原画", OD: "原画", UHD: "蓝光", HD: "高清", SD: "标清", LD: "流畅" };
  const buckets = new Map();

  for (const item of h264Streams) {
    if (!item || typeof item !== "object") continue;
    const cands = [item.master_url].concat(Array.isArray(item.backup_urls) ? item.backup_urls : []);
    for (const raw of cands) {
      const url = normalizeXhsCdnUrl(raw);
      if (!url) continue;
      const pathname = new URL(url).pathname.toLowerCase();
      if (/_hcv\d+\.(?:flv|m3u8)$/i.test(pathname)) continue;
      const isFlv = pathname.endsWith(".flv");
      const isHls = pathname.endsWith(".m3u8");
      if (!isFlv && !isHls) continue;
      const key = String(item.quality_type || "HD").trim().toUpperCase() || "HD";
      if (!buckets.has(key)) {
        buckets.set(key, {
          id: key,
          label: item.quality_type_name || XHS_LABELS[key] || key,
          rank: XHS_RANK[key] || 300,
          flvUrls: [],
          hlsUrls: [],
        });
      }
      const b = buckets.get(key);
      if (isFlv && !b.flvUrls.includes(url)) b.flvUrls.push(url);
      if (isHls && !b.hlsUrls.includes(url)) b.hlsUrls.push(url);
    }
  }

  // Fallback to deeplink flvUrl if pullConfig had none
  if (!buckets.size && typeof roomInfo.deeplink === "string") {
    try {
      const dl = new URL(roomInfo.deeplink);
      const flv = normalizeXhsCdnUrl(dl.searchParams.get("flvUrl"));
      if (flv) {
        buckets.set("HD", { id: "HD", label: "原画", rank: 400, flvUrls: [flv], hlsUrls: [] });
      }
    } catch {
      // Ignore
    }
  }

  const ordered = Array.from(buckets.values()).sort((a, b) => b.rank - a.rank);
  if (!ordered.length) {
    return { ok: false, status: "error", title, anchor, cover, error: "暂未解析到小红书直连流地址" };
  }

  const activeBucket = ordered.find((b) => b.id === req.qualityId) || ordered[0];
  const lineIdx = Math.max(0, Math.min(Math.max(activeBucket.flvUrls.length, activeBucket.hlsUrls.length) - 1, Number(req.lineId) || 0));
  const flvUrl = activeBucket.flvUrls[Math.min(lineIdx, Math.max(0, activeBucket.flvUrls.length - 1))] || "";
  const hlsUrl = activeBucket.hlsUrls[Math.min(lineIdx, Math.max(0, activeBucket.hlsUrls.length - 1))] || "";

  const qualities = ordered.map((b) => ({ id: b.id, label: b.label, active: b.id === activeBucket.id }));
  const linePool = activeBucket.flvUrls.length ? activeBucket.flvUrls : activeBucket.hlsUrls;
  const lines = linePool.map((_, idx) => ({ id: String(idx), label: `线路 ${idx + 1}`, active: idx === lineIdx }));

  return {
    ok: true,
    platform: "xiaohongshu",
    roomId,
    status: "live",
    title,
    anchor,
    cover,
    category: req.category || "",
    flvUrl,
    hlsUrl,
    referer: "https://www.xiaohongshu.com/",
    headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.xiaohongshu.com/" },
    qualities,
    lines,
  };
}

async function resolveStream(req) {
  const platform = String(req.platform || "").toLowerCase();
  switch (platform) {
    case "bilibili":
      return await extractBilibili(req);
    case "huya":
      return await extractHuya(req);
    case "douyu":
      return await extractDouyu(req);
    case "douyin":
      return await extractDouyin(req);
    case "xiaohongshu":
      return await extractXiaohongshu(req);
    default:
      return { ok: false, status: "error", error: `不支持的平台：${platform}` };
  }
}

// ==================== Plaza & Search (Bilibili / Huya / Douyu) ====================

// Verified cross-platform category definitions for "All Platforms" mode.
// Every tab queries real upstream paginated category endpoints instead of filtering page 1.
const ALL_PLATFORM_CATEGORIES = [
  { value: "lol", label: "英雄联盟", b: { p: 2, a: 86 }, h: 1, d: { t: 2, id: 1 } },
  { value: "wzry", label: "王者荣耀", b: { p: 3, a: 35 }, h: 2336, d: { t: 2, id: 181 } },
  { value: "valorant", label: "无畏契约", b: { p: 2, a: 329 }, h: 5937, d: { t: 2, id: 1554 } },
  { value: "delta", label: "三角洲行动", b: { p: 2, a: 878 }, h: 9449, d: { t: 2, id: 4133 } },
  { value: "hpjy", label: "和平精英", b: { p: 3, a: 256 }, h: 3203, d: { t: 2, id: 350 } },
  { value: "console", label: "主机游戏", b: { p: 6, a: 236 }, h: 100032, d: { t: 2, id: 19 } },
  { value: "tft", label: "云顶之弈", b: { p: 2, a: 260 }, h: 5485, d: { t: 2, id: 917 } },
  { value: "jcc", label: "金铲铲之战", b: { p: 3, a: 514 }, h: 7185, d: { t: 2, id: 2556 } },
  { value: "cs2", label: "CS2", b: { p: 2, a: 89 }, h: 862, d: { t: 2, id: 6 } },
  { value: "dota2", label: "DOTA2", b: { p: 2, a: 92 }, h: 7, d: { t: 2, id: 3 } },
  { value: "cf", label: "穿越火线", b: { p: 2, a: 88 }, h: 4, d: { t: 2, id: 33 } },
  { value: "hs", label: "炉石传说", b: { p: 2, a: 91 }, h: 393, d: { t: 2, id: 2 } },
  { value: "mc", label: "我的世界", b: { p: 6, a: 216 }, h: 1732, d: { t: 2, id: 44 } },
  { value: "apex", label: "APEX", b: { p: 2, a: 240 }, h: 5011, d: { t: 2, id: 651 } },
  { value: "outdoor", label: "户外", b: { p: 10, a: 368 }, h: 2165, d: { t: 2, id: 124 } },
  { value: "beauty", label: "颜值", b: { p: 1, a: 145 }, h: 2168, d: { t: 1, id: 8 } },
  { value: "watch", label: "一起看", h: 2135, d: { t: 2, id: 208 } },
  { value: "xingxiu", label: "星秀", h: 1663, d: { t: 2, id: 1008 } },
  { value: "dating", label: "交友", b: { p: 14, a: 818 }, h: 4079, d: { t: 2, id: 1221 } },
  { value: "ent", label: "娱乐", b: { p: 1, a: 0 }, h: 100022, d: { t: 1, id: 2 } },
  { value: "vtuber", label: "虚拟主播", b: { p: 9, a: 0 }, h: 6055 },
  { value: "acg", label: "二次元", b: { p: 1, a: 530 }, h: 2633, d: { t: 2, id: 174 } },
  { value: "sports", label: "体育", b: { p: 10, a: 628 }, h: 2356, d: { t: 2, id: 517 } },
];

const FALLBACK_BILI_CATEGORIES = [
  { value: "b:2_0", label: "网游" },
  { value: "b:3_0", label: "手游" },
  { value: "b:6_0", label: "单机游戏" },
  { value: "b:9_0", label: "虚拟主播" },
  { value: "b:1_0", label: "娱乐" },
  { value: "b:5_0", label: "电台" },
  { value: "b:10_0", label: "生活" },
  { value: "b:2_86", label: "英雄联盟" },
  { value: "b:3_35", label: "王者荣耀" },
  { value: "b:2_329", label: "无畏契约" },
  { value: "b:2_878", label: "三角洲行动" },
  { value: "b:2_89", label: "CS2" },
  { value: "b:6_236", label: "主机游戏" },
  { value: "b:1_145", label: "颜值" },
  { value: "b:10_368", label: "户外" },
  { value: "b:1_21", label: "唱见" },
  { value: "b:6_216", label: "我的世界" },
  { value: "b:2_92", label: "DOTA2" },
];

const FALLBACK_HUYA_CATEGORIES = [
  { value: "h:1", label: "英雄联盟" },
  { value: "h:2336", label: "王者荣耀" },
  { value: "h:100032", label: "主机游戏" },
  { value: "h:2135", label: "一起看" },
  { value: "h:1663", label: "星秀" },
  { value: "h:100022", label: "娱乐" },
  { value: "h:3203", label: "和平精英" },
  { value: "h:9449", label: "三角洲行动" },
  { value: "h:5485", label: "云顶之弈" },
  { value: "h:2165", label: "户外" },
  { value: "h:5937", label: "无畏契约" },
  { value: "h:4079", label: "交友" },
  { value: "h:2356", label: "体育" },
  { value: "h:1732", label: "我的世界" },
  { value: "h:4", label: "穿越火线" },
  { value: "h:862", label: "CS2" },
  { value: "h:7185", label: "金铲铲之战" },
  { value: "h:2168", label: "颜值" },
];

const FALLBACK_DOUYU_CATEGORIES = [
  { value: "d:2_1", label: "英雄联盟" },
  { value: "d:2_181", label: "王者荣耀" },
  { value: "d:2_350", label: "和平精英" },
  { value: "d:2_19", label: "主机游戏" },
  { value: "d:2_4133", label: "三角洲行动" },
  { value: "d:2_1554", label: "无畏契约" },
  { value: "d:2_6", label: "CS2" },
  { value: "d:2_3", label: "DOTA2" },
  { value: "d:2_2", label: "炉石传说" },
  { value: "d:2_33", label: "穿越火线" },
  { value: "d:2_917", label: "云顶之弈" },
  { value: "d:2_124", label: "户外" },
  { value: "d:1_8", label: "颜值" },
  { value: "d:2_208", label: "一起看" },
  { value: "d:2_1008", label: "星秀" },
  { value: "d:2_174", label: "二次元" },
  { value: "d:1_1", label: "网游竞技" },
  { value: "d:1_9", label: "手游休闲" },
  { value: "d:1_15", label: "单机热游" },
  { value: "d:1_2", label: "娱乐天地" },
];

async function getBilibiliCategories() {
  const cached = kvGet(KV_CAT_BILI, null);
  if (Array.isArray(cached) && cached.length) return cached;
  try {
    const json = await fetchJson("https://api.live.bilibili.com/room/v1/Area/getList?show_pinyin=1", {
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://live.bilibili.com/" },
      timeoutMs: 8000,
    });
    const parents = (json && json.code === 0 && Array.isArray(json.data) && json.data) || [];
    if (!parents.length) return FALLBACK_BILI_CATEGORIES;

    const out = [];
    const seen = new Set();
    const add = (value, label) => {
      const lbl = String(label || "").trim();
      if (!value || !lbl || seen.has(value) || seen.has(`lbl:${lbl}`)) return;
      seen.add(value);
      seen.add(`lbl:${lbl}`);
      out.push({ value, label: lbl });
    };

    // Parent areas first (each has rich paginated rooms across all its sub-areas)
    const preferredParentIds = [2, 3, 6, 9, 1, 5, 10, 11, 13];
    const parentById = new Map();
    for (const p of parents) parentById.set(Number(p.id), p);
    for (const pid of preferredParentIds) {
      const p = parentById.get(pid);
      if (p && p.name) add(`b:${pid}_0`, p.name);
    }
    // Top popular sub-areas across main parents
    const hotSubNames = [
      "英雄联盟", "王者荣耀", "无畏契约", "三角洲行动", "和平精英", "主机游戏",
      "CS2", "DOTA2", "lol云顶之弈", "金铲铲之战", "我的世界", "颜值", "户外", "唱见", "舞见", "APEX英雄",
    ];
    const subByName = new Map();
    for (const p of parents) {
      for (const s of p.list || []) {
        if (s && s.name && s.id && s.parent_id && !subByName.has(s.name)) {
          subByName.set(s.name, { pid: s.parent_id, id: s.id, name: s.name });
        }
      }
    }
    for (const name of hotSubNames) {
      const hit = subByName.get(name);
      if (hit) add(`b:${hit.pid}_${hit.id}`, hit.name);
    }
    // Fill remaining slots up to 24 with top sub-areas from major parents
    for (const pid of [2, 3, 6, 1, 9]) {
      const p = parentById.get(pid);
      if (!p || !Array.isArray(p.list)) continue;
      for (const s of p.list.slice(0, 4)) {
        if (out.length >= 24) break;
        if (s && s.id && s.name) add(`b:${pid}_${s.id}`, s.name);
      }
      if (out.length >= 24) break;
    }
    if (out.length) {
      try { kvSet(KV_CAT_BILI, out, 1800); } catch { /* ignore */ }
      return out;
    }
  } catch {
    // Fallback below
  }
  return FALLBACK_BILI_CATEGORIES;
}

async function getHuyaCategories() {
  const cached = kvGet(KV_CAT_HUYA, null);
  if (Array.isArray(cached) && cached.length) return cached;
  try {
    const bussTypes = [1, 2, 3, 8];
    const resList = await host.fetch(
      bussTypes.map((bt) => ({
        url: `https://live.cdn.huya.com/liveconfig/game/bussLive?bussType=${bt}`,
        headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.huya.com/" },
        timeoutMs: 8000,
      }))
    );
    const byGid = new Map();
    for (const res of resList) {
      if (!res || !res.ok) continue;
      try {
        const json = await res.json();
        const rows = (json && Array.isArray(json.data) && json.data) || [];
        for (const row of rows) {
          const gid = Number(row && row.gid);
          const name = String((row && row.gameFullName) || "").trim();
          const profileNum = Number((row && row.profileNum) || 0);
          const totalCount = Number((row && row.totalCount) || 0);
          if (!gid || !name || profileNum <= 0) continue;
          const prev = byGid.get(gid);
          if (!prev || totalCount > prev.totalCount) {
            byGid.set(gid, { gid, name, totalCount, profileNum });
          }
        }
      } catch {
        // Skip failed bussType
      }
    }
    const sorted = Array.from(byGid.values())
      .sort((a, b) => b.totalCount - a.totalCount)
      .slice(0, 24)
      .map((item) => ({ value: `h:${item.gid}`, label: item.name }));
    if (sorted.length) {
      try { kvSet(KV_CAT_HUYA, sorted, 1800); } catch { /* ignore */ }
      return sorted;
    }
  } catch {
    // Fallback below
  }
  return FALLBACK_HUYA_CATEGORIES;
}

async function getDouyuCategories() {
  const cached = kvGet(KV_CAT_DOUYU, null);
  if (Array.isArray(cached) && cached.length) return cached;
  try {
    const [hotRes, allRes] = await host.fetch([
      {
        url: "https://www.douyu.com/japi/weblist/apinc/header/cate",
        headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.douyu.com/" },
        timeoutMs: 8000,
      },
      {
        url: "https://m.douyu.com/api/cate/list",
        headers: { "User-Agent": DESKTOP_UA, Referer: "https://m.douyu.com/" },
        timeoutMs: 8000,
      },
    ]);

    const out = [];
    const seen = new Set();
    const add = (value, label) => {
      const lbl = String(label || "").trim();
      if (!value || !lbl || seen.has(value) || seen.has(`lbl:${lbl}`)) return;
      seen.add(value);
      seen.add(`lbl:${lbl}`);
      out.push({ value, label: lbl });
    };

    // Official hot categories from Douyu header
    if (hotRes && hotRes.ok) {
      try {
        const hj = await hotRes.json();
        const groups = (hj && hj.data && Array.isArray(hj.data.cateList) && hj.data.cateList) || [];
        for (const g of groups) {
          for (const item of g.list || []) {
            if (item && item.tagId && item.name) {
              add(`d:2_${item.tagId}`, item.name);
            }
          }
        }
      } catch {
        // Ignore
      }
    }

    // Major parent categories + popular sub-categories from m.douyu.com
    if (allRes && allRes.ok) {
      try {
        const aj = await allRes.json();
        const c2 = (aj && aj.data && Array.isArray(aj.data.cate2Info) && aj.data.cate2Info) || [];
        const c1 = (aj && aj.data && Array.isArray(aj.data.cate1Info) && aj.data.cate1Info) || [];
        const priorityNames = [
          "英雄联盟", "王者荣耀", "和平精英", "主机游戏", "三角洲行动", "无畏契约",
          "CS2", "DOTA2", "炉石传说", "穿越火线", "lol云顶之弈", "金铲铲之战",
          "户外", "颜值", "一起看", "星秀", "二次元", "交友", "我的世界",
        ];
        const byName = new Map();
        for (const x of c2) {
          if (x && x.cate2Name && x.cate2Id && !byName.has(x.cate2Name)) {
            byName.set(x.cate2Name, x.cate2Id);
          }
        }
        for (const name of priorityNames) {
          if (out.length >= 20) break;
          const id = byName.get(name);
          if (id) add(`d:2_${id}`, name);
        }
        for (const p of c1) {
          if (out.length >= 24) break;
          if (p && p.cate1Id && p.cate1Name && [1, 9, 15, 2, 8].includes(Number(p.cate1Id))) {
            add(`d:1_${p.cate1Id}`, p.cate1Name);
          }
        }
      } catch {
        // Ignore
      }
    }

    if (out.length) {
      try { kvSet(KV_CAT_DOUYU, out, 1800); } catch { /* ignore */ }
      return out;
    }
  } catch {
    // Fallback below
  }
  return FALLBACK_DOUYU_CATEGORIES;
}

async function getPlatformCategories(platform) {
  if (platform === "all") {
    return ALL_PLATFORM_CATEGORIES.map((c) => ({ value: c.value, label: c.label }));
  }
  if (platform === "bilibili") return await getBilibiliCategories();
  if (platform === "huya") return await getHuyaCategories();
  if (platform === "douyu") return await getDouyuCategories();
  return [];
}

function parseBilibiliRoomsJson(json) {
  if (!json || json.code !== 0) return { rooms: [], hasMore: false };
  const rows = Array.isArray(json.data) ? json.data : Object.values(json.data || {});
  return {
    rooms: rows
      .filter((r) => r && r.roomid)
      .map((r) => makeRoomCard("bilibili", r.roomid, r.title, r.uname, r.user_cover || r.cover, r.area_name, r.online)),
    hasMore: rows.length >= 16,
  };
}

function parseHuyaRoomsJson(json, reqPage) {
  const rows = (json && json.data && Array.isArray(json.data.datas) && json.data.datas) || [];
  const page = Number((json && json.data && json.data.page) || reqPage || 1);
  const totalPage = Number((json && json.data && json.data.totalPage) || 1);
  return {
    rooms: rows
      .filter((r) => r && (r.profileRoom || r.rid))
      .map((r) =>
        makeRoomCard(
          "huya",
          r.profileRoom || r.rid,
          r.introduction || r.roomName,
          r.nick,
          r.screenshot,
          r.gameFullName,
          r.totalCount
        )
      ),
    hasMore: rows.length > 0 && page < totalPage,
  };
}

function parseDouyuRoomsJson(json, reqPage) {
  const rows = (json && json.data && Array.isArray(json.data.rl) && json.data.rl) || [];
  const pgcnt = Number((json && json.data && json.data.pgcnt) || 1);
  const curPage = Math.max(1, Number((json && json.data && json.data.nowPage) || reqPage || 1));
  return {
    rooms: rows
      .filter((r) => r && r.rid)
      .map((r) =>
        makeRoomCard(
          "douyu",
          r.rid,
          r.rn,
          r.nn,
          r.rs16 || r.room_pic,
          r.c2name || r.cate_name || r.second_lvl_name,
          r.ol
        )
      ),
    hasMore: rows.length > 0 && curPage < pgcnt,
  };
}

function parseSinglePlatformCategorySpec(platform, category) {
  const raw = String(category || "").trim();
  if (!raw) return null;
  if (platform === "bilibili") {
    const m = raw.match(/^b:(\d+)_(\d+)$/);
    if (m) return { p: Number(m[1]), a: Number(m[2]) };
  } else if (platform === "huya") {
    const m = raw.match(/^h:(\d+)$/);
    if (m) return Number(m[1]);
  } else if (platform === "douyu") {
    const m = raw.match(/^d:([12])_(\d+)$/);
    if (m) return { t: Number(m[1]), id: Number(m[2]) };
  }
  return null;
}

function buildPlazaRequest(platform, page, catSpec) {
  const safePage = Math.max(1, Math.min(50, Number(page) || 1));
  if (platform === "bilibili") {
    const parentId = catSpec && Number.isFinite(catSpec.p) ? catSpec.p : 0;
    const areaId = catSpec && Number.isFinite(catSpec.a) ? catSpec.a : 0;
    return {
      url: `https://api.live.bilibili.com/room/v1/Area/getRoomList?platform=web&parent_area_id=${parentId}&area_id=${areaId}&sort_type=online&page=${safePage}&page_size=24`,
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://live.bilibili.com/" },
      timeoutMs: 10000,
    };
  }
  if (platform === "huya") {
    const gidParam = catSpec ? `&gameId=${encodeURIComponent(String(catSpec))}` : "";
    return {
      url: `https://www.huya.com/cache.php?m=LiveList&do=getLiveListByPage${gidParam}&tagAll=0&page=${safePage}`,
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.huya.com/" },
      timeoutMs: 10000,
    };
  }
  const dirKey = catSpec && catSpec.t && catSpec.id ? `${catSpec.t}_${catSpec.id}` : "0_0";
  return {
    url: `https://www.douyu.com/gapi/rkc/directory/mixList/${dirKey}/${safePage}`,
    headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.douyu.com/" },
    timeoutMs: 10000,
  };
}

function parsePlazaResponse(platform, json, reqPage) {
  if (platform === "bilibili") return parseBilibiliRoomsJson(json);
  if (platform === "huya") return parseHuyaRoomsJson(json, reqPage);
  if (platform === "douyu") return parseDouyuRoomsJson(json, reqPage);
  return { rooms: [], hasMore: false };
}

function computeUpstreamSlice(platform, uiPage, sliceSize) {
  const upPageSize = platform === "bilibili" ? 24 : 120;
  const safeUiPage = Math.max(1, Number(uiPage) || 1);
  const globalStart = (safeUiPage - 1) * sliceSize;
  return {
    upPage: Math.floor(globalStart / upPageSize) + 1,
    offset: globalStart % upPageSize,
  };
}

function sliceUpstreamResult(parsed, offset, sliceSize) {
  const rows = parsed.rooms || [];
  const chunk = rows.slice(offset, offset + sliceSize);
  const hasMore = offset + sliceSize < rows.length || (rows.length > 0 && Boolean(parsed.hasMore));
  return { rooms: chunk, hasMore };
}

async function fetchPlazaRooms(platform, uiPage, sort, category) {
  const safeUiPage = Math.max(1, Number(uiPage) || 1);

  if (platform === "all") {
    let targets = [];
    const catKey = String(category || "").trim();
    if (!catKey) {
      targets = PLAZA_PLATFORM_IDS.map((pid) => ({ pid, catSpec: null }));
    } else {
      const catDef = ALL_PLATFORM_CATEGORIES.find((c) => c.value === catKey || c.label === catKey);
      if (catDef) {
        if (catDef.b) targets.push({ pid: "bilibili", catSpec: catDef.b });
        if (catDef.h) targets.push({ pid: "huya", catSpec: catDef.h });
        if (catDef.d) targets.push({ pid: "douyu", catSpec: catDef.d });
      } else {
        targets = PLAZA_PLATFORM_IDS.map((pid) => ({ pid, catSpec: null }));
      }
    }

    // 12 and 24 both divide Bilibili(24), Huya(120), and Douyu(120) evenly so no room is skipped.
    const sliceSize = targets.length >= 2 ? 12 : 24;
    const plan = targets.map((t) => {
      const sl = computeUpstreamSlice(t.pid, safeUiPage, sliceSize);
      return {
        pid: t.pid,
        catSpec: t.catSpec,
        upPage: sl.upPage,
        offset: sl.offset,
        req: buildPlazaRequest(t.pid, sl.upPage, t.catSpec),
      };
    });

    const responses = await host.fetch(plan.map((p) => p.req));
    const perPlatform = [];
    let anyMore = false;

    for (let i = 0; i < plan.length; i++) {
      const item = plan[i];
      const res = responses[i];
      if (!res || !res.ok) continue;
      try {
        const json = await res.json();
        const parsed = parsePlazaResponse(item.pid, json, item.upPage);
        const sliced = sliceUpstreamResult(parsed, item.offset, sliceSize);
        if (sliced.hasMore) anyMore = true;
        if (sliced.rooms.length) perPlatform.push(sliced.rooms);
      } catch {
        // Skip failed platform
      }
    }

    let merged = [];
    if (sort === "platform") {
      for (const list of perPlatform) merged = merged.concat(list);
    } else {
      const maxLen = perPlatform.reduce((m, l) => Math.max(m, l.length), 0);
      for (let idx = 0; idx < maxLen; idx++) {
        for (const list of perPlatform) {
          if (idx < list.length) merged.push(list[idx]);
        }
      }
    }

    const seen = new Set();
    const deduped = [];
    for (const room of merged) {
      if (!room || !room.id || seen.has(room.id)) continue;
      seen.add(room.id);
      deduped.push(room);
    }
    return { rooms: deduped, hasMore: anyMore };
  }

  const catSpec = parseSinglePlatformCategorySpec(platform, category);
  const sliceSize = 24;
  const sl = computeUpstreamSlice(platform, safeUiPage, sliceSize);
  const req = buildPlazaRequest(platform, sl.upPage, catSpec);
  const json = await fetchJson(req.url, { headers: req.headers, timeoutMs: req.timeoutMs });
  const parsed = parsePlazaResponse(platform, json, sl.upPage);
  const sliced = sliceUpstreamResult(parsed, sl.offset, sliceSize);

  // Guard against slightly short upstream pages (e.g. 95 rooms on a 120-size page while pgcnt > upPage)
  if (!sliced.rooms.length && parsed.rooms.length > 0 && parsed.hasMore && sl.offset >= parsed.rooms.length) {
    const nextReq = buildPlazaRequest(platform, sl.upPage + 1, catSpec);
    const nextJson = await fetchJson(nextReq.url, { headers: nextReq.headers, timeoutMs: nextReq.timeoutMs });
    const nextParsed = parsePlazaResponse(platform, nextJson, sl.upPage + 1);
    return sliceUpstreamResult(nextParsed, 0, sliceSize);
  }
  return sliced;
}

async function getBilibiliSearchCookie(force) {
  const userCookie = getPlatformCookie("bilibili");
  if (userCookie) return userCookie;
  if (!force) {
    const cached = kvGet(KV_BILI_SEARCH_COOKIE, "");
    if (cached) return cached;
  }
  try {
    const json = await fetchJson("https://api.bilibili.com/x/frontend/finger/spi", {
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.bilibili.com/" },
      timeoutMs: 6000,
    });
    const b3 = String((json && json.data && json.data.b_3) || "").trim();
    const b4 = String((json && json.data && json.data.b_4) || "").trim();
    const val = [b3 && `buvid3=${b3}`, b4 && `buvid4=${b4}`].filter(Boolean).join("; ");
    if (val) {
      kvSet(KV_BILI_SEARCH_COOKIE, val, 1200);
      return val;
    }
  } catch {
    // Ignore
  }
  return "";
}

async function searchBilibili(keyword, page) {
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=live_room&keyword=${encodeURIComponent(keyword)}&page=${page}`;
  const doReq = async (jar) =>
    fetchJson(url, {
      headers: Object.assign(
        { "User-Agent": DESKTOP_UA, Referer: `https://search.bilibili.com/live?keyword=${encodeURIComponent(keyword)}` },
        jar ? { Cookie: jar } : {}
      ),
      timeoutMs: 9000,
    });
  let json = await doReq(await getBilibiliSearchCookie(false));
  if (json && json.code === -412) {
    json = await doReq(await getBilibiliSearchCookie(true));
  }
  if (!json || json.code !== 0) {
    return { rooms: [], hasMore: false };
  }
  const rawRows = (json.data && json.data.result && (json.data.result.live_room || json.data.result)) || [];
  const list = Array.isArray(rawRows) ? rawRows : Object.values(rawRows);
  const rooms = list
    .filter((r) => r && Number(r.live_status) === 1 && r.roomid)
    .map((r) =>
      makeRoomCard(
        "bilibili",
        r.roomid,
        stripHtml(r.title),
        r.uname,
        r.user_cover || r.pic || r.cover,
        stripHtml(r.cate_name),
        r.online
      )
    );
  return { rooms, hasMore: page < Number((json.data && json.data.numPages) || 1) };
}

function parseHuyaSearchHtml(html) {
  const blocks = [];
  const re = /<li class="game-live-item">([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    blocks.push(m[1]);
  }
  const seen = new Set();
  const rooms = [];
  for (const block of blocks) {
    const ridMatch = block.match(/https?:\/\/(?:www\.)?huya\.com\/(\d+)/);
    const roomId = ridMatch && ridMatch[1];
    if (!roomId || seen.has(roomId)) continue;
    seen.add(roomId);
    const cover = (block.match(/<img[^>]+src="([^"]+)"/) || [])[1] || "";
    const title =
      (block.match(/<a[^>]+class="title[^"]*"[^>]*title="([^"]*)"/) || [])[1] ||
      (block.match(/<img[^>]+alt="([^"]*)"/) || [])[1] ||
      "";
    const anchor = (block.match(/<i class="nick" title="([^"]*)"/) || [])[1] || "";
    const category = (block.match(/<span class="game-type fr"><a[^>]+title="([^"]*)"/) || [])[1] || "";
    const online = parseOnlineCount((block.match(/<i class="js-num">([^<]*)<\/i>/) || [])[1] || "");
    rooms.push(
      makeRoomCard(
        "huya",
        roomId,
        decodeHtml(title),
        decodeHtml(anchor),
        decodeHtml(cover),
        decodeHtml(category),
        online
      )
    );
  }
  return { rooms, hasMore: false };
}

async function searchHuya(keyword) {
  const html = await fetchText(`https://www.huya.com/search?hsk=${encodeURIComponent(keyword)}`, {
    headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.huya.com/" },
    timeoutMs: 9000,
  });
  return parseHuyaSearchHtml(html);
}

async function searchDouyu(keyword, page) {
  const json = await fetchJson(
    `https://www.douyu.com/japi/search/api/searchShow?kw=${encodeURIComponent(keyword)}&page=${page}&pageSize=20`,
    { headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.douyu.com/" }, timeoutMs: 9000 }
  );
  const rows = ((json && json.data && json.data.relateShow) || []).filter((r) => r && r.isLive !== 0 && r.rid);
  const pageSize = Number((json && json.data && json.data.pageSize) || 20);
  const total = Number((json && json.data && json.data.total) || 0);
  return {
    rooms: rows.map((r) =>
      makeRoomCard("douyu", r.rid, r.roomName, r.nickName, r.roomSrc, r.cateName, r.hot)
    ),
    hasMore: total > 0 ? page * pageSize < total : rows.length >= pageSize,
  };
}

async function searchAcrossPlatforms(platform, keyword, page) {
  const safePage = Math.max(1, Math.min(20, Number(page) || 1));
  if (platform === "bilibili") return await searchBilibili(keyword, safePage);
  if (platform === "huya") return safePage === 1 ? await searchHuya(keyword) : { rooms: [], hasMore: false };
  if (platform === "douyu") return await searchDouyu(keyword, safePage);

  // Aggregated search across Bilibili, Huya, Douyu in parallel via host.fetch batch
  const biliCookie = await getBilibiliSearchCookie(false);
  const batch = [
    {
      url: `https://api.bilibili.com/x/web-interface/search/type?search_type=live_room&keyword=${encodeURIComponent(keyword)}&page=${safePage}`,
      headers: Object.assign(
        { "User-Agent": DESKTOP_UA, Referer: `https://search.bilibili.com/live?keyword=${encodeURIComponent(keyword)}` },
        biliCookie ? { Cookie: biliCookie } : {}
      ),
      timeoutMs: 9000,
    },
    {
      url: `https://www.douyu.com/japi/search/api/searchShow?kw=${encodeURIComponent(keyword)}&page=${safePage}&pageSize=12`,
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.douyu.com/" },
      timeoutMs: 9000,
    },
  ];
  if (safePage === 1) {
    batch.push({
      url: `https://www.huya.com/search?hsk=${encodeURIComponent(keyword)}`,
      headers: { "User-Agent": DESKTOP_UA, Referer: "https://www.huya.com/" },
      timeoutMs: 9000,
    });
  }

  const resList = await host.fetch(batch);
  const groups = [];
  let hasMore = false;

  // Bilibili
  if (resList[0] && resList[0].ok) {
    try {
      const json = await resList[0].json();
      if (json && json.code === 0) {
        const rawRows = (json.data && json.data.result && (json.data.result.live_room || json.data.result)) || [];
        const list = Array.isArray(rawRows) ? rawRows : Object.values(rawRows);
        const rooms = list
          .filter((r) => r && Number(r.live_status) === 1 && r.roomid)
          .slice(0, 12)
          .map((r) =>
            makeRoomCard("bilibili", r.roomid, stripHtml(r.title), r.uname, r.user_cover || r.pic || r.cover, stripHtml(r.cate_name), r.online)
          );
        if (rooms.length) groups.push(rooms);
        if (safePage < Number((json.data && json.data.numPages) || 1)) hasMore = true;
      }
    } catch {
      // Skip
    }
  }

  // Douyu
  if (resList[1] && resList[1].ok) {
    try {
      const json = await resList[1].json();
      const rows = ((json && json.data && json.data.relateShow) || []).filter((r) => r && r.isLive !== 0 && r.rid);
      const rooms = rows.slice(0, 12).map((r) => makeRoomCard("douyu", r.rid, r.roomName, r.nickName, r.roomSrc, r.cateName, r.hot));
      if (rooms.length) groups.push(rooms);
      const total = Number((json && json.data && json.data.total) || 0);
      if (total > safePage * 12) hasMore = true;
    } catch {
      // Skip
    }
  }

  // Huya (page 1 only)
  if (safePage === 1 && resList[2] && resList[2].ok) {
    try {
      const html = await resList[2].text();
      const parsed = parseHuyaSearchHtml(html);
      if (parsed.rooms.length) groups.push(parsed.rooms.slice(0, 12));
    } catch {
      // Skip
    }
  }

  const merged = [];
  const maxLen = groups.reduce((m, g) => Math.max(m, g.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      if (i < g.length) merged.push(g[i]);
    }
  }
  return { rooms: merged, hasMore };
}

// ==================== Favorites Live Status Batch Refresh ====================

async function enrichFavoritesWithLiveStatus(favorites) {
  if (!favorites.length) return [];
  const enriched = favorites.map((item) =>
    Object.assign({}, item, {
      cover: normalizeRoomCover(item.platform, item.cover),
      platformName: PLATFORMS[item.platform] ? PLATFORMS[item.platform].name : item.platform,
      favorited: true,
      live: item.live !== false,
    })
  );

  // Batch-check up to 24 followed rooms (chunks of 8 for host.fetch batch limit)
  const checkTargets = [];
  for (let i = 0; i < Math.min(enriched.length, 24); i++) {
    const it = enriched[i];
    if (it.platform === "bilibili" && /^\d+$/.test(it.roomId)) {
      checkTargets.push({
        idx: i,
        platform: "bilibili",
        req: {
          url: `https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${encodeURIComponent(it.roomId)}`,
          headers: { "User-Agent": DESKTOP_UA, Referer: "https://live.bilibili.com/" },
          timeoutMs: 5000,
        },
      });
    } else if (it.platform === "huya" && /^\d+$/.test(it.roomId)) {
      checkTargets.push({
        idx: i,
        platform: "huya",
        req: {
          url: `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(it.roomId)}`,
          headers: { "User-Agent": MOBILE_UA, Referer: "https://m.huya.com/" },
          timeoutMs: 5000,
        },
      });
    } else if (it.platform === "douyu" && /^\d+$/.test(it.roomId)) {
      checkTargets.push({
        idx: i,
        platform: "douyu",
        req: {
          url: `https://www.douyu.com/betard/${encodeURIComponent(it.roomId)}`,
          headers: { "User-Agent": DESKTOP_UA, Referer: `https://www.douyu.com/${it.roomId}` },
          timeoutMs: 5000,
        },
      });
    }
  }

  for (let off = 0; off < checkTargets.length; off += 8) {
    const slice = checkTargets.slice(off, off + 8);
    const resList = await host.fetch(slice.map((t) => t.req));
    for (let j = 0; j < slice.length; j++) {
      const target = slice[j];
      const res = resList[j];
      if (!res || !res.ok) continue;
      try {
        const json = await res.json();
        const item = enriched[target.idx];
        if (target.platform === "bilibili" && json && json.code === 0 && json.data) {
          const d = json.data;
          item.live = Number(d.live_status) === 1;
          if (d.title) item.title = d.title;
          if (d.user_cover || d.keyframe) item.cover = normalizeRoomCover("bilibili", d.user_cover || d.keyframe);
          if (d.area_name) item.category = d.area_name;
          item.online = parseOnlineCount(d.online);
        } else if (target.platform === "huya" && json && json.data) {
          const d = json.data;
          item.live = String(d.liveStatus || "").toUpperCase() === "ON";
          if (d.liveData && d.liveData.introduction) item.title = d.liveData.introduction;
          if (d.profileInfo && d.profileInfo.nick) item.anchor = d.profileInfo.nick;
          if (d.liveData && d.liveData.screenshot) item.cover = toHttps(d.liveData.screenshot);
          if (d.liveData && d.liveData.gameFullName) item.category = d.liveData.gameFullName;
          if (d.liveData && d.liveData.totalCount != null) item.online = parseOnlineCount(d.liveData.totalCount);
        } else if (target.platform === "douyu" && json && json.room) {
          const r = json.room;
          item.live = Number(r.show_status) === 1 && Number(r.videoLoop) !== 1;
          if (r.room_name) item.title = r.room_name;
          if (r.nickname) item.anchor = r.nickname;
          if (r.room_pic) item.cover = toHttps(r.room_pic);
          if (r.second_lvl_name || r.cate_name) item.category = r.second_lvl_name || r.cate_name;
          if (r.room_biz_all && r.room_biz_all.hot) item.online = parseOnlineCount(r.room_biz_all.hot);
        }
      } catch {
        // Ignore single status check error
      }
    }
  }

  enriched.sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return (b.online || 0) - (a.online || 0);
  });
  return enriched;
}

// ==================== Bilibili QR Login + Pure JS SVG QR Encoder ====================

async function fetchBilibiliProfile(cookie) {
  try {
    const nav = await fetchJson("https://api.bilibili.com/x/web-interface/nav", {
      headers: biliHeaders("https://www.bilibili.com/", cookie),
      timeoutMs: 5000,
    });
    const profile = nav && nav.data;
    if (profile && profile.isLogin) {
      return {
        ...(profile.uname ? { uname: String(profile.uname) } : {}),
        ...(profile.face ? { face: toHttps(profile.face) } : {}),
      };
    }
  } catch {
    // The cookie's UID is still available when nav fails.
  }
  return {};
}

async function getLatestAuthStatus() {
  const auth = getAuthStatusPayload();
  const bili = auth.platforms.find((entry) => entry.platform === "bilibili");
  if (!bili.fromSettings) return auth;

  try {
    const cookie = getSettingCookie("bilibili");
    const cacheKey = "cache:bili-settings-profile:" + sha256Hex(cookie);
    let profile = kvGet(cacheKey, null);
    if (!profile) {
      profile = await fetchBilibiliProfile(cookie);
      kvSet(cacheKey, profile, 600);
    }
    Object.assign(bili, profile);
    if (profile.uname) bili.accountHint = profile.uname;
  } catch {
    // Profile lookup and caching are optional.
  }
  return auth;
}

const QR_VERSION_SPECS_L = [
  { version: 1, totalCodewords: 26, ecCodewordsPerBlock: 7, group1Blocks: 1, group1DataCodewords: 19, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [] },
  { version: 2, totalCodewords: 44, ecCodewordsPerBlock: 10, group1Blocks: 1, group1DataCodewords: 34, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 18] },
  { version: 3, totalCodewords: 70, ecCodewordsPerBlock: 15, group1Blocks: 1, group1DataCodewords: 55, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 22] },
  { version: 4, totalCodewords: 100, ecCodewordsPerBlock: 20, group1Blocks: 1, group1DataCodewords: 80, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 26] },
  { version: 5, totalCodewords: 134, ecCodewordsPerBlock: 26, group1Blocks: 1, group1DataCodewords: 108, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 30] },
  { version: 6, totalCodewords: 172, ecCodewordsPerBlock: 18, group1Blocks: 2, group1DataCodewords: 68, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 34] },
  { version: 7, totalCodewords: 196, ecCodewordsPerBlock: 20, group1Blocks: 2, group1DataCodewords: 78, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecCodewordsPerBlock: 24, group1Blocks: 2, group1DataCodewords: 97, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecCodewordsPerBlock: 30, group1Blocks: 2, group1DataCodewords: 116, group2Blocks: 0, group2DataCodewords: 0, alignmentCenters: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecCodewordsPerBlock: 18, group1Blocks: 2, group1DataCodewords: 68, group2Blocks: 2, group2DataCodewords: 69, alignmentCenters: [6, 28, 50] },
];

const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_GF_EXP[i] = x;
    QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
})();

function renderQrSvgDataUrl(text) {
  const bytes = textEncoder.encode(String(text || ""));
  let spec = null;
  for (const s of QR_VERSION_SPECS_L) {
    const totalData = s.group1Blocks * s.group1DataCodewords + s.group2Blocks * s.group2DataCodewords;
    const countBits = s.version >= 10 ? 16 : 8;
    const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
    if (bytes.length <= maxBytes) {
      spec = s;
      break;
    }
  }
  if (!spec) throw new Error("QR payload too long");

  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]]);
  const rsRem = (data, deg) => {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < deg; i++) {
      const next = new Uint8Array(poly.length + 1);
      const root = QR_GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    const rem = new Uint8Array(deg);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[deg - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < deg; j++) rem[j] ^= gfMul(poly[j + 1], factor);
      }
    }
    return rem;
  };

  const totalData = spec.group1Blocks * spec.group1DataCodewords + spec.group2Blocks * spec.group2DataCodewords;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(4, 4);
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
  const termLen = Math.min(4, totalData * 8 - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCw = new Uint8Array(totalData);
  let bi = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    dataCw[bi++] = b;
  }
  const pads = [0xec, 0x11];
  for (let p = 0; bi < totalData; p++) dataCw[bi++] = pads[p & 1];

  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (let i = 0; i < spec.group1Blocks; i++) {
    const sl = dataCw.subarray(off, off + spec.group1DataCodewords);
    off += spec.group1DataCodewords;
    dataBlocks.push(sl);
    ecBlocks.push(rsRem(sl, spec.ecCodewordsPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const sl = dataCw.subarray(off, off + spec.group2DataCodewords);
    off += spec.group2DataCodewords;
    dataBlocks.push(sl);
    ecBlocks.push(rsRem(sl, spec.ecCodewordsPerBlock));
  }
  const fullCw = new Uint8Array(spec.totalCodewords);
  let oi = 0;
  const maxD = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
  for (let col = 0; col < maxD; col++) {
    for (const blk of dataBlocks) if (col < blk.length) fullCw[oi++] = blk[col];
  }
  for (let col = 0; col < spec.ecCodewordsPerBlock; col++) {
    for (const blk of ecBlocks) fullCw[oi++] = blk[col];
  }

  const size = 17 + spec.version * 4;
  const base = new Uint8Array(size * size);
  const fnMask = new Uint8Array(size * size);
  const setFn = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    fnMask[r * size + c] = 1;
  };
  const drawFinder = (tr, lc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr, c = lc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inO = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onB = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inI = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inO && (onB || inI));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  const centers = spec.alignmentCenters;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) continue;
      const cr = centers[i], cc = centers[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) setFn(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    }
  }
  for (let i = 8; i < size - 8; i++) {
    if (!fnMask[6 * size + i]) setFn(6, i, i % 2 === 0);
    if (!fnMask[i * size + 6]) setFn(i, 6, i % 2 === 0);
  }
  setFn(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (!fnMask[8 * size + i]) setFn(8, i, false);
    if (!fnMask[i * size + 8]) setFn(i, 8, false);
  }
  for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFn(size - 1 - i, 8, false);

  if (spec.version >= 7) {
    let rem = spec.version << 12;
    for (let b = 17; b >= 12; b--) if ((rem >>> b) & 1) rem ^= 0x1f25 << (b - 12);
    const vBits = (spec.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = (i % 3) + size - 11;
      setFn(b, a, bit);
      setFn(a, b, bit);
    }
  }

  let bitIdx = 0;
  const totalBits = fullCw.length * 8;
  let upward = true;
  for (let rc = size - 1; rc >= 1; rc -= 2) {
    if (rc === 6) rc = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rc - dc;
        if (fnMask[r * size + c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((fullCw[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        base[r * size + c] = dark ? 1 : 0;
      }
    }
    upward = !upward;
  }

  // Mask 0 with Level L format bits
  const mask = 0;
  const grid = new Uint8Array(base);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const idx = r * size + c;
      if (!fnMask[idx] && (r + c) % 2 === 0) grid[idx] ^= 1;
    }
  }
  const fData = (1 << 3) | mask;
  let fRem = fData << 10;
  for (let b = 14; b >= 10; b--) if ((fRem >>> b) & 1) fRem ^= 0x537 << (b - 10);
  const fBits = ((fData << 10) | fRem) ^ 0x5412;
  const fb = (i) => (fBits >>> i) & 1;
  const tl = [
    [8, 0, 14], [8, 1, 13], [8, 2, 12], [8, 3, 11], [8, 4, 10], [8, 5, 9], [8, 7, 8], [8, 8, 7],
    [7, 8, 6], [5, 8, 5], [4, 8, 4], [3, 8, 3], [2, 8, 2], [1, 8, 1], [0, 8, 0],
  ];
  for (const [r, c, b] of tl) grid[r * size + c] = fb(b);
  for (let i = 0; i < 7; i++) grid[(size - 1 - i) * size + 8] = fb(14 - i);
  for (let i = 0; i < 8; i++) grid[8 * size + (size - 8 + i)] = fb(7 - i);

  const margin = 4;
  const viewSize = size + margin * 2;
  const parts = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!grid[r * size + c]) {
        c++;
        continue;
      }
      let run = 1;
      while (c + run < size && grid[r * size + c + run]) run++;
      parts.push(`M${c + margin} ${r + margin}h${run}v1h-${run}z`);
      c += run;
    }
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges">` +
    `<rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/>` +
    `<path d="${parts.join("")}" fill="#111318"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ==================== Stream Session & HLS Rewriting ====================

function saveStreamSession(sessionObj) {
  const sid = host.crypto.randomHex(12);
  kvSet(`stream:${sid}`, Object.assign({ resolvedAt: Date.now() }, sessionObj), 3600);
  return sid;
}

function loadStreamSession(sid) {
  if (!sid) return null;
  return kvGet(`stream:${sid}`, null);
}

function chooseProtocol(resolved, requestedProtocol) {
  const pref = requestedProtocol || String(getSetting("streamProtocol", "flv"));
  if (pref === "hls" && resolved.hlsUrl) return "hls";
  if (resolved.flvUrl) return "flv";
  if (resolved.hlsUrl) return "hls";
  return "flv";
}

function buildSignedStreamUrl(protocol, query, ttlSec) {
  if (protocol === "hls") {
    return host.serve.signUrl("hls", query, { pathSuffix: "index.m3u8", ttlSec: ttlSec || 7200 });
  }
  return host.serve.signUrl("stream", query, { pathSuffix: "live.flv", ttlSec: ttlSec || 7200 });
}

function guessSegmentSuffix(urlStr) {
  try {
    const pathname = new URL(urlStr).pathname.toLowerCase();
    const base = pathname.split("/").pop() || "";
    if (/^[a-z0-9._-]{1,64}\.(ts|m4s|mp4|aac|key|bin)$/i.test(base)) return base;
    if (pathname.endsWith(".m4s")) return "seg.m4s";
    if (pathname.endsWith(".mp4")) return "init.mp4";
    if (pathname.endsWith(".aac")) return "seg.aac";
  } catch {
    // Ignore
  }
  return "seg.ts";
}

function isM3u8Url(urlStr) {
  try {
    return /\.m3u8(?:$|\?)/i.test(new URL(urlStr).pathname);
  } catch {
    return /\.m3u8(?:$|\?)/i.test(String(urlStr || ""));
  }
}

function rewriteHlsPlaylist(text, baseUrl, sid) {
  const signRef = (rawUri) => {
    let abs;
    try {
      abs = new URL(rawUri, baseUrl).toString();
    } catch {
      return rawUri;
    }
    if (!/^https?:\/\//i.test(abs)) return rawUri;
    if (isM3u8Url(abs)) {
      return host.serve.signUrl("hls", { sid, src: abs }, { pathSuffix: "variant.m3u8", ttlSec: 3600 });
    }
    return host.serve.signUrl("seg", { sid, src: abs }, { pathSuffix: guessSegmentSuffix(abs), ttlSec: 3600 });
  };

  return String(text || "")
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${signRef(uri)}"`);
      }
      return signRef(trimmed);
    })
    .join("\n");
}

async function resolveSessionForServe(req) {
  const sid = String((req.query && req.query.sid) || "").trim();
  if (sid) {
    const existing = loadStreamSession(sid);
    if (existing && (existing.flvUrl || existing.hlsUrl)) {
      return { sid, session: existing };
    }
  }

  // Lazy resolution for channel-zapping sibling URLs (p + r)
  const platform = String((req.query && req.query.p) || "").trim().toLowerCase();
  const roomId = String((req.query && req.query.r) || "").trim();
  if (!platform || !roomId || !PLATFORMS[platform]) {
    return null;
  }
  const cacheKey = `lazy:${platform}:${roomId}:${req.query.q || ""}:${req.query.l || ""}`;
  const cachedSid = kvGet(cacheKey, "");
  if (cachedSid) {
    const cachedSession = loadStreamSession(cachedSid);
    if (cachedSession && Date.now() - (cachedSession.resolvedAt || 0) < 90000) {
      return { sid: cachedSid, session: cachedSession };
    }
  }

  const resolved = await resolveStream({
    platform,
    roomId,
    roomUrl: req.query.ru || canonicalRoomUrl(platform, roomId),
    qualityId: req.query.q || undefined,
    lineId: req.query.l || undefined,
    autoHighestQuality: Boolean(getSetting("autoHighestQuality", true)),
    protocol: String(getSetting("streamProtocol", "flv")),
  });
  if (!resolved.ok) return null;

  const session = {
    platform: resolved.platform,
    roomId: resolved.roomId,
    roomUrl: req.query.ru || canonicalRoomUrl(resolved.platform, resolved.roomId),
    qualityId: req.query.q || "",
    lineId: req.query.l || "",
    flvUrl: resolved.flvUrl || "",
    hlsUrl: resolved.hlsUrl || "",
    headers: resolved.headers || { "User-Agent": DESKTOP_UA, Referer: resolved.referer || "" },
  };
  const newSid = saveStreamSession(session);
  kvSet(cacheKey, newSid, 90);
  return { sid: newSid, session };
}

// ==================== Exported Actions ====================

const actions = {
  async listRooms(payload) {
    const p = payload || {};
    const requestedPlatform = String(p.platform || "").trim().toLowerCase();
    const defaultPlatform = String(getSetting("defaultPlatform", "all"));
    const platform = requestedPlatform || defaultPlatform || "all";
    const keyword = String(p.keyword || "").trim();
    const category = String(p.category || "").trim();
    const sort = String(p.sort || "hot");
    const page = Math.max(1, Number(p.page) || 1);

    const favIds = new Set(loadFavorites().map((f) => f.id));

    if (platform === "favorites") {
      const favs = loadFavorites();
      if (!favs.length) {
        return {
          items: [],
          hasMore: false,
          categories: [],
          notice: "暂无关注的主播，可在直播卡片右上角点击星标，或在搜索框粘贴直播间链接找到主播后添加关注。",
        };
      }
      let items = await enrichFavoritesWithLiveStatus(favs);
      if (keyword) {
        const kw = keyword.toLowerCase();
        items = items.filter(
          (r) =>
            String(r.title || "").toLowerCase().includes(kw) ||
            String(r.anchor || "").toLowerCase().includes(kw) ||
            String(r.roomId || "").toLowerCase().includes(kw)
        );
      }
      if (category) {
        items = items.filter((r) => r.category === category);
      }
      return {
        items,
        total: items.length,
        hasMore: false,
        categories: buildCategoryList(items),
      };
    }

    if (keyword) {
      if (isDirectLinkOrPrefixedQuery(keyword)) {
        if (page > 1) return { items: [], hasMore: false, categories: [] };
        const direct = await resolveDirectSearchRoom(keyword, platform, favIds);
        return {
          items: direct.items,
          hasMore: false,
          categories: [],
          notice: direct.notice || "",
        };
      }
      const [directNumeric, result] = await Promise.all([
        page === 1 && /^\d{2,15}$/.test(keyword)
          ? lookupNumericRoomIdMatches(keyword, platform, favIds)
          : Promise.resolve([]),
        searchAcrossPlatforms(platform, keyword, page),
      ]);
      const searchItems = (result.rooms || []).map((r) => Object.assign({}, r, { favorited: favIds.has(r.id) }));
      const seen = new Set();
      const merged = [];
      for (const it of directNumeric.concat(searchItems)) {
        if (!it || !it.id || seen.has(it.id)) continue;
        seen.add(it.id);
        merged.push(it);
      }
      return {
        items: merged,
        hasMore: Boolean(result.hasMore),
        categories: [],
      };
    }

    const categories = page <= 1 ? await getPlatformCategories(platform) : [];
    const result = await fetchPlazaRooms(platform, page, sort, category);
    const items = (result.rooms || []).map((r) => Object.assign({}, r, { favorited: favIds.has(r.id) }));

    return {
      items,
      hasMore: Boolean(result.hasMore),
      categories,
    };
  },

  async searchRooms(payload) {
    const p = payload || {};
    const keyword = String(p.keyword || "").trim();
    const platform = String(p.platform || "all").trim().toLowerCase();
    const page = Math.max(1, Number(p.page) || 1);
    if (!keyword) {
      return { items: [], hasMore: false };
    }
    const favIds = new Set(loadFavorites().map((f) => f.id));
    if (isDirectLinkOrPrefixedQuery(keyword)) {
      if (page > 1) return { items: [], hasMore: false };
      const direct = await resolveDirectSearchRoom(keyword, platform, favIds);
      return { items: direct.items, hasMore: false, notice: direct.notice || "" };
    }
    const [directNumeric, res] = await Promise.all([
      page === 1 && /^\d{2,15}$/.test(keyword)
        ? lookupNumericRoomIdMatches(keyword, platform, favIds)
        : Promise.resolve([]),
      searchAcrossPlatforms(platform, keyword, page),
    ]);
    const searchItems = (res.rooms || []).map((r) => Object.assign({}, r, { favorited: favIds.has(r.id) }));
    const seen = new Set();
    const merged = [];
    for (const it of directNumeric.concat(searchItems)) {
      if (!it || !it.id || seen.has(it.id)) continue;
      seen.add(it.id);
      merged.push(it);
    }
    return {
      items: merged,
      hasMore: Boolean(res.hasMore),
    };
  },

  async homeRooms(payload) {
    const p = payload || {};
    const kind = String(p.kind || "plaza");
    const limit = Math.max(1, Math.min(24, Number(p.limit) || 12));
    const favIds = new Set(loadFavorites().map((f) => f.id));

    if (kind === "favorites") {
      const favs = loadFavorites();
      if (!favs.length) return { items: [] };
      const enriched = await enrichFavoritesWithLiveStatus(favs);
      return { items: enriched.filter((r) => r.live).slice(0, limit) };
    }

    if (!getSetting("showHomeSection", true)) {
      return { items: [] };
    }
    const platform = String(getSetting("defaultPlatform", "all"));
    const res = await fetchPlazaRooms(platform, 1, "hot");
    return {
      items: (res.rooms || []).slice(0, limit).map((r) => Object.assign({}, r, { favorited: favIds.has(r.id) })),
    };
  },

  async inspectRoom(payload) {
    const p = payload || {};
    let platform = String(p.platform || "").trim().toLowerCase();
    let roomId = String(p.roomId || "").trim();
    let roomUrl = String(p.roomUrl || "").trim();

    if (p.input) {
      const parsed = await resolveLiveInput(p.input, platform);
      if (!parsed.ok) {
        return { ok: false, error: parsed.reason || "无法识别直播间" };
      }
      platform = parsed.platform;
      roomId = parsed.roomId;
      roomUrl = parsed.roomUrl || canonicalRoomUrl(platform, roomId);
    }

    if (!platform || !roomId || !PLATFORMS[platform]) {
      return { ok: false, error: "请选择有效的直播平台与房间号" };
    }

    const autoHighestQuality = Boolean(getSetting("autoHighestQuality", true));
    const preferredProtocol = String(p.protocol || getSetting("streamProtocol", "flv"));
    const resolved = await resolveStream({
      platform,
      roomId,
      roomUrl,
      title: p.title,
      anchor: p.anchor,
      cover: p.cover,
      category: p.category,
      qualityId: p.qualityId,
      lineId: p.lineId,
      autoHighestQuality,
      protocol: preferredProtocol,
    });

    const finalRoomId = resolved.roomId || roomId;
    return {
      ok: Boolean(resolved.ok),
      status: resolved.status || (resolved.ok ? "live" : "error"),
      error: resolved.error || "",
      platform,
      platformName: PLATFORMS[platform].name,
      roomId: finalRoomId,
      roomUrl: roomUrl || canonicalRoomUrl(platform, finalRoomId),
      title: resolved.title || p.title || `直播间 ${finalRoomId}`,
      anchor: resolved.anchor || p.anchor || "",
      cover: resolved.cover || p.cover || "",
      category: resolved.category || p.category || "",
      favorited: isRoomFavorited(platform, finalRoomId),
      hasFlv: Boolean(resolved.flvUrl),
      hasHls: Boolean(resolved.hlsUrl),
      activeProtocol: resolved.ok ? chooseProtocol(resolved, preferredProtocol) : preferredProtocol,
      qualities: resolved.qualities || [],
      lines: resolved.lines || [],
    };
  },

  async preparePlay(payload) {
    const p = payload || {};
    let platform = String(p.platform || "").trim().toLowerCase();
    let roomId = String(p.roomId || "").trim();
    let roomUrl = String(p.roomUrl || "").trim();

    if (p.input) {
      const parsed = await resolveLiveInput(p.input, platform);
      if (!parsed.ok) {
        return { ok: false, error: parsed.reason || "无法识别直播间" };
      }
      platform = parsed.platform;
      roomId = parsed.roomId;
      roomUrl = parsed.roomUrl || canonicalRoomUrl(platform, roomId);
    }

    if (!platform || !roomId || !PLATFORMS[platform]) {
      return { ok: false, error: "请选择有效的直播平台与房间号" };
    }

    const autoHighestQuality = Boolean(getSetting("autoHighestQuality", true));
    const requestedProtocol = String(p.protocol || getSetting("streamProtocol", "flv"));

    const resolved = await resolveStream({
      platform,
      roomId,
      roomUrl,
      title: p.title,
      anchor: p.anchor,
      cover: p.cover,
      category: p.category,
      qualityId: p.qualityId,
      lineId: p.lineId,
      autoHighestQuality,
      protocol: requestedProtocol,
    });

    if (!resolved.ok) {
      return {
        ok: false,
        status: resolved.status || "error",
        error: resolved.error || "抓流失败",
        platform,
        roomId: resolved.roomId || roomId,
        title: resolved.title || p.title || "",
        anchor: resolved.anchor || p.anchor || "",
      };
    }

    const finalRoomId = resolved.roomId || roomId;
    const protocol = chooseProtocol(resolved, requestedProtocol);
    const sid = saveStreamSession({
      platform,
      roomId: finalRoomId,
      roomUrl: roomUrl || canonicalRoomUrl(platform, finalRoomId),
      qualityId: p.qualityId || "",
      lineId: p.lineId || "",
      flvUrl: resolved.flvUrl || "",
      hlsUrl: resolved.hlsUrl || "",
      headers: resolved.headers || { "User-Agent": DESKTOP_UA, Referer: resolved.referer || "" },
    });

    const primaryUrl = buildSignedStreamUrl(protocol, { sid }, 7200);
    const displayTitle = resolved.anchor
      ? `${resolved.title || `直播间 ${finalRoomId}`} · ${resolved.anchor}`
      : resolved.title || `直播间 ${finalRoomId}`;
    const primaryItem = {
      id: `${platform}:${finalRoomId}`,
      title: displayTitle,
      url: primaryUrl,
      logo: resolved.cover || p.cover || "",
      isLive: true,
    };

    // Optionally include surrounding live rooms for native player channel zapping
    const enableZapping = Boolean(getSetting("playlistZapping", true));
    const rawSiblings = enableZapping && Array.isArray(p.siblings) ? p.siblings : [];
    const items = [];
    let startIndex = 0;

    if (rawSiblings.length > 1) {
      const seen = new Set();
      let insertedPrimary = false;
      for (const sib of rawSiblings.slice(0, 30)) {
        if (!sib || !sib.platform || !sib.roomId || !PLATFORMS[sib.platform]) continue;
        const sibId = `${sib.platform}:${sib.roomId}`;
        if (seen.has(sibId)) continue;
        seen.add(sibId);
        if (sibId === primaryItem.id || (sib.platform === platform && String(sib.roomId) === String(roomId))) {
          startIndex = items.length;
          items.push(primaryItem);
          insertedPrimary = true;
          continue;
        }
        // Douyu only has FLV; other platforms follow preferred protocol
        const sibProto = sib.platform === "douyu" ? "flv" : requestedProtocol;
        const sibQuery = { p: sib.platform, r: String(sib.roomId) };
        if (sib.platform === "xiaohongshu" && sib.roomUrl) sibQuery.ru = sib.roomUrl;
        const sibTitle = sib.anchor
          ? `${sib.title || `直播间 ${sib.roomId}`} · ${sib.anchor}`
          : sib.title || `直播间 ${sib.roomId}`;
        items.push({
          id: sibId,
          title: sibTitle,
          url: buildSignedStreamUrl(sibProto, sibQuery, 7200),
          logo: normalizeRoomCover(sib.platform, sib.cover),
          isLive: true,
        });
      }
      if (!insertedPrimary) {
        startIndex = 0;
        items.unshift(primaryItem);
      }
    } else {
      items.push(primaryItem);
    }

    return {
      ok: true,
      platform,
      platformName: PLATFORMS[platform].name,
      roomId: finalRoomId,
      roomUrl: roomUrl || canonicalRoomUrl(platform, finalRoomId),
      title: resolved.title || p.title || `直播间 ${finalRoomId}`,
      anchor: resolved.anchor || p.anchor || "",
      cover: resolved.cover || p.cover || "",
      category: resolved.category || p.category || "",
      protocol,
      hasFlv: Boolean(resolved.flvUrl),
      hasHls: Boolean(resolved.hlsUrl),
      qualities: resolved.qualities || [],
      lines: resolved.lines || [],
      items,
      startIndex,
    };
  },

  async listFavorites() {
    return { items: loadFavorites() };
  },

  async toggleFavorite(payload) {
    const p = payload || {};
    const room = p.room || p;
    const platform = String(room.platform || "").trim().toLowerCase();
    const roomId = String(room.roomId || "").trim();
    if (!platform || !roomId || !PLATFORMS[platform]) {
      throw new Error("无效的直播间信息");
    }
    const id = `${platform}:${roomId}`;
    const list = loadFavorites();
    const idx = list.findIndex((it) => it.id === id);
    if (idx >= 0) {
      list.splice(idx, 1);
      saveFavorites(list);
      return { favorited: false, count: list.length };
    }
    list.unshift({
      id,
      platform,
      platformName: PLATFORMS[platform].name,
      roomId,
      roomUrl: room.roomUrl || canonicalRoomUrl(platform, roomId),
      title: String(room.title || `直播间 ${roomId}`),
      anchor: String(room.anchor || ""),
      cover: normalizeRoomCover(platform, room.cover),
      category: String(room.category || ""),
      online: parseOnlineCount(room.online),
      addedAt: Date.now(),
    });
    saveFavorites(list);
    return { favorited: true, count: list.length };
  },

  async authStatus() {
    return getLatestAuthStatus();
  },

  async saveCookie(payload) {
    const p = payload || {};
    const platform = String(p.platform || "").trim().toLowerCase();
    const cookie = String(p.cookie || "").trim();
    if (!PLATFORMS[platform]) throw new Error("未知平台");
    if (!cookie.includes("=")) throw new Error("Cookie 格式不正确，请粘贴完整的 Cookie 字符串");
    let accountHint = "";
    if (platform === "bilibili") {
      try {
        const nav = await fetchJson("https://api.bilibili.com/x/web-interface/nav", {
          headers: biliHeaders("https://www.bilibili.com/", normalizeCookieString(cookie)),
          timeoutMs: 5000,
        });
        if (nav && nav.data && nav.data.isLogin && nav.data.uname) {
          accountHint = String(nav.data.uname);
        }
      } catch {
        // Optional hint
      }
    }
    setPlatformCookie(platform, cookie, accountHint);
    return getAuthStatusPayload();
  },

  async clearCookie(payload) {
    const platform = payload && payload.platform ? String(payload.platform).trim().toLowerCase() : "";
    if (platform && !PLATFORMS[platform]) throw new Error("未知平台");
    clearPlatformCookie(platform);
    return getLatestAuthStatus();
  },

  async bilibiliQrGenerate() {
    const json = await fetchJson(
      "https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header",
      { headers: biliHeaders("https://www.bilibili.com/"), timeoutMs: 8000 }
    );
    if (!json || json.code !== 0 || !json.data || !json.data.qrcode_key || !json.data.url) {
      throw new Error((json && json.message) || "B站二维码生成失败");
    }
    const key = String(json.data.qrcode_key);
    const url = String(json.data.url);
    const qrSvgDataUrl = renderQrSvgDataUrl(url);
    kvSet(`qr:${key}`, { createdAt: Date.now() }, 240);
    return {
      key,
      url,
      qrSvgDataUrl,
      expiresAt: Date.now() + 180000,
    };
  },

  async bilibiliQrPoll(payload) {
    const key = String((payload && payload.key) || "").trim();
    if (!key || !kvGet(`qr:${key}`, null)) {
      return { status: "expired", message: "二维码已过期，请刷新" };
    }
    const res = await host.fetch(
      `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}&source=main-fe-header`,
      { headers: biliHeaders("https://www.bilibili.com/"), timeoutMs: 8000 }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json || json.code !== 0) throw new Error((json && json.message) || "B站二维码查询失败");
    const data = (json && json.data) || {};
    const code = Number(data.code);
    if (code === 86101) return { status: "pending", message: "等待手机 B站 App 扫码" };
    if (code === 86090) return { status: "scanned", message: "已扫码，请在手机上点击确认" };
    if (code === 86038) {
      kvDelete(`qr:${key}`);
      return { status: "expired", message: "二维码已过期，请刷新" };
    }
    if (code !== 0) {
      return { status: "pending", message: data.message || "等待扫码" };
    }

    const merged = new Map();
    const setCookies = (res.headers && typeof res.headers.setCookies === "function" ? res.headers.setCookies() : res.setCookies) || [];
    for (const c of setCookies) {
      const pair = String(c || "").split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) merged.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const callbackUrl = String(data.url || "").split("#", 1)[0];
    for (const [, name, value] of callbackUrl.matchAll(/[?&](SESSDATA|bili_jct|DedeUserID|DedeUserID__ckMd5|sid)=([^&#]+)/g)) {
      if (!merged.get(name)) {
        try {
          merged.set(name, decodeURIComponent(value));
        } catch {
          // Ignore malformed callback parameters.
        }
      }
    }

    if (!merged.get("SESSDATA")) {
      kvDelete(`qr:${key}`);
      throw new Error("B站扫码确认后未返回登录凭据");
    }
    const cookieStr = Array.from(merged.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const profile = await fetchBilibiliProfile(cookieStr);
    const { accountHint } = setPlatformCookie("bilibili", cookieStr, profile.uname, profile);
    kvDelete(`qr:${key}`);
    return {
      status: "success",
      message: accountHint ? `已登录：${accountHint}` : "B站登录成功",
      accountHint,
      ...profile,
      auth: await getLatestAuthStatus(),
    };
  },

  async getUserPrefs() {
    const prefs = kvGet(KV_USER_PREFS, null);
    const hasCustomRefresh =
      prefs && typeof prefs === "object" && typeof prefs.refreshOnOpen === "boolean";
    const defaultRefresh = Boolean(getSetting("refreshOnOpen", true));
    return {
      refreshOnOpen: hasCustomRefresh ? prefs.refreshOnOpen : defaultRefresh,
      hasCustomRefresh,
    };
  },

  async setUserPrefs(payload) {
    const p = payload || {};
    if (p.clear === true) {
      kvDelete(KV_USER_PREFS);
      return {
        refreshOnOpen: Boolean(getSetting("refreshOnOpen", true)),
        hasCustomRefresh: false,
      };
    }
    const current = kvGet(KV_USER_PREFS, {}) || {};
    const next = Object.assign({}, typeof current === "object" ? current : {});
    if (typeof p.refreshOnOpen === "boolean") {
      next.refreshOnOpen = p.refreshOnOpen;
    }
    kvSet(KV_USER_PREFS, next);
    return {
      refreshOnOpen:
        typeof next.refreshOnOpen === "boolean"
          ? next.refreshOnOpen
          : Boolean(getSetting("refreshOnOpen", true)),
      hasCustomRefresh: typeof next.refreshOnOpen === "boolean",
    };
  },
};

function buildCategoryList(items) {
  const counts = new Map();
  for (const item of items) {
    const cat = String(item.category || "").trim();
    if (!cat) continue;
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([value, count]) => ({ value, label: value, count }));
}

// ==================== Signed Serve Routes ====================

const serve = {
  async stream(req) {
    const ctx = await resolveSessionForServe(req);
    if (!ctx || !ctx.session) {
      return { kind: "body", status: 404, contentType: "text/plain; charset=utf-8", body: "Live stream unavailable or offline" };
    }
    const { sid, session } = ctx;
    let targetUrl = session.flvUrl;
    let headers = session.headers || { "User-Agent": DESKTOP_UA };
    const isStale = Date.now() - (session.resolvedAt || 0) >= 60000;

    if ((!targetUrl || isStale) && session.platform && session.roomId) {
      const fresh = await resolveStream({
        platform: session.platform,
        roomId: session.roomId,
        roomUrl: session.roomUrl,
        qualityId: session.qualityId || undefined,
        lineId: session.lineId || undefined,
        autoHighestQuality: Boolean(getSetting("autoHighestQuality", true)),
        protocol: "flv",
      });
      if (fresh.ok && fresh.flvUrl) {
        targetUrl = fresh.flvUrl;
        headers = fresh.headers || headers;
        kvSet(
          `stream:${sid}`,
          Object.assign({}, session, {
            flvUrl: fresh.flvUrl,
            hlsUrl: fresh.hlsUrl || session.hlsUrl,
            headers,
            resolvedAt: Date.now(),
          }),
          3600
        );
      }
    }
    if (!targetUrl) {
      return { kind: "body", status: 404, contentType: "text/plain; charset=utf-8", body: "No FLV stream available" };
    }
    return {
      kind: "proxyStream",
      url: targetUrl,
      headers,
      cacheTtlSec: 20,
    };
  },

  async hls(req) {
    const ctx = await resolveSessionForServe(req);
    if (!ctx || !ctx.session) {
      return { kind: "body", status: 404, contentType: "text/plain; charset=utf-8", body: "Live HLS unavailable or offline" };
    }
    const { sid, session } = ctx;
    const requestedSubUrl = String((req.query && req.query.src) || "").trim();
    let targetUrl = requestedSubUrl || session.hlsUrl;
    let headers = session.headers || { "User-Agent": DESKTOP_UA };

    if (!targetUrl) {
      return { kind: "body", status: 404, contentType: "text/plain; charset=utf-8", body: "No HLS stream available" };
    }
    if (!/^https?:\/\//i.test(targetUrl)) {
      return { kind: "body", status: 400, contentType: "text/plain; charset=utf-8", body: "Invalid HLS URL" };
    }

    let res = await host.fetch(targetUrl, { headers, timeoutMs: 12000 });
    // Auto-refresh expired live HLS token on 401/403/404/410
    if (!res.ok && !requestedSubUrl && [401, 403, 404, 410].includes(res.status) && session.platform && session.roomId) {
      const fresh = await resolveStream({
        platform: session.platform,
        roomId: session.roomId,
        roomUrl: session.roomUrl,
        qualityId: session.qualityId || undefined,
        lineId: session.lineId || undefined,
        autoHighestQuality: Boolean(getSetting("autoHighestQuality", true)),
        protocol: "hls",
      });
      if (fresh.ok && fresh.hlsUrl) {
        targetUrl = fresh.hlsUrl;
        headers = fresh.headers || headers;
        kvSet(`stream:${sid}`, Object.assign({}, session, { hlsUrl: fresh.hlsUrl, flvUrl: fresh.flvUrl || session.flvUrl, headers, resolvedAt: Date.now() }), 3600);
        res = await host.fetch(targetUrl, { headers, timeoutMs: 12000 });
      }
    }

    if (!res.ok) {
      return { kind: "body", status: 502, contentType: "text/plain; charset=utf-8", body: `Upstream HLS error (${res.status})` };
    }

    const playlist = await res.text();
    const rewritten = rewriteHlsPlaylist(playlist, res.url || targetUrl, sid);
    return {
      kind: "body",
      status: 200,
      contentType: "application/vnd.apple.mpegurl; charset=utf-8",
      headers: { "Cache-Control": "no-cache, no-store" },
      body: rewritten,
    };
  },

  async seg(req) {
    const segUrl = String((req.query && req.query.src) || "").trim();
    if (!segUrl || !/^https?:\/\//i.test(segUrl)) {
      return { kind: "body", status: 400, contentType: "text/plain; charset=utf-8", body: "Invalid segment URL" };
    }
    const sid = String((req.query && req.query.sid) || "").trim();
    const session = loadStreamSession(sid);
    const headers = (session && session.headers) || { "User-Agent": DESKTOP_UA };
    return {
      kind: "proxyStream",
      url: segUrl,
      headers,
      cacheTtlSec: 15,
    };
  },
};

module.exports = { actions, serve };
