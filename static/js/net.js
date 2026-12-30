// petit-helper: цены других планет (/market, сервер спрашивает Miracle Parade) и общий рюкзак с телефоном (/sync).
"use strict";
let NET = {prices: false, lan: false, local: true, server: "", url: null};
const syncOn = () => localStorage.getItem("syncOn") === "1";

// ---- настройки программы на компьютере (home.py): цены и телефон
function useNet(s) {
  NET = s;
  if (NET.local && !NET.lan) { localStorage.removeItem("syncOn"); localStorage.removeItem("sync"); }
  $("#netPrices").checked = NET.prices; $("#netPrices").disabled = !NET.local;
  const on = NET.lan && NET.url, mine = syncOn();
  $("#phone").innerHTML = !NET.local ? `<p>${esc(t("ph_here"))}</p>`
    : !NET.lan ? `<p class="empty">${esc(t("ph_intro"))}</p><button type="button" data-ph="on">${esc(t("ph_on"))}</button>`
    : !on ? `<p class="status warn">${esc(t("ph_noip"))}</p><button type="button" data-ph="off">${esc(t("ph_off"))}</button>`
    : `<div class="phone"><img src="/qr?${encodeURIComponent(NET.url.slice(-8))}" width="180" height="180" alt="${esc(t("ph_scan"))}"><div><p>${esc(t("ph_scan"))}</p><p class="purl">${esc(NET.url)}</p>
      <p class="empty">${esc(t("ph_safe"))}</p>${mine ? "" : `<button type="button" data-ph="use">${esc(t("ph_use"))}</button> `}<button type="button" data-ph="off">${esc(t("ph_off"))}</button></div></div>`;
}
async function setNet(ch) {
  try { useNet(await request("/settings", {method: "POST", body: JSON.stringify(ch)})); } catch (e) { toast(errText(e)); useNet(NET); return false; }
  return true;
}
const netReady = request("/settings").then(s => {
  useNet(s);
  if (!state.server && SERVERS[s.server] !== undefined && !(s.lan && syncOn())) setServer(s.server);
}, () => {});
$("#netPrices").onchange = async e => { await setNet({prices: e.target.checked, ...(state.server ? {server: state.server} : {})}); liveKey = ""; };
$("#phone").onclick = async e => {
  const b = e.target.closest("[data-ph]"); if (!b) return;
  b.disabled = true;
  if (b.dataset.ph !== "use" && !await setNet({lan: b.dataset.ph === "on"})) return;
  if (b.dataset.ph !== "off") { localStorage.setItem("syncOn", "1"); localStorage.removeItem("sync"); useNet(NET); syncTick(); }
  const n = $("#phone button"); if (n) n.focus();
};

// ---- цены других планет. Место для них в списках — [data-lv=семя] и [data-lvfoot]; заполняются после отрисовки
let LIVE = null, liveKey = "", liveAt = 0, liveWait = null;
async function fetchLive() {
  await netReady;
  if (!NET.prices) return {off: true};
  if (!state.server) return {error: "server"};
  if (liveKey === state.server && (liveWait || Date.now() - liveAt < (LIVE && !LIVE.error ? 5 : 1) * 60000)) return liveWait || LIVE;
  const key = liveKey = state.server;
  liveWait = request(`/market?server=${key}`).catch(() => ({error: "net"}));
  const r = await liveWait;
  if (key === liveKey) { LIVE = r; liveAt = Date.now(); liveWait = null; }
  return r;
}
const codesHtml = a => a.map(o => `<button type="button" class="code" data-code="${esc(o.code)}" title="${esc(t("lv.copy", {x: o.code}))}">${esc(o.code)} <b>${num(o.price)}</b></button>`).join(" ");
async function liveFill(box, n = 3) {
  if (!box) return;
  const L = await fetchLive(), foot = box.querySelector("[data-lvfoot]");
  if (!box.isConnected) return;
  box.querySelectorAll("[data-lv]").forEach(e => {
    const c = L.crops && L.crops[e.dataset.lv];
    e.innerHTML = c ? `${esc(t("lv.best", {x: c.best}))} ${codesHtml(c.offers.slice(0, n))}` : "";
  });
  if (!foot) return;
  const src = `<a href="https://miracleparade.com" target="_blank" rel="noopener">miracleparade.com ↗</a>`;
  foot.innerHTML = L.off ? (NET.local ? `<button type="button" class="linkbtn" data-lvset="netPrices">${esc(t("lv.offer"))}</button>` : "")
    : L.error === "server" ? `<button type="button" class="linkbtn" data-lvset="server">${esc(t("lv.server"))}</button>`
    : L.error || !Object.keys(L.crops || {}).length ? `${esc(t("lv.fail"))} ${src}`
    : `${esc(t("lv.foot", {t: clockText(L.checked), u: clockText(L.until)}))} ${src}`;
}
const LV_FOOT = `<p class="empty lvfoot" data-lvfoot></p>`;
// карточка каталога: есть ли вещь сегодня у Гленна на других планетах
async function liveItem(box, id) {
  const L = await fetchLive(), x = L.shop && L.shop[id];
  if (!box || !box.isConnected || !x) return;
  box.innerHTML = `${esc(t("lv.shop", {n: x.planets, x: x.price}))} <button type="button" class="linkbtn" data-lvcodes="${id}">${esc(t("lv.codes"))}</button>`;
}
async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; } catch { /* по http в домашней сети буфер закрыт */ }
  const a = document.createElement("textarea"), back = document.activeElement;
  a.value = s; a.style.cssText = "position:fixed;opacity:0"; (document.querySelector("dialog[open]") || document.body).append(a); a.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch { /* скажем ниже */ }
  a.remove(); if (back) back.focus({preventScroll: true});
  return ok;
}
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-code], [data-lvset], [data-lvcodes]"); if (!b) return;
  if (b.dataset.code) { toast(await copyText(b.dataset.code) ? t("lv.copied", {x: b.dataset.code}) : b.dataset.code, [], 4000); return; }
  if (b.dataset.lvset) { switchTab("settings"); $("#" + b.dataset.lvset).focus(); return; }
  b.disabled = true;
  const box = b.parentElement, r = await request(`/market?server=${state.server}&item=${b.dataset.lvcodes}`).catch(() => ({offers: []}));
  if (box.isConnected) b.outerHTML = r.offers && r.offers.length ? `<br>${codesHtml(r.offers)}` : esc(t("lv.fail"));
});

// ---- общие данные компьютера и телефона. Раз в 3 с: забрать чужие изменения, отдать свои. sync = {id, rev, j: журнал при последнем обмене, h: {ключ: отпечаток}}
const SYNC_LS = ["gifted", "learned", "missingNeighbors", "server", "level", "farmLevel", "setupDone", "giftPick", "soldDay", "triKeep", "compost", "todo"];
const SYNC_KEYS = ["shots", "journal", ...SYNC_LS];
function strHash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
// чем сейчас занят ключ: строка для сравнения (у снимков — без картинок)
const syncCur = k => k === "shots" ? shotsKey() : k === "journal" ? journal() : localStorage.getItem(k) ?? "";
const syncOut = async k => k === "shots" ? JSON.stringify({nextId, shots: await bkPack(shotData().shots)}) : syncCur(k);
// журнал меняли на обоих устройствах: к чужому прибавляем свои изменения после последнего обмена
function mergeJournal(base, mine, theirs) {
  const [b, l, r] = [base, mine, theirs].map(x => ({used: {}, extras: {}, overrides: {}, history: [], ...JSON.parse(x || "{}")})), out = structuredClone(r);
  for (const k of ["used", "extras"]) for (const n of new Set([...Object.keys(b[k]), ...Object.keys(l[k])])) {
    const d = (l[k][n] || 0) - (b[k][n] || 0);
    if (d) out[k][n] = k === "used" ? Math.max(0, (out[k][n] || 0) + d) : (out[k][n] || 0) + d;
  }
  for (const n of new Set([...Object.keys(b.overrides), ...Object.keys(l.overrides)])) if (l.overrides[n] !== b.overrides[n]) { if (n in l.overrides) out.overrides[n] = l.overrides[n]; else delete out.overrides[n]; }
  const ids = a => new Set(a.map(e => e.id)), B = ids(b.history), L = ids(l.history), R = ids(r.history);
  out.history = [...r.history.filter(e => L.has(e.id) || !B.has(e.id)), ...l.history.filter(e => !B.has(e.id) && !R.has(e.id))].sort((x, y) => x.id - y.id);
  return JSON.stringify(Object.fromEntries(JKEYS.map(k => [k, out[k]])));
}
async function applyShots(v) {
  const was = shotsKey(), d = JSON.parse(v), shots = await bkUnpack(d.shots);
  if (shotsKey() !== was) return false;   // пока распаковывали, снимки поменяли здесь
  nextId = Math.max(nextId, d.nextId || 1);
  const old = state.shots.filter(s => !s.scanning), db = await idb();
  state.shots = [...loadShots({shots}), ...state.shots.filter(s => s.scanning)]; lastShots = shotsKey();
  old.forEach(s => URL.revokeObjectURL(s.url));
  const data = shotData();
  await new Promise((ok, fail) => { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(data, KEY); tx.oncomplete = ok; tx.onerror = tx.onabort = () => fail(tx.error); });
  localStorage.setItem("shotsRev", String(Date.now()));
  renderShots(); renderUnsure(); recalc();
  return true;
}
// чужое значение — тем же путём, что изменения из второго окна
async function syncApply(k, v) {
  if (k === "shots") return applyShots(v);
  if (k === "journal") v = `{"t":${Date.now()},"d":${v}}`;
  if (v === "") localStorage.removeItem(k); else localStorage.setItem(k, v);
  window.dispatchEvent(new StorageEvent("storage", {key: k, newValue: v}));
  return true;
}
window.addEventListener("storage", e => {
  if (!loaded || e.newValue === null) return;
  if (e.key === "setupDone") { state.setupDone = e.newValue === "1"; renderSetup(); }
  else if (e.key === "soldDay") recalc();
  else if (e.key === "triKeep") { $("#triKeep").value = +e.newValue || 0; if (state.tab === "triage") loadTriage(); }
  else if (e.key === "compost") {
    const o = ls("compost", {}); CP_KEYS.forEach(id => { if (id in o) $(id)[$(id).type === "checkbox" ? "checked" : "value"] = o[id]; });
    state.compostTarget = o.target || "yield"; setOn($("#fert"), b => b.dataset.t === state.compostTarget); if (state.tab === "compost") loadCompost();
  }
});
let syncBusy = false;
async function syncTick() {
  if (syncBusy || !NET.lan || !syncOn() || !loaded || readFailed) return;
  syncBusy = true;
  try {
    // два окна на компьютере меняются данными сами: с сервером говорит одно
    if (navigator.locks) await navigator.locks.request("petit-sync", {ifAvailable: true}, l => l && syncRun());
    else await syncRun();
  } catch (e) { if (!e.net) console.warn("sync", e); }
  syncBusy = false;
}
async function syncRun() {
  let sy = ls("sync", null);
  const keep = () => localStorage.setItem("sync", JSON.stringify(sy));
  const r = await request(`/sync?id=${sy ? sy.id : ""}&rev=${sy ? sy.rev : 0}`), same = sy && r.id === sy.id;
  if (!same && (NET.local || !r.id)) {   // первый обмен: исходные данные — с компьютера
    if (!NET.local) return;
    await syncPush(null, SYNC_KEYS.filter(k => k === "shots" || syncCur(k) !== ""), true);
    return;
  }
  if (!same) sy = {id: r.id, rev: 0, j: "", h: {}};
  let all = true;
  for (const [k, v] of Object.entries(r.keys).sort(([a], [b]) => (a === "server" ? -1 : 0) - (b === "server" ? -1 : 0))) {
    const cur = syncCur(k), dirty = same && strHash(cur) !== sy.h[k];
    if (k === "journal") {
      const next = dirty && cur !== v ? mergeJournal(sy.j, cur, v) : v;
      if (next !== cur) await syncApply(k, next);
      sy.j = v; sy.h[k] = strHash(v);
    } else if (dirty) sy.h[k] = "";   // меняли и здесь, и там: остаётся последнее, то есть здешнее
    else if (k === "shots" ? await syncApply(k, v) : cur === v || await syncApply(k, v)) sy.h[k] = strHash(syncCur(k));
    else all = false;
  }
  if (all) sy.rev = r.rev;
  keep();
  const mine = all ? SYNC_KEYS.filter(k => strHash(syncCur(k)) !== (sy.h[k] ?? strHash(""))) : [];
  if (mine.length) await syncPush(sy, mine, false);
}
async function syncPush(sy, keys, force) {
  const sent = {}, sig = {}, j = journal();
  for (const k of keys) { sig[k] = strHash(syncCur(k)); sent[k] = k === "journal" ? j : await syncOut(k); }
  const r = await request("/sync", {method: "POST", body: JSON.stringify({id: sy ? sy.id : "", rev: sy ? sy.rev : 0, force, keys: sent})});
  if (r.conflict) return;   // другое устройство успело раньше: в следующий раз сначала заберём его изменения
  sy = {id: r.id, rev: r.others ? sy.rev : r.rev, j: "journal" in sent ? j : sy ? sy.j : "", h: {...(sy ? sy.h : {}), ...sig}};
  localStorage.setItem("sync", JSON.stringify(sy));
}
if (new URLSearchParams(location.search).has("join")) {   // пришли по QR-коду
  localStorage.setItem("syncOn", "1"); localStorage.removeItem("sync");
  history.replaceState(null, "", "/" + location.hash);
}
netReady.then(syncTick);
setInterval(syncTick, 3000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncTick(); });
