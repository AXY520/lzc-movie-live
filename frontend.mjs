import { computed, defineComponent, h, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";

const TRANSLATIONS = {
  zh: {
    "manifest.name": "聚合直播",
    "manifest.description": "虎牙、斗鱼、B站直播广场与搜索，支持抖音与小红书链接直达，点击调用本地播放器实时播放",
    "settings.defaultPlatform.label": "默认直播平台",
    "settings.defaultPlatform.description": "进入直播广场时的默认平台视角",
    "settings.streamProtocol.label": "优先直播流协议",
    "settings.streamProtocol.description": "FLV 延迟最低且兼容全平台（含斗鱼）；HLS 适合偏好 m3u8 的设备，无 HLS 时自动回退 FLV",
    "settings.autoHighestQuality.label": "自动选择最高清晰度",
    "settings.autoHighestQuality.description": "开启后优先拉取原画/蓝光等最高可用清晰度；关闭后优先次高档以节省带宽",
    "settings.showHomeSection.label": "在首页展示热门直播",
    "settings.showHomeSection.description": "在懒猫影视首页显示「热门直播」横排栏目",
    "settings.playlistZapping.label": "播放器内上下切台",
    "settings.playlistZapping.description": "点击直播间时附带当前列表周边频道，可在本地播放器内直接切换上下台",
    "settings.refreshOnOpen.label": "每次打开自动刷新",
    "settings.refreshOnOpen.description": "开启后每次打开或切回「聚合直播」页面自动拉取最新直播列表；关闭则保留上次列表，仅手动点击刷新时更新",
    "settings.bilibiliCookie.label": "B站登录 Cookie",
    "settings.bilibiliCookie.description": "用于解锁 B站原画/蓝光等高画质直播流，也可在聚合直播右上角扫码登录",
    "settings.douyuCookie.label": "斗鱼登录 Cookie",
    "settings.douyuCookie.description": "用于解锁斗鱼高画质直播流，留空则匿名观看",
    "settings.huyaCookie.label": "虎牙登录 Cookie",
    "settings.huyaCookie.description": "用于解锁虎牙部分房间高画质直播流，留空则匿名观看",
    pageLabel: "聚合直播",
    pageTitle: "聚合直播",
    homeFavoritesTitle: "关注的直播",
    homePlazaTitle: "热门直播",
    searchSectionLabel: "直播间",
    searchPlaceholder: "搜索主播、房间号或粘贴直播链接...",
    clearSearchLabel: "清空搜索",
    filterPlatform: "平台",
    filterCategory: "分区",
    platformAll: "全部",
    platformBilibili: "B站",
    platformHuya: "虎牙",
    platformDouyu: "斗鱼",
    platformDouyin: "抖音",
    platformXiaohongshu: "小红书",
    platformFavorites: "我的关注",
    categoryAll: "全部分区",
    actionRefresh: "刷新",
    retryLabel: "重试",
    loadMoreLabel: "加载更多",
    allLoadedLabel: "已加载全部",
    loadFailed: "加载失败",
    emptyRooms: "当前没有找到开播中的直播间",
    emptySearch: "未搜索到正在开播的直播间",
    loadingStream: "正在解析直播流...",
    playFailed: "播放失败",
    offlineTag: "未开播",
    liveTag: "直播中",
    replayTag: "轮播",
    favoriteAdd: "关注主播",
    favoriteRemove: "取消关注",
    favoritedToast: "已加入关注",
    unfavoritedToast: "已取消关注",
    roomOptionsTitle: "直播间选项",
    protocolLabel: "传输协议",
    protocolFlv: "极速 FLV",
    protocolHls: "稳定 HLS",
    qualityLabel: "清晰度",
    lineLabel: "CDN 线路",
    loginRequiredHint: "需登录",
    biliQrLogin: "扫码登录",
    biliAccountTitle: "B站账号",
    biliLoggedIn: "B站已登录",
    biliQrSource: "扫码登录",
    biliSettingsSource: "插件设置 Cookie",
    biliQrSwitch: "重新扫码换号",
    biliBackToAccount: "返回账号",
    biliLogout: "退出登录",
    biliLogoutFailed: "退出登录失败，请重试",
    biliClearInSettings: "请在「设置 → 插件管理 → 聚合直播 → 设置」中清除 B站 Cookie。",
    biliQrAlt: "B站登录二维码",
    biliQrLoading: "正在生成二维码…",
    biliQrPending: "请用手机 B站 App 扫码",
    biliQrScanned: "已扫码，请在手机上确认",
    biliQrExpired: "二维码已过期",
    biliQrSuccess: "B站登录成功",
    biliQrGenerateFailed: "生成二维码失败，请刷新重试",
    biliQrPollFailed: "暂时无法查询扫码状态，正在重试…",
    biliQrRefresh: "刷新二维码",
    biliQrHelp: "扫码可解锁 B站原画/蓝光，登录凭据仅保存在当前用户的私有存储中。斗鱼和虎牙 Cookie 可在宿主插件设置中配置。",
    biliQrUnlock: "登录 B站账号可解锁原画/蓝光",
    playNow: "立即播放",
    viewersUnitWan: "万",
  },
  en: {
    "manifest.name": "Live Streams",
    "manifest.description": "Browse & search Bilibili, Huya, and Douyu live plazas, open Douyin & Xiaohongshu links, and play natively",
    "settings.defaultPlatform.label": "Default Platform",
    "settings.defaultPlatform.description": "Default platform tab when opening the live plaza",
    "settings.streamProtocol.label": "Preferred Stream Protocol",
    "settings.streamProtocol.description": "FLV offers lowest latency and works across all platforms (including Douyu); HLS falls back to FLV when unavailable",
    "settings.autoHighestQuality.label": "Auto Highest Quality",
    "settings.autoHighestQuality.description": "Automatically select the sharpest available stream tier",
    "settings.showHomeSection.label": "Show Hot Live on Home",
    "settings.showHomeSection.description": "Display the Hot Live row on the home screen",
    "settings.playlistZapping.label": "In-Player Channel Zapping",
    "settings.playlistZapping.description": "Attach nearby live rooms to the playlist for next/prev switching inside the native player",
    "settings.refreshOnOpen.label": "Refresh on Open",
    "settings.refreshOnOpen.description": "Automatically refresh live rooms every time the Live Streams page is opened; when off, keep the last loaded list until manually refreshed",
    "settings.bilibiliCookie.label": "Bilibili Cookie",
    "settings.bilibiliCookie.description": "Unlock higher Bilibili stream quality with a Cookie or use QR login in the Live Streams title bar",
    "settings.douyuCookie.label": "Douyu Cookie",
    "settings.douyuCookie.description": "Optional Cookie to unlock higher Douyu stream bitrates",
    "settings.huyaCookie.label": "Huya Cookie",
    "settings.huyaCookie.description": "Optional Cookie to unlock select high-bitrate Huya rooms",
    pageLabel: "Live Streams",
    pageTitle: "Live Streams",
    homeFavoritesTitle: "Followed Live",
    homePlazaTitle: "Hot Live",
    searchSectionLabel: "Live Rooms",
    searchPlaceholder: "Search streamers, room IDs, or paste live URL...",
    clearSearchLabel: "Clear search",
    filterPlatform: "Platform",
    filterCategory: "Category",
    platformAll: "All",
    platformBilibili: "Bilibili",
    platformHuya: "Huya",
    platformDouyu: "Douyu",
    platformDouyin: "Douyin",
    platformXiaohongshu: "Xiaohongshu",
    platformFavorites: "Following",
    categoryAll: "All Categories",
    actionRefresh: "Refresh",
    retryLabel: "Retry",
    loadMoreLabel: "Load More",
    allLoadedLabel: "All rooms loaded",
    loadFailed: "Failed to load",
    emptyRooms: "No live rooms available right now",
    emptySearch: "No live rooms matched your search",
    loadingStream: "Resolving live stream...",
    playFailed: "Playback failed",
    offlineTag: "Offline",
    liveTag: "LIVE",
    replayTag: "Replay",
    favoriteAdd: "Follow",
    favoriteRemove: "Unfollow",
    favoritedToast: "Added to Following",
    unfavoritedToast: "Removed from Following",
    roomOptionsTitle: "Room Options",
    protocolLabel: "Protocol",
    protocolFlv: "FLV (Low Latency)",
    protocolHls: "HLS (m3u8)",
    qualityLabel: "Quality",
    lineLabel: "CDN Line",
    loginRequiredHint: "Login",
    biliQrLogin: "Bilibili QR",
    biliAccountTitle: "Bilibili Account",
    biliLoggedIn: "Signed in to Bilibili",
    biliQrSource: "QR login",
    biliSettingsSource: "Cookie from plugin settings",
    biliQrSwitch: "Scan to switch accounts",
    biliBackToAccount: "Back to account",
    biliLogout: "Sign out",
    biliLogoutFailed: "Could not sign out. Please try again.",
    biliClearInSettings: "Clear the Bilibili Cookie in Settings → Plugin Management → Live Streams → Settings.",
    biliQrAlt: "Bilibili login QR code",
    biliQrLoading: "Generating QR code…",
    biliQrPending: "Scan with the Bilibili app",
    biliQrScanned: "Code scanned. Confirm on your phone.",
    biliQrExpired: "QR code expired",
    biliQrSuccess: "Signed in to Bilibili",
    biliQrGenerateFailed: "Could not generate a QR code. Refresh to try again.",
    biliQrPollFailed: "Could not check login status. Retrying…",
    biliQrRefresh: "Refresh QR code",
    biliQrHelp: "Sign in to unlock Bilibili’s highest live stream quality. Credentials are stored privately for your user. Set Douyu and Huya Cookies in the host’s plugin settings.",
    biliQrUnlock: "Sign in to Bilibili to unlock higher quality",
    playNow: "Play Now",
    viewersUnitWan: "0k",
  },
};

function toAbsoluteHttpUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function formatOnline(count, lang) {
  const n = Number(count || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (lang === "en") {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
    return String(n);
  }
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return String(n);
}

function getErrorMessage(err, fallback) {
  if (err && typeof err === "object" && "message" in err && err.message) {
    return String(err.message);
  }
  return typeof err === "string" && err ? err : fallback;
}

export async function register(ctx) {
  const disposeI18n = ctx.ui.registerTranslations(TRANSLATIONS);
  const t = (key, params) => ctx.ui.t(key, params);
  const { TileCard, Button, Select, Tag, Loading, FormItem, EmptyState } = ctx.ui.components;

  // Read initial settings from host plugin settings
  let initialDefaultPlatform = "all";
  let initialRefreshOnOpen = true;
  try {
    const snap = await ctx.plugin.getSettings();
    if (snap && snap.settings) {
      if (typeof snap.settings.defaultPlatform === "string") {
        initialDefaultPlatform = snap.settings.defaultPlatform;
      }
      if (typeof snap.settings.refreshOnOpen === "boolean") {
        initialRefreshOnOpen = snap.settings.refreshOnOpen;
      }
    }
  } catch {
    // Use defaults
  }

  let cachedPageSnapshot = null;

  async function syncRefreshOnOpenPref() {
    try {
      const snap = await ctx.plugin.getSettings();
      if (snap && snap.settings && typeof snap.settings.refreshOnOpen === "boolean") {
        initialRefreshOnOpen = snap.settings.refreshOnOpen;
      }
    } catch {
      // Keep last known value
    }
    return initialRefreshOnOpen;
  }

  const favoriteStateMap = ref(new Map());
  const latestSiblingsByScope = new Map();
  const biliAccount = ref(null);
  let pendingBiliAuth = null;

  function applyBiliAuth(auth) {
    pendingBiliAuth = null;
    biliAccount.value = auth?.platforms?.find((entry) => entry.platform === "bilibili") || null;
  }

  function refreshBiliAuth() {
    if (pendingBiliAuth) return pendingBiliAuth;
    const request = ctx.plugin.invoke("authStatus")
      .then((auth) => {
        if (pendingBiliAuth === request) applyBiliAuth(auth);
      })
      .catch(() => {
        if (pendingBiliAuth === request) pendingBiliAuth = null;
      });
    pendingBiliAuth = request;
    return request;
  }

  function biliAccountLabel() {
    return biliAccount.value?.uname || biliAccount.value?.accountHint || t("biliLoggedIn");
  }

  const pageToolbarActions = computed(() => {
    const loggedIn = biliAccount.value?.loggedIn;
    return [{
      label: loggedIn ? biliAccountLabel() : t("biliQrLogin"),
      tone: "default",
      ...(loggedIn ? { dot: "success" } : {}),
      onClick: () => openBiliQrDialog(),
    }];
  });

  function platformLabel(pid) {
    const map = {
      bilibili: t("platformBilibili"),
      huya: t("platformHuya"),
      douyu: t("platformDouyu"),
      douyin: t("platformDouyin"),
      xiaohongshu: t("platformXiaohongshu"),
    };
    return map[pid] || pid;
  }

  async function launchPlayback(playResult) {
    const rawItems = Array.isArray(playResult.items) ? playResult.items : [];
    const items = [];
    for (const it of rawItems) {
      const absUrl = toAbsoluteHttpUrl(it.url);
      if (!absUrl) continue;
      const absLogo = toAbsoluteHttpUrl(it.logo);
      items.push({
        id: String(it.id),
        title: String(it.title || it.id),
        url: absUrl,
        ...(absLogo ? { logo: absLogo } : {}),
        isLive: true,
      });
    }
    if (!items.length) {
      throw new Error(playResult.error || t("playFailed"));
    }
    const startIndex = Math.max(0, Math.min(items.length - 1, Number(playResult.startIndex) || 0));
    await ctx.player.playCustomStream({ items, startIndex });
  }

  async function playRoomDirect(room, scopeKey, overrides) {
    const siblings = scopeKey ? latestSiblingsByScope.get(scopeKey) || [] : [];
    const payload = Object.assign(
      {
        platform: room.platform,
        roomId: room.roomId,
        roomUrl: room.roomUrl,
        title: room.title,
        anchor: room.anchor,
        cover: room.cover,
        category: room.category,
        siblings: siblings.slice(0, 30).map((s) => ({
          platform: s.platform,
          roomId: s.roomId,
          roomUrl: s.roomUrl,
          title: s.title,
          anchor: s.anchor,
          cover: s.cover,
        })),
      },
      overrides || {}
    );

    await ctx.ui.toast.promise(
      async () => {
        const res = await ctx.plugin.invoke("preparePlay", payload);
        if (!res || !res.ok) {
          throw new Error((res && res.error) || t("playFailed"));
        }
        await launchPlayback(res);
      },
      {
        loading: t("loadingStream"),
        error: (err) => getErrorMessage(err, t("playFailed")),
        delay: 250,
      }
    );
  }

  async function toggleFavoriteRoom(room, onUpdated) {
    try {
      const res = await ctx.plugin.invoke("toggleFavorite", { room });
      const nextFav = Boolean(res && res.favorited);
      const nextMap = new Map(favoriteStateMap.value);
      nextMap.set(`${room.platform}:${room.roomId}`, nextFav);
      favoriteStateMap.value = nextMap;
      ctx.ui.toast.success(nextFav ? t("favoritedToast") : t("unfavoritedToast"));
      if (typeof onUpdated === "function") onUpdated(nextFav);
      return nextFav;
    } catch (err) {
      ctx.ui.toast.error(getErrorMessage(err, t("playFailed")));
      return Boolean(room.favorited);
    }
  }

  function isFavorited(room) {
    const key = `${room.platform}:${room.roomId}`;
    if (favoriteStateMap.value.has(key)) {
      return Boolean(favoriteStateMap.value.get(key));
    }
    return Boolean(room.favorited);
  }

  const BiliQrDialog = defineComponent({
    name: "YolBiliQrDialog",
    props: {
      onClose: { type: Function, required: true },
      onLogin: { type: Function, default: null },
    },
    setup(props) {
      const view = ref("loading");
      const qrImage = ref("");
      const qrStatus = ref("biliQrLoading");
      const signingOut = ref(false);
      let pollTimer = null;
      let attempt = 0;
      let closed = false;

      function stopPolling() {
        attempt++;
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      }

      function showAccount() {
        stopPolling();
        view.value = "account";
      }

      async function startQr() {
        stopPolling();
        const currentAttempt = attempt;
        view.value = "qr";
        qrImage.value = "";
        qrStatus.value = "biliQrLoading";

        try {
          const qr = await ctx.plugin.invoke("bilibiliQrGenerate");
          if (currentAttempt !== attempt) return;
          qrImage.value = qr.qrSvgDataUrl;
          qrStatus.value = "biliQrPending";
          let polling = false;

          pollTimer = setInterval(async () => {
            if (polling || currentAttempt !== attempt) return;
            polling = true;
            try {
              const result = await ctx.plugin.invoke("bilibiliQrPoll", { key: qr.key });
              if (currentAttempt !== attempt) {
                if (result.status === "success") void refreshBiliAuth();
                return;
              }
              if (result.status === "success") {
                stopPolling();
                qrStatus.value = "biliQrSuccess";
                applyBiliAuth(result.auth);
                ctx.ui.toast.success(t("biliQrSuccess"));
                props.onClose();
                props.onLogin?.();
              } else if (result.status === "expired") {
                stopPolling();
                qrStatus.value = "biliQrExpired";
              } else {
                qrStatus.value = result.status === "scanned" ? "biliQrScanned" : "biliQrPending";
              }
            } catch {
              if (currentAttempt !== attempt) return;
              if (Date.now() >= qr.expiresAt) {
                stopPolling();
                qrStatus.value = "biliQrExpired";
              } else {
                qrStatus.value = "biliQrPollFailed";
              }
            } finally {
              polling = false;
            }
          }, 2500);
        } catch {
          if (currentAttempt === attempt) qrStatus.value = "biliQrGenerateFailed";
        }
      }

      async function logout() {
        signingOut.value = true;
        try {
          const auth = await ctx.plugin.invoke("clearCookie", { platform: "bilibili" });
          applyBiliAuth(auth);
          if (!closed && !biliAccount.value?.loggedIn) void startQr();
        } catch {
          if (!closed) ctx.ui.toast.error(t("biliLogoutFailed"));
        } finally {
          signingOut.value = false;
        }
      }

      onMounted(async () => {
        await refreshBiliAuth();
        if (closed) return;
        if (biliAccount.value?.loggedIn) showAccount();
        else void startQr();
      });

      onBeforeUnmount(() => {
        closed = true;
        stopPolling();
      });

      return () => {
        const account = biliAccount.value;
        if (view.value === "loading") {
          return h("div", { class: "yol-loading-center" }, [h(Loading)]);
        }
        if (view.value === "account") {
          return h("div", { class: "yol-dialog-body" }, [
            h("div", { class: "yol-bili-account" }, [
              h("strong", null, biliAccountLabel()),
              h("span", { class: "yol-hint" }, t(account?.fromSettings ? "biliSettingsSource" : "biliQrSource")),
            ]),
            h("div", { class: "yol-bili-actions" }, [
              h(Button, { variant: "default", disabled: signingOut.value, onClick: startQr }, () => t("biliQrSwitch")),
              account?.loggedIn && !account.fromSettings
                ? h(Button, { variant: "text", loading: signingOut.value, disabled: signingOut.value, onClick: logout }, () => t("biliLogout"))
                : null,
            ]),
            account?.fromSettings ? h("p", { class: "yol-hint" }, t("biliClearInSettings")) : null,
          ]);
        }
        return h("div", { class: "yol-dialog-body yol-bili-qr" }, [
          qrImage.value
            ? h("div", { class: "yol-bili-qr-card" }, [
                h("img", { src: qrImage.value, decoding: "async", alt: t("biliQrAlt") }),
              ])
            : null,
          h("p", { class: "yol-bili-qr-status", role: "status" }, t(qrStatus.value)),
          h("div", { class: "yol-bili-actions" }, [
            h(Button, { variant: "default", disabled: qrStatus.value === "biliQrLoading", onClick: startQr }, () => t("biliQrRefresh")),
            account?.loggedIn
              ? h(Button, { variant: "text", onClick: showAccount }, () => t("biliBackToAccount"))
              : null,
          ]),
          h("p", { class: "yol-hint" }, t("biliQrHelp")),
        ]);
      };
    },
  });

  function openBiliQrDialog(onLogin) {
    const handle = ctx.ui.openDialog({
      title: t("biliAccountTitle"),
      component: BiliQrDialog,
      props: { onLogin, onClose: () => handle.close() },
    });
  }

  // ==================== Room Quality / Line / Favorite Options ====================

  const RoomOptionsDialog = defineComponent({
    name: "YolRoomOptionsDialog",
    props: {
      room: { type: Object, required: true },
      scopeKey: { type: String, default: "" },
      onClose: { type: Function, default: null },
      onRefresh: { type: Function, default: null },
    },
    setup(props) {
      const loading = ref(true);
      const playing = ref(false);
      const errorText = ref("");
      const info = ref(null);
      const selectedQuality = ref("");
      const selectedLine = ref("");
      const selectedProtocol = ref("flv");
      const fav = ref(isFavorited(props.room));
      let roomOpen = true;

      async function loadInspect(opts) {
        loading.value = true;
        errorText.value = "";
        try {
          const res = await ctx.plugin.invoke(
            "inspectRoom",
            Object.assign(
              {
                platform: props.room.platform,
                roomId: props.room.roomId,
                roomUrl: props.room.roomUrl,
                title: props.room.title,
                anchor: props.room.anchor,
                cover: props.room.cover,
                category: props.room.category,
              },
              opts || {}
            )
          );
          info.value = res;
          fav.value = Boolean(res && res.favorited);
          if (res && !res.ok && res.error) {
            errorText.value = res.error;
          }
          if (res && res.activeProtocol) selectedProtocol.value = res.activeProtocol;
          const activeQ = (res && res.qualities || []).find((q) => q.active);
          if (activeQ) selectedQuality.value = activeQ.id;
          const activeL = (res && res.lines || []).find((l) => l.active);
          if (activeL) selectedLine.value = activeL.id;
        } catch (err) {
          errorText.value = getErrorMessage(err, t("playFailed"));
        } finally {
          loading.value = false;
        }
      }

      onMounted(() => {
        if (props.room.platform === "bilibili") void refreshBiliAuth();
        void loadInspect();
      });

      onBeforeUnmount(() => {
        roomOpen = false;
      });

      const handlePlay = async () => {
        playing.value = true;
        try {
          const cur = info.value || props.room;
          await playRoomDirect(cur, props.scopeKey, {
            qualityId: selectedQuality.value || undefined,
            lineId: selectedLine.value || undefined,
            protocol: selectedProtocol.value,
          });
          if (props.onClose) props.onClose();
        } catch {
          // Error already toasted by playRoomDirect
        } finally {
          playing.value = false;
        }
      };

      const handleToggleFav = async () => {
        const cur = info.value || props.room;
        fav.value = await toggleFavoriteRoom(cur);
        if (props.onRefresh) props.onRefresh();
      };

      return () => {
        const cur = info.value || props.room;
        const qualities = (info.value && info.value.qualities) || [];
        const lines = (info.value && info.value.lines) || [];
        const hasFlv = info.value ? Boolean(info.value.hasFlv) : true;
        const hasHls = info.value ? Boolean(info.value.hasHls) : false;
        const showBiliUnlock = props.room.platform === "bilibili" &&
          !biliAccount.value?.loggedIn && qualities.some((q) => q.locked);

        return h("div", { class: "yol-dialog-body" }, [
          h("div", { class: "yol-room-banner" }, [
            cur.cover
              ? h("img", { class: "yol-room-thumb", src: cur.cover, decoding: "async", referrerpolicy: "no-referrer", alt: "" })
              : null,
            h("div", { class: "yol-room-meta" }, [
              h("div", { class: "yol-room-title", title: cur.title }, cur.title || cur.roomId),
              h("div", { class: "yol-room-sub" }, [
                h(Tag, { type: "info" }, () => platformLabel(cur.platform)),
                cur.anchor ? h("span", null, cur.anchor) : null,
                cur.category ? h("span", null, cur.category) : null,
                info.value
                  ? h(
                      Tag,
                      { type: info.value.ok ? "success" : "warning" },
                      () => (info.value.ok ? t("liveTag") : info.value.status === "replay" ? t("replayTag") : t("offlineTag"))
                    )
                  : null,
              ]),
            ]),
          ]),

          loading.value
            ? h("div", { class: "yol-loading-center" }, [h(Loading)])
            : [
                errorText.value ? h("div", { class: "yol-error-box" }, errorText.value) : null,

                hasFlv || hasHls
                  ? h(FormItem, { label: t("protocolLabel") }, () =>
                      h("div", { class: "yol-chip-group" }, [
                        hasFlv
                          ? h(
                              "button",
                              {
                                type: "button",
                                class: ["yol-chip", selectedProtocol.value === "flv" && "yol-chip-active"],
                                onClick: () => {
                                  selectedProtocol.value = "flv";
                                },
                              },
                              t("protocolFlv")
                            )
                          : null,
                        hasHls
                          ? h(
                              "button",
                              {
                                type: "button",
                                class: ["yol-chip", selectedProtocol.value === "hls" && "yol-chip-active"],
                                onClick: () => {
                                  selectedProtocol.value = "hls";
                                },
                              },
                              t("protocolHls")
                            )
                          : null,
                      ])
                    )
                  : null,

                qualities.length
                  ? h(FormItem, { label: t("qualityLabel") }, () =>
                      h(
                        "div",
                        { class: "yol-chip-group" },
                        qualities.map((q) =>
                          h(
                            "button",
                            {
                              key: q.id,
                              type: "button",
                              class: [
                                "yol-chip",
                                selectedQuality.value === q.id && "yol-chip-active",
                                q.locked && "yol-chip-locked",
                              ],
                              onClick: () => {
                                selectedQuality.value = q.id;
                              },
                            },
                            q.locked ? `${q.label} (${t("loginRequiredHint")})` : q.label
                          )
                        )
                      )
                    )
                  : null,

                showBiliUnlock
                  ? h("div", { class: "yol-bili-unlock" }, [
                      h("span", { class: "yol-hint" }, t("biliQrUnlock")),
                      h(Button, {
                        size: "small",
                        variant: "text",
                        onClick: () => openBiliQrDialog(() => {
                          if (roomOpen) void loadInspect();
                        }),
                      }, () => t("biliQrLogin")),
                    ])
                  : null,

                lines.length > 1
                  ? h(FormItem, { label: t("lineLabel") }, () =>
                      h(
                        "div",
                        { class: "yol-chip-group" },
                        lines.map((line) =>
                          h(
                            "button",
                            {
                              key: line.id,
                              type: "button",
                              class: ["yol-chip", selectedLine.value === line.id && "yol-chip-active"],
                              onClick: () => {
                                selectedLine.value = line.id;
                              },
                            },
                            line.label
                          )
                        )
                      )
                    )
                  : null,
              ],

          h("div", { class: "yol-row-between" }, [
            h(
              Button,
              { variant: "default", onClick: handleToggleFav },
              () => (fav.value ? `★ ${t("favoriteRemove")}` : `☆ ${t("favoriteAdd")}`)
            ),
            h(
              Button,
              {
                variant: "primary",
                loading: playing.value,
                disabled: loading.value || (info.value && !info.value.ok),
                onClick: handlePlay,
              },
              () => t("playNow")
            ),
          ]),
        ]);
      };
    },
  });

  function openRoomOptionsDialog(room, scopeKey, onRefresh) {
    const handle = ctx.ui.openDialog({
      title: t("roomOptionsTitle"),
      component: RoomOptionsDialog,
      props: {
        room,
        scopeKey: scopeKey || "",
        onRefresh,
        onClose: () => handle.close(),
      },
    });
  }

  // ==================== Shared Live Room Card Component ====================

  function createLiveRoomCard(scopeKey) {
    return defineComponent({
      name: `YolLiveRoomCard_${scopeKey}`,
      props: {
        item: { type: Object, required: true },
        isMobile: { type: Boolean, default: false },
        refresh: { type: Function, default: null },
      },
      setup(props) {
        const handlePlay = () => {
          void playRoomDirect(props.item, scopeKey);
        };
        const handleFavorite = (ev) => {
          ev.stopPropagation();
          void toggleFavoriteRoom(props.item);
        };
        const handleOptions = (ev) => {
          ev.stopPropagation();
          openRoomOptionsDialog(props.item, scopeKey, props.refresh);
        };

        return () => {
          const item = props.item || {};
          const fav = isFavorited(item);
          const plat = platformLabel(item.platform);
          const badge = item.live === false
            ? `${plat} · ${t("offlineTag")}`
            : item.category
              ? `${plat} · ${item.category}`
              : plat;
          const onlineText = item.live === false ? "" : formatOnline(item.online, ctx.ui.language.value);

          return h("div", { class: "yol-card-wrap" }, [
            h(TileCard, {
              title: item.title || item.roomId,
              subtitle: item.anchor || item.roomId,
              imageUrl: item.cover || "",
              imageFit: "cover",
              placeholder: plat,
              badge,
              meta: onlineText,
              playable: true,
              onClick: handlePlay,
              onPlay: handlePlay,
            }),
            h("div", { class: ["yol-card-actions", (props.isMobile || fav) && "yol-always-visible"] }, [
              h(
                "button",
                {
                  type: "button",
                  class: ["yol-icon-btn", fav && "yol-fav-active"],
                  title: fav ? t("favoriteRemove") : t("favoriteAdd"),
                  "aria-label": fav ? t("favoriteRemove") : t("favoriteAdd"),
                  onClick: handleFavorite,
                },
                fav ? "★" : "☆"
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "yol-icon-btn",
                  title: t("roomOptionsTitle"),
                  "aria-label": t("roomOptionsTitle"),
                  onClick: handleOptions,
                },
                "···"
              ),
            ]),
          ]);
        };
      },
    });
  }

  const PageRoomCard = createLiveRoomCard("page");
  const HomeFavRoomCard = createLiveRoomCard("home-fav");
  const HomePlazaRoomCard = createLiveRoomCard("home-plaza");
  const HomeMoreRoomCard = createLiveRoomCard("home-more");
  const SearchRoomCard = createLiveRoomCard("search");

  const basePlatformOptions = [
    { value: "all", label: t("platformAll") },
    { value: "bilibili", label: t("platformBilibili") },
    { value: "huya", label: t("platformHuya") },
    { value: "douyu", label: t("platformDouyu") },
    { value: "favorites", label: t("platformFavorites") },
  ];
  const orderedPagePlatforms = basePlatformOptions.slice().sort((a, b) => {
    if (a.value === initialDefaultPlatform) return -1;
    if (b.value === initialDefaultPlatform) return 1;
    return 0;
  });

  const searchPlatformOptions = [
    { value: "all", label: t("platformAll") },
    { value: "bilibili", label: t("platformBilibili") },
    { value: "huya", label: t("platformHuya") },
    { value: "douyu", label: t("platformDouyu") },
  ];

  // ==================== Custom Live Plaza Page (with Refresh & Auto-Refresh on Open) ====================

  const LivePlazaPage = defineComponent({
    name: "YolLivePlazaPage",
    props: {
      isMobile: { type: Boolean, default: false },
    },
    setup(props) {
      const rootRef = ref(null);
      const sentinelRef = ref(null);
      const keyword = ref(cachedPageSnapshot ? cachedPageSnapshot.keyword : "");
      const selectedPlatform = ref(cachedPageSnapshot ? cachedPageSnapshot.platform : initialDefaultPlatform);
      const selectedCategory = ref(cachedPageSnapshot ? cachedPageSnapshot.category : "");
      const items = ref(cachedPageSnapshot ? cachedPageSnapshot.items : []);
      const categoryOptions = ref(
        cachedPageSnapshot && cachedPageSnapshot.categories
          ? cachedPageSnapshot.categories
          : [{ value: "", label: t("categoryAll") }]
      );
      const notice = ref(cachedPageSnapshot ? cachedPageSnapshot.notice : "");
      const hasMore = ref(cachedPageSnapshot ? cachedPageSnapshot.hasMore : false);
      const loading = ref(false);
      const loadingMore = ref(false);
      const errorText = ref("");
      const moreErrorText = ref("");

      let nextPage = cachedPageSnapshot ? cachedPageSnapshot.nextPage : 1;
      let requestSeq = 0;
      let lastFetchAt = cachedPageSnapshot ? cachedPageSnapshot.fetchedAt : 0;
      let searchDebounceTimer = null;
      let scrollObserver = null;
      let scrollParentEl = null;
      let scrollListenerTarget = null;
      let scrollCheckFrame = null;
      let autoTopUpCount = 0;
      let emptyAppendStreak = 0;
      let visibilityMutationObserver = null;
      let visibilityIntersectionObserver = null;
      let wasHidden = false;
      let isDeactivated = false;

      function findScrollParent(el) {
        if (!el || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
        let cur = el.parentElement;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          const style = window.getComputedStyle(cur);
          const oy = style.overflowY;
          if (oy === "auto" || oy === "scroll" || oy === "overlay") {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      }

      function isNearScrollBottom() {
        if (typeof window === "undefined") return false;
        const scroller = scrollParentEl || findScrollParent(rootRef.value);
        if (scroller) {
          return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 360;
        }
        if (sentinelRef.value && typeof sentinelRef.value.getBoundingClientRect === "function") {
          const rect = sentinelRef.value.getBoundingClientRect();
          return rect.top <= (window.innerHeight || 900) + 320;
        }
        return false;
      }

      function isContentShorterThanViewport() {
        if (typeof window === "undefined") return false;
        const scroller = scrollParentEl || findScrollParent(rootRef.value);
        if (scroller) {
          return scroller.scrollHeight <= scroller.clientHeight + 240;
        }
        return false;
      }

      function handleScrollCheck() {
        if (loading.value || loadingMore.value || !hasMore.value || moreErrorText.value) return;
        if (isNearScrollBottom()) {
          autoTopUpCount = 0;
          void fetchRooms(true);
        }
      }

      function scheduleScrollCheck() {
        if (typeof window.requestAnimationFrame !== "function" || typeof window.cancelAnimationFrame !== "function") {
          handleScrollCheck();
          return;
        }
        if (scrollCheckFrame !== null) return;
        scrollCheckFrame = window.requestAnimationFrame(() => {
          scrollCheckFrame = null;
          handleScrollCheck();
        });
      }

      function handlePillsWheel(ev) {
        const el = ev && ev.currentTarget;
        if (!el || el.scrollWidth <= el.clientWidth + 1) return;
        const delta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
        if (!delta) return;
        const atStart = el.scrollLeft <= 0 && delta < 0;
        const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && delta > 0;
        if (!atStart && !atEnd) {
          ev.preventDefault();
          el.scrollLeft += delta;
        }
      }

      function persistSnapshot() {
        cachedPageSnapshot = {
          keyword: keyword.value,
          platform: selectedPlatform.value,
          category: selectedCategory.value,
          items: items.value.slice(),
          categories: categoryOptions.value.slice(),
          notice: notice.value,
          hasMore: hasMore.value,
          nextPage,
          fetchedAt: lastFetchAt,
        };
      }

      async function fetchRooms(append) {
        if (append && (loading.value || loadingMore.value || !hasMore.value)) return;
        const seq = ++requestSeq;
        const targetPage = append ? nextPage : 1;
        if (append) {
          loadingMore.value = true;
          moreErrorText.value = "";
        } else {
          loading.value = true;
          errorText.value = "";
          moreErrorText.value = "";
          autoTopUpCount = 0;
          emptyAppendStreak = 0;
        }

        let addedCount = 0;
        try {
          const res = await ctx.plugin.invoke("listRooms", {
            keyword: keyword.value.trim(),
            platform: selectedPlatform.value || initialDefaultPlatform,
            category: selectedCategory.value || "",
            sort: "hot",
            page: targetPage,
            pageSize: 24,
          });
          if (seq !== requestSeq) return;
          const incoming = Array.isArray(res && res.items) ? res.items : [];
          if (append) {
            const seen = new Set(items.value.map((it) => it && it.id));
            const uniqueNew = incoming.filter((it) => it && it.id && !seen.has(it.id));
            addedCount = uniqueNew.length;
            if (uniqueNew.length) {
              items.value = items.value.concat(uniqueNew);
            }
          } else {
            addedCount = incoming.length;
            items.value = incoming;
          }
          hasMore.value = Boolean(res && res.hasMore);
          nextPage = targetPage + 1;
          lastFetchAt = Date.now();
          if (!append) {
            const cats = Array.isArray(res && res.categories) ? res.categories : [];
            categoryOptions.value = [{ value: "", label: t("categoryAll") }].concat(cats);
            if (selectedCategory.value && !cats.some((c) => c.value === selectedCategory.value)) {
              selectedCategory.value = "";
            }
            notice.value = typeof (res && res.notice) === "string" ? res.notice : "";
          }
          latestSiblingsByScope.set("page", items.value.slice(0, 60));
          persistSnapshot();
        } catch (err) {
          if (seq !== requestSeq) return;
          const msg = getErrorMessage(err, t("loadFailed"));
          if (append) {
            moreErrorText.value = msg;
          } else {
            if (!items.value.length) {
              errorText.value = msg;
            } else {
              ctx.ui.toast.error(msg);
            }
          }
        } finally {
          if (seq === requestSeq) {
            loading.value = false;
            loadingMore.value = false;
            if (hasMore.value && !moreErrorText.value) {
              if (append && addedCount === 0) {
                emptyAppendStreak += 1;
                if (emptyAppendStreak <= 2) {
                  void nextTick(() => void fetchRooms(true));
                }
              } else {
                emptyAppendStreak = 0;
                void nextTick(() => {
                  if (
                    autoTopUpCount < 2 &&
                    hasMore.value &&
                    !loading.value &&
                    !loadingMore.value &&
                    isContentShorterThanViewport()
                  ) {
                    autoTopUpCount += 1;
                    void fetchRooms(true);
                  }
                });
              }
            }
          }
        }
      }

      function reloadFromStart() {
        nextPage = 1;
        hasMore.value = false;
        void fetchRooms(false);
      }

      function handleManualRefresh() {
        reloadFromStart();
      }

      async function handlePageReenter() {
        void refreshBiliAuth();
        const shouldRefresh = await syncRefreshOnOpenPref();
        if (!shouldRefresh) return;
        if (Date.now() - lastFetchAt < 600) return;
        reloadFromStart();
      }

      function scrollToTop() {
        const scroller = scrollParentEl || findScrollParent(rootRef.value);
        if (scroller && scroller.scrollTop > 0) {
          scroller.scrollTop = 0;
        }
      }

      function selectPlatform(val) {
        const next = String(val);
        if (selectedPlatform.value === next) return;
        selectedPlatform.value = next;
        selectedCategory.value = "";
        scrollToTop();
        reloadFromStart();
      }

      function selectCategory(val) {
        const next = String(val);
        if (selectedCategory.value === next) return;
        selectedCategory.value = next;
        scrollToTop();
        reloadFromStart();
      }

      function handleKeywordChange(val) {
        keyword.value = String(val);
        if (searchDebounceTimer !== null) {
          clearTimeout(searchDebounceTimer);
        }
        searchDebounceTimer = setTimeout(() => {
          searchDebounceTimer = null;
          reloadFromStart();
        }, 260);
      }

      function handleKeywordSubmit() {
        if (searchDebounceTimer !== null) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        reloadFromStart();
      }

      function handleKeywordClear() {
        if (searchDebounceTimer !== null) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        keyword.value = "";
        reloadFromStart();
      }

      function removeScrollListener() {
        if (scrollListenerTarget && typeof scrollListenerTarget.removeEventListener === "function") {
          scrollListenerTarget.removeEventListener("scroll", scheduleScrollCheck);
        }
        scrollListenerTarget = null;
        if (scrollCheckFrame !== null) {
          window.cancelAnimationFrame(scrollCheckFrame);
          scrollCheckFrame = null;
        }
      }

      function setupScrollListener() {
        removeScrollListener();
        if (isDeactivated || wasHidden) return;
        scrollParentEl = findScrollParent(rootRef.value);
        const target = scrollParentEl || (typeof window !== "undefined" ? window : null);
        if (target && typeof target.addEventListener === "function") {
          target.addEventListener("scroll", scheduleScrollCheck, { passive: true });
          scrollListenerTarget = target;
        }
      }

      function setupScrollObserver() {
        if (scrollObserver) {
          scrollObserver.disconnect();
          scrollObserver = null;
        }
        if (typeof IntersectionObserver === "undefined" || !sentinelRef.value) return;
        scrollParentEl = scrollParentEl || findScrollParent(rootRef.value);
        scrollObserver = new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              autoTopUpCount = 0;
              void fetchRooms(true);
            }
          },
          { root: scrollParentEl || null, rootMargin: "320px 0px" }
        );
        scrollObserver.observe(sentinelRef.value);
      }

      function handleVisibilityChange(hidden) {
        if (hidden === wasHidden) return;
        wasHidden = hidden;
        if (hidden) {
          removeScrollListener();
        } else if (!isDeactivated) {
          setupScrollListener();
          void handlePageReenter();
        }
      }

      function setupVisibilityWatchers() {
        const root = rootRef.value;
        if (!root || typeof window === "undefined") return;

        // Detect @lazycatcloud/vue-router-stack cached page hide/show via .rs-page-hidden / aria-hidden
        const stackPageEl =
          typeof root.closest === "function"
            ? root.closest(".rs-page") || root.closest("[aria-hidden]")
            : null;
        if (stackPageEl && typeof MutationObserver !== "undefined") {
          const isElHidden = () =>
            stackPageEl.classList.contains("rs-page-hidden") ||
            stackPageEl.getAttribute("aria-hidden") === "true";
          wasHidden = isElHidden();
          visibilityMutationObserver = new MutationObserver(() => {
            handleVisibilityChange(isElHidden());
          });
          visibilityMutationObserver.observe(stackPageEl, {
            attributes: true,
            attributeFilter: ["class", "aria-hidden"],
          });
        } else if (typeof IntersectionObserver !== "undefined") {
          visibilityIntersectionObserver = new IntersectionObserver((entries) => {
            handleVisibilityChange(!entries.some((e) => e.isIntersecting));
          });
          visibilityIntersectionObserver.observe(root);
        }
      }

      watch(sentinelRef, () => {
        setupScrollObserver();
      });

      onMounted(async () => {
        setupVisibilityWatchers();
        setupScrollListener();
        setupScrollObserver();
        const shouldRefresh = await syncRefreshOnOpenPref();
        if (shouldRefresh || !cachedPageSnapshot || !items.value.length) {
          reloadFromStart();
        } else {
          latestSiblingsByScope.set("page", items.value.slice(0, 60));
        }
      });

      onActivated(() => {
        if (isDeactivated) {
          isDeactivated = false;
          setupScrollListener();
        }
        void handlePageReenter();
      });

      onDeactivated(() => {
        isDeactivated = true;
        removeScrollListener();
      });

      onBeforeUnmount(() => {
        if (searchDebounceTimer !== null) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        removeScrollListener();
        if (scrollObserver) {
          scrollObserver.disconnect();
          scrollObserver = null;
        }
        if (visibilityMutationObserver) {
          visibilityMutationObserver.disconnect();
          visibilityMutationObserver = null;
        }
        if (visibilityIntersectionObserver) {
          visibilityIntersectionObserver.disconnect();
          visibilityIntersectionObserver = null;
        }
      });

      const formatSelectOptions = (opts) =>
        opts.map((o) => ({
          value: o.value,
          label: typeof o.count === "number" ? `${o.label} (${o.count})` : o.label,
        }));

      return () => {
        const isMob = props.isMobile;
        const showCategoryRow = categoryOptions.value.length > 1;
        const collapsePlatform = isMob && orderedPagePlatforms.length >= 5;
        const collapseCategory = isMob && categoryOptions.value.length >= 5;

        const searchSvg = h(
          "svg",
          {
            class: "yol-search-icon",
            viewBox: "0 0 16 16",
            fill: "none",
            "aria-hidden": "true",
          },
          [
            h("circle", { cx: "7", cy: "7", r: "4.75", stroke: "currentColor", "stroke-width": "1.5" }),
            h("path", { d: "M10.7 10.7L14 14", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" }),
          ]
        );

        const refreshSvg = h(
          "svg",
          {
            class: "yol-refresh-icon",
            viewBox: "0 0 16 16",
            fill: "none",
            "aria-hidden": "true",
          },
          [
            h("path", {
              d: "M13.2 8a5.2 5.2 0 1 1-1.35-3.5M13.2 3v2.6h-2.6",
              stroke: "currentColor",
              "stroke-width": "1.5",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            }),
          ]
        );

        const searchPillEl = h("div", { class: ["yol-search-pill", isMob && "yol-search-pill-mobile"] }, [
          searchSvg,
          h("input", {
            class: "yol-search-input",
            type: "text",
            inputmode: "search",
            value: keyword.value,
            placeholder: t("searchPlaceholder"),
            onInput: (ev) => handleKeywordChange(ev && ev.target ? ev.target.value : ""),
            onKeydown: (ev) => {
              if (ev && ev.key === "Enter") handleKeywordSubmit();
            },
          }),
          keyword.value
            ? h(
                "button",
                {
                  type: "button",
                  class: "yol-search-clear",
                  title: t("clearSearchLabel"),
                  "aria-label": t("clearSearchLabel"),
                  onClick: handleKeywordClear,
                },
                "×"
              )
            : null,
        ]);

        const refreshPillEl = h("div", { class: "yol-pills yol-action-pills" }, [
          h(
            "button",
            {
              type: "button",
              class: ["yol-pill", "yol-pill-action", loading.value && "yol-pill-busy"],
              disabled: loading.value,
              title: t("actionRefresh"),
              onClick: handleManualRefresh,
            },
            [refreshSvg, h("span", null, t("actionRefresh"))]
          ),
        ]);

        return h("div", { ref: rootRef, class: ["yol-page-root", isMob && "yol-page-mobile"] }, [
          // Toolbar
          h("div", { class: "yol-toolbar" }, [
            // Row 1: Platform pills (left) + Search pill & Refresh pill (right-aligned, unified style)
            h("div", { class: ["yol-filter-row", isMob && "yol-filter-row-wrap"] }, [
              h("div", { class: "yol-filter-left" }, [
                !isMob ? h("span", { class: "yol-filter-label" }, t("filterPlatform")) : null,
                collapsePlatform
                  ? h("div", { class: "yol-filter-select" }, [
                      h(Select, {
                        modelValue: selectedPlatform.value,
                        options: orderedPagePlatforms,
                        "onUpdate:modelValue": selectPlatform,
                      }),
                    ])
                  : h("div", { class: "yol-pills-scroll", onWheel: handlePillsWheel }, [
                      h(
                        "div",
                        { class: "yol-pills" },
                        orderedPagePlatforms.map((opt) =>
                          h(
                            "button",
                            {
                              key: opt.value,
                              type: "button",
                              class: ["yol-pill", selectedPlatform.value === opt.value && "yol-pill-active"],
                              onClick: () => selectPlatform(opt.value),
                            },
                            opt.label
                          )
                        )
                      ),
                    ]),
              ]),
              h("div", { class: ["yol-row-right", isMob && "yol-row-right-mobile"] }, [
                searchPillEl,
                refreshPillEl,
              ]),
            ]),

            // Row 2: Dynamic Category pills
            showCategoryRow
              ? h("div", { class: "yol-filter-row" }, [
                  h("div", { class: "yol-filter-left" }, [
                    !isMob ? h("span", { class: "yol-filter-label" }, t("filterCategory")) : null,
                    collapseCategory
                      ? h("div", { class: "yol-filter-select" }, [
                          h(Select, {
                            modelValue: selectedCategory.value,
                            options: formatSelectOptions(categoryOptions.value),
                            "onUpdate:modelValue": selectCategory,
                          }),
                        ])
                      : h("div", { class: "yol-pills-scroll", onWheel: handlePillsWheel }, [
                          h(
                            "div",
                            { class: "yol-pills" },
                            categoryOptions.value.map((opt) =>
                              h(
                                "button",
                                {
                                  key: opt.value,
                                  type: "button",
                                  class: ["yol-pill", selectedCategory.value === opt.value && "yol-pill-active"],
                                  onClick: () => selectCategory(opt.value),
                                },
                                [
                                  h("span", null, opt.label),
                                  typeof opt.count === "number"
                                    ? h("span", { class: "yol-pill-count" }, String(opt.count))
                                    : null,
                                ]
                              )
                            )
                          ),
                        ]),
                  ]),
                ])
              : null,

            // Notice banner (e.g. direct link resolved / empty favorites hint)
            notice.value ? h("div", { class: "yol-notice-bar" }, notice.value) : null,
          ]),

          // Body: Initial Loading / Error / Empty / Grid
          loading.value && !items.value.length
            ? h("div", { class: "yol-page-center" }, [h(Loading)])
            : errorText.value && !items.value.length
              ? h("div", { class: "yol-page-error" }, [
                  h("span", { class: "yol-hint" }, errorText.value),
                  h(Button, { size: "small", variant: "default", onClick: reloadFromStart }, () => t("retryLabel")),
                ])
              : !items.value.length
                ? h(EmptyState, { title: keyword.value.trim() ? t("emptySearch") : t("emptyRooms") }, () =>
                    h(
                      Button,
                      {
                        size: "small",
                        variant: "default",
                        onClick: keyword.value.trim() ? handleKeywordClear : handleManualRefresh,
                      },
                      () => (keyword.value.trim() ? t("clearSearchLabel") : t("actionRefresh"))
                    )
                  )
                : h(
                    "div",
                    { class: ["yol-tile-grid", isMob && "yol-tile-grid-mobile"] },
                    items.value.map((item) =>
                      h(PageRoomCard, {
                        key: item.id,
                        item,
                        isMobile: isMob,
                        refresh: reloadFromStart,
                      })
                    )
                  ),

          // Pagination footer & infinite scroll sentinel
          items.value.length && (hasMore.value || loadingMore.value || moreErrorText.value)
            ? h("div", { ref: sentinelRef, class: "yol-page-footer" }, [
                loadingMore.value
                  ? h(Loading)
                  : moreErrorText.value
                    ? [
                        h("span", { class: "yol-hint" }, moreErrorText.value),
                        h(
                          Button,
                          { size: "small", variant: "text", onClick: () => void fetchRooms(true) },
                          () => t("retryLabel")
                        ),
                      ]
                    : h(
                        Button,
                        { size: "small", variant: "text", onClick: () => void fetchRooms(true) },
                        () => t("loadMoreLabel")
                      ),
              ])
            : items.value.length && !loading.value
              ? h("div", { class: "yol-page-footer" }, [h("span", { class: "yol-hint" }, t("allLoadedLabel"))])
              : null,
        ]);
      };
    },
  });

  void refreshBiliAuth();

  return {
    page: {
      label: t("pageLabel"),
      title: t("pageTitle"),
      icon: "tv",
      component: LivePlazaPage,
      toolbarActions: pageToolbarActions,
    },

    homeSections: [
      {
        id: "live-favorites",
        label: t("homeFavoritesTitle"),
        layout: "tile-row",
        defaultOrder: 20,
        itemKey: (item) => item.id,
        itemComponent: HomeFavRoomCard,
        async load() {
          const res = await ctx.plugin.invoke("homeRooms", { kind: "favorites", limit: 12 });
          const items = (res && res.items) || [];
          latestSiblingsByScope.set("home-fav", items);
          return items;
        },
      },
      {
        id: "live-plaza",
        label: t("homePlazaTitle"),
        layout: "tile-row",
        defaultOrder: 25,
        itemKey: (item) => item.id,
        itemComponent: HomePlazaRoomCard,
        async load() {
          const res = await ctx.plugin.invoke("homeRooms", { kind: "plaza", limit: 12 });
          const items = (res && res.items) || [];
          latestSiblingsByScope.set("home-plaza", items);
          return items;
        },
        morePage: {
          title: t("homePlazaTitle"),
          layout: "tile-grid",
          pageSize: 24,
          filters: [
            {
              key: "platform",
              label: t("filterPlatform"),
              options: searchPlatformOptions,
            },
          ],
          itemKey: (item) => item.id,
          itemComponent: HomeMoreRoomCard,
          emptyText: t("emptyRooms"),
          async load({ page, pageSize, filters }) {
            const res = await ctx.plugin.invoke("listRooms", {
              platform: (filters && filters.platform) || "all",
              page,
              pageSize,
            });
            const items = (res && res.items) || [];
            if (page <= 1) {
              latestSiblingsByScope.set("home-more", items);
            } else {
              const prev = latestSiblingsByScope.get("home-more") || [];
              latestSiblingsByScope.set("home-more", prev.concat(items).slice(0, 60));
            }
            return {
              items,
              hasMore: Boolean(res && res.hasMore),
            };
          },
        },
      },
    ],

    searchSections: [
      {
        id: "live-search",
        label: t("searchSectionLabel"),
        layout: "tile-grid",
        order: 60,
        showInAll: true,
        pageSize: 20,
        filters: [
          {
            key: "platform",
            label: t("filterPlatform"),
            options: searchPlatformOptions,
          },
        ],
        itemKey: (item) => item.id,
        itemComponent: SearchRoomCard,
        emptyText: t("emptySearch"),
        async search({ keyword, page, pageSize, filters }) {
          const res = await ctx.plugin.invoke("searchRooms", {
            keyword,
            platform: (filters && filters.platform) || "all",
            page,
            pageSize,
          });
          const items = (res && res.items) || [];
          if (page <= 1) {
            latestSiblingsByScope.set("search", items);
          } else {
            const prev = latestSiblingsByScope.get("search") || [];
            latestSiblingsByScope.set("search", prev.concat(items).slice(0, 60));
          }
          return {
            items,
            hasMore: Boolean(res && res.hasMore),
          };
        },
      },
    ],

    dispose() {
      disposeI18n();
      latestSiblingsByScope.clear();
      cachedPageSnapshot = null;
    },
  };
}

export default register;
