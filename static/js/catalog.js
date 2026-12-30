// petit-helper: каталог всех вещей игры — поиск с ранжированием, фильтры с живыми счётчиками, состояние в адресе (#catalog?…).
"use strict";
let CAT = null, catShown = 120, catLoading = null;
const CAT_DEFAULT = {q: "", kind: "", gift: "", nb: "", mode: "", fit: "", slot: "", wear: "", src: "", price: "", now: false, season: "", time: "",
                     weather: "", area: "", region: "",
                     cook: false, trade: false, mine: false, sort: ""};
const catState = {...CAT_DEFAULT};
const CLOTH_KEYS = ["fit", "slot", "wear", "trade"], CRE_KEYS = ["now", "season", "time", "weather", "area", "region"];

function catHashParams() {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(catState)) if (v && v !== CAT_DEFAULT[k]) p.set(k, v === true ? "1" : v);
  const s = p.toString();
  return s ? "?" + s : "";
}
function catFromHash(qs) {
  const p = new URLSearchParams(qs);
  for (const k of Object.keys(CAT_DEFAULT)) {
    const v = p.get(k);
    catState[k] = typeof CAT_DEFAULT[k] === "boolean" ? v === "1" : (v || "");
  }
}
const kindName = x => CAT.meta.kinds[x.kind || x]?.name || "";
const catKey = x => x.kind === "clothing" ? `cloth:${x.id}` : x.en;
function catHave() {
  const m = new Map();
  for (const [n, c] of Object.entries(inventory())) m.set(n, c);
  return m;
}
const reactSfx = () => t("react_also");
const cleanNb = n => { const s = reactSfx(); return s && n.endsWith(s) ? n.slice(0, -s.length) : n; };

// ---- сезон и «ловится сейчас». Даты сезонов — meta.calendar (BDateActivitySeasonCfg, время сервера); набор дневных существ
// сменяется ночным в 18:00 по серверу, обратно — в 06:00 (BEcologyPoolCfg + BRefreshPolicyCfg); погоду программа не знает
const NIGHT_FROM = 18;
const dayPart = (ms = Date.now()) => { const h = srvClock(ms).getUTCHours(); return h >= DAY_RESET && h < NIGHT_FROM ? "day" : "night"; };
// {key, name, until: момент смены, weather: [какая бывает] | undefined}; null — дат на этот момент в таблице нет
function seasonNow(ms = Date.now()) {
  const c = CAT.meta.calendar[seasonIdx(ms)];
  return c ? {key: c.key, name: CAT.meta.seasons[c.key] || c.key, until: srvTime(c.to), weather: c.weather} : null;
}
const seasonIdx = ms => { const s = srvStamp(ms); return CAT.meta.calendar.findIndex(c => c.from <= s && s <= c.to); };
// существо по сезону и погоде этого сезона (время суток и погоду дня выбирает игрок):
// {now: можно ли поймать, until: момент, после которого пропадёт | null, back: момент возвращения | null}; null — даты неизвестны
function catchState(x, ms = Date.now()) {
  if (!x.ws) return null;
  const cal = CAT.meta.calendar, i = seasonIdx(ms);
  if (i < 0) return null;
  const ok = c => (x.ws.includes("AllSeason") || x.ws.includes(c.key)) && (!x.ww || !c.weather || c.weather.includes(x.ww));
  if (ok(cal[i])) return {now: true, until: cal[i + 1] && !ok(cal[i + 1]) ? srvTime(cal[i].to) : null, back: null};
  const next = cal.slice(i + 1).find(ok);
  return {now: false, until: null, back: next ? srvTime(next.from) : null};
}
const CATCH = {
  time: (x, v) => !!x.wt && (x.wt === v || x.wt === "all"),
  weather: (x, v) => !!x.ws && (!x.ww || x.ww === v),   // «без осадков» (dry): только те, кому погода не важна
  area: (x, v) => x.wa === v,
  region: (x, v) => !!x.ws && (v === "islet" ? x.wr === v : !x.wr || x.wr === v),
};
// шанс на своей планете в этом сезоне, %: [от, до] по местам, времени и погоде; null — в таблицах нет
function catchOdds(x, {ms = Date.now(), time = "", weather = ""} = {}) {
  const s = seasonNow(ms), o = s && x.odds && x.odds[s.key];
  if (!o) return null;
  const v = Object.entries(o).filter(([w]) => !weather || w === weather)
    .flatMap(([, d]) => Object.entries(d).filter(([k]) => !time || k === time[0]).map(([, p]) => p));
  return v.length ? [Math.min(...v.map(p => p[0])), Math.max(...v.map(p => p[1]))] : null;
}
// кого можно поймать сейчас; каталог загрузится сам, поэтому годится для любого экрана (например, будущего «Сегодня»):
// {season, time, items: [{x: запись каталога, until, odds}]}, первыми — те, кто скоро пропадёт, затем редкие
async function catchNow({ms = Date.now(), time = dayPart(ms), weather = "", area = "", region = ""} = {}) {
  await fetchCatalog();
  const f = {time, weather, area, region};
  const items = CAT.items.filter(x => { const c = catchState(x, ms); return c && c.now && Object.keys(CATCH).every(k => !f[k] || CATCH[k](x, f[k])); })
    .sort(catchOrder(ms)).map(x => ({x, until: catchState(x, ms).until, odds: catchOdds(x, {ms, time, weather})}));
  return {season: seasonNow(ms), time, items};
}
const catchOrder = (ms = Date.now()) => (a, b) => !!catchState(b, ms)?.until - !!catchState(a, ms)?.until || (b.rank || 0) - (a.rank || 0) || cmp(a._n, b._n);

const fetchCatalog = () => CAT ? Promise.resolve() : catLoading ||= request(`/catalog?lang=${LANG}`)
  .then(c => { CAT = c; indexCatalog(); buildCatControls(); }).finally(() => { catLoading = null; });
async function loadCatalog() {
  if (CAT) { renderCatalog(); return; }
  try { await fetchCatalog(); } catch (e) { failBox($("#catList"), e, loadCatalog); return; }
  syncCatControls(); renderCatalog();
}
function indexCatalog() {
  const names = {};
  CAT.byId = new Map();
  CAT.items.forEach((x, i) => {
    x._i = i;
    CAT.byId.set(x.id, x);
    const w = x.where || {};
    indexFields(x, [x.name || x.en, x.en], [x.sub, x.slot, kindName(x), x.tags_en, x.twin ? t("own_twin") : ""],
      [...(x.get || []), ...(x.shop || []).map(s => s.shop), w.area, w.region, w.time, w.weather, w.season,
       ...((x.diy && x.diy.mats) || []).map(m => m.name)]);
    const r = x.react || (x.twin && x.twin.react) || {};
    x._love = (r.love || []).map(cleanNb); x._like = (r.like || []).map(cleanNb);
    x._giftOk = !!((x.gift && x.gift.ok) || (x.twin && x.twin.gift && x.twin.gift.ok));
    // прошедшие распродажи не показываем; у вещи, которая появится позже, — дата начала
    const stamp = srvStamp(Date.now());
    for (const o of [x, x.twin]) if (o && o.shop) o.shop = o.shop.filter(s => !s.to || s.to >= stamp);
    const shops = [...(x.shop || []), ...((x.twin && x.twin.shop) || [])], later = shops.filter(s => s.from > stamp).map(s => s.from).sort();
    x._from = later.length ? srvTime(later[0]) : null;
    x._srcs = new Set([...(x.srcs || []), ...shops.map(s => "shop:" + s.k)]);
    const coin = shops.filter(s => s.ci === CAT.meta.coin).map(s => s.price);
    x._buy = coin.length ? Math.min(...coin) : null;
    x._buyAny = shops.length ? shops.reduce((a, s) => (!a || s.price < a.price ? s : a), null) : null;
    x._junk = x.kind === "other";
    names[x._n] = (names[x._n] || 0) + 1;
  });
  CAT.items.forEach(x => { x._dup = names[x._n] > 1; });
  CAT.nbs = [...new Set(CAT.items.flatMap(x => [...x._love, ...x._like]))].sort(cmp);
  CAT.slots = {};
  CAT.items.forEach(x => { if (x.slot) CAT.slots[x.slot] = (CAT.slots[x.slot] || 0) + 1; });
}
// цена покупки для фильтра «цена до»: в выбранном магазине — в его валюте, иначе — в монетках
function priceFor(x, src) {
  if (src && src.startsWith("shop:")) {
    const k = src.slice(5), p = [...(x.shop || []), ...((x.twin && x.twin.shop) || [])].filter(s => s.k === k).map(s => s.price);
    return p.length ? Math.min(...p) : null;
  }
  return x._buy;
}
function buildCatControls() {
  const m = CAT.meta;
  $("#catSrc").innerHTML = `<option value="">${esc(t("any"))}</option>` + Object.entries(m.srcs).map(([k, v]) => `<option value="${esc(k)}">${esc(v.name)} (${v.count})</option>`).join("");
  $("#catNb").innerHTML = `<option value="">—</option>` + CAT.nbs.map(n => `<option>${esc(n)}</option>`).join("")
    + (m.nb_nodata || []).filter(n => !CAT.nbs.includes(n)).map(n => `<option disabled>${esc(t("nb_nodata", {x: n}))}</option>`).join("");
  const fits = [...new Set(CAT.items.flatMap(x => (x.nb && x.nb.who) || []))].sort(cmp);
  $("#catFit").innerHTML = `<option value="">—</option>` + fits.map(n => `<option>${esc(n)}</option>`).join("");
  $("#catSlot").innerHTML = `<option value="">${esc(t("any"))}</option>` + Object.entries(CAT.slots).sort((a, b) => b[1] - a[1])
    .map(([sl, n]) => `<option value="${esc(sl)}">${esc(sl)} (${n})</option>`).join("");
  const group = (key, attr, vals) => `<span class="chips when-${attr}"><span class="grp-l">${esc(t(key))}</span>${
    Object.entries(vals).map(([k, v]) => `<button type="button" data-w="${attr}" data-v="${esc(k)}">${esc(v)}</button>`).join("")}</span>`;
  const pick = (id, key, vals) => `<label><span>${esc(t(key))}</span> <select id="${id}"><option value="">${esc(t("any"))}</option>${
    Object.entries(vals).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}</select></label>`;
  $("#catWhen").innerHTML = group("w.season", "season", m.seasons) + group("w.time", "time", m.times)
    + group("w.weather", "weather", {dry: t("w.dry"), ...m.weathers})
    + pick("catArea", "w.place", Object.fromEntries(Object.entries(m.areas).sort((a, b) => cmp(a[1], b[1])))) + pick("catRegion", "w.region", m.regions);
  for (const [id, k] of [["#catArea", "area"], ["#catRegion", "region"]]) $(id).onchange = () => { catState[k] = $(id).value; catChanged(); };
}
// значения фильтров — названия на языке интерфейса; неподходящие (после смены языка) сбрасываются
function syncCatControls() {
  if (!CAT) return;
  $("#catSearch").value = catState.q;
  for (const [id, k] of [["#catSrc", "src"], ["#catGift", "gift"], ["#catNb", "nb"], ["#catSlot", "slot"], ["#catFit", "fit"], ["#catWear", "wear"], ["#catSort", "sort"], ["#catArea", "area"], ["#catRegion", "region"]]) {
    $(id).value = catState[k];
    if ($(id).value !== catState[k]) { catState[k] = ""; $(id).value = ""; }
  }
  $("#catPrice").value = catState.price;
  for (const [id, k] of [["#catCook", "cook"], ["#catTrade", "trade"], ["#catMine", "mine"]]) $(id).checked = catState[k];
  setOn($("#catNbMode"), b => b.dataset.m === catState.mode);
}
let catTimer = 0;
function catChanged() { clearTimeout(catTimer); catShown = 120; renderCatalog(); }
$("#catSearch").oninput = () => { clearTimeout(catTimer); catState.q = $("#catSearch").value; catTimer = setTimeout(catChanged, 120); };
$("#catSearch").onkeydown = e => {
  if (e.key === "Escape" && e.target.value) { e.preventDefault(); e.target.value = ""; catState.q = ""; catChanged(); }
  if (e.key === "Enter") { clearTimeout(catTimer); catState.q = e.target.value; renderCatalog(); const c = $("#catList [data-cat]"); if (c) openCatItem(CAT.items[+c.dataset.cat]); }
};
for (const [id, k] of [["#catSrc", "src"], ["#catGift", "gift"], ["#catNb", "nb"], ["#catSlot", "slot"], ["#catFit", "fit"], ["#catWear", "wear"], ["#catSort", "sort"]])
  $(id).onchange = () => {
    catState[k] = $(id).value;
    if (CLOTH_KEYS.includes(k) && catState[k] && catState.kind !== "clothing") catState.kind = "clothing";
    catChanged();
  };
$("#catPrice").oninput = () => { clearTimeout(catTimer); catState.price = $("#catPrice").value; catTimer = setTimeout(catChanged, 250); };
for (const [id, k] of [["#catCook", "cook"], ["#catTrade", "trade"], ["#catMine", "mine"]]) $(id).onchange = () => { catState[k] = $(id).checked; catChanged(); };
$("#catNbMode").onclick = e => { const b = e.target.closest("button"); if (!b) return; catState.mode = b.dataset.m; syncCatControls(); catChanged(); };
$("#catWhen").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  const k = b.dataset.w, v = b.dataset.v, was = catEff()[k];
  // в «ловится сейчас» время суток подобрано по часам: выбрать можно другое, снять — нет
  catState[k] = catEff().now && k === "time" ? (v === dayPart() ? "" : v) : was === v ? "" : v;
  catState.kind = "creature"; catChanged();
};
$("#catNow").onclick = () => {
  const on = !catEff().now;
  CRE_KEYS.forEach(k => { catState[k] = CAT_DEFAULT[k]; });
  if (on) {
    CLOTH_KEYS.forEach(k => { catState[k] = CAT_DEFAULT[k]; });
    Object.assign(catState, {now: true, kind: "creature"});
  } else catState.q = nowQuery(catState.q).rest;
  syncCatControls(); catChanged();
};
// слово «сейчас» в запросе включает тот же фильтр, остальные слова ищутся как обычно
let nowWords = null;
function nowQuery(q) {
  nowWords ||= t("now.words").split(",").map(normQ).filter(Boolean).sort((a, b) => b.length - a.length);
  const n = ` ${normQ(q)} `, w = nowWords.find(w => n.includes(` ${w} `));
  return w ? {now: true, rest: n.replace(` ${w} `, " ").trim()} : {now: false, rest: q};
}
// состояние с учётом запроса «сейчас» и подобранного времени суток
function catEff() {
  const n = nowQuery(catState.q), s = {...catState, q: n.rest};
  if (n.now) Object.assign(s, {now: true, kind: "creature"});
  if (s.now) Object.assign(s, {season: "", time: s.time || dayPart(), autoTime: !s.time});
  return s;
}
function setCatKind(k) {
  catState.kind = k;
  if (k && k !== "clothing") CLOTH_KEYS.forEach(x => { catState[x] = CAT_DEFAULT[x]; });
  if (k !== "creature") { CRE_KEYS.forEach(x => { catState[x] = CAT_DEFAULT[x]; }); catState.q = nowQuery(catState.q).rest; }
  syncCatControls(); catChanged(); rowShow($(".catkindrow"), $("#catKinds .on"));
}
// строка с прокруткой: выбранная кнопка — в видимой части
function rowShow(box, b = box.querySelector(".on")) {
  if (b && box.scrollWidth > box.clientWidth) box.scrollLeft += b.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - b.offsetWidth) / 2;
}
$("#catKinds").onclick = e => { const b = e.target.closest("button"); if (b) setCatKind(b.dataset.k); };
$("#catKinds").addEventListener("keydown", e => {
  const bs = $$("#catKinds button"), i = bs.indexOf(document.activeElement);
  const j = {ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: bs.length - 1}[e.key];
  if (i < 0 || j === undefined) return;
  e.preventDefault();
  const b = bs[(j + bs.length) % bs.length];
  b.focus(); setCatKind(b.dataset.k);
});
$("#catSkip").onclick = e => {
  e.preventDefault();
  const c = $("#catList .cn") || $("#catList");
  c.focus(); c.scrollIntoView({block: "center"});
};
function clearCat(k) {
  if (k === "*") Object.assign(catState, CAT_DEFAULT);
  else if (k === "now") { catState.now = false; catState.q = nowQuery(catState.q).rest; }
  else if (k === "nb") { catState.nb = ""; catState.mode = ""; }
  else catState[k] = CAT_DEFAULT[k];
  syncCatControls(); catChanged();
}
document.addEventListener("click", e => { const b = e.target.closest("[data-catclear]"); if (b) clearCat(b.dataset.catclear); });
$("#catMore").onclick = () => { catShown += 240; renderCatalog(); };
$("#catTop").onclick = () => { window.scrollTo({top: 0}); $("#catSearch").focus({preventScroll: true}); };
const catMoreObs = new IntersectionObserver(es => {
  if (es.some(x => x.isIntersecting) && state.tab === "catalog" && !$("#catMore").classList.contains("hidden")) { catShown += 240; renderCatalog(); }
}, {rootMargin: "600px"});
catMoreObs.observe($("#catMore"));
window.addEventListener("scroll", () => { $("#catTop").classList.toggle("hidden", state.tab !== "catalog" || scrollY < 1500); }, {passive: true});

// фильтры: проверка, подпись для строки активных фильтров
const wearOk = (x, w) => x.kind === "clothing" && ({any: !!x.nb, twin: !!x.nb && !x.nb.own, own: !!(x.nb && x.nb.own), none: !x.nb})[w];
const CF = [
  {k: "src", test: (x, s) => x._srcs.has(s.src), label: s => (CAT.meta.srcs[s.src] || {}).name || s.src},
  {k: "price", on: s => +s.price > 0, test: (x, s) => { const p = priceFor(x, s.src); return p != null && p <= +s.price; }, label: s => t("chip_price", {n: s.price})},
  {k: "gift", test: (x, s) => (s.gift === "ok") === x._giftOk, label: s => t(s.gift === "ok" ? "gift_ok_f" : "gift_no_f")},
  {k: "nb", test: (x, s) => { const l = x._love.includes(s.nb), k = x._like.includes(s.nb); return s.mode === "love" ? l : s.mode === "like" ? k : l || k; },
   label: s => t(s.mode === "love" ? "chip_love" : s.mode === "like" ? "chip_like" : "chip_react", {x: s.nb})},
  {k: "slot", test: (x, s) => x.slot === s.slot, label: s => s.slot},
  {k: "fit", test: (x, s) => !!(x.nb && x.nb.who.includes(s.fit)), label: s => t("chip_fit", {x: s.fit})},
  {k: "wear", test: (x, s) => wearOk(x, s.wear), label: s => $(`#catWear option[value="${s.wear}"]`).textContent},
  {k: "now", test: x => !!catchState(x)?.now, label: () => t("now.btn")},
  {k: "season", test: (x, s) => !!x.ws && (x.ws.includes(s.season) || x.ws.includes("AllSeason")), label: s => CAT.meta.seasons[s.season] || s.season},
  {k: "time", test: (x, s) => CATCH.time(x, s.time), label: s => CAT.meta.times[s.time] || s.time},
  {k: "weather", test: (x, s) => CATCH.weather(x, s.weather), label: s => CAT.meta.weathers[s.weather] || t("w.dry")},
  {k: "area", test: (x, s) => CATCH.area(x, s.area), label: s => CAT.meta.areas[s.area] || s.area},
  {k: "region", test: (x, s) => CATCH.region(x, s.region), label: s => CAT.meta.regions[s.region] || s.region},
  {k: "cook", test: x => !!x.cook, label: () => t("cat_cook")},
  {k: "trade", test: x => !!(x.trade_in && x.trade_in.ok), label: () => t("cat_trade")},
  {k: "mine", test: (x, s, have) => !!have.get(catKey(x)), label: () => t("cat_mine")},
];
CF.forEach(f => { f.on = f.on || (s => !!s[f.k]); });
const reactOrder = (x, nb) => x._love.includes(nb) ? 0 : x._like.includes(nb) ? 1 : 2;
function catSorter(s, hasQ) {
  const nm = (a, b) => (a._junk - b._junk) || cmp(a._n, b._n);
  const sort = s.sort || (hasQ ? "rel" : "name");
  const by = {
    rel: (a, b) => b._s - a._s || nm(a, b),
    name: nm,
    buy: (a, b) => ((a._buy ?? 1e12) - (b._buy ?? 1e12)) || ((a._buyAny ? a._buyAny.price : 1e12) - (b._buyAny ? b._buyAny.price : 1e12)) || nm(a, b),
    sell: (a, b) => (b.sell || 0) - (a.sell || 0) || nm(a, b),
    rank: (a, b) => (b.rank || 0) - (a.rank || 0) || nm(a, b),
    catch: catchOrder(),
  }[s.now && !s.sort && !hasQ ? "catch" : sort] || nm;
  return s.nb ? (a, b) => reactOrder(a, s.nb) - reactOrder(b, s.nb) || by(a, b) : by;
}
// подсказки по запросу: сосед, магазин, слот одежды, вид вещей → чип, который ставит фильтр
function queryHints(qs, test) {
  if (!qs) return [];
  const out = [], seen = new Set(), ws = qs.words.flatMap(a => [a.w, ...a.syn.map(b => b.w)]);
  // письменности без пробелов: точное имя («靴») или часть из 2+ знаков («缇卡», «鞋子», «家具»)
  const hit = name => {
    const n = normQ(name), nw = words(n);
    return ws.some(w => n === w || (NOSPACE.test(w) ? w.length >= 2 && n.includes(w)
      : w.length >= 3 && nw.some(x => x.startsWith(w) && w.length >= Math.min(4, x.length))));
  };
  const count = f => CAT.items.reduce((a, x) => a + (f(x) ? 1 : 0), 0);
  const nbs = new Map(CAT.nbs.map(n => [n, n]));
  Object.entries(nbNames).forEach(([en, loc]) => { if (nbs.has(loc)) nbs.set(en, loc); });
  for (const [k, loc] of nbs) if (hit(k) && !seen.has(loc)) {
    seen.add(loc);
    out.push({text: t("hint_nb", {x: loc, n: count(x => x._love.includes(loc) || x._like.includes(loc))}), set: {nb: loc, mode: ""}});
  }
  for (const [k, v] of Object.entries(CAT.meta.srcs)) if (k.startsWith("shop:") && hit(v.name)) out.push({text: t("hint_shop", {x: v.name, n: v.count}), set: {src: k}});
  for (const [sl, n] of Object.entries(CAT.slots)) if (hit(sl)) out.push({text: t("hint_slot", {x: sl, n}), set: {slot: sl, kind: "clothing"}});
  for (const [k, v] of Object.entries(CAT.meta.kinds)) if (hit(v.name)) out.push({text: t("hint_kind", {x: v.name, n: v.count}), set: {kind: k}});
  return out.slice(0, 5);
}
let catHintSets = [];
$("#catHints").onclick = e => {
  const b = e.target.closest("[data-hint]"); if (!b) return;
  Object.assign(catState, catHintSets[+b.dataset.hint], {q: ""});
  syncCatControls(); catChanged();
};

function renderCatalog() {
  if (!CAT) return;
  const s = catEff(), have = catHave();
  const qs = prepQuery(s.q);
  const active = CF.filter(f => f.on(s));
  let base = CAT.items, typo = null;
  if (qs) {
    const r = searchAll(CAT.items, qs);
    base = r.found; typo = r.typo;
    // «Карта идей: …», «Рецепт: …» — ниже самого предмета с тем же словом
    base.forEach(x => { if (!x._junk) x._s += 1; if (x.kind === "learn") x._s -= 5; });
  }
  const pass = (x, skip) => active.every(f => f === skip || f.test(x, s, have));
  const counts = {}, found = [];
  let all = 0;
  for (const x of base) {
    if (!pass(x)) continue;
    counts[x.kind] = (counts[x.kind] || 0) + 1; all++;
    if (!s.kind || x.kind === s.kind) found.push(x);
  }
  found.sort(catSorter(s, !!qs));
  const out = s.now && qs ? searchAll(CAT.items, qs).found.length - found.length : 0, more = $("#catNowOut");
  more.classList.toggle("hidden", out <= 0); more.textContent = out > 0 ? t("now.more_out", {n: out}) : "";
  // «ловится сейчас»: первыми те, кого реально поймать (сроки и редкость видны на карточке)
  if (s.now && !s.sort && !qs) { const p = new Map(found.map(x => [x, (catchOdds(x, {time: s.time, weather: s.weather === "dry" ? "" : s.weather}) || [0, 0])[1]])); found.sort((a, b) => p.get(b) - p.get(a) || cmp(a._n, b._n)); }
  const shownTypo = typo && found.length ? typo : null;
  $("#catTypo").classList.toggle("hidden", !shownTypo);
  if (shownTypo) $("#catTypo").textContent = t("typo_note", {a: shownTypo[1], b: shownTypo[0]});
  const hints = queryHints(qs);
  catHintSets = hints.map(h => h.set);
  $("#catHints").classList.toggle("hidden", !hints.length);
  $("#catHints").innerHTML = hints.map((h, i) => `<button data-hint="${i}">${esc(h.text)} →</button>`).join("");
  // виды вещей с числами по текущему запросу и фильтрам (нулевые приглушены)
  // виды — одна остановка Tab (активный чип), переключение стрелками; фокус переживает перерисовку
  const kindFocus = document.activeElement && document.activeElement.closest && document.activeElement.closest("#catKinds");
  $("#catKinds").innerHTML = `<button data-k="">${esc(t("all"))} <small>${num(all)}</small></button>` + Object.entries(CAT.meta.kinds).filter(([k]) => !s.now || counts[k] || k === s.kind).map(([k, v]) =>
    `<button data-k="${k}" class="${counts[k] ? "" : "zero"}">${esc(v.name)} <small>${num(counts[k] || 0)}</small></button>`).join("");
  setOn($("#catKinds"), b => b.dataset.k === s.kind);
  renderNowBar(s);
  $$("#catKinds button").forEach(b => { b.tabIndex = b.classList.contains("on") ? 0 : -1; });
  if (kindFocus) $("#catKinds button.on").focus({preventScroll: true});
  // одежда/существа: дополнительные фильтры только там, где они имеют смысл
  $("#main-catalog").classList.toggle("k-cloth", s.kind === "clothing");
  $("#main-catalog").classList.toggle("k-cre", s.kind === "creature");
  $("#catSort option[value=\"\"]").textContent = t(qs ? "sort.rel" : "sort.auto");
  const chosen = active.filter(f => f.k !== "now" && !(f.k === "time" && s.autoTime));  // «сейчас» и подобранное время видны выше
  $("#catNbMode").classList.toggle("hidden", !s.nb);
  $("#catFCount").textContent = chosen.length ? `(${chosen.length})` : "";
  $("#catNote").textContent = t("cat_note", {n: found.length, total: CAT.items.length})
    + (found.length > catShown ? t("cat_shown", {n: Math.min(catShown, found.length)}) : "");
  const chips = chosen.map(f => `<button data-catclear="${f.k}" aria-label="${esc(t("filter_off_x", {x: f.label(s)}))}">${esc(f.label(s))} ×</button>`);
  if (s.kind && !s.now) chips.unshift(`<button data-catclear="kind" aria-label="${esc(t("filter_off_x", {x: kindName(s.kind)}))}">${esc(kindName(s.kind))} ×</button>`);
  $("#catActive").classList.toggle("hidden", !chips.length && !catState.q);
  $("#catActive").innerHTML = chips.join("") + `<button class="linkbtn" data-catclear="*">${esc(t("reset_all"))}</button>`;
  const nb = s.nb;
  renderCatGift(nb);
  $("#catList").innerHTML = found.slice(0, catShown).map(x => catCard(x, have, nb)).join("") || catEmpty(s, base, active, pass, all);
  $("#catMore").classList.toggle("hidden", found.length <= catShown);
  if (state.tab === "catalog") setHash(false);
}
// время, погода и место существ: обычно в «Фильтрах», а при «ловится сейчас» — на виду, под видами вещей
function renderNowBar(s) {
  const btn = $("#catNow"), sn = seasonNow(), box = $("#catWhen");
  btn.textContent = t("now.btn");
  btn.classList.toggle("on", s.now); btn.setAttribute("aria-pressed", s.now);
  $("#catNowBar").classList.toggle("hidden", !s.now);
  const home = s.now ? $("#catNowBar") : $("#catFilters .catopts");
  if (box.parentElement !== home) home.append(box);
  if (s.now) $("#catNowNote").textContent = sn ? t("now.note", {s: sn.name, d: dayText(sn.until), a: hourText(DAY_RESET), b: hourText(NIGHT_FROM)}) : "";
  setOn(box, b => s[b.dataset.w] === b.dataset.v);
  if (s.now) {   // условия словами: по часам или свой выбор, и как вернуться
    const own = CRE_KEYS.some(k => catState[k] && !(k === "time" && catState[k] === dayPart()) && k !== "now"), w = box.querySelector(`[data-w=weather][data-v="${s.weather}"]`);
    $("#catNowState").innerHTML = `<b>${esc(t(own ? "now.manual" : "now.auto", {x: [t(s.time === "day" ? "td.day" : "td.night"), w ? w.textContent.toLocaleLowerCase(LOCALE) : t("now.anyw")].join(", ")}))}</b>${own ? ` <button type="button" class="linkbtn" id="nowReset">${esc(t("now.reset"))}</button>` : ""}`;
    if (own) $("#nowReset").onclick = () => { CRE_KEYS.forEach(k => { catState[k] = CAT_DEFAULT[k]; }); catState.now = true; syncCatControls(); catChanged(); };
  }
  // погода, которой в этом сезоне не бывает
  const never = s.now && sn && sn.weather ? [...box.querySelectorAll("[data-w=weather]")].filter(b => !sn.weather.includes(b.dataset.v)).map(b => b.textContent) : [];
  if (never.length) $("#catNowState").insertAdjacentHTML("beforeend", `<div class="empty"><small>${esc(t("now.never", {x: list(never)}))}</small></div>`);
  box.querySelectorAll("[data-w=weather]").forEach(b => { b.disabled = !!(s.now && sn && sn.weather && !sn.weather.includes(b.dataset.v)); });
}
$("#catNowOut").onclick = () => { CRE_KEYS.forEach(k => { catState[k] = CAT_DEFAULT[k]; }); catState.kind = ""; syncCatControls(); catChanged(); };
$("#nowMore").onclick = e => e.currentTarget.setAttribute("aria-expanded", $("#catNowBar").classList.toggle("open"));  // на телефоне место и пояснение свёрнуты
// при выбранном соседе: сколько блюд для него можно приготовить из инвентаря (данные «Подарков»)
let catGiftReq = null;
function renderCatGift(nb) {
  const box = $("#catGiftNote");
  box.classList.add("hidden");
  if (!nb || !Object.keys(lastInv).length) return;
  if (!giftsData) {
    if (!catGiftReq) catGiftReq = fetchGifts().then(() => { if (state.tab === "catalog" && catState.nb) renderCatGift(catState.nb); }, () => {}).finally(() => { catGiftReq = null; });
    return;
  }
  const g = giftsData.neighbors.find(n => (n.loc || n.name) === nb);
  const n = g ? g.love_cook.length + g.like_cook.length : 0;
  if (!n) return;
  box.innerHTML = `${esc(t("cat_gift_cook", {x: nb, n}))} <button class="sm" data-goto="gifts">${esc(t("tab.gifts"))} →</button>`;
  box.classList.remove("hidden");
}
function priceLine(x) {
  const b = x._buy != null ? `${t("price_buy", {n: x._buy})}\u00a0🪙` : x._buyAny ? `${t("price_buy", {n: x._buyAny.price})} ${x._buyAny.cur || ""}` : "";
  const sl = x.mk && marketOf(x.mk).now ? `${t("price_gm", {x: x.greenmarket.join("–")})}\u00a0🪙`
    : x.sell ? `${t(x.sell_from ? "price_sell_from" : "price_sell_s", {n: x.sell})}${b ? "" : "\u00a0🪙"}` : "";
  return [b, sl].filter(Boolean).join(" · ");
}
// культура на рынке: {now: период, если берёт сейчас, next: ближайший следующий} (расписание — BMarketTimeCfg)
function marketOf(seed) {
  const s = srvStamp(Date.now()), ws = CAT.meta.market.filter(w => w.to >= s && w.groups.some(g => g.seeds.includes(seed)));
  return {now: ws.find(w => w.from <= s), next: ws.find(w => w.from > s)};
}
// место, время и погода существа одной строкой; «все области» и «любая погода» не пишем
const whereLine = x => [x.where.area, x.wr && x.where.region, x.where.time, x.ww && x.where.weather].filter(Boolean).join(" · ");
function whenBadge(x) {
  const c = catchState(x);
  if (!c || (c.now && !c.until)) return "";
  return `<div class="when ${c.now ? "lim" : "off"}">${esc(c.now ? t("now.until", {d: dayText(c.until)}) : c.back ? t("now.back", {d: dayText(c.back)}) : t("now.off"))}</div>`;
}
const nbShort = a => a.length > 2 ? `${list(a.slice(0, 2))} +${a.length - 2}` : list(a);
const oddsText = x => { const o = catEff().now && catchOdds(x, {time: catEff().time}); return o ? ` · ${o[1] < 1 ? "<1" : NUMF.format(Math.round(o[1]))} %` : ""; };
function catCard(x, have, nb) {
  const n = have.get(catKey(x));
  let react = [];
  if (nb) react = [x._love.includes(nb) ? `❤ ${nb}` : x._like.includes(nb) ? `👍 ${nb}` : ""];
  else react = [x._love.length ? `❤ ${nbShort(x._love)}` : "", x._like.length ? `👍 ${nbShort(x._like)}` : ""];
  // редкость видна по цвету кружка, словом — только у редких; можно ли дарить — в окне вещи и в фильтре
  const sub = [x._dup ? kindName(x) : "", x.twin ? t("own_twin") : x.sub || kindName(x), x.slot, x.rank >= 2 ? x.rarity : "", priceLine(x)];
  const line2 = [...react, x.cook ? t("cook_n", {n: x.cook}) : "", x.trade_in && x.trade_in.ok ? `♻ ${x.trade_in.tokens}` : "",
    x.nb ? `🐰 ${x.twin ? "" : (x.nb.own ? t("nb_own_s") : t("nb_twin_s")) + " "}${x.nb.sizes.join("/")}` : ""].filter(Boolean).join(" · ");
  const title = [x._love.length ? t("react_love", {x: list(x._love)}) : "", x._like.length ? t("react_like", {x: list(x._like)}) : ""].filter(Boolean).join("\n");
  return `<div class="catcard q${x.rank || 0}" data-cat="${x._i}">
    ${x.icon ? `<img src="/gicon/${encodeURIComponent(x.icon)}?v=${encodeURIComponent(CAT.meta.version)}" alt="" loading="lazy">` : `<span class="noimg"></span>`}
    <div class="ct"><button type="button" class="cn">${esc(x.name || x.en)}</button>${n ? ` <span class="have">${esc(t("have", {n}))}</span>` : ""}
      <div class="sub">${esc(sub.filter(Boolean).join(" · "))}</div>
      ${x.where ? `<div class="sub place">${esc(whereLine(x))}${oddsText(x)}</div>${whenBadge(x)}` : ""}
      ${x._from ? `<div class="when lim">${x.twin ? "🐰 " : ""}${esc(t("sale_from", {d: dayText(x._from)}))}</div>` : ""}
      ${line2 ? `<div class="sub"${title ? ` title="${esc(title)}"` : ""}>${esc(line2)}</div>` : ""}</div></div>`;
}
// пустой результат: почему и какой фильтр снять
function catEmpty(s, base, active, pass, all) {
  const tips = [];
  if (s.kind && all) tips.push({k: "kind", x: kindName(s.kind), n: all});
  for (const f of active) {
    let n = 0;
    for (const x of base) if ((!s.kind || x.kind === s.kind) && pass(x, f)) n++;
    if (n) tips.push({k: f.k, x: f.label(s), n});
  }
  let why = "";
  if (s.fit && s.slot) why = t("why_fit_slot", {x: s.fit, s: s.slot});
  else if (s.q && !base.length) why = t("why_query", {q: s.q});
  return `<div class="empty catempty">${esc(t("nothing_found"))}${why ? `<br>${esc(why)}` : ""}<div class="chips">${
    tips.map(x => `<button data-catclear="${x.k}">${esc(t("tip_without", {x: x.x, n: x.n}))}</button>`).join("")}
    <button data-catclear="*">${esc(t("reset_all"))}</button></div></div>`;
}
$("#catList").addEventListener("click", e => {
  if (e.target.closest("[data-catclear]")) return;
  const c = e.target.closest("[data-cat]"); if (c) openCatItem(CAT.items[+c.dataset.cat]);
});

// ---- окно вещи
function catLink(o) {
  const x = o && CAT.byId.get(o.id);
  return x ? `<button class="linkbtn" data-catid="${x.id}">${esc(o.name)}</button>` : esc(o ? o.name : "");
}
function openCatItem(x) {
  const row = (title, v) => v ? `<div><h3>${esc(title)}</h3>${v}</div>` : "";
  const li = a => a && a.length ? `<ul>${a.map(v => `<li>${v}</li>`).join("")}</ul>` : "";
  const w = x.where;
  const img = x.icon ? `<img src="/gicon/${encodeURIComponent(x.icon)}?v=${encodeURIComponent(CAT.meta.version)}" alt="">` : `<div class="noimg"></div>`;
  const rows = [dlgHead(img, "q" + (x.rank || 0), x.name || x.en, x.name !== x.en ? x.en : ""),
    `<p>${esc([kindName(x), x.twin ? t("own_twin_long") : x.sub, x.slot, x.rarity && t("dlg_rarity", {x: x.rarity})].filter(Boolean).join(" · "))}</p>`];
  const n = catHave().get(catKey(x)); if (n) rows.push(`<p><b>${esc(t("you_have", {n}))}</b> <button type="button" class="linkbtn" data-myqty="${esc(catKey(x))}">${esc(t("change"))}</button></p>`);
  if (x.kind === "creature") rows.push(`<p><button type="button" class="sm${asMarks.found.has(x.id) ? " on" : ""}" id="dlgHave" aria-pressed="${asMarks.found.has(x.id)}">✓ ${esc(t("have_mark"))}</button> <small class="empty">${esc(t("have_note"))}</small></p>`);
  if (x.astro) rows.push(`<p><button class="sm" data-goastro="${x.astro}">🪐 ${esc(t("ast.where_btn"))}</button></p>`);
  rows.push(row(t("h.get"), li([...(x.get || []).map(esc),
    ...(x.shop || []).map(s => `${esc(s.shop)}: ${esc(num(s.price))} ${esc(s.cur || "")}${s.page ? ` <span class="empty">(${esc(s.page)})</span>` : ""}${s.from && srvTime(s.from) > Date.now() ? ` <b>${esc(t("sale_from", {d: dayText(srvTime(s.from))}))}</b>` : ""}`),
    x.diy ? esc(t("diy_line", {card: x.diy.card ? t("diy_card", {x: x.diy.card}) : "", mats: ""})) + x.diy.mats.map(m => `${catLink(m)} ×${m.n}`).join(esc(t("list_sep"))) : ""].filter(Boolean))
    || `<p class="empty">${esc(t("not_in_data"))}</p>`));
  if (w) rows.push(row(t("h.where"), `<dl class="where">${[["w.place", [w.area, w.region].filter(Boolean).join(" · ")], ["w.time", w.time], ["w.season", w.season], ["w.weather", w.weather]]
    .filter(r => r[1]).map(([k, v]) => `<dt>${esc(t(k))}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${whenBadge(x)}${oddsLine(x)}`));
  const links = a => a.map(catLink).join(esc(t("list_sep")));
  if (x.seed || x.plant || x.grows || x.harvest) rows.push(row(t("h.plant"), `<p>${[["seed_l", x.seed], ["plant_l", x.plant], ["grows_l", x.grows], ["harvest_l", x.harvest]]
    .filter(r => r[1]).map(([k, a]) => esc(t(k, {x: "\u0000"})).replace("\u0000", links(a))).join("<br>")}</p>`));
  const nbBtns = (a, mode) => a.map(n => { const c = cleanNb(n); return CAT.nbs.includes(c) ? `<button class="linkbtn" data-nbf="${esc(c)}" data-mode="${mode}">${esc(n)}</button>` : esc(n); }).join(esc(t("list_sep")));
  const reactHtml = r => r ? `<p>${[r.love && r.love.length && esc(t("react_love", {x: "\u0000"})).replace("\u0000", nbBtns(r.love, "love")),
      r.like && r.like.length && esc(t("react_like", {x: "\u0000"})).replace("\u0000", nbBtns(r.like, "like")),
      r.dislike && r.dislike.length && esc(t("react_dislike", {x: list(r.dislike)}))].filter(Boolean).join("<br>")}</p>` : "";
  const unlock = x.nb && x.nb.unlock ? t("counts_unlock") : "";
  if (x.twin) {
    const tw = x.twin;
    rows.push(row(t("h.own"), `<p>${esc(t("own_no_gift"))}</p>`));
    rows.push(row(t("h.twin"), `<p>${tw.price ? esc(t("twin_price", {n: tw.price})) : ""}${esc(t("twin_buy") + unlock)}.${(tw.shop || []).filter(s => srvTime(s.from || "2000-01-01 00:00:00") > Date.now()).map(s => ` <b>${esc(cap(t("sale_from", {d: dayText(srvTime(s.from))})))}.</b>`).join("")}</p>
      <p>${tw.gift ? `${tw.gift.ok ? "✓" : "✗"} ${esc(tw.gift.why || "")}` : ""}</p>${reactHtml(tw.react)}`));
  } else if (x.gift) rows.push(row(t("h.gift"), `<p>${x.gift.ok ? "✓" : "✗"} ${esc(x.gift.why || "")}</p>${reactHtml(x.react)}`));
  if (x.trade_in) rows.push(row(t("h.wardrobe"), `<p>${x.trade_in.ok ? "♻" : "✗"} ${esc(x.trade_in.why || "")}</p>`));
  if (x.nb) rows.push(row(x.twin ? t("h.twin_fit") : t("h.wear"), `<p>${x.twin ? "" : `🐰 ${esc(x.nb.own ? t("nb_own_long")
      : t("nb_twin_long", {price: x.nb.price ? t("nb_price", {n: x.nb.price}) : "", unlock}))}<br>`}
      ${esc(t("sizes", {x: list(x.nb.sizes) || "—"}))}${x.nb.who.length ? `<br>${esc(t("fits", {x: list(x.nb.who)}))}` : ""}</p>`));
  const use = [x.diy_uses && esc(t("use_diy", {n: x.diy_uses})),
    x.compost && esc(t("use_compost", {x: list([["vigor", "n"], ["maturity", "p"], ["yield", "k"]].filter(([, k]) => x.compost[k]).map(([b, k]) => `${t("bar." + b)} ${NUMF.format(x.compost[k])}`))})), x.teaches && esc(t("use_teaches", {x: x.teaches}))].filter(Boolean);
  const cookBlock = x.cook ? `<details class="uses" id="catUses"><summary>${esc(t("uses_sum", {n: x.cook}))}</summary><div class="chips" id="catUsesList">${esc(t("cat_loading"))}</div>
    <button class="linkbtn" id="catUsesAll">${esc(t("uses_all"))}</button></details>` : "";
  if (use.length || cookBlock) rows.push(row(t("h.use"), cookBlock + li(use)));
  const price = priceRows(x);
  const lv = x.mk && marketOf(x.mk).now;
  if (price.length) rows.push(row(t("h.price"), `<p>${price.map(esc).join("<br>")}</p>${lv ? `<p class="lv" data-lv="${x.mk}"></p>${LV_FOOT}` : ""}`));
  rows.push(`<p class="lv" id="lvItem"></p>`);
  if (x.desc) rows.push(`<p class="desc">${esc(x.desc)}</p>`);
  openDialog(rows.join(""));
  if (lv) liveFill($("#dlgBody"), 5);
  if (x.id) liveItem($("#lvItem"), x.id);
  if (x.cook) {
    $("#catUses").ontoggle = () => { if ($("#catUses").open) fillUses(x); };
    $("#catUsesAll").onclick = () => searchIngredient(x.en, x.name || x.en);
  }
  const own = $("#dlgHave");
  if (own) own.onclick = () => { const on = !asMarks.found.has(x.id); asToggle("found", x.id, on, false); own.classList.toggle("on", on); own.setAttribute("aria-pressed", on); if (state.tab === "today") loadToday(); };
}
function oddsLine(x) {
  const o = catchState(x)?.now && catchOdds(x), f = v => NUMF.format(v);
  return o ? `<p class="empty"><small>${esc(t("now.odds", {x: f(o[0]) === f(o[1]) ? f(o[0]) : `${f(o[0])}–${f(o[1])}`}))}</small></p>` : "";
}
// цена: у блюда — оценка «от» (petit_cook.dish_price), у культуры — кто её сейчас покупает: рынок или Гленн
function priceRows(x) {
  if (x.kind === "dish") return x.sell ? [t(x.sell_from ? "dish_price_from" : "dish_price", {n: x.sell}).replace(/^≈ /, "") + (x.sell_from ? ` · ${t("dish_price_from_title")}` : "")] : [];
  const mk = x.mk && marketOf(x.mk), gm = x.greenmarket && x.greenmarket.join("–");
  return [mk && mk.now && t("mk.now", {x: gm, k: CAT.meta.market_limit, d: dayText(srvTime(mk.now.to))}),
    x.sell && t("price_sell", {n: x.sell}), x.stars && t("price_stars", {x: x.stars.map((v, i) => `${i + 1}★ ${v}`).join(" · ")}),
    mk && !mk.now && mk.next && t("mk.next", {x: gm, a: dayText(srvTime(mk.next.from)), b: dayText(srvTime(mk.next.to))})].filter(Boolean);
}
async function fillUses(x) {
  const box = $("#catUsesList");
  let uses;
  try { uses = await fetchUses(x.en); } catch (e) { failBox(box, e, () => fillUses(x)); return; }
  if (!box.isConnected) return;
  const byName = new Map((lastResult ? lastResult.all : []).map(d => [d.name, d]));
  box.innerHTML = uses.map(u => {
    const d = byName.get(u.name);
    return d ? `<button class="ing" data-dish="${d._i}">${d.icon ? `<img src="/dish?name=${encodeURIComponent(d.name)}" alt="">` : ""}${esc(dname(d))}${d.level ? ` <small>${esc(t("lvl", {n: d.level}))}</small>` : ""}</button>` : "";
  }).join("") || esc(t("nothing_found"));
}
$("#dlgBody").addEventListener("click", e => {
  const id = e.target.closest("[data-catid]");
  if (id) { const x = CAT.byId.get(+id.dataset.catid); if (x) openCatItem(x); return; }
  const d = e.target.closest("[data-dish]");
  if (d) { openDish(lastResult.all[+d.dataset.dish]); return; }
  const nb = e.target.closest("[data-nbf]");
  if (nb) {
    Object.assign(catState, {nb: nb.dataset.nbf, mode: nb.dataset.mode, q: ""});
    $("#dlg").close(); syncCatControls();
    if (state.tab !== "catalog") switchTab("catalog"); else catChanged();
  }
});
