// petit-helper: компостер, подарки, меню на весь инвентарь, одежда, разбор.
"use strict";

// ---- компостер: «Заложить эту партию» → итог с «Отменить» и «Подобрать ещё партию» (следующий план — только по кнопке)
let compostPlan = null, compostDone = null, compostTimer = 0;
const CP_KEYS = ["#cpSize", "#cpKeep", "#cpNoRare", "#cpProtect", "#cpReserve"];
function initCompost() {
  CP_KEYS.forEach(id => { if (id in cpSaved) $(id)[$(id).type === "checkbox" ? "checked" : "value"] = cpSaved[id]; });
  setOn($("#fert"), b => b.dataset.t === state.compostTarget);
  CP_KEYS.forEach(id => $(id).onchange = () => { compostDone = null; saveCompostSettings(); loadCompost(); });
}
$("#fert").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  state.compostTarget = b.dataset.t;
  setOn($("#fert"), x => x === b);
  saveCompostSettings();
  compostDone = null; loadCompost();
};
function saveCompostSettings() {
  const o = {target: state.compostTarget};
  CP_KEYS.forEach(id => { o[id] = $(id).type === "checkbox" ? $(id).checked : $(id).value; });
  localStorage.setItem("compost", JSON.stringify(o));
}
const r1 = x => Math.round(x * 10) / 10;
const hm = minutes => { const h = Math.floor(minutes / 60), m = minutes % 60; return !h ? new Intl.NumberFormat(LOCALE, {style: "unit", unit: "minute", unitDisplay: "short"}).format(m) : m ? t("time_hm", {h, m}) : t("time_h", {h}); };
const pickName = p => label(p.name) !== p.name ? label(p.name) : p.loc || p.name;
// текущие цель и ограничения «Компостера»; тем же запросом пользуется «Сегодня»
const compostReq = () => ({
      inventory: inventory(), target: state.compostTarget, size: Math.min(50, Math.max(1, +$("#cpSize").value || 50)),
      keep: Math.max(0, +$("#cpKeep").value || 0), no_rare: $("#cpNoRare").checked, protect_food: $("#cpProtect").checked,
      level: +state.level || null, missing_neighbors: state.missingNeighbors, farm_level: state.farmLevel,
      use_reserve: $("#cpReserve").checked, gifted: state.gifted, picked: state.giftPick, made: madeToday()});
async function loadCompost() {
  $("#cpFarmNote").innerHTML = `${esc(t("farm_note", {n: state.farmLevel}))} <button class="sm linkbtn" data-goto="settings">${esc(t("change"))}</button>`;
  if (compostDone) {
    const c = compostDone;
    $("#cpResult").innerHTML = `<div class="cpdone"><p class="status ok">${esc(t("cp_done_sum", {n: c.n, x: c.names, bags: c.bags, time: hm(c.minutes)}))}</p>
      <button id="cpUndo">${esc(t("undo"))}</button> <button class="primary" id="cpNext">${esc(t("cp_next"))}</button></div>`;
    $("#cpUndo").onclick = () => undoHistory(c.id);
    $("#cpNext").onclick = () => { compostDone = null; loadCompost(); };
    return;
  }
  const inv = inventory();
  if (!Object.keys(inv).length) { $("#cpResult").innerHTML = pasteFirst("paste.compost"); return; }
  let res;
  try {
    res = await api("/compost", compostReq());
  } catch (e) { failBox($("#cpResult"), e, loadCompost); return; }
  if (compostDone) return;
  compostPlan = res;
  const tg = state.compostTarget, ib = res.inventory_by_bar;
  const head = `<p>${esc(t("cp_inv", {y: ib.yield, v: ib.vigor, m: ib.maturity}))}
    ${res.protected ? esc(t("cp_protected", {n: res.protected})) : ""}</p>`;
  if (!res.picks.length) {
    $("#cpResult").innerHTML = head + `<p class="status warn">${esc(t("cp_none", {x: t("bar." + tg)}))}</p>`;
    return;
  }
  $("#cpResult").innerHTML = head + `
    <div class="cp-list">${res.picks.map(p => `<div class="it"><img src="${iconUrl(p.name)}" alt="" onerror="this.style.visibility='hidden'">
      <span title="${esc(p.name)}"><b>×${p.count}</b> ${esc(pickName(p))} <span class="empty">${esc(t("ck." + p.kind))}</span></span></div>`).join("")}</div>
    <p>${t("cp_put", {n: res.count, bags: esc(t("bags_n", {n: res.bags})), time: esc(hm(res.minutes))})}${res.available > res.count ? ` <span class="empty">${esc(t("cp_rest", {n: res.available - res.count}))}</span>` : ""}</p>
    <p>${t("cp_expected", {a: esc(t("fert.yield")), y: res.shares.yield, b: esc(t("fert.vigor")), v: res.shares.vigor,
                           c: esc(t("fert.maturity")), m: res.shares.maturity, n: res.expected})}</p>
    <details class="gmore"><summary>${esc(t("cp_more"))}</summary><p class="empty">${esc(t("cp_weight", {w: r1(res.score)}) + (res.bags < res.cap ? t("cp_to_cap", {cap: t("bags_n", {n: res.cap}), goal: res.score_goal}) : t("cp_cap")))} · ${esc(t("cp_points", {x: list(["vigor", "maturity", "yield"].map(k => `${t("bar." + k)} ${NUMF.format(res.totals[k])}`))}))}</p></details>
    ${!res.bonus_ok ? `<p class="status warn">${esc(t("cp_nobonus"))}</p>` : ""}
    ${res.farm_level < res.unlock_level ? `<p class="status warn">${esc(t("cp_locked", {n: res.unlock_level}))}</p>` : ""}
    <button class="primary" id="cpDone">${esc(t("cp_do"))}</button>`;
  const btn = $("#cpDone");
  // защита от двойного нажатия: кнопка доступна через секунду после показа плана
  if (Date.now() - (loadCompost.lastDone || 0) < 1000) { btn.disabled = true; setTimeout(() => { btn.disabled = false; }, 1000); }
  btn.onclick = () => {
    if (btn.disabled || compostDone) return;
    btn.disabled = true;
    const plan = compostPlan, picks = [];
    plan.picks.forEach(p => { for (let i = 0; i < p.count; i++) picks.push(p.name); });
    const names = plan.picks.slice(0, 4).map(p => `${pickName(p)} ×${p.count}`).join(t("list_sep")) + (plan.picks.length > 4 ? "…" : "");
    const id = pushHistory({k: "compost", n: plan.count, ready: Date.now() + plan.minutes * 60000}, picks);
    compostDone = {id, n: plan.count, bags: plan.bags, minutes: plan.minutes, names};
    loadCompost.lastDone = Date.now();
    clearTimeout(compostTimer);
    compostTimer = setTimeout(() => { if (compostDone && compostDone.id === id) { compostDone = null; if (state.tab === "compost") loadCompost(); } }, 60000);
    recalc(); loadCompost();
  };
}

// ---- подарки: каждый сосед один раз — портрет, подарок из плана, остальное раскрывается; замена и «подарено другое» — в окне
let giftDay = "", lastGiftPlan = [], giftFocus = "";
state.giftPick = ls("giftPick", {});   // сосед -> {day, x}: свой выбор вместо совета, живёт до конца игрового дня
const saveGiftPick = () => localStorage.setItem("giftPick", JSON.stringify(state.giftPick));
window.addEventListener("storage", e => { if (e.key === "giftPick" && e.newValue !== null) { state.giftPick = ls("giftPick", {}); recalc(); } });
// сколько каждой культуры уже продано рынку в эти игровые сутки: {семя: штук}
function marketSold() {
  const out = {};
  const add = gm => Object.entries(gm || {}).forEach(([s, n]) => { out[s] = (out[s] || 0) + n; }), kept = ls("soldDay", null);
  todayHist().forEach(e => add(e.h && e.h.gm));
  if (kept && kept.day === gameDay(Date.now())) add(kept.gm);   // журнал очистили, а лимит дня остался
  return out;
}
// приготовлено сегодня и ещё не подарено: {блюдо: порций}
function madeAll() {
  const out = {}, add = (x, n) => { out[x] = (out[x] || 0) + n; }, kept = ls("soldDay", null);
  if (kept && kept.day === gameDay(Date.now())) Object.entries(kept.made || {}).forEach(([x, n]) => add(x, n));
  todayHist().forEach(({h}) => { if (!h) return; if (h.k === "dish") add(h.name, h.n || 1); if (h.k === "menu") Object.entries(h.d || {}).forEach(([x, n]) => add(x, n)); if (h.k === "gift" && h.made) add(h.x, -1); });
  return out;
}
const madeLeft = x => madeAll()[x] || 0;
const madeToday = () => Object.fromEntries(Object.entries(madeAll()).filter(([, n]) => n > 0));
// из чего план предлагает приготовить подарок: «Манго ×2»
const picksText = ps => { const c = {}; ps.forEach(n => { c[n] = (c[n] || 0) + 1; }); return list(Object.entries(c).map(([n, k]) => label(n) + (k > 1 ? ` ×${k}` : ""))); };
const giftReq = () => ({inventory: inventory(), level: +state.level || null, missing_neighbors: state.missingNeighbors,
  gifted: state.gifted, picked: state.giftPick, sold: marketSold(), made: madeToday()});   // записи прошлых дней отбрасывает сервер
function fmtBirthday(b) {
  const m = /^(\d\d)-(\d\d)$/.exec(b || "");
  return m ? new Intl.DateTimeFormat(LOCALE, {day: "numeric", month: "long", timeZone: "UTC"}).format(Date.UTC(2000, +m[1] - 1, +m[2])) : b;
}
const giftEntry = nb => state.history.findLast(x => x.h && x.h.k === "gift" && x.h.nb === nb && x.h.day === giftDay);
const portrait = nb => `<img class="npc" src="/npc?name=${encodeURIComponent(nb)}" alt="" onerror="this.style.visibility='hidden'">`;
// после перерисовки вернуть фокус туда, где он был до действия (кнопка могла исчезнуть)
function focusIfLost(el) { if (el && (!document.activeElement || document.activeElement === document.body)) el.focus({preventScroll: true}); }
function renderGiftPlan(plan, neighbors) {
  lastGiftPlan = plan;
  const done = plan.filter(e => state.gifted[e.neighbor] === giftDay).length, info = new Map(neighbors.map(n => [n.name, n]));
  const open = new Set([...document.querySelectorAll("#giftPlan details[open]")].map(d => d.closest(".pl").dataset.nb));
  const has = Object.keys(inventory()).length > 0;
  $("#giftDay").textContent = t("gp_note", {a: done, b: plan.length});
  $("#giftPlan").innerHTML = plan.map((e, i) => {
    const gifted = state.gifted[e.neighbor] === giftDay, given = gifted && giftEntry(e.neighbor), n = info.get(e.neighbor);
    // у выполненного показываем, что подарено на самом деле (из журнала), а не следующий вариант
    const c = given && given.h.x ? {name: given.h.x, icon: true, loc: label(given.h.x), given: true} : gifted ? null : e.choice;
    const what = c ? `${c.given ? "" : c.verdict === "love" ? "❤\u00a0" : "👍\u00a0"}<button type="button" class="nm2" data-item="${esc(c.name)}">${esc(c.loc || label(c.name))}</button>${c.made ? ` <small>· ${esc(t("gift_made"))}</small>` : ""}${c.cook ? ` <small>${esc(t("cook_first"))} ${esc(t("gift_from", {x: picksText(c.picks)}))}</small>` : ""}${
        c.why && c.why.length ? ` <small>· ${esc(list(c.why))}</small>` : ""}${e.picked ? ` <small>· ${esc(t("gift_mine"))}</small>` : ""}`
      : gifted || !has ? "" : `<span class="empty">${esc(t("nothing_fits"))}</span>${giftTips(e)}`;
    const lost = !gifted && e.lost ? `<div class="lost">${esc(t("gift_lost", {x: e.lost}))}</div>` : "";
    const btn = gifted ? `<button class="sm" data-ungift="${i}">${esc(t("gifted_undo"))}</button>`
      : `${c ? `<button class="sm${e.birthday_today ? " primary" : ""}${c.cook ? " wide" : ""}" data-gift="${i}" aria-label="${esc(`${t(c.cook ? "gift_cook_btn" : "gift_btn")}: ${e.loc || e.neighbor}, ${c.loc || label(c.name)}`)}">${c.cook ? esc(t("gift_cook_btn")) : `<span class="long">${esc(t("gift_btn"))}</span><span class="short">${esc(t("gift_short"))}</span>`}</button>` : ""}
         <button class="${c ? "linkbtn" : "sm wide"}" data-other="${i}">${esc(t(c ? "gift_other" : "gift_given"))}</button>`;
    const bad = n.dislike_have.map(x => x.loc || label(x.name));
    return `<div class="pl ${gifted ? "done" : ""}" data-nb="${esc(e.neighbor)}" data-fk="${esc(e.neighbor)}">
      <div class="av">${portrait(e.neighbor)}${c && c.icon ? `<img src="${iconUrl(c.name)}" alt="" onerror="this.remove()">` : ""}</div>
      <div class="txt"><div class="who"${LANG !== "ru" && e.loc !== e.neighbor ? ` title="${esc(e.neighbor)}"` : ""}>${esc(e.loc || e.neighbor)}${
        n.birthday ? ` <small>🎂 ${esc(e.birthday_today ? t("bday_today") : fmtBirthday(n.birthday))}</small>` : ""}</div>
        <div class="what">${what}</div>${lost}</div>
      <div class="btns">${btn}</div>
      <details${open.has(e.neighbor) ? " open" : ""}><summary aria-label="${esc(t("nb_about"))}"><span class="long">${esc(t("nb_about"))}</span><span class="short">${esc(t("nb_about_s"))}</span></summary><div class="pref">${esc(t("pref_love", {x: list(n.loves.map(l => l.loc || l.name)) || "—"}))}<br>
        ${esc(t("pref_like", {x: list(n.likes) || "—"}))}<br>${esc(t("pref_dislike", {x: list(n.dislikes) || "—"}))}${
        bad.length ? `<br>${esc(t("b.bad"))}: ${esc(list(bad.slice(0, 12)))}${bad.length > 12 ? "…" : ""}` : ""}</div></details></div>`;
  }).join("") || `<div class="empty">${esc(t("gn_none"))} <button class="sm" data-goto="settings">${esc(t("tab.settings"))}</button></div>`;
  if (!giftFocus) return;
  const card = [...document.querySelectorAll("#giftPlan .pl")].find(x => x.dataset.nb === giftFocus.nb), b = card && card.querySelector("button");
  if (b && giftFocus.show) { card.scrollIntoView({block: "center"}); b.focus({preventScroll: true}); } else focusIfLost(b);
  giftFocus = "";
}
// соседу нечего подарить: до трёх вещей, которые проще всего достать, — кого ловить сейчас, затем что дёшево купить
const tipHow = x => { const o = x.where && x.wr !== "islet" && catchState(x)?.now && catchOdds(x); return o ? `${x.where.area}, ${o[1] < 1 ? "<1" : Math.round(o[1])} %` : x._buy ? `${t("price_buy", {n: num(x._buy)})}\u00a0🪙` : ""; };
function giftTips(e) {
  if (!CAT) { fetchCatalog().then(() => { if (state.tab === "gifts") loadGifts(); else if (state.tab === "today") loadToday(); }, () => {}); return ""; }
  const like = (x, k) => ((x.react || {})[k] || []).includes(e.loc || e.neighbor), cost = x => {
    const o = x.where && x.wr !== "islet" && catchState(x)?.now && (!x.wt || x.wt === "all" || x.wt === dayPart()) && catchOdds(x);
    return o ? 100 / Math.max(o[1], 0.01) : x._buy ? 20 + x._buy : 0;
  };
  const best = CAT.items.filter(x => x.gift && x.gift.ok && (like(x, "love") || like(x, "like")) && cost(x) > 0)
    .map(x => [cost(x) / (like(x, "love") ? 3 : 1), x]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, x]) => x);
  return best.length ? `<div class="tips">${esc(t("gift_try"))} ${best.map(x => `<div><button type="button" class="linkbtn" data-item="${esc(catKey(x))}">${esc(x.name)}</button> <span>${esc(tipHow(x))}</span></div>`).join("")}</div>` : "";
}
// переход к соседу из «Разбора»
function goNeighbor(nb) { giftFocus = {nb, show: true}; switchTab("gifts"); }
// одна запись журнала: подарок (и блюдо, если его сначала приготовили); продукты — те, что план отложил для этого соседа
function markGift(nb, x, picks, cooked, made = false) {
  state.gifted[nb] = giftDay; saveGifted();
  const id = pushHistory({k: "gift", nb, x, day: giftDay, cooked, ...(made ? {made} : {})}, picks);
  giftFocus = {nb};
  toast(x ? t(cooked ? "gift_cook_toast" : "gift_toast", {nb: nbName(nb), x: label(x)}) : t("gift_toast0", {nb: nbName(nb)}), () => undoHistory(id));
  recalc();
}
function setGiftPick(nb, x) {
  if (x) state.giftPick[nb] = {day: giftDay, x}; else delete state.giftPick[nb];
  for (const n of Object.keys(state.giftPick)) if (state.giftPick[n].day !== giftDay) delete state.giftPick[n];
  saveGiftPick(); giftFocus = {nb}; recalc();
}
$("#giftPlan").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.gift !== undefined) {
    const p = lastGiftPlan[+b.dataset.gift], c = p.choice;
    b.disabled = true;
    markGift(p.neighbor, c.name, c.picks, !!c.cook, !!c.made);
  } else if (b.dataset.other !== undefined) openGift(lastGiftPlan[+b.dataset.other]);
  else if (b.dataset.ungift !== undefined) {
    const p = lastGiftPlan[+b.dataset.ungift], h = giftEntry(p.neighbor);
    giftFocus = {nb: p.neighbor};
    if (h) undoHistory(h.id);
    else { delete state.gifted[p.neighbor]; saveGifted(); recalc(); }
  }
};
// окно «другой подарок»: варианты по причинам (выбор меняет план) и поиск того, что уже подарено
function openGift(p) {
  const n = giftsData && giftsData.neighbors.find(x => x.name === p.neighbor); if (!n) return;
  const cur = p.choice && p.choice.name, close = () => $("#dlg").close();
  const pic = x => x.icon === false ? `<span class="noimg"></span>` : `<img src="${iconUrl(x.name)}" alt="" onerror="this.style.visibility='hidden'">`;
  const row = (x, cook) => `<button type="button" class="gopt${x.name === cur ? " on" : ""}" aria-pressed="${x.name === cur}" data-pick="${esc(x.name)}">${pic(x)}
    <span><b>${esc(x.loc || label(x.name))}</b> <small>${esc([madeToday()[x.name] ? `${t("gift_made")} ×${num(madeToday()[x.name])}` : cook ? t("to_cook") : "×" + num(x.count), x.price ? t("dish_price", {n: x.price}) : "", x.bond > 1 ? t("bond_n", {n: x.bond}) : ""].filter(Boolean).join(" · "))}</small></span></button>`;
  const by = new Map();   // «нравится»: одна причина — один заголовок
  for (const [a, cook] of [[n.like_have, false], [n.like_cook, true]]) a.forEach(x => { const k = x.why[0] || ""; by.set(k, [...(by.get(k) || []), row(x, cook)]); });
  const block = (title, rows) => rows.length ? `<h3>${esc(title)}</h3><div class="gopts">${rows.slice(0, 6).join("")}</div>${rows.length > 6
    ? `<details class="gmore"><summary>${esc(t("show_all_n", {n: rows.length}))}</summary><div class="gopts">${rows.slice(6).join("")}</div></details>` : ""}` : "";
  const love = [...n.love_have.map(x => row(x)), ...n.love_cook.map(x => row(x, true))];
  openDialog(`${dlgHead(portrait(p.neighbor), "gifth", nbName(p.neighbor), t("gift_dlg"))}
    ${love.length + by.size > 1 ? `<button type="button" class="linkbtn gdown">${esc(t("gift_given"))} ↓</button>` : ""}
    <div>${block(t("b.love"), love)}${[...by].map(([k, rows]) => block("👍 " + (k || t("b.like").replace(/^\S+ /, "")), rows)).join("")}
      ${love.length || by.size ? "" : `<p class="empty">${esc(t("gn_empty"))}</p>`}
      ${p.picked || p.lost ? `<p><button type="button" class="linkbtn" data-pick="">${esc(t("gift_auto"))}</button></p>` : ""}</div>
    <div><h3>${esc(t("gift_given"))}</h3><p class="empty">${esc(t("gift_given_note"))}</p>
      <input type="search" id="gfind" placeholder="${esc(t("gift_find"))}" aria-label="${esc(t("gift_find"))}" autocomplete="off" enterkeyhint="search">
      <div class="gopts" id="gfound"></div>
      <p><button type="button" class="linkbtn" data-given="">${esc(t("gift_given0"))}</button></p></div>`);
  const inv = inventory(), ready = madeToday(), bad = new Set(n.dislike_have.map(x => x.name));
  const mineIdx = [...new Set([...Object.keys(ready), ...Object.keys(inv).filter(x => inv[x] > 0 && !x.startsWith("cloth:"))])].map(x => indexFields({en: x}, [label(x), x], [], []));
  const restIdx = allNames.filter(x => !inv[x.name] && !ready[x.name] && x.kind !== "clothing").map(x => indexFields({en: x.name}, [x.loc || x.name, x.name], [], []));
  const find = () => {
    const q = prepQuery($("#gfind").value);
    const hit = a => searchAll(a, q).found.sort((x, y) => y._s - x._s).map(o => o.en);
    const names = q ? [...hit(mineIdx).slice(0, 8), ...hit(restIdx).slice(0, 4)] : [];
    $("#gfound").innerHTML = names.map(x => `<button type="button" class="gopt" data-given="${esc(x)}">${pic({name: x})}<span><b>${esc(label(x))}</b>
      <small>${esc([ready[x] ? `${t("gift_made")} ×${num(ready[x])}` : inv[x] ? "×" + num(inv[x]) : t("gift_not_inv"), bad.has(x) ? t("b.bad") : ""].filter(Boolean).join(" · "))}</small></span></button>`).join("")
      || (q ? `<p class="empty">${esc(t("nothing_found"))}</p>` : "");
  };
  $("#gfind").oninput = find;
  if ($("#dlg .gdown")) $("#dlg .gdown").onclick = () => { $("#gfind").scrollIntoView({block: "center"}); $("#gfind").focus({preventScroll: true}); };
  $("#dlgBody").onclick = e => {
    const b = e.target.closest("[data-pick], [data-given]"); if (!b) return;
    close(); $("#dlgBody").onclick = null;
    if (b.dataset.pick !== undefined) setGiftPick(p.neighbor, b.dataset.pick);
    else { const x = b.dataset.given, m = !!ready[x]; markGift(p.neighbor, x, !m && inv[x] ? [x] : [], false, m); }
  };
}
$("#dlg").addEventListener("close", () => { $("#dlgBody").onclick = null; });
// ответ /gifts для текущего инвентаря (сбрасывается в recalc); нужен и каталогу («ещё можно приготовить для …»)
let giftsData = null;
async function fetchGifts() { giftsData = await api("/gifts", giftReq()); return giftsData; }
async function loadGifts() {
  let res;
  $("#giftNote").innerHTML = Object.keys(inventory()).length ? "" : pasteFirst("paste.gifts");
  try { res = await fetchGifts(); } catch (e) { failBox($("#giftNote"), e, loadGifts); return; }
  giftDay = res.day;
  renderGiftPlan(res.plan, res.neighbors);
}

// ---- меню на весь инвентарь: можно отметить одну строку («✓ ×N») или всё меню
let lastMenu = null;
$("#menuBtn").onclick = () => {
  const p = $("#menuPanel");
  if (!p.classList.contains("hidden")) { closeMenu(); return; }
  p.classList.remove("hidden"); $("#menuBtn").setAttribute("aria-expanded", "true"); loadMenu();
};
const closeMenu = () => { $("#menuPanel").classList.add("hidden"); $("#menuBtn").setAttribute("aria-expanded", "false"); };
$("#menuMax").onchange = loadMenu;
$("#menuGifts").checked = localStorage.getItem("menuGifts") !== "0";
$("#menuGifts").onchange = e => { localStorage.setItem("menuGifts", e.target.checked ? "1" : "0"); loadMenu(); };
// порции с одинаковым составом вместе: [[продукты, сколько порций]]
function menuMix(picks) {
  const m = new Map();
  picks.forEach(p => { const k = p.map(x => x.name).sort().join("|"); m.set(k, [p, ((m.get(k) || [])[1] || 0) + 1]); });
  return [...m.values()].sort((a, b) => b[1] - a[1]);
}
async function loadMenu() {
  const inv = inventory(), panel = $("#menuBody");
  if (!Object.keys(inv).length) { panel.innerHTML = `<div class="empty">${esc(t("menu_paste"))}</div>`; return; }
  let res;
  const my = loadMenu.seq = (loadMenu.seq || 0) + 1;
  panel.querySelectorAll("button.cook, #menuDone").forEach(b => { b.disabled = true; });   // старый план до ответа не списать
  try {
    res = await api("/menu", {
      inventory: inv, level: +state.level || null, missing_neighbors: state.missingNeighbors, kitchen: state.kitchen,
      only_learned: state.onlyLearned, learned: [...state.learned], max_same: +$("#menuMax").value || null,
      keep_gifts: $("#menuGifts").checked, gifted: state.gifted, picked: state.giftPick, made: madeToday()});
  } catch (e) { failBox(panel, e, loadMenu); return; }
  if (my !== loadMenu.seq) return;
  lastMenu = res;
  if (!res.count) { panel.innerHTML = `<div class="empty">${esc(t("menu_none"))}</div>`; return; }
  panel.innerHTML = `<div><b>${esc(t("menu_head", {n: res.count, s: res.strength}))}</b>
      <span class="empty">${esc(t("menu_note"))}</span></div>
    ${res.dishes.map((d, i) => `<div class="menu-row">${d.icon ? `<img src="/dish?name=${encodeURIComponent(d.name)}" alt="">` : "<span></span>"}
      <b class="cnt">×${d.count}</b><div class="mn"><b>${esc(d.loc || d.name)}</b> <span class="empty">${esc(d.kitchen || "")} · ${esc(t("strength", {n: d.strength}))}</span>
      ${(m => { const line = ([ps, n]) => `<div class="chips">${d.count > n ? `<b class="mix">×${n}</b>` : ""}${picksHtml(ps)}</div>`;
        return m.slice(0, 2).map(line).join("") + (m.length > 2 ? `<details class="gmore"><summary>${esc(t("show_all_n", {n: m.length}))}</summary>${m.slice(2).map(line).join("")}</details>` : ""); })(menuMix(d.picks))}</div>
      <button class="sm cook" data-mrow="${i}" title="${esc(t("menu_row_title"))}">${esc(t("done_btn"))} ×${d.count}</button></div>`).join("")}
    <div><button class="primary" id="menuDone">${esc(t("menu_done"))}</button> <button id="menuClose">${esc(t("collapse"))}</button></div>`;
  $("#menuClose").onclick = () => { closeMenu(); $("#menuBtn").focus(); };
  $("#menuDone").onclick = () => {
    const picks = [];
    lastMenu.dishes.forEach(d => d.picks.forEach(p => p.forEach(x => picks.push(x.name))));
    $("#menuDone").disabled = true;
    const id = pushHistory({k: "menu", n: lastMenu.count, d: Object.fromEntries(lastMenu.dishes.map(d => [d.name, d.count]))}, picks);
    closeMenu();
    toast(t("menu_toast", {n: lastMenu.count}), () => undoHistory(id));
    recalc();
  };
}
$("#menuPanel").addEventListener("click", e => {
  const b = e.target.closest("[data-mrow]"); if (!b || !lastMenu) return;
  e.stopPropagation();
  const d = lastMenu.dishes[+b.dataset.mrow];
  b.disabled = true;
  const id = pushHistory({k: "dish", name: d.name, n: d.count}, d.picks.flat().map(x => x.name));
  toast(t("cooked_toast", {x: (d.loc || d.name) + (d.count > 1 ? ` ×${d.count}` : "")}), () => undoHistory(id));
  recalc();
});

// ---- одежда
async function loadClothing() {
  const inv = inventory();
  const cl = Object.fromEntries(Object.entries(inv).filter(([n]) => n.startsWith("cloth:")));
  let res;
  try { res = await api("/clothing", {inventory: cl}); } catch (e) { failBox($("#clList"), e, loadClothing); return; }
  const have = res.unlock_have, need = res.unlock_need;
  $("#clNote").textContent = res.items.length ? t("cl_note", {n: res.items.length}) : "";
  $("#main-clothes").classList.toggle("full", res.items.length > 0);   // вещи уже есть — вводный текст не нужен
  $("#clUnlock").innerHTML = `<details><summary>${esc(t("cl_unlock", {have, need}))}</summary><p class="empty">${esc(t("cl_unlock_note"))}</p>
      <p>${esc(have < need ? t("cl_need", {n: need - have}) : t("cl_done"))}</p></details>
    ${res.items.length ? `<div>${t("cl_total", {n: res.tokens_total, m: res.tokens_spare})} ${esc(t("cl_spare", {m: num(res.tokens_spare)}))}</div>` : ""}`;
  if (!res.items.length) { $("#clList").innerHTML = `<div class="empty">${esc(t("cl_none2"))} <button class="pick sm">${esc(t("pick_files"))}</button></div>`; return; }
  const name = r => `<button type="button" class="nm2" data-item="${esc(r.name)}">${esc(r.loc)}</button>${r.count > 1 ? ` ×${r.count}` : ""}`;
  const can = res.items.filter(r => r.can_trade_in).sort((x, y) => y.tokens - x.tokens), why = new Map();
  res.items.filter(r => !r.can_trade_in).forEach(r => { const k = r.paid ? t("paid_item") : r.trade_reason || t("no"); why.set(k, [...(why.get(k) || []), r]); });
  const nb = r => r.neighbor_versions.map(v => `${t("th.nb")}: ${t("yes")}${v.token_price ? ` (${t("price_buy", {n: v.token_price})})` : ""}, ${t("sizes_s", {x: v.sizes.join("/")})}${v.sizes.length && !v.sizes.includes("L") ? t("not_for_L") : ""}${r.counts_for_unlock ? t("in_counter") : ""}`).join("; ");
  const head = (x, n) => `<div class="thead"><h3>${esc(x)} · ${num(n)}</h3></div>`;
  $("#clList").innerHTML = (can.length ? `<section class="tgroup">${head(t("cl_can"), can.length)}<div class="trows">${can.map(r => `<div class="trow">${r.icon ? `<img src="${iconUrl(r.name)}" alt="">` : "<span></span>"}
      <div class="tx"><div class="tn">${name(r)}</div><div class="why">${esc([r.slot, r.rarity, nb(r), r.trade_uncertain ? t("trade_unsure") : ""].filter(Boolean).join(" · "))}</div></div>
      <div class="tv"><b>${esc(t("tokens_n", {n: r.tokens}))}</b></div></div>`).join("")}</div></section>` : "")
    + (why.size ? `<section class="tgroup">${head(t("cl_cannot"), res.items.length - can.length)}${[...why].map(([k, rs]) => `<div class="clwhy"><p>${esc(k)}</p>
      <div class="chips">${rs.map(r => `<span class="ing">${r.icon ? `<img src="${iconUrl(r.name)}" alt="">` : ""}${name(r)}</span>`).join("")}</div>${
      rs.some(r => r.neighbor_versions.length) ? `<div class="sub">${rs.filter(r => r.neighbor_versions.length).map(r => `${esc(r.loc)}: ${esc(nb(r))}`).join("<br>")}</div>` : ""}</div>`).join("")}</section>` : "");
}

// ---- разбор инвентаря: стопка делится на части (сумма частей = количеству), строка стоит в группе первой части
let lastTriage = null, triSold = -1;
const TRI = ["market", "sell", "compost", "gift", "plant", "cook", "craft", "keep"], TRI_KEEP = ["cook", "craft", "keep"], TRI_FEW = 6;
$("#triKeep").value = Math.max(0, +ls("triKeep", 10) || 0);
$("#triKeep").onchange = e => { const v = Math.max(0, Math.round(+e.target.value) || 0); e.target.value = v; localStorage.setItem("triKeep", v); loadTriage(); };
$("#triFilter").onclick = e => { const b = e.target.closest("button"); if (b) setTriFilter(b.dataset.f); };
function setTriFilter(f) { state.triFilter = f; renderTriage(); }
async function loadTriage() {
  if (!Object.values(inventory()).some(n => n > 0)) {
    lastTriage = null; $("#triSum").textContent = ""; $("#triFilter").innerHTML = ""; $("#triList").innerHTML = pasteFirst(Object.keys(inventory()).length ? "tri_used_up" : "paste.triage"); return;
  }
  try {
    await fetchCrops().catch(() => {});
    lastTriage = await api("/triage", {...giftReq(), only_learned: state.onlyLearned, learned: [...state.learned], keep: +$("#triKeep").value || 0});
  } catch (e) { failBox($("#triList"), e, loadTriage); return; }
  renderTriage();
}
// «Продано»: рынок берёт в день не больше лимита; выручка на рынке — диапазон, точную цену знает только игра
const SELLS = ["market", "sell"], soldN = p => p.k === "market" ? p.today : p.n;
const soldV = ps => { const s = f => ps.reduce((a, p) => a + f(p), 0), lo = s(p => p.k === "market" ? p.lo * soldN(p) : p.v), hi = s(p => p.k === "market" ? p.hi * soldN(p) : p.v);
  return lo === hi ? num(lo) : `${num(lo)}–${num(hi)}`; };
const partOf = (r, k) => r.parts.find(p => p.k === k);
// зачем эта часть: ссылка на блюдо или соседа, если совет про них
// когда сажать, чтобы урожай успел к рынку: тот же срок, что в «Саду»
function plantWhen(seed) {
  const c = CR && CR.crops.find(c => c.seed_en === seed), w = c && [crWeek(), crWeek(1)].find(w => w && crWeekSeeds(w).includes(c.seed));
  return w ? `${t("rec.market")}: ${crSowText(c, w)}` : "";
}
function triWhy(p, name) {
  const nbs = (p.nbs || []).map(n => `<button type="button" class="linkbtn" data-tnb="${esc(n.name)}">${esc(n.loc)}</button>`).join(esc(t("list_sep")));
  if (p.k === "gift") return nbs;
  if (p.k === "cook") return [p.dish && `<button type="button" class="linkbtn" data-tdish="${esc(p.dish)}">${esc(p.dish_loc)}</button>${p.more ? esc(t("tr.cook_more", {n: p.more})) : ""}`,
    nbs && esc(t("tr.for_gift", {x: "\u0000"})).replace("\u0000", nbs)].filter(Boolean).join(esc(t("list_sep")));
  if (p.k === "craft") return esc(t("tr.craft", {n: p.recipes, x: p.diy}));
  if (p.k === "plant") return esc(plantWhen(name) || t("tr.plant"));
  if (p.k === "compost") return "";   // удобрение выбирают в «Компостере»: предмет годится в любую партию
  if (p.k === "market") return `${esc(t("mk.today", {n: p.today, x: `${num(p.lo)}–${num(p.hi)}`}))} <span data-lv="${p.seed}"></span>`;
  if (p.k === "sell") return p.over ? esc(t("mk.rest")) : p.aleo.length ? esc(t("tri_aleo", {x: list(p.aleo)})) : "";
  return nbs ? esc(t("tr.gift_love", {x: "\u0000"})).replace("\u0000", nbs) : "";
}
function triRow(r, k) {
  const parts = [partOf(r, k), ...r.parts.filter(p => p.k !== k)], sell = SELLS.includes(k) && parts[0], nSold = sell && soldN(sell);
  const why = parts.map((p, i) => {
    const w = i && p.k === "craft" ? "" : triWhy(p, r.name);   // у запаса мастерской, если он не главный, хватает числа
    return parts.length > 1 ? `<span class="tp"><b>${esc(t("rec." + p.k))} ${num(p.n)}</b>${w ? ": " + w : ""}</span>` : w && `<span class="tp">${w}</span>`;
  }).filter(Boolean).join(" ");
  return `<div class="trow" role="listitem"><img src="${iconUrl(r.name)}" alt="" onerror="this.style.visibility='hidden'">
    <div class="tx"><div class="tn"><button type="button" class="nm2" data-item="${esc(r.name)}">${esc(r.loc || r.name)}</button> ×${num(r.count)}</div>${why ? `<div class="why">${why}</div>` : ""}</div>
    <div class="tv">${sell ? `<b>${soldV([sell])} 🪙</b>` : ""}${r.price && k !== "market" && (!sell || sell.n > 1) ? `<small>${esc(t("tri_each", {n: `${num(r.price)} 🪙`}))}</small>` : ""}</div>
    ${nSold ? `${nSold > 1 ? `<input type="number" class="qty" data-soldn min="1" max="${nSold}" value="${nSold}" aria-label="${esc(t("count_aria", {x: r.loc || r.name}))}">` : ""}<button type="button" class="sm" data-sold="${esc(r.name)}" data-part="${k}" title="${esc(t("sold_title"))}">${esc(t("sold_btn", {n: nSold}))}</button>` : ""}</div>`;
}
function renderTriage() {
  if (!lastTriage) return;
  const items = lastTriage.items, f = state.triFilter, cnt = Object.fromEntries(TRI.map(k => [k, items.filter(r => partOf(r, k)).length]));
  const total = items.reduce((a, r) => a + (partOf(r, "sell")?.v || 0), 0);
  const cl = Object.entries(inventory()).filter(([n, c]) => n.startsWith("cloth:") && c > 0).length;
  $("#triSum").textContent = t("tri_total", {n: items.length, v: total}) + (cl ? ` · ${t("tab.clothes")}: ${cl}` : "");
  $("#triFilter").innerHTML = ["", ...TRI].map(k => `<button data-f="${k}"${k && !cnt[k] ? ` class="zero"` : ""}>${esc(k ? t("rec." + k) : t("all"))} <small>${num(k ? cnt[k] : items.length)}</small></button>`).join("");
  setOn($("#triFilter"), b => b.dataset.f === f);
  const html = (f ? [f] : TRI).map(k => {
    const rows = items.filter(r => f ? partOf(r, k) : r.parts[0].k === k).sort((a, b) => b.price * partOf(b, k).n - a.price * partOf(a, k).n);
    if (!rows.length) return "";
    const act = {sell: `<button type="button" class="sm" data-soldall>${esc(t("sold_all"))}</button>`,
      compost: `<button type="button" class="linkbtn" data-goto="compost">${esc(t("to_compost"))}</button>`,
      plant: `<button type="button" class="linkbtn" data-tcrops>${esc(t("to_garden"))}</button>`,
      gift: `<button type="button" class="linkbtn" data-goto="gifts">${esc(t("to_gifts"))}</button>`}[k] || "";
    const few = !f && TRI_KEEP.includes(k) && rows.length > TRI_FEW + 2;   // то, что просто остаётся, не растягивает страницу
    const other = cnt[k] - rows.length;   // остальные стопки с такой частью стоят в группах выше
    return `<section class="tgroup" data-k="${k}" aria-label="${esc(t("rec." + k))}"><div class="thead"><h3>${esc(cap(t("rec." + k)))} · ${num(f ? rows.length : cnt[k])}</h3>${
      k === "sell" ? `<span class="tsum">≈ ${num(total)} 🪙</span>` : ""}${
      other && !f ? `<button type="button" class="linkbtn" data-trif="${k}">${esc(t("tri_others", {n: other}))}</button>` : ""}${act}</div>${k === "compost" ? `<p class="empty tnote">${esc(t("tri_compost"))}</p>` : ""}${k === "craft" ? `<p class="empty tnote">${esc(t("tri_craft"))}</p>` : ""}${k === "market" ? `<p class="empty tnote">${esc(t("cr.market_note", {k: lastTriage.market.limit, a: hourText(12), b: hourText(20)}))}</p>${LV_FOOT}` : ""}
      <div class="trows" role="list">${(few ? rows.slice(0, TRI_FEW) : rows).map(r => triRow(r, k)).join("")}</div>${
        few ? `<button type="button" class="sm tmore" data-trif="${k}">${esc(t("show_all_n", {n: cnt[k]}))}</button>` : ""}</section>`;
  }).join("");
  $("#triList").innerHTML = html || `<div class="empty tzero">${esc(t("tri_zero", {x: t("rec." + f)}))} <button type="button" class="sm" data-trif="">${esc(t("show_all"))}</button></div>`;
  if (items.some(r => partOf(r, "market"))) liveFill($("#triList"), 1);
  if (triSold >= 0) {   // фокус — на следующую «Продано», а если продавать больше нечего, на фильтр
    const bs = document.querySelectorAll("#triList [data-sold]");
    focusIfLost(bs[Math.min(triSold, bs.length - 1)] || $("#triList .tzero button") || $("#triFilter button.on")); triSold = -1;
  }
}
const cutPart = (p, n) => p.k === "market" ? {...p, today: n} : {...p, n, v: Math.round(p.v / p.n * n)};
function markSold(rows, k, only = 0) {   // only — число для одной строки или {предмет: число}   // only — продана часть (для одной строки)
  const parts = rows.map(r => [r.name, (n => n ? cutPart(partOf(r, k), n) : partOf(r, k))(typeof only === "object" ? only[r.name] : only)]).filter(([, p]) => soldN(p)), gm = {};
  if (!parts.length) return;
  if (k === "market") parts.forEach(([, p]) => { gm[p.seed] = (gm[p.seed] || 0) + p.today; });
  const n = parts.reduce((a, [, p]) => a + soldN(p), 0), v = soldV(parts.map(([, p]) => p));
  const id = pushHistory({k: "sell", n, v, x: rows.length === 1 ? rows[0].name : "", ...(rows.length > 1 ? {xs: parts.map(([x, p]) => [x, soldN(p)])} : {}), ...(k === "market" ? {gm} : {})}, parts.flatMap(([x, p]) => Array(soldN(p)).fill(x)));
  toast(t("sold_toast", {x: soldNames(parts.map(([x, p]) => [x, soldN(p)])), v}), () => undoHistory(id));
  recalc();
}
const soldInput = row => { const i = row.querySelector("[data-soldn]"), n = i ? +i.value : null; return !i ? 0 : i.value.trim() && Number.isInteger(n) && n >= 1 && n <= +i.max ? n : NaN; };
$("#triList").oninput = e => {
  if (e.target.dataset.soldn === undefined) return;
  const row = e.target.closest(".trow"), b = row.querySelector("[data-sold]"), n = soldInput(row), p = partOf(lastTriage.items.find(r => r.name === b.dataset.sold), b.dataset.part);
  e.target.setAttribute("aria-invalid", Number.isNaN(n)); b.disabled = Number.isNaN(n);
  const all = $("#triList [data-soldall]"), rows = [...document.querySelectorAll('#triList [data-part="sell"]')].map(x => x.closest(".trow")), ns = rows.map(soldInput);
  if (all) {   // сумма группы и «всё продано» — по введённым числам
    all.disabled = ns.some(Number.isNaN);
    if (!all.disabled) all.closest(".thead").querySelector(".tsum").textContent = `≈ ${soldV(rows.map((x, i) => { const p = partOf(lastTriage.items.find(r => r.name === x.querySelector("[data-sold]").dataset.sold), "sell"); return ns[i] ? cutPart(p, ns[i]) : p; }))} 🪙`;
  }
  if (Number.isNaN(n)) return;
  b.textContent = t("sold_btn", {n}); row.querySelector(".tv b").textContent = soldV([cutPart(p, n)]) + " 🪙";
};
$("#triList").onclick = e => {
  const b = e.target.closest("button"); if (!b || !lastTriage) return;
  const d = b.dataset;
  if (d.sold !== undefined || d.soldall !== undefined) {
    const only = d.sold !== undefined ? soldInput(b.closest(".trow")) : Object.fromEntries([...document.querySelectorAll('#triList [data-part="sell"]')].map(x => [x.dataset.sold, soldInput(x.closest(".trow"))]));
    if (typeof only === "object" ? Object.values(only).some(Number.isNaN) : Number.isNaN(only)) return;
    triSold = d.sold === undefined ? 0 : [...document.querySelectorAll("#triList [data-sold]")].indexOf(b);
    document.querySelectorAll("#triList [data-sold], #triList [data-soldall]").forEach(x => { x.disabled = true; });  // до пересчёта второй раз не продать
    const k = d.part || "sell"; markSold(lastTriage.items.filter(r => partOf(r, k) && (d.sold === undefined || r.name === d.sold)), k, only);
  } else if (d.tnb) goNeighbor(d.tnb);
  else if (d.tdish) { const x = lastResult && lastResult.all.find(r => r.name === d.tdish); if (x) openDish(x); }
  else if (d.trif !== undefined) { setTriFilter(d.trif); $("#triFilter button.on").focus({preventScroll: true}); $("#triFilter").scrollIntoView({block: "center"}); }
  else if (d.tcrops !== undefined) { crState.view = "now"; localStorage.setItem("crView", "now"); switchTab("crops"); }
};
