import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const read = (name) => readFile(new URL("../" + name, import.meta.url), "utf8");
const [manifestText, backend, frontend, css] = await Promise.all(
  ["plugin.json", "backend.js", "frontend.mjs", "style.css"].map(read),
);
const backendScript = new vm.Script(backend, { filename: "backend.js" });
const generatePath = "/x/passport-login/web/qrcode/generate";
const pollPath = "/x/passport-login/web/qrcode/poll";
const navPath = "/x/web-interface/nav";
const navProfile = { isLogin: true, uname: "星球相机", face: "https://i0.hdslb.com/face/test.png" };
const cookiesKey = "cookies:v1";

function response(body, { status = 200, setCookies = [] } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { setCookies: () => setCookies },
    async json() { return JSON.parse(JSON.stringify(body)); },
  };
}

function sandbox(fetch, settings = {}) {
  const store = new Map();
  let clock = 0;
  const host = {
    fetch,
    settings: { get: (key) => settings[key] },
    crypto: {
      hash: (algorithm, data) => createHash(algorithm).update(Buffer.from(data, "base64")).digest("base64"),
    },
    kv: {
      get(key) {
        const item = store.get(key);
        return item && item.expiresAt > clock
          ? { found: true, value: structuredClone(item.value) }
          : { found: false };
      },
      set(key, value, options) {
        store.set(key, { value: structuredClone(value), expiresAt: clock + (options?.ttlSec ?? Infinity) });
      },
      delete(key) { store.delete(key); },
    },
  };
  return {
    store,
    host,
    advance(seconds) { clock += seconds; },
    async invoke(name, payload) {
      const module = { exports: {} };
      const scope = vm.createContext({ module, host, TextEncoder, TextDecoder, atob, btoa }, {
        codeGeneration: { strings: false, wasm: false },
      });
      assert.equal(vm.runInContext(
        'typeof require + typeof process + typeof Buffer + typeof fetch + typeof URL + typeof setInterval', scope,
      ), "undefined".repeat(6));
      backendScript.runInContext(scope);
      return JSON.parse(JSON.stringify(await module.exports.actions[name](payload)));
    },
  };
}

function account(auth, platform = "bilibili") {
  return auth.platforms.find((entry) => entry.platform === platform);
}

test("manifest registers the v2 plugin and keeps preferences in host settings", () => {
  const manifest = JSON.parse(manifestText);
  assert.equal(manifest.version, "1.0.4");
  assert.equal(manifest.apiVersion, "2.0");
  assert.equal(manifest.id, "lzc-movie-live");
  assert.deepEqual(manifest.permissions, ["network"]);
  assert.deepEqual(manifest.runtime, { backend: "backend.js", frontend: { entry: "frontend.mjs", style: "style.css" } });
  assert.deepEqual(manifest.contributes.serve, ["stream", "hls", "seg"].map((route) => ({ route, auth: "signed" })));
  const settings = Object.fromEntries(manifest.settings.map((setting) => [setting.key, setting]));
  assert.equal(settings.defaultPlatform.default, "all");
  assert.equal(settings.streamProtocol.default, "flv");
  assert.equal(settings.autoHighestQuality.default, true);
  assert.equal(settings.refreshOnOpen.frontendReadable, true);
  for (const key of ["bilibiliCookie", "douyuCookie", "huyaCookie"]) {
    assert.equal(settings[key].type, "password");
    assert.equal(settings[key].secret, true);
    assert.equal(settings[key].frontendReadable, undefined);
  }
  assert.match(settings.bilibiliCookie.description, /右上角扫码登录/);
});

test("live Bilibili generate API produces a valid SVG QR in the restricted sandbox", async () => {
  const env = sandbox(async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, "https://passport.bilibili.com");
    assert.equal(endpoint.pathname, generatePath);
    const res = await fetch(url, { headers: options.headers, signal: AbortSignal.timeout(options.timeoutMs) });
    assert.equal(res.ok, true, "Bilibili QR HTTP " + res.status);
    return response(await res.json());
  });
  const before = Date.now();
  const result = await env.invoke("bilibiliQrGenerate");
  const qrUrl = new URL(result.url);
  assert.match(qrUrl.hostname, /(^|\.)bilibili\.com$/);
  assert.equal(qrUrl.protocol, "https:");
  assert.ok(result.key.length > 15);
  assert.ok(result.expiresAt >= before + 180_000);
  assert.equal(env.store.get("qr:" + result.key).expiresAt, 240);
  const prefix = "data:image/svg+xml;charset=utf-8,";
  assert.ok(result.qrSvgDataUrl.startsWith(prefix));
  const svg = decodeURIComponent(result.qrSvgDataUrl.slice(prefix.length));
  const match = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) \1" shape-rendering="crispEdges"><rect width="\1" height="\1" fill="#ffffff"\/><path d="((?:M\d+ \d+h\d+v1h-\d+z)+)" fill="#111318"\/><\/svg>$/.exec(svg);
  assert.ok(match, "QR should contain a square viewBox, white background and module path");
  const size = Number(match[1]);
  assert.equal((size - 25) % 4, 0);
  assert.ok(size >= 29 && size <= 65);
  const grid = Array.from({ length: size }, () => Array(size).fill(0));
  for (const [, x, y, width, back] of match[2].matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    assert.equal(width, back);
    assert.ok(+x >= 4 && +y >= 4 && +x + +width <= size - 4 && +y < size - 4);
    grid[+y].fill(1, +x, +x + +width);
  }
  for (const [x, y] of [[4, 4], [size - 11, 4], [4, size - 11]]) {
    const finder = grid.slice(y, y + 7).map((row) => row.slice(x, x + 7).join(""));
    assert.deepEqual(finder, ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"]);
  }
});

test("polling covers pending, scanned, expiry and success with private Cookie storage", async () => {
  const settings = { bilibiliCookie: "SESSDATA=manual; DedeUserID=7", douyuCookie: "acf_uid=5" };
  let keyNumber = 0;
  let pollCode = 86101;
  let callback = "";
  let setCookies = [];
  const env = sandbox(async (url, options) => {
    const endpoint = new URL(url);
    if (endpoint.pathname === generatePath) {
      const key = "test-key-" + ++keyNumber;
      return response({ code: 0, data: { qrcode_key: key, url: "https://account.bilibili.com/scan?qrcode_key=" + key } });
    }
    if (endpoint.pathname === pollPath) return response({ code: 0, data: { code: pollCode, url: callback } }, { setCookies });
    assert.equal(endpoint.pathname, navPath);
    const cookie = options.headers.Cookie;
    if (cookie.includes("SESSDATA=manual")) return response({ code: 0, data: { isLogin: true, uname: "手动账号" } });
    if (cookie.includes("SESSDATA=callback%2Csession")) return response({ code: -101 });
    assert.equal(cookie, "SESSDATA=qr%2Csession; DedeUserID=42; bili_jct=csrf");
    return response({ code: 0, data: navProfile });
  }, settings);
  env.host.kv.set(cookiesKey, { huya: "yyuid=9" });
  assert.equal(account(await env.invoke("authStatus")).accountHint, "手动账号");
  assert.equal((await env.invoke("bilibiliQrPoll", { key: "missing" })).status, "expired");
  const first = await env.invoke("bilibiliQrGenerate");
  assert.equal((await env.invoke("bilibiliQrPoll", { key: first.key })).status, "pending");
  pollCode = 86090;
  assert.equal((await env.invoke("bilibiliQrPoll", { key: first.key })).status, "scanned");
  pollCode = 86038;
  assert.equal((await env.invoke("bilibiliQrPoll", { key: first.key })).status, "expired");
  assert.equal(env.store.has("qr:" + first.key), false);

  const second = await env.invoke("bilibiliQrGenerate");
  pollCode = 0;
  setCookies = ["SESSDATA=qr%2Csession; HTTPOnly", "DedeUserID=42; Path=/"];
  callback = "https://passport.bilibili.com/success?SESSDATA=stale&bili_jct=csrf";
  const success = await env.invoke("bilibiliQrPoll", { key: second.key });
  assert.equal(success.status, "success");
  assert.equal(success.uname, navProfile.uname);
  assert.equal(success.face, navProfile.face);
  const stored = env.store.get(cookiesKey).value.bilibili;
  assert.equal(stored.uname, navProfile.uname);
  assert.equal(stored.face, navProfile.face);
  assert.equal(account(success.auth).accountHint, navProfile.uname);
  assert.equal(account(success.auth).fromSettings, false);
  assert.equal(account(success.auth).loggedIn, true);
  assert.equal(account(success.auth).face, navProfile.face);
  assert.equal(account(success.auth).cookie, undefined);
  assert.deepEqual(await env.invoke("authStatus"), success.auth);
  assert.equal((await env.invoke("bilibiliQrPoll", { key: second.key })).status, "expired");

  const cleared = await env.invoke("clearCookie", { platform: "bilibili" });
  assert.equal(account(cleared).fromSettings, true);
  assert.equal(account(cleared).accountHint, "手动账号");
  assert.equal(account(cleared, "huya").accountHint, "UID 9");
  assert.equal(account(cleared, "douyu").fromSettings, true);
  assert.deepEqual(env.store.get(cookiesKey).value, { huya: "yyuid=9" });
  assert.equal(settings.bilibiliCookie, "SESSDATA=manual; DedeUserID=7");

  const third = await env.invoke("bilibiliQrGenerate");
  setCookies = [];
  callback = "https://passport.bilibili.com/success?SESSDATA=callback%252Csession&DedeUserID=52";
  const fallback = await env.invoke("bilibiliQrPoll", { key: third.key });
  assert.equal(fallback.status, "success");
  assert.equal(account(fallback.auth).accountHint, "UID 52");
  assert.equal(env.store.get(cookiesKey).value.bilibili.cookie, "SESSDATA=callback%2Csession; DedeUserID=52");

  const fourth = await env.invoke("bilibiliQrGenerate");
  callback = "";
  await assert.rejects(env.invoke("bilibiliQrPoll", { key: fourth.key }), /未返回登录凭据/);
  assert.equal(account(await env.invoke("authStatus")).accountHint, "UID 52");
  delete settings.bilibiliCookie;
  assert.equal(account(await env.invoke("clearCookie", { platform: "bilibili" })).loggedIn, false);
});

test("settings profile cache is keyed by Cookie digest and expires after ten minutes", async () => {
  const settings = { bilibiliCookie: "SESSDATA=secret; DedeUserID=20" };
  const lookups = [];
  const env = sandbox(async (url, options) => {
    assert.equal(new URL(url).pathname, navPath);
    lookups.push(options.headers.Cookie);
    return lookups.length === 1 ? response({ code: 0, data: navProfile }) : response({}, { status: 503 });
  }, settings);
  assert.equal(account(await env.invoke("authStatus")).accountHint, navProfile.uname);
  env.advance(599);
  assert.equal(account(await env.invoke("authStatus")).accountHint, navProfile.uname);
  assert.equal(lookups.length, 1);
  env.advance(1);
  assert.equal(account(await env.invoke("authStatus")).accountHint, "UID 20");
  assert.equal(account(await env.invoke("authStatus")).accountHint, "UID 20");
  assert.equal(lookups.length, 2);
  settings.bilibiliCookie = "SESSDATA=replaced; DedeUserID=21";
  assert.equal(account(await env.invoke("authStatus")).accountHint, "UID 21");
  assert.deepEqual(lookups, ["SESSDATA=secret; DedeUserID=20", "SESSDATA=secret; DedeUserID=20", settings.bilibiliCookie]);
  assert.ok([...env.store.keys()].every((key) => !/secret|replaced/.test(key)));
});

test("Bilibili room inspection keeps FLV and HLS, quality tiers, and category filtering", async () => {
  const env = sandbox(async (url, options) => {
    const endpoint = new URL(url);
    switch (endpoint.pathname) {
      case "/room/v1/Area/getList":
        return response({ code: 0, data: [{ id: 2, name: "网游", list: [{ id: 86, parent_id: 2, name: "英雄联盟" }] }] });
      case "/room/v1/Area/getRoomList":
        assert.equal(endpoint.searchParams.get("parent_area_id"), "2");
        assert.equal(endpoint.searchParams.get("area_id"), "86");
        return response({ code: 0, data: [{ roomid: 42, title: "测试直播", area_name: "英雄联盟" }] });
      case "/room/v1/Room/room_init":
        return response({ code: 0, data: { room_id: 42, live_status: 1 } });
      case "/room/v1/Room/get_info":
        return response({ code: 0, data: { area_name: "英雄联盟" } });
      case navPath:
        return response({ code: 0, data: {} });
      case "/xlive/web-room/v2/index/getRoomPlayInfo": {
        const signedIn = options.headers.Cookie === "SESSDATA=room-cookie";
        assert.equal(endpoint.searchParams.get("qn"), signedIn ? "10000" : "400");
        const makeStream = (protocol_name, format_name) => ({
          protocol_name,
          format: [{ format_name, codec: [{
            accept_qn: [10000, 400], current_qn: signedIn ? 10000 : 400,
            base_url: "/live", url_info: [{ host: "https://stream.example" }],
          }] }],
        });
        return response({ code: 0, data: { playurl_info: { playurl: {
          g_qn_desc: [{ qn: 10000, desc: "原画" }, { qn: 400, desc: "高清" }],
          stream: [makeStream("http_stream", "flv"), makeStream("http_hls", "ts")],
        } } } });
      }
      default:
        assert.fail("Unexpected request " + url);
    }
  });
  const list = await env.invoke("listRooms", { platform: "bilibili", category: "b:2_86" });
  assert.deepEqual(list.categories, [{ value: "b:2_0", label: "网游" }, { value: "b:2_86", label: "英雄联盟" }]);
  assert.deepEqual(list.items.map((item) => item.id), ["bilibili:42"]);
  const payload = { platform: "bilibili", roomId: "42", protocol: "hls" };
  const anonymous = await env.invoke("inspectRoom", payload);
  assert.equal(anonymous.activeProtocol, "hls");
  assert.equal(anonymous.hasFlv && anonymous.hasHls, true);
  assert.deepEqual(anonymous.qualities.map((q) => [q.id, q.locked]), [["10000", true], ["400", false]]);
  env.host.kv.set(cookiesKey, { bilibili: { cookie: "SESSDATA=room-cookie" } });
  const signedIn = await env.invoke("inspectRoom", payload);
  assert.deepEqual(signedIn.qualities.map((q) => [q.id, q.locked]), [["10000", false], ["400", false]]);
  assert.equal(signedIn.qualities.find((q) => q.active).id, "10000");
});

const vue = `
  let lifecycle;
  export const defineComponent = (options) => options;
  export const h = (type, props, children) => ({ type, props: props || {}, children });
  export const ref = (value) => ({ value });
  export const computed = (get) => ({ get value() { return get(); } });
  export const nextTick = (fn) => Promise.resolve().then(fn);
  export const watch = () => {};
  export const onMounted = (fn) => lifecycle.mounted.push(fn);
  export const onBeforeUnmount = (fn) => lifecycle.unmount.push(fn);
  export const onActivated = () => {};
  export function mount(component, props) {
    const hooks = lifecycle = { mounted: [], unmount: [] };
    const render = component.setup(props);
    lifecycle = null;
    return {
      render,
      ready: Promise.all(hooks.mounted.map((fn) => fn())),
      unmount: () => hooks.unmount.forEach((fn) => fn()),
    };
  }
`;
const moduleUrl = (source) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const vueUrl = moduleUrl(vue);
const { mount } = await import(vueUrl);
const { register } = await import(moduleUrl(frontend.replace('from "vue"', 'from "' + vueUrl + '"')));

const settle = () => new Promise((resolve) => setImmediate(resolve));
const sampleQrImage = "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E";
const signedIn = { loggedIn: true, fromSettings: false, uname: navProfile.uname };
const signedOut = { loggedIn: false, fromSettings: false };
const auth = (entry) => ({ platforms: [{ platform: "bilibili", ...entry }] });
const room = { id: "bilibili:42", platform: "bilibili", roomId: "42", title: "测试直播" };

function nodes(tree) {
  if (typeof tree === "function") return nodes(tree());
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return tree && typeof tree === "object" ? [tree, ...nodes(tree.children)] : [];
}

function content(tree) {
  if (typeof tree === "function") return content(tree());
  if (Array.isArray(tree)) return tree.map(content).join("");
  if (tree && typeof tree === "object") return content(tree.children);
  return typeof tree === "string" ? tree : "";
}

function byClass(tree, name) {
  return nodes(tree).find((node) => [node.props.class].flat().includes(name));
}

function button(tree, label) {
  return nodes(tree).find((node) => (node.type === "button" || node.type?.name === "Button") && content(node) === label);
}

function click(tree, label) {
  const node = button(tree, label);
  assert.ok(node, "Missing button " + label);
  return node.props.onClick({ stopPropagation() {} });
}

function pollingTimers(t) {
  const active = new Map();
  let id = 0;
  t.mock.method(globalThis, "setInterval", (callback, delay) => {
    assert.equal(delay, 2500);
    active.set(++id, callback);
    return id;
  });
  t.mock.method(globalThis, "clearInterval", (timer) => { active.delete(timer); });
  return {
    active,
    async tick() {
      assert.equal(active.size, 1);
      await Promise.all(Array.from(active.values(), (callback) => callback()));
    },
  };
}

async function frontendHost(t, { initialAccount = signedOut, lang = "zh", actions = {}, rooms = [room] } = {}) {
  const calls = [];
  const dialogs = [];
  const toasts = [];
  let translations;
  let currentAccount = initialAccount;
  let qrCount = 0;
  const handlers = {
    authStatus: () => auth(currentAccount),
    bilibiliQrGenerate: () => ({ key: "qr-" + ++qrCount, qrSvgDataUrl: sampleQrImage, expiresAt: Date.now() + 180_000 }),
    bilibiliQrPoll: () => {
      currentAccount = signedIn;
      return { status: "success", auth: auth(currentAccount) };
    },
    clearCookie: () => {
      currentAccount = signedOut;
      return auth(currentAccount);
    },
    listRooms: () => ({ items: rooms, hasMore: false, categories: [{ value: "b:2_0", label: "网游" }] }),
    inspectRoom: (payload) => ({
      ...payload,
      ok: true,
      hasFlv: true,
      qualities: [{ id: "10000", label: "原画", locked: !currentAccount.loggedIn }],
    }),
    ...actions,
  };
  const components = Object.fromEntries(
    ["TileCard", "Button", "Select", "Tag", "Loading", "FormItem", "EmptyState"].map((name) => [name, { name }]),
  );
  const plugin = await register({
    plugin: {
      async getSettings() { return { settings: { refreshOnOpen: false, defaultPlatform: "all" } }; },
      async invoke(name, payload) {
        calls.push({ name, payload });
        assert.ok(name in handlers, "Unexpected action " + name);
        return handlers[name](payload);
      },
    },
    ui: {
      components,
      language: { value: lang },
      registerTranslations(bundles) { translations = bundles; return () => {}; },
      t(key) {
        assert.ok(Object.hasOwn(translations[lang], key), "Missing translation " + lang + "." + key);
        return translations[lang][key];
      },
      toast: {
        success: (message) => toasts.push(["success", message]),
        error: (message) => toasts.push(["error", message]),
      },
      openDialog({ component, props }) {
        const dialog = { ...mount(component, props), closed: false, component };
        function close() {
          if (dialog.closed) return;
          dialog.closed = true;
          dialog.unmount();
        }
        dialog.close = close;
        dialogs.push(dialog);
        return { close };
      },
    },
  });
  t.after(() => {
    for (const dialog of dialogs) dialog.close();
    plugin.dispose();
  });
  await settle();
  return { plugin, dialogs, toasts, requests: (name) => calls.filter((call) => call.name === name).map((call) => call.payload) };
}

test("title bar has one account entry and plaza refresh only changes the button's disabled style", async (t) => {
  assert.deepEqual([...frontend.matchAll(/^\s*import\b.*?from\s+"([^"]+)"/gm)].map((match) => match[1]), ["vue"]);
  assert.doesNotMatch(frontend, /import\s+["'].*\.css|setUserPrefs|setSettings|saveCookie/);
  assert.match(css, /\.yol-row-right\s*\{[^}]*justify-content:\s*flex-end;[^}]*margin-left:\s*auto;/);
  assert.doesNotMatch(css, /\.yol-spin\b/);
  let finishList;
  const list = new Promise((resolve) => { finishList = resolve; });
  const host = await frontendHost(t, { actions: { listRooms: () => list } });
  const { plugin } = host;
  assert.equal(plugin.page.toolbarActions.value.length, 1);
  assert.equal(plugin.page.toolbarActions.value[0].label, "扫码登录");
  assert.equal(plugin.page.toolbarActions.value[0].dot, undefined);
  assert.equal(plugin.page.placement, undefined);
  assert.ok(plugin.homeSections.every((section) => section.morePage?.toolbarActions === undefined));
  const page = mount(plugin.page.component, { isMobile: false });
  t.after(page.unmount);
  await page.ready;
  assert.equal(button(page.render(), "刷新").props.disabled, true);
  finishList({ items: [room], categories: [{ value: "b:2_0", label: "网游" }] });
  await settle();
  const tree = page.render();
  assert.equal(button(tree, "刷新").props.disabled, false);
  assert.deepEqual(nodes(tree).filter((node) => node.type === "input").map((node) => node.props.class), ["yol-search-input"]);
  assert.equal(nodes(tree).some((node) => ["textarea", "select", "Select", "Switch"].includes(node.type?.name || node.type)), false);
  assert.doesNotMatch(content(tree), /每次打开刷新|链接直达|热门优先|Cookie/);
  assert.ok(byClass(byClass(tree, "yol-row-right"), "yol-search-pill"));
  const mobile = mount(plugin.page.component, { isMobile: true });
  t.after(mobile.unmount);
  await mobile.ready;
  const platform = nodes(mobile.render()).find((node) => node.type?.name === "Select");
  assert.deepEqual(platform.props.options.map((option) => option.value), ["all", "bilibili", "huya", "douyu", "favorites"]);
});

test("QR dialog renders polling states, refreshes, then updates the toolbar and closes", async (t) => {
  const timers = pollingTimers(t);
  const queue = [{ status: "pending" }, { status: "scanned" }, { status: "expired" }];
  const host = await frontendHost(t, {
    actions: { bilibiliQrPoll: () => queue.shift() || { status: "success", auth: auth(signedIn) } },
  });
  const actions = host.plugin.page.toolbarActions;
  actions.value[0].onClick();
  const dialog = host.dialogs[0];
  await dialog.ready;
  await settle();
  assert.equal(dialog.component.name, "YolBiliQrDialog");
  assert.equal(nodes(dialog.render()).find((node) => node.type === "img").props.src, sampleQrImage);
  await timers.tick();
  assert.match(content(dialog.render()), /请用手机 B站 App 扫码/);
  await timers.tick();
  assert.match(content(dialog.render()), /已扫码，请在手机上确认/);
  await timers.tick();
  assert.match(content(dialog.render()), /二维码已过期/);
  assert.equal(timers.active.size, 0);
  await click(dialog.render(), "刷新二维码");
  await timers.tick();
  assert.equal(host.requests("bilibiliQrPoll").at(-1).key, "qr-2");
  assert.equal(dialog.closed, true);
  assert.equal(timers.active.size, 0);
  assert.equal(actions.value[0].label, navProfile.uname);
  assert.equal(actions.value[0].dot, "success");
  assert.deepEqual(host.toasts, [["success", "B站登录成功"]]);
});

test("settings account offers switch and return while sign-out is available for QR accounts", async (t) => {
  const timers = pollingTimers(t);
  const settingsAccount = { loggedIn: true, fromSettings: true, accountHint: "UID 17" };
  const host = await frontendHost(t, {
    initialAccount: signedIn,
    lang: "en",
    actions: { clearCookie: () => auth(settingsAccount) },
  });
  const actions = host.plugin.page.toolbarActions;
  actions.value[0].onClick();
  const dialog = host.dialogs[0];
  await dialog.ready;
  assert.match(content(dialog.render()), /QR login/);
  await click(dialog.render(), "Sign out");
  assert.deepEqual(host.requests("clearCookie"), [{ platform: "bilibili" }]);
  assert.equal(actions.value[0].label, "UID 17");
  assert.equal(actions.value[0].dot, "success");
  assert.match(content(dialog.render()), /Cookie from plugin settings/);
  assert.match(content(dialog.render()), /Clear the Bilibili Cookie in Settings/);
  assert.equal(button(dialog.render(), "Sign out"), undefined);
  await click(dialog.render(), "Scan to switch accounts");
  assert.match(content(dialog.render()), /Scan with the Bilibili app/);
  assert.equal(timers.active.size, 1);
  click(dialog.render(), "Back to account");
  assert.equal(timers.active.size, 0);
  await click(dialog.render(), "Scan to switch accounts");
  dialog.close();
  assert.equal(timers.active.size, 0);
  const signedOutHost = await frontendHost(t, { lang: "en" });
  assert.equal(signedOutHost.plugin.page.toolbarActions.value[0].label, "Bilibili QR");
});

test("closing during QR generation cannot leave a polling timer behind", async (t) => {
  const timers = pollingTimers(t);
  let finishGenerate;
  const pendingQr = new Promise((resolve) => { finishGenerate = resolve; });
  const host = await frontendHost(t, { actions: { bilibiliQrGenerate: () => pendingQr } });
  host.plugin.page.toolbarActions.value[0].onClick();
  const dialog = host.dialogs[0];
  await dialog.ready;
  dialog.close();
  finishGenerate({ key: "late", qrSvgDataUrl: sampleQrImage });
  await settle();
  assert.equal(timers.active.size, 0);
  assert.equal(host.requests("bilibiliQrPoll").length, 0);
});

test("locked Bilibili room offers QR login and reinspects the same room on success", async (t) => {
  const timers = pollingTimers(t);
  const huyaRoom = { id: "huya:77", platform: "huya", roomId: "77", title: "虎牙直播" };
  const host = await frontendHost(t, { rooms: [room, huyaRoom] });
  const page = mount(host.plugin.page.component, { isMobile: false });
  t.after(page.unmount);
  await page.ready;
  await settle();
  const cards = nodes(page.render()).filter((node) => node.type?.name === "YolLiveRoomCard_page");
  assert.equal(cards.length, 2);
  const openOptions = (card) => click(mount(card.type, card.props).render(), "···");
  openOptions(cards[1]);
  const huya = host.dialogs[0];
  await huya.ready;
  await settle();
  assert.match(content(huya.render()), /原画 \(需登录\)/);
  assert.equal(button(huya.render(), "扫码登录"), undefined);
  huya.close();

  openOptions(cards[0]);
  const options = host.dialogs[1];
  await options.ready;
  await settle();
  assert.match(content(options.render()), /原画 \(需登录\)登录 B站账号可解锁原画\/蓝光/);
  click(options.render(), "扫码登录");
  const qr = host.dialogs[2];
  await qr.ready;
  await settle();
  await timers.tick();
  await settle();
  assert.equal(qr.closed, true);
  assert.equal(options.closed, false);
  const inspections = host.requests("inspectRoom").filter((payload) => payload.platform === "bilibili");
  assert.equal(inspections.length, 2);
  assert.deepEqual(inspections[0], inspections[1]);
  assert.equal(button(options.render(), "扫码登录"), undefined);
  assert.ok(button(options.render(), "原画"));
  assert.equal(host.plugin.page.toolbarActions.value[0].label, navProfile.uname);
});
