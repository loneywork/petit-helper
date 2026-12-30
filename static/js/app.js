// petit-helper: основная логика — перевод, связь с сервером, состояние, вкладки и настройки, скриншоты, готовка, «Все рецепты».
"use strict";
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const iconUrl = n => "/icon?name=" + encodeURIComponent(n);
const NONFOOD = "Не для готовки";  // внутренний ключ ответа «не для готовки» из старых версий: такие ячейки не учитываются
const SNAPSHOT_GAP = 30 * 60 * 1000, STALE_MS = 6 * 3600 * 1000;
const LANG_NAMES = {en: "English", ru: "Русский", chs: "简体中文", cht: "繁體中文", jp: "日本語", kr: "한국어", de: "Deutsch",
  fr: "Français", es: "Español", pt: "Português", it: "Italiano", id: "Bahasa Indonesia", th: "ไทย", tr: "Türkçe", vi: "Tiếng Việt"};
const COARSE = matchMedia("(pointer: coarse)").matches;

// ---- перевод: static/i18n/<lang>.json (I18N.ui), формы множественного числа — Intl.PluralRules
// числа от 1000 — с разделителем разрядов языка (Intl.NumberFormat)
const PLURAL = new Intl.PluralRules(LOCALE), NUMF = new Intl.NumberFormat(LOCALE, {maximumFractionDigits: 1});
const num = n => typeof n === "number" && Math.abs(n) >= 1000 ? NUMF.format(n) : n;
function t(key, p = {}) {
  let v = I18N.ui[key] ?? key;
  if (typeof v === "object") v = v[PLURAL.select(+p.n || 0)] ?? v.other ?? Object.values(v)[0];
  // на сенсорном экране клавиш нет: вместо «нажми Ctrl+V» — «выбери снимок»
  if (COARSE && /Ctrl|Strg/.test(v)) v = /^(paste_here|bar_empty|cl_none2|drop_line|td\.paste)$/.test(key) ? I18N.ui.drop_touch : v.replace(/\s*[(（](Ctrl|Strg)\+V[)）]/, "");
  v = v.replace(/<kbd>(Ctrl|Strg)<\/kbd>\s*\+\s*<kbd>V<\/kbd>/g, "<span class=\"nobr\">$&</span>");
  return v.replace(/\{(\w+)\}/g, (m, x) => x in p ? num(p[x]) : m);
}
const COLL = new Intl.Collator(LOCALE, {sensitivity: "base", numeric: true, ignorePunctuation: true});
const cmp = (a, b) => COLL.compare(String(a), String(b));
const list = a => a.join(t("list_sep"));
function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach(e => { e.textContent = t(e.dataset.i18n); });
  root.querySelectorAll("[data-i18n-html]").forEach(e => { e.innerHTML = t(e.dataset.i18nHtml); });
  root.querySelectorAll("[data-i18n-ph]").forEach(e => e.setAttribute("placeholder", t(e.dataset.i18nPh)));
  root.querySelectorAll("[data-i18n-title]").forEach(e => e.setAttribute("title", t(e.dataset.i18nTitle)));
  root.querySelectorAll("[data-i18n-aria]").forEach(e => e.setAttribute("aria-label", t(e.dataset.i18nAria)));
}
// кнопки-переключатели: .on и aria-pressed
function setOn(box, pred) {
  box.querySelectorAll("button").forEach(b => { const on = !!pred(b); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
}

// ---- фокус: списки перерисовываются через innerHTML, и кнопка под фокусом исчезала вместе с фокусом (с клавиатуры — снова от начала
// страницы). Помним, где был фокус, и после перерисовки возвращаем: та же кнопка той же карточки → первая кнопка карточки →
// карточка на том же месте → заголовок раздела. Работает само для любого списка внутри элемента с id; карточкам, которые меняют
// порядок или номер, нужен постоянный ключ data-fk. Вручную: refocus(at), где at — сохранённый до перерисовки focusAt.
let focusAt = null;
const focusBack = new WeakMap();
let dlgFocus = null;
const focusSig = e => [e.tagName, ...Object.keys(e.dataset), e.dataset.v || ""].join();        // роль кнопки
const focusKey = e => [e.tagName, e.id, ...Object.entries(e.dataset).flat()].join("\u0000");   // она же с данными предмета
const canFocus = e => !e.disabled && e.tabIndex >= 0 && e.getClientRects().length > 0;
const focusables = box => [...box.querySelectorAll("button, a[href], input, select, summary")].filter(canFocus);
document.addEventListener("focusin", e => {
  const el = e.target;
  if (el.closest("#toast")) return;  // уведомление временное: после «Отменить» возвращаемся туда, где были до него
  const item = el.closest("[data-fk]"), box = (item ? item.parentElement : el.parentElement).closest("[id]");
  if (!box) { focusAt = null; return; }
  const dlg = el.closest("dialog");
  if (dlg && focusAt && !dlg.contains(focusAt.box)) focusBack.set(dlg, focusAt);  // откуда открыли окно
  focusAt = {el, box, id: box.id, fk: item && item.dataset.fk, sig: focusSig(el), key: focusKey(el),
    i: item ? [...box.querySelectorAll("[data-fk]")].indexOf(item) : [...box.querySelectorAll(el.tagName)].filter(x => focusSig(x) === focusSig(el)).indexOf(el)};
});
document.addEventListener("pointerdown", e => { if (!e.target.closest("#toast")) focusAt = null; }, true);  // нажали мимо — фокус снят намеренно
function focusTarget(at) {
  const box = at.box.isConnected ? at.box : document.getElementById(at.id);
  if (!box) return null;
  const same = (list, what, get) => list.find(e => get(e) === what);
  if (at.fk) {
    const items = [...box.querySelectorAll("[data-fk]")], item = items.find(x => x.dataset.fk === at.fk) || items[Math.min(at.i, items.length - 1)];
    const f = item ? focusables(item) : [];
    if (f.length) return same(f, at.key, focusKey) || same(f, at.sig, focusSig) || f[0];
  } else {
    const f = focusables(box), alike = f.filter(e => focusSig(e) === at.sig);
    if (f.length) return same(f, at.key, focusKey) || alike[Math.min(Math.max(at.i, 0), alike.length - 1)] || f[0];
  }
  const sec = box.closest("section, dialog"), h = sec && sec.querySelector("h2");
  if (!h || !h.getClientRects().length) return null;
  h.tabIndex = -1;
  return h;
}
function refocus(at = focusAt) {
  const el = at && focusTarget(at);
  if (!el) return false;
  el.focus({preventScroll: true});
  if (el.matches("input[type=number]")) el.select();
  if (el.matches(":focus-visible")) el.scrollIntoView({block: "nearest"});
  return true;
}
new MutationObserver(() => {
  const a = document.activeElement;
  if (!focusAt || (a !== document.body && a !== focusAt.el)) return;
  // кнопка, отключённая на время запроса, ещё на месте: ждём перерисовки
  if (!focusAt.el.isConnected || !focusAt.el.getClientRects().length) refocus();
}).observe(document.body, {childList: true, subtree: true});
// окно закрыли, а карточки, из которой его открыли, уже нет: браузеру вернуть фокус некуда
document.addEventListener("close", e => {
  const at = focusBack.get(e.target);
  focusBack.delete(e.target);
  if (at && (document.activeElement === document.body || e.target.contains(document.activeElement))) refocus(at);
  dlgFocus = document.activeElement;
}, true);

// ---- связь с сервером: сеть → баннер «не отвечает», ответ с ошибкой → исключение с текстом
let offline = false, pingTimer = 0;
function setOffline(v) {
  if (v === offline) return;
  offline = v;
  $("#offline").classList.toggle("hidden", !v);
  clearInterval(pingTimer); pingTimer = setInterval(ping, v ? 5000 : 60000);
  if (!v) recalc();
}
async function request(path, opts) {
  let r;
  try { r = await fetch(path, opts); } catch (e) {
    if (opts && opts.signal && opts.signal.aborted) throw e;   // отменили сами, связь ни при чём
    setOffline(true);
    throw Object.assign(new Error(t("err_net")), {net: true});
  }
  setOffline(false);
  let data = null;
  try { data = await r.json(); } catch { /* не JSON */ }
  if (!r.ok || data === null) throw Object.assign(new Error((data && data.error) || `HTTP ${r.status}`), {server: true});
  return data;
}
const api = (path, body) => request(path, {method: "POST", body: JSON.stringify({...body, lang: LANG, server: state.server})});
const errText = e => e && e.net ? t("err_net") : t("err_server", {x: (e && e.message) || ""});
function failBox(el, e, retry) {
  el.innerHTML = `<div class="errbox" role="alert">${esc(errText(e))} <button>${esc(t("retry"))}</button></div>`;
  el.querySelector(".errbox button").onclick = retry;
}
async function ping() {
  try { await fetch("/ping", {cache: "no-store"}); setOffline(false); } catch { setOffline(true); }
  timeChanged();
}
// страница открыта, а игровые сутки или день с ночью сменились
let partNow = "";
function timeChanged() {
  const part = dayPart();
  const newDay = dayNow !== gameDay(Date.now());
  if (newDay) { dayNow = gameDay(Date.now()); recalc(); }
  if (partNow && part !== partNow) {
    if (state.tab === "today" && !newDay) loadToday();
    if (state.tab === "catalog" && CAT && catEff().now && !catState.time) catChanged();
  }
  partNow = part;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) timeChanged(); });

// ---- состояние
const KITCHEN_LEGACY = {"кастрюля": "Cooking Pot", "духовая печь": "Oven", "блендер": "Blender"};  // старые значения localStorage
const ls = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const cpSaved = ls("compost", {});
const state = {
  shots: [],        // {id, url, blob, time, tab, cat, scanning, st, cells}
  extras: {},       // ручные добавки: name -> count
  overrides: {},    // поправки количества: name -> count
  used: {},         // потрачено: name -> count
  history: [],      // [{id, h: {k: dish|menu|compost|gift, …}, picks, t}]
  level: localStorage.getItem("level") || "",
  farmLevel: +(localStorage.getItem("farmLevel") || cpSaved["#cpFarm"] || 6),
  server: localStorage.getItem("server") || "",  // ключ SERVERS; пусто — игровые сутки по часам компьютера
  kitchen: KITCHEN_LEGACY[localStorage.getItem("kitchen")] ?? (localStorage.getItem("kitchen") || ""),
  missingNeighbors: ls("missingNeighbors", []),
  gifted: ls("gifted", {}),   // сосед -> игровой день, когда подарено
  triFilter: "",
  learned: new Set(ls("learned", [])),
  bookFilter: localStorage.getItem("bookFilter") ?? (localStorage.getItem("onlyLearned") === "1" ? "mine" : ""),
  sortBy: localStorage.getItem("sortBy") || "strength",
  cookFor: localStorage.getItem("cookFor") || "", searchFor: "",  // «Для чего»: занятие, которому помогает эффект блюда
  tab: "cook", search: "", searchFilter: "", searchBook: "", searchSort: localStorage.getItem("searchSort") || "name",
  compostTarget: cpSaved.target || "yield", invKind: "food", almostAll: false, ingOff: "", ingPin: null,
};
// первый запуск: пока не настроено, показываем карточку настройки (у старых пользователей уровень/соседи уже сохранены)
state.setupDone = localStorage.getItem("setupDone") === "1" || (localStorage.getItem("setupDraft") === null && (localStorage.getItem("level") !== null || localStorage.getItem("missingNeighbors") !== null));
let nextId = 1, nameByLabel = new Map(), lastResult = null, allNames = [], nameInfo = new Map(), nbNames = {}, nbList = [];

// ---- игровые сутки: сброс в 06:00 по серверу игры. Здесь единственный расчёт времени сервера (в Python — planner.server_now)
const HOUR = 3600 * 1000, SERVERS = {america: -5, europe: 1, asia: 8, tw: 8}, DAY_RESET = 6;
// часы сервера: Date, в чьих полях UTC лежит время сервера; сервер не выбран — часы компьютера
function srvClock(ms = Date.now()) {
  const off = SERVERS[state.server];
  return new Date(off === undefined ? ms - new Date(ms).getTimezoneOffset() * 60000 : ms + off * HOUR);
}
const srvStamp = ms => srvClock(ms).toISOString().slice(0, 19).replace("T", " ");  // «2026-12-30 06:00:00», как в таблицах игры
const gameDay = ms => new Date(srvClock(ms) - DAY_RESET * HOUR).toISOString().slice(0, 10);
// время из таблицы игры → момент (ms)
function srvTime(stamp) {
  const off = SERVERS[state.server], iso = stamp.replace(" ", "T");
  return off === undefined ? new Date(iso).getTime() : Date.parse(iso + "Z") - off * HOUR;
}
// день месяца на языке интерфейса: по моменту — в часах игрока, по дате игровых суток «2027-01-03» — как есть
const dayText = ms => new Intl.DateTimeFormat(LOCALE, {day: "numeric", month: "long"}).format(ms);
const dateText = day => new Intl.DateTimeFormat(LOCALE, {day: "numeric", month: "long", timeZone: "UTC"}).format(Date.parse(day));
const hourText = h => new Intl.DateTimeFormat(LOCALE, {hour: "2-digit", minute: "2-digit"}).format(srvTime(`${gameDay(Date.now())} ${String(h).padStart(2, "0")}:00:00`));
let dayNow = gameDay(Date.now());

const saveGifted = () => localStorage.setItem("gifted", JSON.stringify(state.gifted));

// ---- сохранение между перезагрузками (IndexedDB: скриншоты — как Blob)
const DB_NAME = "petit-cook", KEY = "state";
function idb() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
  });
}
// Журнал, расход и ручные правки пишутся сразу и синхронно (localStorage): закрытие страницы их не теряет, второе окно видит их
// по событию storage. Скриншоты — в IndexedDB с задержкой; при чтении берём ту запись журнала, что новее.
const JKEYS = ["extras", "overrides", "used", "history"];
const journal = () => JSON.stringify(Object.fromEntries(JKEYS.map(k => [k, state[k]])));
let lastJournal = "", lastShots = "", loaded = false, readFailed = false, cookFail = null;
function saveJournal() {
  if (!loaded) return;
  const j = journal();
  if (j === lastJournal) return;
  try { localStorage.setItem("journal", `{"t":${Date.now()},"d":${j}}`); lastJournal = j; } catch (e) { saveProblem(e); }
}
const shotsKey = () => state.shots.filter(s => !s.scanning).map(s => s.id + ":" + s.time + ":" + s.cells.map(c => c.chosen === undefined ? "?" : c.chosen + c.count).join()).join("|");
// ответы и количества ячеек — тоже сразу (мелкая запись): снимки в IndexedDB догоняют через долю секунды
function saveCells() {
  try {
    localStorage.setItem("cells", JSON.stringify({t: Date.now(), s: Object.fromEntries(state.shots.filter(s => !s.scanning && s.cells.length)
      .map(s => [s.id, s.cells.map(c => [c.chosen === undefined ? 0 : c.chosen, c.count, c.own ? 1 : 0])]))}));
  } catch (e) { saveProblem(e); }
}
function applyCells(data) {
  const j = ls("cells", null);
  if (!j || !j.s || data.saved > j.t) return;
  (data.shots || []).forEach(s => { const a = j.s[s.id]; if (a && s.cells && a.length === s.cells.length) s.cells.forEach((c, i) => { c.chosen = a[i][0] === 0 ? undefined : a[i][0]; c.count = a[i][1]; if (a[i][2]) c.own = true; }); });
}
function saveProblem(e) { console.warn("save failed", e); $("#saveFail").classList.remove("hidden"); }
const shotData = () => ({saved: Date.now(), nextId, extras: state.extras, overrides: state.overrides, used: state.used, history: state.history,
        shots: state.shots.filter(s => s.blob && !s.scanning && s.cells.length && !(s.st && s.st.err))
          .map(s => ({id: s.id, blob: s.blob, hash: s.hash, time: s.time, tab: s.tab, cat: s.cat, partial: s.partial, st: s.st, cells: s.cells}))});
let saveTimer = 0;
function save() {
  if (!loaded || readFailed) return;
  saveJournal();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const db = await idb(), key = shotsKey();
      // скриншоты с ошибкой или без ячеек не сохраняем
      const data = shotData();
      await new Promise((ok, fail) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(data, KEY);
        tx.oncomplete = ok; tx.onerror = tx.onabort = () => fail(tx.error);
      });
      $("#saveFail").classList.add("hidden");
      if (key !== lastShots) { lastShots = key; localStorage.setItem("shotsRev", String(Date.now())); }  // второе окно перечитает снимки
    } catch (e) { saveProblem(e); }
  }, 400);
}
$("#saveRetry").onclick = () => {
  $("#saveFail").classList.add("hidden");
  if (readFailed) restore().then(recalc); else { lastJournal = ""; save(); }
};
// изменения из второго окна программы
window.addEventListener("storage", e => {
  if (!loaded || readFailed || e.newValue === null) return;
  if (e.key === "journal") {
    try { Object.assign(state, JSON.parse(e.newValue).d); } catch { return; }
    lastJournal = journal(); histSeq = Math.max(histSeq, ...state.history.map(x => x.id)); recalc();
  } else if (e.key === "shotsRev") {
    const own = state.shots.filter(s => s.scanning);
    readState().then(data => {
      if (!data) return;
      nextId = Math.max(nextId, data.nextId || 1);
      state.shots = [...loadShots(data), ...own]; lastShots = shotsKey();
      renderShots(); renderUnsure(); recalc();
    }).catch(() => {});
  } else if (e.key === "gifted") { state.gifted = ls("gifted", {}); recalc(); }
  else if (e.key === "learned") { state.learned = new Set(ls("learned", [])); render(); }
  else if (e.key === "missingNeighbors") {
    state.missingNeighbors = ls("missingNeighbors", []);
    $$("#nbrs input").forEach(i => { i.checked = !state.missingNeighbors.includes(i.dataset.n); }); recalc();
  } else if (e.key === "server") { state.server = e.newValue; dayNow = gameDay(Date.now()); renderLevel(); recalc(); }
  else if (e.key === "level" || e.key === "farmLevel") {
    state.level = localStorage.getItem("level") || ""; state.farmLevel = +(localStorage.getItem("farmLevel") || 6); renderLevel(); recalc();
  }
});
// статус скриншота; у сохранённых старой версией (поле status — текст) выводится заново из ячеек
const shotSt = s => ({cloth: s.cat === "clothing", n: s.cells.length, unsure: s.cells.filter(c => !c.sure).length, partial: !!s.partial});
let histSeq = Date.now();
// номер записи журнала: на компьютере чётный, на телефоне нечётный — одновременные действия не получат один номер
const nextHist = () => { histSeq = Math.max(histSeq + 1, Date.now()); if (histSeq % 2 !== (NET.local ? 0 : 1)) histSeq++; return histSeq; };
async function readState() {
  const db = await idb();
  return new Promise((ok, fail) => { const r = db.transaction("kv").objectStore("kv").get(KEY); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
}
const loadShots = data => (data.shots || []).map(s => ({...s, st: s.st || shotSt({...s, cells: s.cells || []}), url: URL.createObjectURL(s.blob)}));
async function restore() {
  try {
    const saved = await readState(), j = ls("journal", null);
    readFailed = false; loaded = true;
    if (!saved && !j) return;
    const data = {...saved};
    if (j && j.d && !(data.saved > j.t)) Object.assign(data, j.d);
    applyCells(data);
    nextId = data.nextId || 1;
    Object.assign(state, {extras: data.extras || {}, overrides: data.overrides || {}, used: data.used || {}, history: data.history || []});
    state.history.forEach(e => { if (!e.id) e.id = nextHist(); });
    histSeq = Math.max(histSeq, ...state.history.map(e => e.id));
    state.shots = [...loadShots(data), ...state.shots]; lastShots = shotsKey();
    renderShots(); renderUnsure();
    navigator.storage?.persist?.();
  } catch (e) { readFailed = true; loaded = true; saveProblem(e); }  // не прочитали — не пишем пустое поверх настоящего
}

// ---- журнал «Сделано»: у каждой записи свой id, отмена удаляет именно её
const HIST_ICON = {dish: "🍳", menu: "🍽", compost: "🌱", gift: "🎁", sell: "🪙"};
function pushHistory(h, picks) {
  const e = {id: nextHist(), h, picks, t: Date.now()};
  picks.forEach(n => { state.used[n] = (state.used[n] || 0) + 1; });
  state.history.push(e);
  return e.id;
}
function undoHistory(id) {
  const i = id == null ? state.history.length - 1 : state.history.findIndex(e => e.id === id);
  if (i < 0) { toast(t("undo_gone")); return false; }
  const [e] = state.history.splice(i, 1);
  // блюдо из этой записи уже подарено — подарок отменяется вместе с ней, иначе вернулись бы потраченные продукты
  const made = e.h && (e.h.k === "dish" ? [e.h.name] : e.h.k === "menu" ? Object.keys(e.h.d || {}) : []) || [];
  const lost = [];
  for (const x of made) for (let g; madeLeft(x) < 0 && (g = state.history.findLast(y => y.h && y.h.k === "gift" && y.h.made && y.h.x === x));) { lost.push(g.h.nb); undoHistory(g.id); }
  if (lost.length) setTimeout(() => toast(t("undo_gifts", {x: list(lost.map(nbName))})), 0);
  e.picks.forEach(n => { state.used[n] = Math.max(0, (state.used[n] || 0) - 1); });
  if (toastHist === e.id) $("#toast").classList.add("hidden");  // отменили в другом месте — старое «отменить» уже ни к чему
  if (e.h && e.h.k === "gift" && e.h.nb && state.gifted[e.h.nb]) { delete state.gifted[e.h.nb]; saveGifted(); }
  if (typeof compostDone !== "undefined" && compostDone && compostDone.id === e.id) compostDone = null;
  recalc();
  return true;
}
// «Манго ×37, Шмель ×1, +4»
const soldNames = xs => list([...xs.slice(0, 2).map(([n, k]) => `${label(n)} ×${num(k)}`), ...(xs.length > 2 ? ["+" + (xs.length - 2)] : [])]);
function histText(e) {
  const x = e.h;
  if (!x) return LANG === "ru" ? e.dish : t("hist_old");  // запись старой версии (текст по-русски)
  if (x.k === "compost") return t("hist_compost", {n: x.n});
  if (x.k === "menu") return t("hist_menu", {n: x.n});
  if (x.k === "sell") return t("hist_sell", {x: x.x ? `${label(x.x)} ×${num(x.n)}` : x.xs ? soldNames(x.xs) : "×" + num(x.n), v: x.v});
  if (x.k === "gift") return t("hist_gift", {nb: nbName(x.nb)}) + (x.x ? ` (${label(x.x)})` : "");
  const d = lastResult && lastResult.all.find(r => r.name === x.name);
  return (d ? dname(d) : label(x.name)) + (x.n > 1 ? ` ×${x.n}` : "");
}
// в «Сделано» — только записи текущего игрового дня (с отменой); более старые — числом, очистка — в ⚙
const todayHist = () => { const d = gameDay(Date.now()); return state.history.filter(e => gameDay(e.t || 0) === d); };
function renderCooked() {
  const today = todayHist().slice().reverse();
  const item = e => {
    const txt = histText(e);
    return `<span class="hi" data-fk="${e.id}">${HIST_ICON[e.h && e.h.k] || "•"} <span>${esc(txt)}</span>${e.base ? ` <small class="empty">${esc(t("hist_base"))}</small>` : ""} <small class="empty">${esc(clockText(e.t))}</small><button class="x" data-hid="${e.id}" title="${esc(t("undo"))}" aria-label="${esc(t("undo_this", {x: txt}))}">↶</button></span>`;
  };
  $("#cooked").classList.toggle("hidden", !today.length);
  $("#cooked .list").innerHTML = today.length ? item(today[0]).replace(/<button class="x".*?<\/button>/, "") : "";   // отмена последнего рядом, подписанной кнопкой
  $("#triDone").classList.toggle("hidden", !today.length); $("#triDone .list").textContent = today.length ? histText(today[0]) : "";
  // весь день: в «Готовке» и в «Разборе»
  $$(".dayhist").forEach(d => {
    d.classList.toggle("hidden", today.length < (d.closest("#cooked") ? 2 : 1));
    d.innerHTML = `<summary>${esc(t("hist_day", {n: today.length}))}</summary><div class="hlist">${today.map(item).join("")}</div>`;
  });
  $("#clearHist").disabled = !state.history.length;
  $("#clearHist").textContent = t("clear_hist", {n: state.history.length});
}
// продажи рынку (дневной лимит) и приготовленное сегодня живут до конца игрового дня, даже если журнал очищен
const keepDay = made => localStorage.setItem("soldDay", JSON.stringify({day: gameDay(Date.now()), gm: marketSold(), made: made ? madeToday() : {}}));
function clearHistory() {
  const prev = state.history, kept = localStorage.getItem("soldDay");
  keepDay(true);
  state.history = [];
  renderCooked(); save();
  toast(t("hist_cleared"), () => { state.history = prev; if (kept === null) localStorage.removeItem("soldDay"); else localStorage.setItem("soldDay", kept); renderCooked(); save(); });
}

// ---- тост: текст и до двух действий (по умолчанию — «отменить»)
// действие с tab — переход на вкладку: если пользователь сам туда перешёл, тост прячется
let toastTimer = 0, toastTabs = [], toastHist = null, toastInfo = false;
function toast(text, actions = [], ms = 7000) {
  toastHist = typeof actions === "function" && state.history.length ? state.history.at(-1).id : null;
  if (typeof actions === "function") actions = [{label: t("undo"), fn: actions}];
  toastTabs = actions.map(a => a.tab).filter(Boolean); toastInfo = actions.length > 0 && actions.every(a => a.tab === "settings");
  $("#toast .msg").textContent = text;
  const box = $("#toast .tbtns"); box.innerHTML = "";
  actions.forEach(a => {
    const b = document.createElement("button"); b.textContent = a.label;
    b.onclick = () => { $("#toast").classList.add("hidden"); a.fn(); };
    box.append(b);
  });
  $("#toast").classList.remove("hidden");
  document.documentElement.style.setProperty("--toast-h", $("#toast").offsetHeight + 24 + "px");   // страницу можно прокрутить выше уведомления
  clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, ms);
}
// пока на уведомлении курсор или фокус, оно не исчезает
function hideToast() {
  const el = $("#toast");
  if (el.matches(":hover") || el.contains(document.activeElement)) { toastTimer = setTimeout(hideToast, 1500); return; }
  el.classList.add("hidden");
}

// ---- вкладки: 7 разделов + настройки; «Все рецепты», «Компостер» и «Овощи» — переключатели внутри «Готовки», «Разбора» и «Сада».
// На телефоне 8 подписей не помещаются: «Астровояж» там — переключатель внутри «Каталога» (кнопка панели скрыта, .phoneseg)
const TAB_NAV = {search: "cook", compost: "triage", clothes: "triage", crops: "flowers"};
const TABS = ["today", "cook", "search", "gifts", "triage", "compost", "clothes", "flowers", "crops", "catalog", "astro", "settings"];
const PHONE = matchMedia("(max-width: 700px)");
const navOf = tab => tab === "astro" && PHONE.matches ? "catalog" : TAB_NAV[tab] || tab;
function syncNav() {
  const nav = navOf(state.tab);
  $$("#tabs [role=tab]").forEach(b => {
    const on = b.dataset.tab === nav;
    b.classList.toggle("on", on); b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1;
    b.setAttribute("aria-controls", "main-" + (on ? state.tab : b.dataset.tab));
  });
}
PHONE.addEventListener("change", syncNav);
function switchTab(tab, {push = true, focus = false, keep = false} = {}) {  // keep — не уводить фокус с панели вкладок
  if (!TABS.includes(tab)) tab = "cook";
  const prev = state.tab;
  state.tab = tab;
  if (prev === "compost" && tab !== "compost") compostDone = null;
  if (toastTabs.includes(tab) || (prev !== tab && toastInfo)) $("#toast").classList.add("hidden");   // сообщение без отмены на другой вкладке только мешает
  syncNav();
  $$("main[data-tab]").forEach(m => m.classList.toggle("hidden", m.dataset.tab !== tab));
  $$(".seg").forEach(g => setOn(g, b => b.dataset.go === tab));
  document.body.dataset.tab = tab;
  renderInvBar();
  $("#skipLink").classList.toggle("hidden", tab !== "cook" || !Object.keys(lastInv).length);
  setHash(push && prev !== tab);
  if (tab === "search") { renderSearch(); if (focus || (!COARSE && !keep)) $("#search").focus({preventScroll: true}); }
  if (tab === "today") loadToday();
  if (tab === "compost") loadCompost();
  if (tab === "gifts") loadGifts();
  if (tab === "triage") loadTriage();
  if (tab === "clothes") loadClothing();
  if (tab === "flowers") loadFlowers();
  if (tab === "crops") loadCrops();
  if (tab === "astro") loadAstro();
  if (tab === "settings") { $("#taught").innerHTML = ""; loadTaught(); }   // в старом списке могут быть уже забытые образцы
  if (tab === "catalog") loadCatalog().then(() => { if (!COARSE && !keep) $("#catSearch").focus({preventScroll: true}); });
  if (prev !== tab) window.scrollTo({top: 0});
}
function setHash(push) {
  const h = "#" + state.tab + (state.tab === "catalog" ? catHashParams() : "");
  if (location.hash === h) return;
  if (push) history.pushState(null, "", h); else history.replaceState(null, "", h);
}
function readHash() {
  const [tab, qs] = location.hash.slice(1).split("?");
  if (tab === "catalog" && qs !== undefined) catFromHash(qs);
  return tab === "nbrs" ? "settings" : tab;
}
$("#tabs").onclick = e => { const b = e.target.closest("[role=tab]"); if (b) switchTab(b.dataset.tab); };
$("#tabs").addEventListener("keydown", e => {
  const bs = $$("#tabs [role=tab]").filter(b => b.getClientRects().length), i = bs.indexOf(document.activeElement);
  if (i < 0) return;
  const j = {ArrowRight: (i + 1) % bs.length, ArrowLeft: (i - 1 + bs.length) % bs.length, Home: 0, End: bs.length - 1}[e.key];
  if (j === undefined) return;
  e.preventDefault(); bs[j].focus(); switchTab(bs[j].dataset.tab, {keep: true});
});
document.addEventListener("click", e => { const b = e.target.closest(".seg [data-go], [data-goto]"); if (b) switchTab(b.dataset.go || b.dataset.goto); });
// «Назад» при открытом окне закрывает окно (окно кладёт запись в историю, см. openDialog)
let dlgBack = false;
window.addEventListener("popstate", () => {
  if (dlgBack) {
    dlgBack = false;
    // адрес #search совпадает с id поля поиска: возврат по истории уводил туда фокус с карточки
    const f = dlgFocus;
    setTimeout(() => { if (f && f !== document.body && f.isConnected && !document.querySelector("dialog[open]")) f.focus({preventScroll: true}); });
    return;
  }
  if ($("#dlg").open) { $("#dlg").close(); return; }
  const tab = readHash(); switchTab(tab, {push: false}); if (tab === "catalog" && CAT) { syncCatControls(); renderCatalog(); }
});

// ---- настройки: уровень готовки, уровень фермерства, язык, соседи; карточка первого запуска
function fillSelect(sel, from, to, withAny) {
  sel.innerHTML = (withAny ? `<option value="">${esc(t(withAny === "pick" ? "setup_pick_level" : "level_unknown"))}</option>` : "")
    + Array.from({length: to - from + 1}, (_, i) => `<option value="${from + i}">${from + i}</option>`).join("");
}
function renderLevel() {
  $("#level").value = state.level; $("#farmLevel").value = state.farmLevel;
  $("#server").value = state.server;
  $$(".srvhint").forEach(e => { e.textContent = t("srv_hint", {t: hourText(DAY_RESET)}); });
  const chip = $("#lvlChip");
  chip.textContent = state.level ? t("lvl_chip", {n: state.level}) : t("lvl_chip_none");
  chip.classList.toggle("warn", !state.level);
  chip.title = t("set_title");
}
function setLevel(v) {
  state.level = v; localStorage.setItem("level", v); renderLevel(); recalc();
}
function setFarm(v) {
  state.farmLevel = Math.max(1, Math.min(13, +v || 1)); localStorage.setItem("farmLevel", state.farmLevel); renderLevel();
  if (state.tab === "compost") loadCompost();
}
function setServer(v) {
  if (v === state.server) return;
  const today = Object.keys(state.gifted).filter(n => state.gifted[n] === dayNow);
  state.server = v; localStorage.setItem("server", v); dayNow = gameDay(Date.now());
  if (NET.local && NET.server !== v) setNet({server: v});
  today.forEach(n => {  // подаренное сегодня — по времени подарка в сутках нового сервера
    const e = state.history.findLast(x => x.h && x.h.k === "gift" && x.h.nb === n);
    state.gifted[n] = gameDay(e ? e.t : Date.now());
    if (e) e.h.day = state.gifted[n];
  });
  saveGifted(); renderLevel(); recalc();
}
function setMissing(list) {
  state.missingNeighbors = list; localStorage.setItem("missingNeighbors", JSON.stringify(list));
  $$("#nbrs input").forEach(i => { i.checked = !list.includes(i.dataset.n); });
  recalc();
}
// первая настройка: уровень нужно выбрать, «без соседей» — подтвердить вторым нажатием «Готово»
function obReset() {
  $("#obLevel").removeAttribute("aria-invalid"); $("#obLevelErr").classList.add("hidden");
}
// вероятный сервер по часовому поясу компьютера: только подсказка в настройке, решает игрок
function guessServer() {
  let z = ""; try { z = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { /* нет пояса */ }
  if (/Taipei|Hong_Kong|Macau/.test(z)) return "tw";
  if (/^America\//.test(z)) return "america";
  const off = -new Date().getTimezoneOffset() / 60;
  return off >= 6 ? "asia" : off >= -1 ? "europe" : "america";
}
function renderSetup() {
  $("#setupCard").classList.toggle("hidden", state.setupDone);
  if (state.setupDone) return;
  localStorage.setItem("setupDraft", "1");
  obReset();
  $("#obLevel").value = state.level || ""; $("#obFarm").value = Math.min(state.farmLevel, 13); $("#obServer").value = state.server || guessServer();
  if (nbList.length) $("#obNbrs").innerHTML = nbList.map(n => [n, localStorage.getItem("missingNeighbors") !== null && !state.missingNeighbors.includes(n.name)]).map(([n, on]) => `<button type="button" data-n="${esc(n.name)}" class="${on ? "on" : ""}" aria-pressed="${on}">${esc(n.loc || n.name)}</button>`).join("");
}
function finishSetup(apply) {
  if (apply) {
    if (!$("#obLevel").value) {
      $("#obLevel").setAttribute("aria-invalid", "true"); $("#obLevelErr").classList.remove("hidden"); $("#obLevel").focus();
      return;
    }
    const have = new Set($$("#obNbrs button.on").map(b => b.dataset.n));
    setLevel($("#obLevel").value); setFarm($("#obFarm").value); setServer($("#obServer").value);
    setMissing(nbList.map(n => n.name).filter(n => !have.has(n)));
    toast(t("setup_done_toast", {n: state.level, m: have.size}), [{label: t("tab.settings"), fn: () => switchTab("settings"), tab: "settings"}]);
  }
  state.setupDone = true; localStorage.setItem("setupDone", "1"); localStorage.removeItem("setupDraft"); renderSetup();
  switchTab("today");
}

// ---- подсказки названий, соседи
const labelOf = x => x.loc && x.loc !== x.name ? `${x.loc} (${x.name})` : x.name;
const label = n => n === NONFOOD ? t("not_food") : (nameInfo.get(n) || {}).loc || n;
const resolveName = raw => nameByLabel.get(normQ(raw)) || nameByLabel.get(raw.trim().toLowerCase()) || null;
// неизвестное название не принимаем: показываем до 5 похожих (кнопки с data-sug — EN-ключ)
let sugIndex = null;
function suggestNames(raw) {
  if (!sugIndex || sugIndex.src !== allNames) {
    sugIndex = allNames.map(x => indexFields({en: x.name}, [x.loc || x.name, x.name], [], []));
    sugIndex.src = allNames;
  }
  const q = prepQuery(raw);
  let hits = q ? searchAll(sugIndex, q).found.sort((a, b) => b._s - a._s || a._n.length - b._n.length) : [];
  if (!hits.length) {  // поиск ничего не дал («мнго»): ближайшие по числу правок
    const n = normQ(raw), d = o => editDist(n, o._n) / Math.max(n.length, o._n.length);
    hits = sugIndex.map(o => [d(o), o]).filter(([x]) => x <= 0.45).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
  }
  return hits.slice(0, 5).map(o => o.en);
}
function editDist(a, b) {
  let prev = Array.from({length: b.length + 1}, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function showSuggest(host, raw) {
  const names = suggestNames(raw);
  let box = host.querySelector(".suggest");
  if (!box) { box = document.createElement("div"); box.className = "suggest"; box.setAttribute("role", "status"); host.append(box); }
  box.innerHTML = `<span class="warn">${esc(t(names.length ? "unknown_name" : "unknown_name_none"))}</span> `
    + names.map(n => `<button type="button" class="sm" data-sug="${esc(n)}">${esc(label(n))}</button>`).join(" ");
}
const nbName = n => nbNames[n] || n;

// ---- ввод картинок и записей экрана: вставка на любой вкладке, без перехода
const isVideo = f => f.type.startsWith("video/") || /\.(mp4|mkv|webm|mov|avi)$/i.test(f.name || "");
const isMedia = f => !!f && (f.type.startsWith("image/") || isVideo(f));
const addFile = f => isVideo(f) ? addVideo(f) : addShot(f);
document.addEventListener("paste", e => {
  const hasText = [...(e.clipboardData?.items || [])].some(i => i.type === "text/plain");
  if (e.target.closest && e.target.closest("input, textarea") && hasText) return;
  const files = [...(e.clipboardData?.items || [])].filter(i => i.kind === "file").map(i => i.getAsFile()).filter(isMedia);
  if (files.length && state.tab === "flowers") { e.preventDefault(); flowerFiles(files); return; }
  if (files.length) { e.preventDefault(); files.forEach(addFile); }
});
const drop = $("#drop");
// файл можно бросить в любое место любой вкладки (мимо рамки браузер открывал его вместо страницы)
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
["dragenter", "dragover"].forEach(x => document.addEventListener(x, e => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.add("dragging"); } }));
document.addEventListener("dragleave", e => { if (!e.relatedTarget) document.body.classList.remove("dragging"); });
document.addEventListener("drop", e => {
  document.body.classList.remove("dragging");
  if (!hasFiles(e)) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files].filter(isMedia);
  if (!files.length) toast(t("need_media"));
  else if (state.tab === "flowers") flowerFiles(files);
  else files.forEach(addFile);
});
$("#file").onchange = e => { const fs = [...e.target.files], ok = fs.filter(isMedia); if (fs.length && !ok.length) toast(t("need_media")); ok.forEach(addFile); e.target.value = ""; };
document.addEventListener("click", e => { if (e.target.closest(".pick")) $("#file").click(); });

const fmtTime = (ms, month) => new Date(ms).toLocaleString(LOCALE, {day: "numeric", month, hour: "2-digit", minute: "2-digit"});
const tabName = s => s.tab ? t("stab." + s.tab) : s.cat === "clothing" ? t("stab.clothing") : "";
// точный дубль скриншота (тот же файл ещё раз) не добавляется; хэш — по исходному файлу
async function fileHash(b) {
  if (!globalThis.crypto?.subtle) { const a = new Uint8Array(await b.arrayBuffer()); let s = `${a.length}:`; for (let i = 0; i < a.length; i += Math.max(1, a.length >> 13)) s += String.fromCharCode(a[i]); return strHash(s); }
  try {
    const d = await crypto.subtle.digest("SHA-256", await b.arrayBuffer());
    return [...new Uint8Array(d).slice(0, 12)].map(x => x.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}
// после распознавания храним уменьшенную копию для миниатюры (ячейки уже распознаны): ~30 КБ вместо ~3 МБ
async function shrinkShot(s) {
  if (!s.blob || s.blob.size < 200000 || typeof OffscreenCanvas === "undefined") return;
  try {
    const bm = await createImageBitmap(s.blob), w = Math.min(480, bm.width), h = Math.round(bm.height * w / bm.width);
    const c = new OffscreenCanvas(w, h);
    c.getContext("2d").drawImage(bm, 0, 0, w, h); bm.close();
    const small = await c.convertToBlob({type: "image/webp", quality: 0.8});
    if (small.size >= s.blob.size) return;
    URL.revokeObjectURL(s.url);
    s.blob = small; s.url = URL.createObjectURL(small);
  } catch { /* остаётся исходник */ }
}
// снимок не прочитался, а открыта не «Готовка»: причина нужна здесь же
function shotFailed(shot) {
  if (state.tab === "cook" || !shot.st || shot.st.n) return;
  toast(shot.st.err ? shotStatus(shot) : t("st.none_hint"), shot.st.retry ? [{label: t("retry"), fn: () => shot.video ? addVideo(shot.blob, shot) : addShot(null, shot)}] : [], 12000);
}
const scanBatch = [];
async function addShot(file, shot) {
  if (!shot) {
    const hash = await fileHash(file);
    if (hash && state.shots.some(s => s.hash === hash)) { toast(t("dup_shot")); return; }
    shot = {id: nextId++, url: URL.createObjectURL(file), blob: file, hash, time: Date.now(), cells: []};
    state.shots.push(shot);
  } else if (shot.hash && state.shots.some(s => s !== shot && s.hash === shot.hash && s.st && s.st.n)) {
    state.shots = state.shots.filter(s => s !== shot);
    renderShots(); toast(t("dup_shot"));
    return;
  }
  shot.scanning = true; shot.st = null; shot.abort = new AbortController(); renderShots();
  let replaced = false;
  try {
    const data = await request(`/scan?lang=${LANG}`, {method: "POST", body: shot.blob, signal: shot.abort.signal});
    if (!state.shots.includes(shot)) return;   // снимок убрали, пока он распознавался
    if (data.error) throw new Error(data.error);
    if (data.squares) {
      // «Объекты» или панель посадки — не инвентарь рюкзака: разбирает вкладка «Цветы»
      state.shots = state.shots.filter(s => s !== shot); renderShots();
      toast(t("fl.squares_toast"), [{label: t("fl.open"), tab: "flowers", fn: () => flowerFiles([shot.blob])}], 10000);
      return;
    }
    shot.tab = data.tab || null;
    shot.cat = data.tab === "clothing" ? "clothing" : "items";
    shot.partial = !!data.partial;
    shot.cells = data.cells.map(c => ({...c, chosen: c.sure ? c.name : undefined}));
    shot.st = shotSt(shot);
    if (shot.cells.length) { replaced = replaceOld([shot]); await shrinkShot(shot); }
  } catch (err) {
    if (!state.shots.includes(shot)) return;
    shot.st = {err: err.net ? "net" : err.message, retry: !!(err.net || err.server)};
  }
  shot.scanning = false;
  renderShots(); renderUnsure(); recalc();
  shotFailed(shot);
  // несколько снимков сразу: одно общее сообщение после последнего
  if (shot.st.n) scanBatch.push(shot);
  if (state.shots.some(s => s.scanning)) return;
  const batch = scanBatch.splice(0);
  if (batch.length > 1 && state.tab !== "cook") {
    const u = batch.reduce((a, s) => a + s.st.unsure, 0);
    toast([t("shot_added", {x: list([...new Set(batch.map(tabName).filter(Boolean))])}), u ? t("st.unsure", {n: u}) : ""].filter(Boolean).join(" · "), u ? [{label: t("check_btn"), tab: "cook", fn: showUnsure}] : []);
    return;
  }
  if (!replaced && shot.st.n && state.tab !== "cook") {  // на «Готовке» итог виден у самого снимка, уведомление закрывало бы карточки
    const acts = [];
    if (shot.st.unsure) acts.push({label: t("check_btn"), tab: "cook", fn: showUnsure});
    if (shot.cat === "clothing" && state.tab !== "clothes") acts.push({label: t("open_clothes"), tab: "clothes", fn: () => switchTab("clothes")});
    toast(t("shot_added", {x: [shotStatus(shot), shotWarn(shot)].filter(Boolean).join(" · ")}), acts);
  }
}
// запись экрана: сервер отдаёт строки JSON — прогресс, затем по «снимку» на каждую вкладку, где каждая ячейка учтена один раз
async function addVideo(file, shot) {
  if (!shot) {
    shot = {id: nextId++, url: URL.createObjectURL(file), blob: file, video: true, time: Date.now(), cells: []};
    state.shots.push(shot);
  }
  Object.assign(shot, {scanning: true, st: null, p: 0, abort: new AbortController()});
  renderShots();
  let res = null;
  try {
    res = await readVideo(shot);
    if (res.error) throw new Error(res.error);
  } catch (err) { shot.st = {err: err.net ? "net" : err.message, retry: true}; }
  shot.scanning = false;
  if (!state.shots.includes(shot)) return;
  if (!shot.st && !res.shots.length) shot.st = {n: 0};
  if (shot.st) { renderShots(); shotFailed(shot); return; }
  const fresh = await Promise.all(res.shots.map(async d => {
    const blob = await (await fetch("data:image/jpeg;base64," + d.image)).blob();
    const s = {id: nextId++, url: URL.createObjectURL(blob), blob, time: shot.time, tab: d.tab, cat: d.tab === "clothing" ? "clothing" : "items",
      cells: d.cells.map(c => ({...c, chosen: c.sure ? c.name : undefined}))};
    s.st = shotSt(s);
    return s;
  }));
  state.shots.splice(state.shots.indexOf(shot), 1, ...fresh);
  URL.revokeObjectURL(shot.url);
  // в записи вкладка снята целиком: прежние скриншоты этой вкладки заменяем независимо от их возраста
  const replaced = replaceOld(fresh, 0);
  renderShots(); renderUnsure(); recalc();
  if (replaced || (state.tab === "cook" && !res.skipped.length)) return;
  const acts = [];
  if (state.tab !== "cook" && fresh.some(s => s.st.unsure)) acts.push({label: t("check_btn"), tab: "cook", fn: showUnsure});
  if (state.tab !== "clothes" && fresh.some(s => s.cat === "clothing")) acts.push({label: t("open_clothes"), tab: "clothes", fn: () => switchTab("clothes")});
  toast(t("shot_added", {x: list([...new Set(fresh.map(tabName))])})
    + (res.skipped.length ? " " + t("video_skipped", {x: list(res.skipped.map(k => t("stab." + k)))}) : ""), acts, 10000);
}
async function readVideo(shot) {
  let r;
  try { r = await fetch(`/scan_video?lang=${LANG}`, {method: "POST", body: shot.blob, signal: shot.abort.signal}); } catch {
    if (!shot.abort.signal.aborted) setOffline(true);
    throw Object.assign(new Error(t("err_net")), {net: true});
  }
  setOffline(false);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "", last = null;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    const lines = (buf + value).split("\n"); buf = lines.pop();
    for (const l of lines) last = JSON.parse(l);
    if (last && last.p !== undefined) {
      shot.p = last.p;
      const st = $(`#shots [data-shot="${shot.id}"] .st`); if (st) st.textContent = shotStatus(shot); renderInvBar();
    }
  }
  if (!last || last.p !== undefined) throw new Error(t("err_net"));
  return last;
}
// Какие ячейки старого снимка a видны и на новом b той же вкладки: выравниваем порядок названий (LCS, при равенстве — где совпало количество).
// Возвращает {drop: индексы в a, changed: названия с другим количеством} или null: это другая страница прокрутки либо всё как было.
const cellName = c => c.chosen || (c.candidates && c.candidates[0] && c.candidates[0].name) || c.name;
// part — на одном из снимков видно не всё («a» или «b»): совпадений достаточно относительно меньшего из них
function overlap(a, b, part) {
  const n = a.length, m = b.length, A = a.map(cellName), B = b.map(cellName);
  const L = Array.from({length: n + 1}, () => new Float64Array(m + 1));
  const w = (i, j) => A[i] === B[j] ? 1 + (a[i].count === b[j].count ? 0.001 : 0) : 0;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const x = w(i, j);
    L[i][j] = Math.max(L[i + 1][j], L[i][j + 1], x ? x + L[i + 1][j + 1] : 0);
  }
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const x = w(i, j);
    if (x && L[i][j] === x + L[i + 1][j + 1]) pairs.push([i++, j++]);
    else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  if (!pairs.length) return null;
  let [a0, b0] = pairs[0], [a1, b1] = pairs.at(-1);
  const k = pairs.length;
  if (k < 0.6 * (part ? Math.min(n, m) : Math.max(a1 - a0 + 1, b1 - b0 + 1)) || (k < 4 && k < 0.6 * Math.min(n, m))) return null;
  if (part === "b") {  // новый снимок неполный: обновляем только те ячейки, которые на нём видны
    const diff = pairs.filter(([i, j]) => a[i].count !== b[j].count);
    return diff.length ? {drop: new Set(pairs.map(p => p[0])), changed: [...new Set(diff.map(([i]) => A[i]))]} : null;
  }
  // предметы, которых больше нет, — с краёв той же страницы: в начале меньше ряда, в конце — если новый снимок короче
  if (a0 < 4) a0 = 0;
  if (b1 === m - 1 && m < n) a1 = n - 1;
  const sum = (cs, N, lo, hi) => { const r = {}; for (let i = lo; i <= hi; i++) r[N[i]] = (r[N[i]] || 0) + cs[i].count; return r; };
  const was = sum(a, A, a0, a1), now = sum(b, B, b0, b1);
  const changed = Object.keys(was).filter(x => was[x] !== now[x]);
  return changed.length || part === "a" ? {drop: new Set(Array.from({length: a1 - a0 + 1}, (_, i) => a0 + i)), changed} : null;
}
// новый скриншот вкладки заменяет скриншоты той же вкладки старше 30 минут; на более свежих — только ячейки, которые видны и на новом
// с другим количеством (вкладку сняли ещё раз), а прокрученные страницы одного снимка остаются. Неполный снимок старые целиком
// не заменяет, а полный убирает неполный
function replaceOld(fresh, gap = SNAPSHOT_GAP) {
  const now = Date.now(), same = (s, f) => f.tab && (s.tab ? s.tab === f.tab : (s.cat || "items") === f.cat);
  const old = state.shots.filter(s => !fresh.includes(s) && !s.scanning && s.cells.length && fresh.some(f => !f.partial && same(s, f))
    && now - (s.time || 0) >= gap);
  const cut = new Map();  // свежий снимок той же вкладки → {прежние ячейки, что осталось}
  const names = new Set(old.flatMap(s => s.cells.map(c => c.chosen).filter(Boolean)));
  for (const s of state.shots) {
    if (old.includes(s) || fresh.includes(s) || s.scanning || !s.cells.length || !s.tab) continue;
    let left = s.cells;
    for (const f of fresh.filter(f => f.tab === s.tab && f.cells.length)) {
      const o = left.length && overlap(left, f.cells, f.partial ? "b" : s.partial ? "a" : "");
      if (o) { left = left.filter((_, i) => !o.drop.has(i)); o.changed.forEach(n => names.add(n)); }
    }
    if (left !== s.cells) cut.set(s, {cells: s.cells, left});
  }
  if (!old.length && !cut.size) return false;
  const gone = [...cut.keys()].filter(s => !cut.get(s).left.length), touched = [...old, ...cut.keys()];
  cut.forEach((v, s) => { if (v.left.length) { s.cells = v.left; s.st = shotSt(s); } });
  const saved = {};
  for (const k of ["used", "overrides", "extras"]) {
    saved[k] = {};
    names.forEach(n => { if (n in state[k]) { saved[k][n] = state[k][n]; delete state[k][n]; } });
  }
  // расход записей журнала уже учтён в новом снимке: их отмена не должна возвращать эти продукты
  const picks = new Map();
  state.history.forEach(e => {
    const keep = e.picks.filter(n => !names.has(n));
    if (keep.length !== e.picks.length) { picks.set(e, {picks: e.picks, base: e.base}); e.picks = keep; e.base = true; }
  });
  state.shots = state.shots.filter(s => !old.includes(s) && !gone.includes(s));
  const when = fmtTime(Math.min(...touched.map(s => s.time || now)), "short");
  toast(t("shot_replaced", {x: list([...new Set(fresh.filter(f => touched.some(s => same(s, f))).map(tabName))]), when}), [{label: t("shot_keep_old"), fn: () => {
    // новый снимок показывал то же место — убираем его, иначе количества сложатся; другая страница прокрутки остаётся
    const names = cs => new Set(cs.map(cellName)), alike = (s, f) => { const x = names((cut.get(s) || s).cells), y = names(f.cells), n = [...x].filter(v => y.has(v)).length; return n >= 0.3 * Math.min(x.size, y.size); };
    const drop = fresh.filter(f => touched.some(s => same(s, f) && alike(s, f)));
    state.shots = state.shots.filter(s => !drop.includes(s));
    cut.forEach((v, s) => { s.cells = v.cells; s.st = shotSt(s); });
    state.shots = [...old, ...gone, ...state.shots].sort((a, b) => (a.time || 0) - (b.time || 0));
    // прежний расход плюс то, что успели потратить после замены
    for (const [n, v] of Object.entries(saved.used)) state.used[n] = v + (state.used[n] || 0);
    Object.assign(state.overrides, saved.overrides);
    for (const [n, v] of Object.entries(saved.extras)) state.extras[n] = v + (state.extras[n] || 0);
    picks.forEach((v, e) => { if (!state.history.includes(e)) return; e.picks = v.picks; if (v.base) e.base = true; else delete e.base; });
    renderShots(); renderUnsure(); recalc();
  }}], 10000);
  return true;
}
// предупреждение под миниатюрой: видно не всю сетку или слишком много ячеек под вопросом
function shotWarn(s) {
  const st = s.st || {};
  if (s.scanning || st.err || !st.n) return "";
  const ask = asked(s);
  return st.partial ? t("st.partial") : ask >= 3 && ask >= st.n * 0.3 ? t("st.doubt") : "";
}
const asked = s => s.cells.filter(c => !c.sure && c.chosen === undefined).length;
function shotStatus(s) {
  if (s.scanning && s.video) return t("st.video", {p: Math.round(s.p * 100)});
  if (s.scanning) {
    const q = state.shots.filter(x => x.scanning);
    return q.length > 1 ? t("st.scanning_n", {i: q.indexOf(s) + 1, n: q.length}) : t("st.scanning");
  }
  const st = s.st || {};
  if (st.err === "net") return t("st.net");
  if (st.err) return t("st.err", {x: st.err});
  if (!st.n) return t("st.none");
  return [tabName(s), t("st.cells", {n: st.n}), asked(s) ? t("st.unsure", {n: asked(s)}) : ""].filter(Boolean).join(" · ");
}
function invAge() {
  const ok = state.shots.filter(s => !s.scanning && s.st && s.st.n);
  if (!ok.length) return null;
  const now = Date.now(), today = gameDay(now);
  const stale = ok.filter(s => gameDay(s.time || 0) !== today || now - (s.time || 0) > STALE_MS);
  return {newest: Math.max(...ok.map(s => s.time || 0)), tabs: new Set(ok.map(s => s.tab || s.cat)).size,
          stale: [...new Set(stale.map(s => tabName(s) || t("stab.unknown")))]};
}
function renderShots() {
  const has = state.shots.length > 0;
  drop.classList.toggle("big", !has);
  $("#shots").innerHTML = state.shots.map(s => {
    const st = shotStatus(s), warn = shotWarn(s), bad = !s.scanning && (!s.st || s.st.err || !s.st.n);
    return `<div class="shot${bad ? " bad" : ""}${s.scanning ? " busy" : ""}" data-shot="${s.id}">${s.video ? `<video src="${s.url}" muted preload="metadata"></video>`
      : bad || s.scanning ? `<img src="${s.url}" alt="${esc(t("shot_alt", {x: tabName(s) || t("stab.unknown")}))}">`
      : `<button class="open" data-open="${s.id}" title="${esc(t("cells_hint"))}" aria-label="${esc(t("shot_open", {x: tabName(s) || t("stab.unknown")}))}"><img src="${s.url}" alt=""></button>`}
      <div class="st" title="${esc(st + (s.time ? " · " + fmtTime(s.time, "short") : ""))}">${esc(st)}</div>${warn ? `<div class="st warn">${esc(warn)}</div>` : ""}
      ${s.st && s.st.retry ? `<button class="retry" data-retry="${s.id}">${esc(t("retry"))}</button>` : ""}
      <button class="x" data-rm="${s.id}" title="${esc(t("remove"))}" aria-label="${esc(t("remove_shot"))}">×</button></div>`;
  }).join("");
  const age = invAge(), info = $("#shotInfo"), none = state.shots.some(s => !s.scanning && s.st && !s.st.err && !s.st.n);
  info.classList.toggle("hidden", !age && !none);
  info.title = t("saved_note2");
  info.innerHTML = (age ? esc(t("inv_from", {when: fmtTime(age.newest, "short"), n: age.tabs})) : "")
    + (age && age.stale.length ? ` <span class="warn">${esc(t("inv_stale", {x: list(age.stale)}))}</span>` : "")
    + (none ? ` <span class="warn">${esc(t("st.none_hint"))}</span>` : "")
    + (state.shots.some(s => s.cat === "clothing" && s.st && s.st.n) ? ` <button class="linkbtn" data-goto="clothes">${esc(t("open_clothes"))}</button>` : "");
  renderInvBar(); renderCookBar();
}
$("#shots").onclick = e => {
  const r = e.target.closest("[data-retry]");
  if (r) { const s = state.shots.find(x => x.id === +r.dataset.retry); if (s) { if (s.video) addVideo(s.blob, s); else addShot(null, s); } return; }
  const o = e.target.closest("[data-open]");
  if (o) { openShot(+o.dataset.open); return; }
  const id = +(e.target.closest("[data-rm]") || {dataset: {}}).dataset.rm; if (!id) return;
  const at = state.shots.findIndex(s => s.id === id), gone = state.shots[at]; if (!gone) return;
  gone.abort?.abort();
  state.shots.splice(at, 1);
  renderShots(); renderUnsure(); recalc();
  if (gone.st && gone.st.n) toast(t("shot_gone", {x: tabName(gone) || t("stab.unknown")}), [{label: t("undo"), fn: () => {
    state.shots.splice(Math.min(at, state.shots.length), 0, gone); renderShots(); renderUnsure(); recalc();
  }}], 10000);
};
// полоса «Инвентарь от …» над вкладками, которые зависят от снимка
const askLeft = () => [...unsureGroups().values()].filter(cs => cs[0].chosen === undefined).length;
document.addEventListener("click", e => { if (e.target.closest("[data-ask]")) showUnsure(); });
function renderInvBar() {
  const bar = $("#invBar");
  const show = !["cook", "catalog", "astro", "settings", "flowers"].includes(state.tab) && !(["today", "gifts", "triage", "compost"].includes(state.tab) && !Object.keys(lastInv).length);
  const busy = state.tab !== "cook" && state.shots.find(s => s.scanning);   // ход распознавания виден на любой вкладке
  bar.classList.toggle("hidden", !show && !busy);
  if (busy) { bar.innerHTML = `<span class="busybar">${esc(shotStatus(busy))}</span>`; return; }
  if (!show) return;
  const age = invAge(), n = Object.keys(lastInv).length;
  bar.innerHTML = age
    ? `<span class="ibs">📸 ${esc(fmtTime(age.newest, "short"))}</span><span class="ibt">📸 ${esc(t("inv_from", {when: fmtTime(age.newest, "short"), n: age.tabs}))} · ${esc(t("bar_items", {n}))}</span><span class="empty kbdhint"> · ${t("bar_update")}</span>
       <button class="sm pick${age.stale.length ? " primary" : ""}">${esc(t("shot_new"))}</button> ${askLeft() ? `<button class="sm ask" data-ask>${esc(t("bar_check", {n: askLeft()}))}</button> ` : ""}<button class="sm" data-edit-inv aria-label="${esc(t("edit_inv"))}" title="${esc(t("edit_inv"))}">${esc(t("edit_inv")).replace(/^(\S+)\s+(.*)$/, "$1<span> $2</span>")}</button>${age.stale.length ? ` <span class="warn">${esc(t("inv_stale", {x: list(age.stale)}))}</span>` : ""}`
    : `📸 ${t("bar_empty")} <button class="sm pick">${esc(t("pick_files"))}</button>`;
}
document.addEventListener("click", e => {
  if (!e.target.closest("[data-edit-inv]")) return;
  const from = state.tab;
  switchTab("cook"); $("#invBox").open = true;
  $("#invBack").classList.toggle("hidden", from === "cook"); $("#invBack").dataset.goto = from; $("#invBack").textContent = "← " + ($(`#tab-${navOf(from)} span`)?.textContent || "");
  $("#invSec").scrollIntoView({block: "start"}); $("#invSearch").focus({preventScroll: true});
});

// ---- неуверенные ячейки: одинаковые (те же кандидаты и количество) — одна группа; вопросы по одному, клавиши 1–9, S, ←
const unsureKey = c => c.candidates.map(o => o.name).join("|") + "#" + c.count;
const answerLog = [];
function unsureGroups() {
  const groups = new Map();
  state.shots.forEach(s => s.cells.forEach(c => {
    if (c.sure || c.own) return;  // own — ячейку исправили в окне снимка
    const k = unsureKey(c);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }));
  return groups;
}
const candName = o => (nameInfo.get(o.name) || {}).loc || o.loc || o.name;
function renderUnsure() {
  const groups = [...unsureGroups().entries()];
  const pending = groups.filter(([, cs]) => cs[0].chosen === undefined), done = groups.filter(([, cs]) => cs[0].chosen !== undefined);
  $("#unsureBox").classList.toggle("hidden", groups.length === 0);
  $("#unsureBox h2 small").textContent = pending.length ? t("unsure_pending", {n: pending.length}) : t("unsure_done");
  const cur = pending[0];
  let html = "";
  if (cur) {
    const [k, cs] = cur, c = cs[0], key = esc(k);
    html += `<div class="ustep" data-fk="step"><div class="uprog">${esc(t("unsure_step", {i: done.length + 1, n: groups.length}))}${cs.length > 1 ? ` · ${esc(t("unsure_same", {n: cs.length}))}` : ""}</div>
      <div class="uc"><div class="uthumb"><img src="${c.thumb}" alt="${esc(t("cell_alt", {n: c.count, x: candName(c.candidates[0])}))}"><b>×${c.count}</b></div><div class="opts">
      ${c.candidates.map((o, i) => `<button data-k="${key}" data-n="${esc(o.name)}"><kbd>${i + 1}</kbd>${o.icon ? `<img src="${iconUrl(o.name)}" alt="">` : ""}${esc(candName(o))}</button>`).join("")}
      <div class="other"><input type="text" list="allnames" placeholder="${esc(t("other_ph"))}" data-k="${key}" aria-label="${esc(t("item_aria"))}">
        <button data-k="${key}" data-other="1">${esc(t("ok"))}</button></div>
      <button class="skip" data-k="${key}" data-skip="1"><kbd>S</kbd> ${esc(t("skip"))}</button>
    </div></div><p class="empty keys">${esc(t("unsure_keys"))}</p></div>`;
  }
  if (done.length) html += `<div class="udone">${done.map(([k, cs]) => {
    const c = cs[0];
    const what = c.chosen === null ? t("skipped") : c.chosen === NONFOOD ? t("not_food") : "✓ " + label(c.chosen);
    return `<span class="ud" data-fk="${esc(k)}">${esc(what)} ×${c.count}<button class="linkbtn" data-k="${esc(k)}" data-undo="1">${esc(t("change"))}</button></span>`;
  }).join("")}</div>`;
  if (!cur && done.length) html = `<p class="empty">${esc(t("unsure_note"))}</p>` + html;
  $("#unsure").innerHTML = html;
  renderCookBar();
  state.shots.forEach(s => {  // «N под вопросом» под миниатюрами
    const el = $(`#shots [data-shot="${s.id}"]`), st = el && el.querySelector(".st"), txt = shotStatus(s);
    if (st && st.textContent !== txt) { st.textContent = txt; if (!shotWarn(s)) el.querySelector(".st.warn")?.remove(); }
  });
}
async function choose(key, name) {
  const group = unsureGroups().get(key) || [];
  if (!group.length) return;
  group.forEach(c => { c.chosen = name; });
  if (name !== undefined) answerLog.push(key);
  renderUnsure(); recalc();
  if (!name) { teachRun(() => forgetCells(group)); return; }
  teachRun(async () => {
    await teachCells(group, name);
    // перепроверяем оставшиеся вопросы: копии этой же ячейки теперь узнаются по образцу
    const pending = []; unsureGroups().forEach(cs => cs.forEach(c => { if (c.chosen === undefined) pending.push(c); }));
    if (!pending.length) return;
    const res = await api("/rematch", {cells: pending.map(c => ({patch: c.patch, bg: c.bg, clothing: c.clothing}))});
    res.cells.forEach((r, i) => {
      const c = pending[i];
      c.candidates = r.candidates;
      if (r.sure) { c.chosen = r.name; c.name = r.name; c.by = group[0].tid; }
    });
    renderUnsure(); recalc();
  });
}
function skipGroup(key) {
  (unsureGroups().get(key) || []).forEach(c => { c.chosen = null; });
  answerLog.push(key); renderUnsure(); recalc();
}
$("#unsure").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.undo) return choose(b.dataset.k, undefined);
  if (b.dataset.skip) return skipGroup(b.dataset.k);
  if (b.dataset.sug) return choose(b.closest(".other").querySelector("input").dataset.k, b.dataset.sug);
  if (b.dataset.other) return answerOther(b.parentElement.querySelector("input"));
  choose(b.dataset.k, b.dataset.n);
};
$("#unsure").addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.matches(".other input")) answerOther(e.target);
});
function answerOther(inp) {
  if (!inp.value.trim()) return;
  const n = resolveName(inp.value);
  if (n) choose(inp.dataset.k, n); else showSuggest(inp.parentElement, inp.value);
}
document.addEventListener("keydown", e => {
  if (state.tab !== "cook" || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
  if (e.target.closest && e.target.closest("input, select, textarea")) return;
  // клавиши отвечают только на вопрос, который виден, и не перехватывают чужие кнопки
  if (!$("#unsureBox").getClientRects().length || (document.activeElement !== document.body && !$("#unsureBox").contains(document.activeElement))) return;
  // «←» работает и после последнего ответа, когда вопросов уже нет
  if ((e.key === "ArrowLeft" || e.key === "Backspace") && answerLog.length && !$("#unsureBox").classList.contains("hidden")) {
    e.preventDefault(); choose(answerLog.pop(), undefined); return;
  }
  const step = $("#unsure .ustep");
  if (!step) return;
  const btns = [...step.querySelectorAll("[data-n]")];
  if (/^[1-9]$/.test(e.key) && btns[+e.key - 1]) { e.preventDefault(); btns[+e.key - 1].click(); }
  else if (e.key.toLowerCase() === "s" || e.key.toLowerCase() === "ы") { e.preventDefault(); step.querySelector("[data-skip]").click(); }
  else if (e.key === "Enter" && !e.target.closest("button, a") && btns[0]) { e.preventDefault(); btns[0].click(); }
});

// ---- телефон: ответ на первом экране. Загрузка и «Проверь» свёрнуты в кнопки (открыты, пока снимок распознаётся или не прочитался),
// ниже — переходы «Можно / Не хватает / Инвентарь». На широком экране обе полосы скрыты (style.css)
const folds = {inSec: false, unsureBox: false}, badSeen = new Set();
function renderCookBar() {
  const age = invAge(), has = !!age || Object.keys(lastInv).length > 0, busy = state.shots.some(s => s.scanning);
  state.shots.forEach(s => { if (!s.scanning && !(s.st && s.st.n) && !badSeen.has(s.id)) { badSeen.add(s.id); folds.inSec = true; } });
  const groups = [...unsureGroups().values()], left = groups.filter(cs => cs[0].chosen === undefined).length;
  $("#cookBar").classList.toggle("hidden", !has);
  $("#cookJump").classList.toggle("hidden", !(lastResult && lastResult.hasInv));
  const [b1, b2] = $$("#cookBar [data-fold]");
  b1.innerHTML = `${esc(t("bar_shots", {n: state.shots.length}))}${age ? ` <small>${esc(fmtTime(age.newest, "short"))}</small>` : ""}`;
  b1.classList.toggle("ask", !!(age && age.stale.length));
  b2.textContent = left ? t("bar_check", {n: left}) : t("unsure_done");
  b2.classList.toggle("ask", left > 0);
  b2.classList.toggle("hidden", !groups.length);
  for (const [id, open] of [["inSec", folds.inSec || busy], ["unsureBox", folds.unsureBox]]) {
    $("#" + id).classList.toggle("fold", has && !open);
    $(`#cookBar [data-fold=${id}]`).setAttribute("aria-expanded", open);
  }
  document.body.classList.toggle("asking", folds.unsureBox && left > 0);
}
function showUnsure() {
  folds.unsureBox = true; switchTab("cook"); renderCookBar();
  $("#unsureBox").scrollIntoView({block: "center"});
}
$("#cookBar").onclick = e => {
  const b = e.target.closest("[data-fold]"); if (!b) return;
  folds[b.dataset.fold] = !folds[b.dataset.fold]; renderCookBar();
};
$("#cookJump").onclick = e => {
  const b = e.target.closest("[data-jump]"); if (!b) return;
  const sec = $("#" + b.dataset.jump);
  if (b.dataset.jump === "invSec") $("#invBox").open = true;
  sec.scrollIntoView({block: "start"});
  const h = sec.querySelector("h2, summary"); if (h.tagName === "H2") h.tabIndex = -1;
  h.focus({preventScroll: true});
};

// ---- инвентарь: одна ячейка может попасть на два скриншота, объединяем пары (имя, кол-во) как мультимножества
function baseInventory() {
  const merged = {};
  for (const s of state.shots) {
    const local = {};
    for (const c of s.cells) if (c.chosen && c.chosen !== NONFOOD) {
      const k = c.chosen + "\u0000" + c.count; local[k] = (local[k] || 0) + 1;
    }
    for (const [k, v] of Object.entries(local)) merged[k] = Math.max(merged[k] || 0, v);
  }
  const inv = {};
  for (const [k, v] of Object.entries(merged)) {
    const [n, cnt] = k.split("\u0000"); inv[n] = (inv[n] || 0) + (+cnt) * v;
  }
  return inv;
}
function inventory() {
  const inv = baseInventory();
  // введённое число заменяет снимок, добавленное вручную прибавляется сверху
  for (const [n, v] of Object.entries(state.overrides)) if (n in inv) inv[n] = v;
  for (const [n, v] of Object.entries(state.extras)) inv[n] = (inv[n] || 0) + v;
  for (const [n, v] of Object.entries(state.used)) if (n in inv) inv[n] = Math.max(0, inv[n] - v);
  return inv;
}
let lastInv = {};
const INV_KINDS = ["food", "creature", "material", "dish", "clothing", ""];
const kindOf = n => (nameInfo.get(n) || {}).kind || (n in state.extras ? "food" : "material");
// поиск в инвентаре — по всем видам сразу (чипы показывают число совпадений), с ранжированием как в каталоге
function renderInventory(inv) {
  const cnt = {}; Object.keys(inv).forEach(n => { cnt[kindOf(n)] = (cnt[kindOf(n)] || 0) + 1; });
  if (state.invKind && !cnt[state.invKind] && Object.keys(inv).length) state.invKind = "";
  $("#invNote").textContent = t("inv_note", {food: cnt.food || 0, creature: cnt.creature || 0, material: cnt.material || 0})
    + (cnt.dish ? t("inv_note_dish", {n: cnt.dish}) : "");
  const qs = prepQuery($("#invSearch").value);
  let score = null;
  if (qs) {
    const objs = Object.keys(inv).map(n => indexFields({n}, [label(n), n.startsWith("cloth:") ? "" : n], [t("inv." + kindOf(n))], []));
    score = new Map(searchAll(objs, qs).found.map(o => [o.n, o._s]));
  }
  const none = !Object.keys(inv).length, pics = state.shots.filter(s => s.cells.length && !s.video);
  $("#inv").closest("details").classList.toggle("noinv", none);
  $("#invFix").classList.toggle("hidden", !pics.length);
  $("#invFix").innerHTML = pics.length ? `<span class="empty">${esc(t("inv_fix_name"))}</span> ${pics.map(s => `<button type="button" data-oshot="${s.id}" aria-label="${esc(tabName(s) || t("stab.unknown"))}"><img src="${s.url}" alt=""></button>`).join("")}` : "";
  const shown = score ? {} : cnt;
  if (score) score.forEach((_, n) => { shown[kindOf(n)] = (shown[kindOf(n)] || 0) + 1; });
  const kind = score ? "" : state.invKind;
  $("#invFilter").innerHTML = INV_KINDS.map(k => {
    const n = k ? shown[k] || 0 : score ? score.size : Object.keys(inv).length;
    return `<button data-k="${k}" ${k && !n ? "disabled" : ""}>${esc(k ? t("inv." + k) : t("all"))} <small>${n}</small></button>`;
  }).join("");
  setOn($("#invFilter"), b => b.dataset.k === kind);
  const rows = Object.entries(inv).filter(([n]) => (!kind || kindOf(n) === kind) && (!score || score.has(n)));
  rows.sort((a, b) => (score ? score.get(b[0]) - score.get(a[0]) : 0) || cmp(label(a[0]), label(b[0])));
  const q = !!qs;
  $("#inv").innerHTML = rows.map(([n, c]) => `
    <div class="it"><img src="${iconUrl(n)}" alt="" onerror="this.style.visibility='hidden'">
    <span><button type="button" class="nm2" data-item="${esc(n)}" title="${esc(label(n) + (label(n) !== n && !n.startsWith("cloth:") ? ` (${n})` : ""))}">${esc(label(n))}</button></span>
    <input type="number" min="0" value="${c}" data-n="${esc(n)}" aria-label="${esc(t("count_aria", {x: label(n)}))}"></div>`).join("")
    || `<div class="empty">${esc(q ? t("nothing_found") : t("empty"))}</div>`;
}
$("#invFilter").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  state.invKind = b.dataset.k; $("#invSearch").value = ""; renderInventory(inventory());
};
$("#invSearch").oninput = () => renderInventory(inventory());
function setCount(n, v) {
  if (String(v).trim() === "" || !Number.isInteger(+v) || +v < 0) { toast(t("need_int")); renderInventory(inventory()); return; }
  const val = Math.max(0, +v || 0) + (state.used[n] || 0);
  if (n in baseInventory()) { state.overrides[n] = val; delete state.extras[n]; } else state.extras[n] = val;
  recalc();
}
$("#inv").onchange = e => { const n = e.target.dataset.n; if (n) setCount(n, e.target.value); };
function addExtra(n, c) {
  if (!n) return;
  state.extras[n] = (state.extras[n] || 0) + c;
  $("#invBox").open = true; recalc();
}
function addTyped(n = resolveName($("#addName").value)) {
  const row = $("#addName").closest(".addrow");
  if (!$("#addName").value.trim()) return;
  if (!n) { showSuggest(row, $("#addName").value); return; }
  row.querySelector(".suggest")?.remove();
  const c = $("#addCount"), bad = !c.value.trim() || !Number.isInteger(+c.value) || +c.value < 1;
  c.setAttribute("aria-invalid", bad);
  if (bad) { toast(t("need_int1")); c.focus(); return; }
  addExtra(n, Math.max(1, +$("#addCount").value || 1));
  $("#addName").value = "";
}
$("#addBtn").onclick = () => addTyped();
$("#addName").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); addTyped(); } };
$("#addName").closest(".addrow").addEventListener("click", e => { const b = e.target.closest("[data-sug]"); if (b) addTyped(b.dataset.sug); });
document.querySelectorAll("[data-quick]").forEach(b => b.onclick = () => addExtra(b.dataset.quick, 1));
const CLEARED = "cleared";
async function kvPut(k, v) { const db = await idb(); return new Promise((ok, fail) => { const tx = db.transaction("kv", "readwrite"); if (v === null) tx.objectStore("kv").delete(k); else tx.objectStore("kv").put(v, k); tx.oncomplete = ok; tx.onerror = tx.onabort = () => fail(tx.error); }); }
async function kvGet(k) { const db = await idb(); return new Promise((ok, fail) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error); }); }
const syncCleared = () => $("#restoreCleared").classList.toggle("hidden", !localStorage.getItem(CLEARED));
function dropCleared() { if (localStorage.getItem(CLEARED)) { localStorage.removeItem(CLEARED); kvPut(CLEARED, null).catch(() => {}); syncCleared(); } }
async function restoreCleared() {
  const d = await kvGet(CLEARED).catch(() => null); if (!d) { dropCleared(); return; }
  nextId = Math.max(nextId, d.nextId || 1);
  Object.assign(state, {extras: d.extras, overrides: d.overrides, used: d.used, history: d.history, shots: loadShots(d)});
  if (d.kept === null) localStorage.removeItem("soldDay"); else localStorage.setItem("soldDay", d.kept);
  dropCleared(); renderShots(); renderUnsure(); recalc();
}
function resetAll() {
  const prev = {shots: state.shots, extras: state.extras, overrides: state.overrides, used: state.used, history: state.history}, kept = localStorage.getItem("soldDay");
  const packed = shotData();
  if (packed.shots.length || packed.history.length || Object.keys(packed.extras).length) kvPut(CLEARED, {...packed, kept}).then(() => { localStorage.setItem(CLEARED, "1"); syncCleared(); }, () => {});
  keepDay(false);
  toast(t("cleared"), () => { dropCleared(); Object.assign(state, prev); if (kept === null) localStorage.removeItem("soldDay"); else localStorage.setItem("soldDay", kept); renderShots(); renderUnsure(); recalc(); });
  Object.assign(state, {shots: [], extras: {}, overrides: {}, used: {}, history: []});
  renderShots(); renderUnsure(); recalc();
}
$("#reset").onclick = resetAll; $("#reset2").onclick = resetAll;
// окно «сколько у тебя»: клик по чипу ингредиента
let qName = null;
// карточка предмета (где взять, кому подарить, рецепты) из любого списка: data-item="EN-ключ инвентаря"
async function goItem(n) {
  try { await fetchCatalog(); } catch (e) { toast(errText(e), [{label: t("retry"), fn: () => goItem(n)}]); return; }
  const x = CAT.items.find(x => catKey(x) === n);
  if (x) openCatItem(x); else toast(t("nothing_found"));
}
document.addEventListener("click", e => { const b = e.target.closest("[data-item]"); if (b) goItem(b.dataset.item); const q = e.target.closest("[data-myqty]"); if (q) openQty(q.dataset.myqty); });
$("#qdlgItem").onclick = () => { const n = qName; $("#qdlg").close("cancel"); goItem(n); };
$("#setupH").onclick = () => { state.setupOpen = true; $("#setupCard").classList.remove("mini"); };
$("#restoreCleared").onclick = restoreCleared;
$("#startManual").onclick = () => { $("#main-cook").classList.remove("start"); $("#invBox").open = true; $("#addName").focus(); };
function openQty(n) {
  qName = n;
  $("#qdlgT").innerHTML = `<img src="${iconUrl(n)}" alt="" onerror="this.remove()"> ${esc(label(n))}`;
  $("#qdlgN").value = inventory()[n] ?? 0;
  $("#qdlgN").setAttribute("aria-label", t("count_aria", {x: label(n)}));
  $("#qdlg").showModal(); $("#qdlgN").select();
}
$("#qdlg").addEventListener("close", () => { if ($("#qdlg").returnValue === "save" && qName) setCount(qName, $("#qdlgN").value); qName = null; });

// ---- расчёт
let recalcTimer = 0, seq = 0;
function recalc() {
  saveJournal();
  if (loaded && !readFailed && shotsKey() !== lastShots) saveCells();
  if (loaded && (state.shots.some(s => s.st && s.st.n) || Object.keys(state.extras).length)) dropCleared();
  clearTimeout(recalcTimer);
  recalcTimer = setTimeout(async () => {
    const inv = inventory(), my = ++seq;
    lastInv = inv; giftsData = null;
    renderInventory(inv); renderInvBar();
    save();
    let data;
    try {
      data = await api("/cook", {inventory: inv, level: +state.level || null, missing_neighbors: state.missingNeighbors});
    } catch (e) {
      if (my !== seq) return;
      if (!lastResult) { cookFail = e; if (state.tab === "today") loadToday(); }
      $("#canSec").classList.add("stale");
      $("#canNote").textContent = e.net ? t("stale_net") : t("stale_err");
      if (!e.net) toast(errText(e), [{label: t("retry"), fn: recalc}]);
      return;
    }
    if (my !== seq) return;
    $("#canSec").classList.remove("stale");
    data.hasInv = Object.keys(inv).length > 0;
    data.all.forEach((d, i) => { d._i = i; indexFields(d, [dname(d), d.name], [d.category, d.kitchen], [...d.slots, ...(d.slots_en || [])]); });
    lastResult = data; cookFail = null; render(); refreshDish();
    // план подарков нужен и «Готовке»: предупредить, что блюдо тратит чей-то подарок
    if (state.tab === "cook" && data.hasInv) fetchGifts().then(() => { if (my === seq && state.tab === "cook") render(); }, () => {});
    if (state.tab === "catalog" && CAT) renderCatalog();
    if (state.tab === "today") loadToday();
    if (state.tab === "compost") loadCompost();
    if (state.tab === "gifts") loadGifts();
    if (state.tab === "triage") loadTriage();
    if (state.tab === "clothes") loadClothing();
    if (state.tab === "flowers") renderFlowers();
    if (state.tab === "crops") { renderCrNow(); renderCropTab(); }
    if (state.tab === "astro") renderAstro();
    if (!$("#menuPanel").classList.contains("hidden")) loadMenu();
  }, 120);
}
const cookable = d => !d.freestyle && !d.hidden_slots;
// книга: отмеченные рецепты — в книге, все остальные — нет (блюда без рецепта не считаем)
const inBook = d => state.learned.has(d.name), notInBook = d => !inBook(d) && !d.freestyle;
// «изучить»: рецепта нет в книге, но его открывают сами — «Изучение блюда» / «По вдохновению»
const discoverable = d => d.discover && !inBook(d);
const bookOk = (f, d) => ({"": true, mine: inBook(d), missing: notInBook(d), discover: discoverable(d)})[f] ?? true;
const mine = d => bookOk(state.bookFilter, d);
Object.defineProperty(state, "onlyLearned", {get: () => state.bookFilter === "mine"});
const canCook = d => cookable(d) && !d.blocked && d.picks;
const almostCook = d => cookable(d) && !d.blocked && !d.picks && d.missing.length === 1;
const kitchenOk = d => !state.kitchen || d.kitchen_key === state.kitchen;
const forOk = (f, d) => !f || (d.fx && d.fx.for === f);
const FOR_KEYS = ["fish", "sneak", "fell", "water", "dig", "share"];
function setBook(name, have) {
  state.learned[have ? "add" : "delete"](name);
  saveBook(); render();
}
const saveBook = () => localStorage.setItem("learned", JSON.stringify([...state.learned]));
function setBookFilter(v) {
  state.bookFilter = v; localStorage.setItem("bookFilter", v);
  $("#bookFilter").value = v; render(); menuFollow();
}
$("#bookFilter").onchange = e => setBookFilter(e.target.value);
function setCookFor(v) {
  state.cookFor = v; localStorage.setItem("cookFor", v);
  $("#canFor").value = v; render();
}
$("#canFor").onchange = e => setCookFor(e.target.value);
$("#canFBtn").onclick = () => $("#canFBtn").setAttribute("aria-expanded", $("#canPanel").classList.toggle("open"));
$("#sortBy").onchange = e => { state.sortBy = e.target.value; localStorage.setItem("sortBy", state.sortBy); render(); };
const KITCHENS = ["", "Cooking Pot", "Oven", "Blender"];
const kitchenName = k => k ? t("k." + k) : t("all");
function renderKitchens() {
  $$(".kitchens").forEach(box => {
    box.innerHTML = `<span class="grp-l">${esc(t("kitchen_l"))}</span>` + KITCHENS.map(k => `<button data-k="${k}">${esc(kitchenName(k))}</button>`).join("");
    setOn(box, b => b.dataset.k === state.kitchen);
  });
  $("#canKitchen").innerHTML = KITCHENS.map(k => `<option value="${k}">${esc(kitchenName(k))}</option>`).join("");
  $("#canKitchen").value = state.kitchen;
  $$(".forsel").forEach(s => { s.innerHTML = `<option value="">${esc(t("for.any"))}</option>` + FOR_KEYS.map(k => `<option value="${k}">${esc(t("for." + k))}</option>`).join(""); });
  if (!FOR_KEYS.includes(state.cookFor)) state.cookFor = "";
  $("#canFor").value = state.cookFor;
  $("#bookFilter option[value=discover]").textContent = "💡 " + t("sf.discover");
}
const menuFollow = () => { if (!$("#menuPanel").classList.contains("hidden")) loadMenu(); };
function setKitchen(k) {
  state.kitchen = k; localStorage.setItem("kitchen", k);
  $$(".kitchens").forEach(box => setOn(box, b => b.dataset.k === k));
  $("#canKitchen").value = k;
  render(); menuFollow();
}
$("#canKitchen").onchange = e => setKitchen(e.target.value);
document.addEventListener("click", e => { const b = e.target.closest(".kitchens button"); if (b) setKitchen(b.dataset.k); });
// в окне блюда вместо короткой пометки — полное пояснение, как изучить (hint = false)
const learnBox = (d, hint = true) => d.freestyle ? "" : `<div class="book" data-book="${esc(d.name)}">
  <button class="${inBook(d) ? "on" : ""}" aria-pressed="${inBook(d)}" data-v="have" title="${esc(t("in_book_title"))}">${esc(t("in_book"))}</button>
  <button class="${notInBook(d) ? "on miss" : ""}" aria-pressed="${notInBook(d)}" data-v="missing" title="${esc(t("not_in_book_title"))}">${esc(t("not_in_book"))}</button>
  ${hint && state.learned.size && discoverable(d) ? `<span class="hint" title="${esc(t("can_learn_title", {k: d.kitchen}))}">💡 ${esc(t("sf.discover"))}</span>` : ""}</div>`;
const dname = d => d.loc || d.name;
function sortDishes(list, by = state.sortBy) {
  const nm = (a, b) => cmp(dname(a), dname(b));
  const f = {strength: (a, b) => (b.strength || 0) - (a.strength || 0) || nm(a, b), times: (a, b) => (b.times || 0) - (a.times || 0) || nm(a, b),
             price: (a, b) => (b.price ?? -1) - (a.price ?? -1) || nm(a, b),
             level: (a, b) => (a.level || 0) - (b.level || 0) || nm(a, b), name: nm}[by] || nm;
  return list.slice().sort(f);
}
// чип ингредиента: в карточке — только мышью (клавиатурой — в окне блюда), в окне — кнопка «сколько у тебя»
const picksHtml = (picks, focusable) => [...new Set(picks.map(p => p.name))].map(n => [picks.find(p => p.name === n), picks.filter(p => p.name === n).length]).map(([p, k]) => `<button type="button" class="ing" data-edit="${esc(p.name)}" ${focusable ? "" : `tabindex="-1"`}
  title="${esc(t("edit_count", {x: label(p.name)}))}">${p.icon ? `<img src="${iconUrl(p.name)}" alt="">` : ""}${esc(label(p.name) !== p.name ? label(p.name) : p.loc || p.name)}${k > 1 ? ` ×${k}` : ""}</button>`).join("");
const DISH_EMOJI = {"Cooking Pot": "🍲", "Oven": "🔥", "Blender": "🥤"};
const dishImg = d => d.icon ? `<img src="/dish?name=${encodeURIComponent(d.name)}" alt="">` : `<div class="noimg" aria-hidden="true">${DISH_EMOJI[d.kitchen_key] || "🍽"}</div>`;
// чего лишится план подарков, если потратить эти продукты: [сосед]
function giftsHurt(picks) {
  const need = {}, held = {}, inv = lastInv, out = new Set();
  picks.forEach(n => { need[n] = (need[n] || 0) + 1; });
  const plan = ((giftsData && giftsData.plan) || []).filter(e => e.choice && state.gifted[e.neighbor] !== gameDay(Date.now()));
  plan.forEach(e => e.choice.picks.forEach(n => { held[n] = (held[n] || 0) + 1; }));
  for (const n of Object.keys(need)) if (held[n] && (inv[n] || 0) - need[n] < held[n]) plan.filter(e => e.choice.picks.includes(n)).slice(-(held[n] - Math.max(0, (inv[n] || 0) - need[n]))).forEach(e => out.add(e.loc || e.neighbor));
  return [...out];
}
function giftFor(d) {
  const hurt = d.picks ? giftsHurt(d.picks.map(p => p.name)) : [];
  if (hurt.length) return `<div class="giftnote warn">${esc(t("cook_hurts", {x: list(hurt)}))}</div>`;
  const p = (typeof lastGiftPlan !== "undefined" ? lastGiftPlan : []).filter(e => e.choice && e.choice.cook && e.choice.name === d.name && state.gifted[e.neighbor] !== giftDay);
  return p.length ? `<div class="giftnote">${esc(t("in_gift_plan", {x: list(p.map(e => e.loc || e.neighbor))}))}</div>` : "";
}
// на карточках «Можно приготовить» книга — значком (отметить — в окне блюда или во «Всех рецептах»)
// пока в книге ничего не отмечено, «✗» был бы на каждой карточке — не показываем
const bookBadge = d => inBook(d) ? `<span class="bk" title="${esc(t("in_book_title"))}">📖</span>`
  : (notInBook(d) && state.learned.size ? `<span class="bk miss" title="${esc(t("not_in_book_title"))}">✗📖</span>` : "")
  + (state.learned.size && discoverable(d) ? `<button type="button" class="bk learnable" data-open="${d._i}" title="${esc(t("can_learn_title", {k: d.kitchen}))}">💡 ${esc(t("sf.discover"))}</button>` : "");
// примерная цена продажи: сумма цен показанных ингредиентов, «от» — если блюдо пока не из чего готовить
const priceText = d => d.price == null ? "" : t(d.price_kind === "from" ? "dish_price_from" : "dish_price", {n: d.price});
const priceNote = d => ({picks: t("dish_price_title"), from: t("dish_price_from_title")})[d.price_kind] || "";
function dishHead(d, badge) {
  const lvlWarn = !state.level && d.level > 1 ? `<span class="lvlneed">${esc(t("need_lvl", {n: d.level}))}</span>` : "";
  const meta = [d.kitchen, state.level || !d.level ? (d.level ? t("lvl", {n: d.level}) : "") : "", d.strength ? t("strength", {n: d.strength}) : ""]
    .filter(Boolean).map(esc).concat(d.quality_loc ? `<span class="ql2">${esc(d.quality_loc)}</span>` : [], d.price == null ? [] : `<span class="price" title="${esc(priceNote(d))}">${esc(priceText(d))}</span>`).join(" · ").replace(/ · (<span class="ql2">.*?<\/span>)/, '<span class="ql2"> · </span>$1');
  const bk = badge ? bookBadge(d) : "";
  return `${dishImg(d)}<button type="button" class="nm" data-open="${d._i}">${esc(dname(d))}</button>`
    + `<div class="meta">${lvlWarn}${lvlWarn && meta ? " · " : ""}${meta}${bk ? " " + bk : ""}</div>`;
}
// эффект блюда: название · шанс · сколько действует; в карточке — только когда выбрано «Для чего»
function fxText(d) {
  const f = d.fx;
  return [d.effect, f && f.chance ? t(f.gift ? "fx_chance_gift" : "fx_chance", {n: f.chance}) : "", f && f.secs ? t("fx_secs", {n: f.secs}) : "",
    f && f.uses ? t("fx_uses", {n: f.uses}) : ""].filter(Boolean).join(" · ");
}
const fxLine = (d, on) => on && d.effect ? `<div class="fx">${esc(fxText(d))}</div>` : "";
// недостающее — кнопки, открывают «Чем закрыть»
const missBtns = (d, key = "missing") => esc(t(key, {x: "\u0000"})).replace("\u0000", () => d.missing.map((x, i) =>
  `<button type="button" class="miss" data-fill="${esc(d.missing_keys[i])}">${esc(x)}</button>`).join(esc(t("list_sep")))) + (d.hidden_slots ? esc(t("unknown_ing")) : "");
function statusLine(d) {
  if (d.freestyle) return `<div class="status">${esc(t("freestyle_status"))}</div>`;
  if (d.feast) return `<div class="status">${esc(d.source)}</div>`;
  if (d.blocked) return `<div class="status block">${esc(d.blocked)}</div>`;
  if (d.picks) return `<div class="status ok">${esc(t("can_status", {n: d.times}))}</div>`;
  return `<div class="status warn">${missBtns(d)}</div>`;
}
const qtyBox = d => d.times > 1
  ? `<label class="qtyl" title="${esc(t("qty_title", {n: d.times}))}"><span class="ql">${esc(t("srv_l"))}</span> <input type="number" class="qty" min="1" max="${d.times}" value="1" data-qty="${d._i}"> <b class="maxs">×${d.times}</b><b class="max">${esc(t("of_n", {n: d.times}))}</b></label>`
  : "";
const cookBtn = d => `<button class="cook" data-cook="${d._i}" title="${esc(t("done_title"))}" aria-label="${esc(t("done_btn"))}: ${esc(dname(d))}"><span class="long">${esc(t("done_btn"))}</span><span class="short">${esc(t("td.mark"))}</span></button>`;
const pasteFirst = (why = "") => `<div class="empty">${why ? `<p>${esc(t(why))}</p>` : ""}${t("paste_here")} <button class="pick sm">${esc(t("pick_files"))}</button></div>`;
const bookLabel = f => ({mine: t("book.mine"), missing: t("book.missing"), discover: t("sf.discover")})[f] || "";

function render() {
  renderCooked();
  if (!lastResult) return;
  const has = lastResult.hasInv;
  $("#almostSec").classList.toggle("hidden", !has);
  // пока нет инвентаря: без фильтров и ссылки «Перейти к результатам»
  $("#canSec").classList.toggle("noinv", !has);
  // первый запуск: сначала снимок, настройка ниже; когда блюда уже есть, она ждёт одной строкой сверху
  $("#setupCard").classList.toggle("mini", has && !state.setupOpen);
  $("#main-cook").classList.toggle("start", !has && !state.shots.length && !Object.keys(state.extras).length);
  $("#skipLink").classList.toggle("hidden", !has || state.tab !== "cook");
  $("#lvlWarn").classList.toggle("hidden", !!state.level || !has);
  $("#lvlWarn").innerHTML = `<span>${t("lvl_warn")}</span> <button class="sm" data-set-level>${esc(t("lvl_set"))}</button>`;
  $("#learnedNote").textContent = state.learned.size
    ? t("learned_note", {a: lastResult.all.filter(d => inBook(d) && !d.freestyle && d.released !== false).length, b: lastResult.all.filter(d => notInBook(d) && d.released !== false).length}) : t("learned_hint");
  $("#learnedNote").classList.toggle("hidden", !state.bookFilter);
  if (state.bookFilter === "discover" && +state.level && +state.level < 3) $("#learnedNote").textContent += t("discover_low");
  if (!has) {
    $("#can").innerHTML = `<div class="empty">${esc(t("paste_inv"))}</div>`;
    renderCookBar();
    $("#canNote").textContent = $("#almostNote").textContent = "";
  } else {
    // включённые фильтры: проверка, подпись, как снять
    const on = [state.bookFilter && {ok: mine, f: bookLabel(state.bookFilter), off: "data-bookall"},
      state.cookFor && {ok: d => forOk(state.cookFor, d), f: t("for." + state.cookFor), off: "data-forclear"},
      state.kitchen && {ok: kitchenOk, f: kitchenName(state.kitchen), off: "data-kclear"}].filter(Boolean);
    const pass = skip => d => on.every(f => f === skip || f.ok(d));
    const base = lastResult.all.filter(canCook), can = sortDishes(base.filter(pass()));
    const almost = sortDishes(lastResult.all.filter(d => almostCook(d) && pass()(d)));
    $("#canFCount").textContent = on.length ? `(${on.length})` : "";
    $$("#canFilters .fsel").forEach(l => l.classList.toggle("on", !!l.querySelector("select").value));
    renderCookBar();
    $("#cookJump [data-jump=canSec]").textContent = t("jump_can", {n: can.length});
    $("#cookJump [data-jump=almostSec]").textContent = t("jump_almost", {n: almost.length});
    $("#canNote").textContent = t("can_note2", {n: can.length});
    $("#almostNote").textContent = num(almost.length);
    let empty = esc(t("nothing_cooks"));
    if (!can.length && base.length) {  // какой фильтр снять, чтобы что-то появилось; если одного мало — все
      const one = on.find(f => base.some(pass(f)));
      if (state.bookFilter === "mine" && !state.learned.size) empty = `${esc(t("book_empty_mine"))} <button class="sm" data-bookall>${esc(t("show_all"))}</button>`;
      else if (one) empty = `${esc(t("book_filter_zero", {f: one.f, n: base.filter(pass(one)).length}))} <button class="sm" ${one.off}>${esc(t("show_all"))}</button>`;
      else empty = `${esc(t("nothing_found"))} <button class="sm" data-canreset>${esc(t("reset_filters"))}</button>`;
    }
    $("#can").innerHTML = can.map(d => `<div class="dish q-${d.quality}" data-i="${d._i}" data-fk="${esc(d.name)}">${dishHead(d, true)}
      ${fxLine(d, state.cookFor)}<div class="ings">${picksHtml(d.picks)}</div>${giftFor(d)}
      <div class="cookrow">${cookBtn(d)}${qtyBox(d)}</div></div>`).join("")
      || `<div class="empty">${empty}</div>`;
    renderOpeners(almost);
    const shown = state.almostAll ? almost : almost.slice(0, 6);
    $("#almost").innerHTML = shown.map(d => `<div class="dish q-${d.quality}" data-i="${d._i}" data-fk="${esc(d.name)}">${dishHead(d, true)}
      ${fxLine(d, state.cookFor)}<button type="button" class="need" data-fill="${esc(d.missing_keys[0])}">${esc(t("missing", {x: d.missing[0]}))}</button></div>`).join("") || `<div class="empty">—</div>`;
    $("#almostMore").classList.toggle("hidden", shown.length >= almost.length);
    $("#almostMore").textContent = t("show_all_n", {n: almost.length});
  }
  renderSearch();
}
$("#almostMore").onclick = () => { state.almostAll = true; render(); };

// ---- «Чем закрыть»: что подходит вместо недостающего и где это взять (/slot)
// сводка над «Не хватает одного»: какой один ингредиент открывает больше всего блюд
function renderOpeners(almost) {
  const by = new Map();
  almost.forEach(d => { const k = d.missing_keys[0], v = by.get(k) || {k, x: d.missing[0], n: 0}; v.n++; by.set(k, v); });
  const top = [...by.values()].filter(v => v.n > 1).sort((a, b) => b.n - a.n || cmp(a.x, b.x)).slice(0, 4);
  $("#almostTop").classList.toggle("hidden", !top.length);
  $("#almostTop").innerHTML = `<span class="grp-l">${esc(t("almost_top"))}</span>`
    + top.map(v => `<button type="button" data-fill="${esc(v.k)}">${esc(v.x)} <small>${esc(t("dish_n", {n: v.n}))}</small></button>`).join("");
}
const FILL_FIRST = 12;
let fillSeq = 0;
async function openFill(key) {
  const my = ++fillSeq;
  let r;
  try { r = await request(`/slot?key=${encodeURIComponent(key)}&lang=${LANG}`); } catch (e) { toast(errText(e), [{label: t("retry"), fn: () => openFill(key)}]); return; }
  if (my !== fillSeq) return;
  const inv = inventory(), opens = sortDishes(lastResult.all.filter(d => almostCook(d) && d.missing_keys[0] === key));
  const row = x => {
    const w = x.where, cur = s => `${esc(num(s.price))} ${esc(s.cur || "")}`;
    const lines = [...(x.shop || []).map(s => `${esc(s.shop)}: ${cur(s)}${s.page ? ` <span class="empty">(${esc(s.page)})</span>` : ""}`),
      w ? esc([w.area, w.region, w.time, w.season, w.weather].filter(Boolean).join(" · ")) : "",
      ...(w ? [] : (x.get || []).slice(0, 3).map(esc))].filter(Boolean);
    return `<li class="fit"><img src="${iconUrl(x.name)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><div>
      <button type="button" class="linkbtn" data-item="${x.cat || ""}">${esc(x.loc || x.name)}</button>${inv[x.name] ? ` <span class="havebadge">${esc(t("have", {n: inv[x.name]}))}</span>` : ""}
      ${lines.map(l => `<div class="fitl">${l}</div>`).join("")}
      <div class="fitb">${x.seed ? `<button type="button" class="sm" data-grow="${x.seed}">${esc(t("fill_grow"))} →</button>${x.unlock > state.farmLevel ? ` <span class="warn">${esc(t("cr.locked", {n: x.unlock}))}</span>` : ""}` : ""}
        <button type="button" class="sm" data-got="${esc(x.name)}">${esc(t("fill_have"))}</button></div></div></li>`;
  };
  const show = all => {
    const rows = all ? r.items : r.items.slice(0, FILL_FIRST);
    $("#fits").innerHTML = rows.map(row).join("") || `<li class="empty">${esc(t("nothing_found"))}</li>`;
    $("#fitsMore").classList.toggle("hidden", rows.length >= r.items.length);
  };
  const title = t("fill_title", {x: r.text || key});
  openDialog(`<div class="dlg-head fillhead"><h2 class="nm" id="dlgTitle" tabindex="-1">${esc(title)}</h2>
      <button id="dlgClose" title="${esc(t("close"))}" aria-label="${esc(t("close"))}">✕</button></div>
    ${r.items.length > 1 || r.exact ? `<p class="empty">${esc([r.items.length > 1 ? t("fill_any") : "", r.exact ? t("fill_exact") : ""].filter(Boolean).join(" "))}</p>` : ""}
    <ul class="fits" id="fits"></ul>
    <button type="button" id="fitsMore">${esc(t("show_all_n", {n: r.items.length}))}</button>
    ${opens.length ? `<div><h3>${esc(t("fill_opens"))} (${opens.length})</h3><div class="chips">${opens.map(d => `<button type="button" class="ing" data-dish="${d._i}">${
      d.icon ? `<img src="/dish?name=${encodeURIComponent(d.name)}" alt="">` : ""}${esc(dname(d))}</button>`).join("")}</div></div>` : ""}`);
  show(false);
  $("#fitsMore").onclick = () => { const n = FILL_FIRST; show(true); $$("#fits .linkbtn")[n]?.focus(); };
}
document.addEventListener("click", async e => {
  const f = e.target.closest("[data-fill]");
  if (f) { openFill(f.dataset.fill); return; }
  const it = e.target.closest("#fits [data-item]");
  if (it && it.dataset.item) {  // карточка предмета из «Каталога»
    await loadCatalog();
    const x = CAT && CAT.byId.get(+it.dataset.item); if (x) openCatItem(x);
    return;
  }
  const g = e.target.closest("[data-grow]");
  if (g) {  // «Сад» → «Овощи», грейды этой культуры
    crState.crop = +g.dataset.grow; if (CR) $("#crCrop").value = crState.crop;
    crSetView("grades"); $("#dlg").close(); switchTab("crops"); return;
  }
  const got = e.target.closest("[data-got]");
  if (got) { $("#dlg").close(); openQty(got.dataset.got); }
});

// ---- «Все рецепты»: поиск с ранжированием, по ингредиенту — все рецепты, куда он подходит (/uses)
const usesCache = new Map();
function fetchUses(en) {
  if (!usesCache.has(en)) usesCache.set(en, request(`/uses?name=${encodeURIComponent(en)}`).catch(e => { usesCache.delete(en); throw e; }));
  return usesCache.get(en);
}
// запрос → ингредиенты (EN-ключи): точное название, ссылка «Показать все во «Всех рецептах»» или до 3 предметов:
// CJK/тайский — часть названия («银板»), остальные — лучшие совпадения поиска без опечаток (слово целиком, начало или основа:
// «паку» → оба паку, «клубнику», «strawberries», «манг»)
const ingOk = en => en && !en.startsWith("cloth:") && (nameInfo.get(en) || {}).kind !== "dish";
let ingIndex = null;
function ingredientFor(q) {
  const n = normQ(q);
  if (!n || state.ingOff === n) return null;
  if (state.ingPin && state.ingPin.q === n) return [state.ingPin.en];
  const en = nameByLabel.get(n);
  if (ingOk(en)) return [en];
  let hits;
  if (NOSPACE.test(n)) {
    if (n.replace(/ /g, "").length < 2) return null;
    hits = allNames.filter(x => ingOk(x.name) && (normQ(x.loc).includes(n) || normQ(x.name).includes(n))).map(x => x.name);
  } else {
    if (n.length < 3) return null;
    if (!ingIndex || ingIndex.src !== allNames) {
      ingIndex = allNames.filter(x => ingOk(x.name)).map(x => indexFields({en: x.name}, [x.loc || x.name, x.name], [], []));
      ingIndex.src = allNames;
    }
    const r = searchAll(ingIndex, prepQuery(q));
    if (r.typo || !r.found.length) return null;
    const top = Math.max(...r.found.map(o => o._s));
    let best = r.found.filter(o => o._s >= Math.max(50, top - 5));
    // совпало только начало названия («манг»): самое короткое имя (манго, а не манговое дерево)
    if (top < 85) { const len = Math.min(...best.map(o => o._n.length)); best = best.filter(o => o._n.length === len); }
    hits = best.map(o => o.en);
  }
  return hits.length && hits.length <= 3 ? hits : null;
}
let searchTimer = 0;
$("#search").oninput = e => { state.search = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(renderSearch, 80); };
$("#search").onkeydown = e => {
  if (e.key === "Escape" && e.target.value) { e.preventDefault(); e.target.value = ""; state.search = ""; renderSearch(); }
  if (e.key === "Enter") { const first = $("#searchList .dish .nm"); if (first) first.click(); }
};
$("#searchFilter").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  state.searchFilter = b.dataset.f; setOn($("#searchFilter"), x => x.dataset.f === state.searchFilter); renderSearch();
};
$("#searchBook").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  state.searchBook = b.dataset.b; setOn($("#searchBook"), x => x.dataset.b === state.searchBook); renderSearch();
};
$("#searchFor").onchange = e => { state.searchFor = e.target.value; renderSearch(); };
$("#searchSort").onchange = e => { state.searchSort = e.target.value; localStorage.setItem("searchSort", state.searchSort); renderSearch(); };
let searchFound = [];
function renderSearch() {
  if (state.tab !== "search" || !lastResult) return;
  const q = state.search.trim(), ing = ingredientFor(q);
  let uses = null;
  if (ing) {
    const ps = ing.map(en => usesCache.get(en));
    ing.forEach((en, i) => { if (!ps[i] || !ps[i].done) fetchUses(en).then(r => { usesCache.get(en).done = r; renderSearch(); }).catch(() => {}); });
    if (ps.every(p => p && p.done)) {
      const all = ps.flatMap(p => p.done);
      if (all.length) uses = all;
    }
  }
  const ff = {"": () => true, can: canCook, almost: almostCook, blocked: d => !!d.blocked}[state.searchFilter] || (() => true);
  // рецепты, которых ещё нет в игре, — только в «закрытых»
  const pool = lastResult.all.filter(d => kitchenOk(d) && ff(d) && bookOk(state.searchBook, d) && forOk(state.searchFor, d) && (state.searchFilter === "blocked" || d.released !== false));
  let found;
  const plaque = $("#ingPlaque");
  if (uses) {
    const set = new Set(uses.map(u => u.name)), exact = new Set(uses.filter(u => u.exact).map(u => u.name));
    found = sortDishes(pool.filter(d => set.has(d.name)), state.searchSort).sort((a, b) => exact.has(b.name) - exact.has(a.name));
    plaque.innerHTML = `${esc(t("ing_plaque", {x: ing.map(label).join(t("list_sep")), n: found.length}))} <button class="x" data-ingoff aria-label="${esc(t("ing_off"))}" title="${esc(t("ing_off"))}">×</button>`;
  } else if (q) {
    found = searchAll(pool, prepQuery(q)).found.sort((a, b) => b._s - a._s || cmp(dname(a), dname(b)));
  } else found = sortDishes(pool, state.searchSort);
  plaque.classList.toggle("hidden", !uses);
  const nf = [state.kitchen, state.searchFilter, state.searchBook, state.searchFor, state.searchSort !== "name"].filter(Boolean).length;
  $("#searchFCount").textContent = nf ? `(${nf})` : "";
  searchFound = found;
  const total = lastResult.all.filter(d => d.released !== false).length;
  $("#searchNote").innerHTML = esc(t("found_of", {n: found.length, total}))
    + (state.kitchen ? ` · ${esc(t("kitchen_l"))} ${esc(kitchenName(state.kitchen))} <button class="x" data-kclear aria-label="${esc(t("filter_off"))}">×</button>` : "");
  $("#markAll").classList.toggle("hidden", !markable().length);
  $("#markAll").textContent = t("mark_all_n", {n: markable().length});
  // длинный список рисуем порциями: меньше листать и быстрее
  const key = JSON.stringify([q, state.kitchen, state.searchFilter, state.searchBook, state.searchFor, state.searchSort]);
  if (renderSearch.key !== key) { renderSearch.key = key; renderSearch.max = 40; }
  const more = $("#searchMore"); more.classList.toggle("hidden", found.length <= renderSearch.max); more.onclick = () => { renderSearch.max += 60; renderSearch(); };
  $("#searchList").innerHTML = found.slice(0, renderSearch.max).map(d => `<div class="dish q-${d.quality}" data-i="${d._i}" data-fk="${esc(d.name)}">${dishHead(d)}
    ${fxLine(d, state.searchFor)}${d.slots.length ? `<div class="status slots">${esc(d.slots.join(" + "))}</div>` : ""}
    ${statusLine(d)}${learnBox(d)}</div>`).join("") || `<div class="empty">${esc(t("nothing_found"))}${
      state.searchFilter || state.searchBook || state.searchFor || state.kitchen ? ` <button class="sm" data-sreset>${esc(t("reset_filters"))}</button>` : ""}</div>`;
}
const markable = () => searchFound.filter(d => !d.freestyle && d.released !== false && !inBook(d));
$("#markAll").onclick = () => {
  const prev = new Set(state.learned), add = markable();
  add.forEach(d => state.learned.add(d.name));
  saveBook(); render();
  toast(t("marked_all", {n: add.length}), () => { state.learned = prev; saveBook(); render(); });
};
document.addEventListener("click", e => {
  if (e.target.closest("[data-ingoff]")) { state.ingOff = normQ(state.search); state.ingPin = null; renderSearch(); }
  if (e.target.closest("[data-kclear]")) setKitchen("");
  if (e.target.closest("[data-bookall]")) setBookFilter("");
  if (e.target.closest("[data-forclear]")) setCookFor("");
  if (e.target.closest("[data-canreset]")) { setBookFilter(""); setCookFor(""); setKitchen(""); }
  if (e.target.closest("[data-set-level]")) { switchTab("settings"); $("#level").focus(); }
  if (e.target.closest("[data-sreset]")) {
    state.searchFilter = state.searchBook = state.searchFor = $("#searchFor").value = ""; setOn($("#searchFilter"), b => !b.dataset.f); setOn($("#searchBook"), b => !b.dataset.b); setKitchen("");
  }
});
// поиск рецептов по ингредиенту из окна каталога
function searchIngredient(en, text) {
  state.search = text; state.ingOff = ""; state.ingPin = {q: normQ(text), en};
  $("#search").value = text;
  if ($("#dlg").open) $("#dlg").close();
  switchTab("search");
}

// ---- готовка и журнал
async function cookDish(d, n = 1) {
  n = Math.max(1, Math.min(n || 1, d.times || 1));
  let picks = d.picks.map(p => p.name), done = 1;
  if (n > 1) {
    try { const r = await api("/dish_batch", {inventory: inventory(), name: d.name, n}); picks = r.picks; done = r.done; }
    catch (e) { toast(errText(e)); return null; }
    if (!done) return null;
  }
  const left = {...inventory()};   // карточка или окно могли устареть: запас уже поправили
  if (picks.some(p => !(left[p]-- > 0))) { recalc(); toast(t("cook_gone", {x: dname(d)})); return null; }
  const hurt = giftsHurt(picks);
  const id = pushHistory({k: "dish", name: d.name, n: done}, picks);
  recalc();
  toast(t("cooked_toast", {x: dname(d) + (done > 1 ? ` ×${done}` : "")}) + (hurt.length ? " " + t("cook_hurt", {x: list(hurt)}) : ""), () => undoHistory(id));
  return id;
}
document.addEventListener("click", e => { const b = e.target.closest("[data-hid]"); if (b) undoHistory(+b.dataset.hid); });
$("#invFix").onclick = e => { const b = e.target.closest("[data-oshot]"); if (b) openShot(+b.dataset.oshot); };
$("#undoCook").onclick = $("#triUndo").onclick = () => { const e = todayHist().at(-1); if (e) undoHistory(e.id); };

// ---- окно блюда
function openDialog(html, focusSel) {
  $("#dlgBody").innerHTML = html;
  $("#dlgClose").onclick = () => $("#dlg").close();
  if (!$("#dlg").open) { $("#dlg").showModal(); history.pushState({dlg: 1}, "", location.hash); }
  // на низком экране фокус на кнопке внизу уводил заголовок и крестик за край
  const f = focusSel && $(focusSel), fits = f && $("#dlg").scrollHeight <= $("#dlg").clientHeight + 1 && $("#dlgBody").scrollHeight <= $("#dlg").clientHeight + 1;
  (fits ? f : $("#dlgTitle")).focus({preventScroll: true});
  $("#dlg").scrollTop = 0; $("#dlgBody").scrollTop = 0;
}
const dlgHead = (img, cls, title, sub) => `<div class="dlg-head ${cls}">${img}
  <div><h2 class="nm" id="dlgTitle" tabindex="-1">${esc(title)}</h2>${sub ? `<div class="empty">${esc(sub)}</div>` : ""}</div>
  <button id="dlgClose" title="${esc(t("close"))}" aria-label="${esc(t("close"))}">✕</button></div>`;
// открытое окно блюда следует за инвентарём
let dlgDish = null;
const dishState = d => JSON.stringify([d.times, (d.picks || []).map(p => p.name), d.missing]);
function refreshDish() {
  if (!dlgDish || !$("#dlg").open || !$("#dlgBody").contains(dlgDish.el)) return;
  const d = lastResult.all.find(x => x.name === dlgDish.name);
  if (d && dishState(d) !== dlgDish.s) openDish(d);
}
function openDish(d) {
  const rows = [dlgHead(dishImg(d), "q-" + d.quality, dname(d), d.loc && d.loc !== d.name ? d.name : "")];
  const meta = [d.category && t("dlg_cat", {x: d.category}), d.kitchen, d.level ? t("dlg_level", {n: d.level}) : "",
    d.strength ? t("dlg_strength", {n: d.strength}) : "", d.quality_loc && t("dlg_quality", {x: d.quality_loc})].filter(Boolean);
  rows.push(`<p>${esc(meta.join(" · "))}</p>`);
  if (d.blocked) rows.push(`<div class="blockmsg">${esc(t("unavailable", {x: d.blocked}))}</div>`);
  if (d.freestyle) rows.push(`<p>${esc(t("freestyle_dish"))}</p>`);
  else if (d.picks) rows.push(`<div><h3>${esc(t("h.take"))}</h3><div class="chips">${picksHtml(d.picks, true)}</div><p class="empty"><small>${esc(t("edit_hint"))}</small></p></div>
    <div class="cookrow">${d.times > 1 ? `<input type="number" class="qty" id="dlgQty" min="1" max="${d.times}" value="1" aria-label="${esc(t("qty_aria"))}">` : ""}
      <button class="primary" id="dlgCook">${esc(t("done_btn"))}</button> <span class="empty">${esc(t("enough_for", {n: d.times}))}</span></div><p class="empty" id="dlgUse" role="status"></p>
      <p class="empty"><small>${esc(t("done_title"))}</small></p>`);
  else if (!d.feast) rows.push(`<p class="status warn">${missBtns(d, "missing_long")}</p>`);
  if (d.slots.length) rows.push(`<div><h3>${esc(t("h.ingredients"))}</h3><ul>${d.slots.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>`);
  if (d.price != null) rows.push(`<p class="dprice">${esc(t("dlg_price"))} <b>${esc(priceText(d))}</b>${priceNote(d) ? `<br><small>${esc(priceNote(d))}</small>` : ""}</p>`);
  if (d.effect) rows.push(`<div class="fxbox"><p>${esc(t("effect"))} <b>${esc(d.effect)}</b>${d.fx ? esc(fxText(d).slice(d.effect.length)) : ""}</p>${d.fx && d.fx.desc ? `<p class="empty">${esc(d.fx.desc)}</p>` : ""}</div>`);
  rows.push(learnBox(d, false) + (discoverable(d) ? `<p class="learnhow">💡 ${esc(t("can_learn_title", {k: d.kitchen}))}</p>` : ""));
  rows.push(`<div class="src"><h3>${esc(t(d.feast ? "h.get" : "h.source"))}</h3><p>${esc(d.source)}</p></div>`);
  if (d.description) rows.push(`<p class="desc">${esc(d.description)}</p>`);
  openDialog(rows.join(""), "#dlgCook");
  dlgDish = {name: d.name, s: dishState(d), el: $("#dlgTitle")};
  // несколько порций: что именно уйдёт (состав подбирается заново для каждой)
  if ($("#dlgQty")) $("#dlgQty").oninput = async () => {
    const i = $("#dlgQty"), n = +i.value, box = $("#dlgUse"), bad = !i.value.trim() || !Number.isInteger(n) || n < 1 || n > d.times;
    i.setAttribute("aria-invalid", bad); $("#dlgCook").disabled = bad;
    if (bad) { box.textContent = t("qty_range", {n: d.times}); return; }
    try { const r = await api("/dish_batch", {inventory: inventory(), name: d.name, n}); if ($("#dlgUse") === box) box.textContent = n > 1 ? t("will_use", {x: picksText(r.picks)}) : ""; } catch { box.textContent = ""; }
  };
  if (d.picks && !d.freestyle) $("#dlgCook").onclick = () => { $("#dlg").close(); cookDish(d, $("#dlgQty") ? +$("#dlgQty").value : 1); };
}
$("#dlg").addEventListener("click", e => { if (e.target === $("#dlg")) $("#dlg").close(); });
// закрыли крестиком/Esc — убираем запись окна из истории («Назад» должна вести на прошлую вкладку)
$("#dlg").addEventListener("close", () => { if (history.state && history.state.dlg) { dlgBack = true; history.back(); } });
document.body.addEventListener("click", e => {
  const bk = e.target.closest("[data-book] button");
  if (bk) {
    const name = bk.closest("[data-book]").dataset.book, v = bk.dataset.v;
    setBook(name, v === "have" && !state.learned.has(name));  // повторное нажатие «✓ в книге» снимает отметку
    if ($("#dlg").open && bk.closest("dialog")) { const d = lastResult.all.find(x => x.name === name), at = focusAt; if (d) { openDish(d); refocus(at); } }
    e.stopPropagation(); return;
  }
  const ing = e.target.closest(".ing[data-edit]");
  if (ing) { e.stopPropagation(); openQty(ing.dataset.edit); return; }
  if (!lastResult || e.target.closest("dialog")) return;
  const cb = e.target.closest("[data-cook]");
  if (cb) {
    const q = cb.parentElement.querySelector(".qty");
    const n = q ? +q.value : 1, d = lastResult.all[+cb.dataset.cook];
    if (!Number.isInteger(n) || n < 1 || n > d.times) { q.setAttribute("aria-invalid", true); toast(t("qty_range", {n: d.times})); return; }
    cb.disabled = true;
    cookDish(d, n); return;
  }
  if (e.target.closest(".qty, button:not([data-open]), a, input, select, label")) return;
  const card = e.target.closest(".dish[data-i]");
  if (card) openDish(lastResult.all[+card.dataset.i]);
});
$("#skipLink").onclick = e => {
  e.preventDefault();
  if (state.tab !== "cook") switchTab("cook");
  const first = $("#can .dish .nm");
  (first || $("#can")).focus();
  (first || $("#can")).scrollIntoView({block: "center"});
};
document.addEventListener("keydown", e => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || (e.target.closest && e.target.closest("input, select, textarea")) || document.querySelector("dialog[open]")) return;
  const inp = state.tab === "catalog" ? $("#catSearch") : state.tab === "search" ? $("#search") : null;
  if (inp) { e.preventDefault(); inp.focus(); inp.select(); }
});

// соседи: ⚙ и карточка первого запуска; EN-имя рядом с переводом — только в RU (в остальных языках — в подсказке)
async function loadNeighbors() {
  let list;
  try { list = await request(`/neighbors?lang=${LANG}`); } catch (e) {
    failBox($("#nbrs"), e, loadNeighbors); failBox($("#obNbrs"), e, loadNeighbors);
    return;
  }
  nbList = list;
  list.forEach(n => { nbNames[n.name] = n.loc; });
  $("#nbrs").innerHTML = list.map(n => `<label${LANG !== "ru" && n.loc && n.loc !== n.name ? ` title="${esc(n.name)}"` : ""}><input type="checkbox" data-n="${esc(n.name)}"
    ${state.missingNeighbors.includes(n.name) ? "" : "checked"}> ${esc(n.loc || n.name)}
    ${LANG === "ru" && n.loc && n.loc !== n.name ? `<span class="empty" style="font-size:12px">${esc(n.name)}</span>` : ""}</label>`).join("");
  renderSetup(); renderCooked();
}

// нижняя панель вкладок на телефоне: подпись, которая не влезает в кнопку, чуть уменьшается (не меньше 85%)
function fitTabs() {
  $$("#tabs [role=tab] span").forEach(s => { s.style.fontSize = ""; });
  if (!matchMedia("(max-width: 700px)").matches) return;
  $$("#tabs [role=tab] span").forEach(s => {
    if (!s.getClientRects().length || s.clientWidth < 5 || s.scrollWidth <= s.clientWidth) return;
    const px = parseFloat(getComputedStyle(s).fontSize), min = px * 0.85;
    let f = Math.max(min, Math.floor(px * s.clientWidth / s.scrollWidth * 10) / 10);
    s.style.fontSize = f + "px";
    while (s.scrollWidth > s.clientWidth && f > min) { f -= 0.2; s.style.fontSize = f + "px"; }
  });
}

// ---- запуск
// у строк с прокруткой видно, что справа есть ещё
const CUT_ROWS = "#tabs, .fseg, #triFilter, .catkindrow, #flColors, #tdJump, #asGroups, .chips.invtabs";
function markCut(el) { el.classList.toggle("cut", el.scrollWidth - el.clientWidth - el.scrollLeft > 4); }
function watchCuts() {
  const ro = new ResizeObserver(es => es.forEach(e => markCut(e.target)));
  document.querySelectorAll(CUT_ROWS).forEach(el => { el.addEventListener("scroll", () => markCut(el), {passive: true}); ro.observe(el); new MutationObserver(() => markCut(el)).observe(el, {childList: true}); });
}
const cap = s => s.charAt(0).toLocaleUpperCase(LOCALE) + s.slice(1);
async function checkUpdate() {
  const on = localStorage.getItem("updCheck") !== "0";
  let v;
  try { v = await (await fetch("/version" + (on ? "?check=1" : ""))).json(); } catch { return; }
  const st = [t("upd_ver", {v: v.local || "?"})];
  if (on) st.push(v.latest == null ? t("upd_fail") : v.newer ? t("upd_new", {v: v.latest}) : t("upd_latest"));
  $("#updState").textContent = st.join(" · ") + ".";
  const bar = $("#updBar");
  if (!on || !v.newer || localStorage.getItem("updHide") === v.latest) { bar.classList.add("hidden"); return; }
  bar.innerHTML = `<span>${esc(cap(t("upd_new", {v: v.latest})))}</span> <a href="${esc(v.url)}" target="_blank" rel="noopener">${esc(t(v.git ? "upd_get_git" : "upd_get"))}</a> <button type="button">${esc(t("upd_hide"))}</button>`;
  bar.querySelector("button").onclick = () => { localStorage.setItem("updHide", v.latest); bar.classList.add("hidden"); };
  bar.classList.remove("hidden");
}

function boot() {
  applyI18n(); watchCuts(); syncCleared();
  document.title = t("title");
  if (COARSE) document.body.classList.add("coarse");
  // высота липкой шапки — для липкого поиска каталога
  new ResizeObserver(() => {
    const h = $("header");
    document.documentElement.style.setProperty("--hdr", getComputedStyle(h).position === "sticky" ? h.offsetHeight + "px" : "0px");
  }).observe($("header"));
  fitTabs(); addEventListener("resize", fitTabs);
  if (document.fonts) document.fonts.ready.then(fitTabs);
  $$(".langs").forEach(s => { s.innerHTML = Object.entries(LANG_NAMES).map(([k, v]) => `<option value="${k}" lang="${k}">${esc(v)}</option>`).join(""); s.value = LANG; });
  $$(".langs").forEach(s => { s.onchange = e => { localStorage.setItem("lang", e.target.value); location.reload(); }; });
  fillSelect($("#level"), 1, 10, true); fillSelect($("#obLevel"), 1, 10, "pick");
  fillSelect($("#farmLevel"), 1, 13, false); fillSelect($("#obFarm"), 1, 13, false);
  $("#theme").value = localStorage.getItem("theme") || "";
  $("#theme").onchange = e => { if (e.target.value) localStorage.setItem("theme", e.target.value); else localStorage.removeItem("theme"); applyTheme(); };
  for (const s of [$("#server"), $("#obServer")]) s.innerHTML = `<option value="">${esc(t("srv_none"))}</option>` + Object.keys(SERVERS).map(k => `<option value="${k}">${esc(t("srv." + k))}</option>`).join("");
  $("#level").onchange = e => setLevel(e.target.value);
  $("#farmLevel").onchange = e => setFarm(e.target.value);
  $("#server").onchange = e => setServer(e.target.value);
  $("#lvlChip").onclick = () => { switchTab("settings"); $("#level").focus(); };
  $("#obNbrs").onclick = e => { const b = e.target.closest("button"); if (b) { b.classList.toggle("on"); b.setAttribute("aria-pressed", b.classList.contains("on")); obReset(); } };
  $("#obAll").onclick = () => { setOn($("#obNbrs"), () => true); obReset(); };
  $("#obNone").onclick = () => { setOn($("#obNbrs"), () => false); obReset(); };
  // уровень, ферма и сервер действуют сразу, «Готово» только закрывает карточку
  $("#obLevel").onchange = e => { obReset(); if (e.target.value) setLevel(e.target.value); };
  $("#obFarm").onchange = e => setFarm(e.target.value);
  $("#obServer").onchange = e => setServer(e.target.value);
  $("#clearHist").onclick = clearHistory;
  $("#updCheck").checked = localStorage.getItem("updCheck") !== "0";
  $("#updCheck").onchange = e => { localStorage.setItem("updCheck", e.target.checked ? "1" : "0"); checkUpdate(); };
  checkUpdate();
  $("#searchFilters").open = matchMedia("(min-width: 701px)").matches;
  $("#obDone").onclick = () => finishSetup(true);
  $("#obSkip").onclick = () => finishSetup(false);
  $("#setupAgain").onclick = () => { state.setupDone = false; state.setupOpen = true; $("#setupCard").classList.add("first"); $("#setupCard").classList.remove("mini"); localStorage.removeItem("setupDone"); renderSetup(); switchTab("cook"); $("#setupCard").scrollIntoView(); };
  renderLevel(); renderKitchens(); renderSetup();
  $("#bookFilter").value = state.bookFilter;
  setOn($("#searchFilter"), b => b.dataset.f === ""); setOn($("#searchBook"), b => b.dataset.b === "");
  $("#sortBy").value = state.sortBy; $("#searchSort").value = state.searchSort;
  if (COARSE) {
    $("#drop .drop-line > span").textContent = t("drop_touch");
  }
  initCompost();
  pingTimer = setInterval(ping, 60000); partNow = dayPart();
  $("#offRetry").onclick = ping;
  const allReady = request(`/names?all=1&lang=${LANG}`).then(list => {
    allNames = list;
    list.forEach(x => {
      nameInfo.set(x.name, x);
      for (const k of [labelOf(x), x.name, x.loc]) if (k) { if (!nameByLabel.has(normQ(k))) nameByLabel.set(normQ(k), x.name); nameByLabel.set(k.toLowerCase(), x.name); }
    });
    $("#allnames").innerHTML = list.map(x => `<option value="${esc(labelOf(x))}">`).join("");
  });
  Promise.all([allReady, restore()]).then(() => {
    document.querySelectorAll("[data-quick]").forEach(b => { b.textContent = label(b.dataset.quick); });
    renderUnsure();   // ответы нарисованы раньше, чем пришли названия на языке интерфейса
    recalc();
  }, e => { failBox($("#can"), e, () => location.reload()); });
  loadNeighbors();
  $("#nbrs").onchange = () => setMissing($$("#nbrs input").filter(i => !i.checked).map(i => i.dataset.n));
  renderShots();
  switchTab(readHash() || (state.setupDone ? "today" : "cook"), {push: false});
}
