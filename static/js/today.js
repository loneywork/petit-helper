// petit-helper: «Сегодня» — короткий ответ «что сделать сейчас» из остальных разделов. Свои данные: дела игрока и даты событий (/events).
"use strict";
const TD_SOON = 14 * 24 * HOUR, TD_FEW = 6;
let tdEvents = null, tdSeq = 0;
const tdNext = () => srvTime(`${gameDay(Date.now() + 24 * HOUR)} ${String(DAY_RESET).padStart(2, "0")}:00:00`);   // начало следующих игровых суток
const clockText = ms => new Intl.DateTimeFormat(LOCALE, {hour: "2-digit", minute: "2-digit"}).format(ms);
const tdIcon = x => `<img src="/gicon/${encodeURIComponent(x.icon)}?v=${encodeURIComponent(CAT.meta.version)}" alt="">`;

function renderTdHead() {
  if (state.tab !== "today") return;
  $("#tdDate").textContent = t("td.gameday", {d: dateText(gameDay(Date.now()))}) + (state.server ? ` · ${t("srv." + state.server)}` : "");
  const left = Math.max(1, Math.round((tdNext() - Date.now()) / 60000)), s = CAT && seasonNow();
  // последняя партия компоста, о которой знает журнал: ждёт или готова (сутки после срока)
  const c = state.history.findLast(e => e.h && e.h.k === "compost" && e.h.ready), late = c && Date.now() - c.h.ready;
  $("#tdLine").innerHTML = [`<span>${esc(t("td.left", {x: (state.server ? "" : "≈ ") + hm(left), t: clockText(tdNext())}))}</span>`,
    s && `<span>${esc(t("td.season", {s: s.name, d: dayText(s.until)}))}</span>`,
    c && late < 24 * HOUR && `<button type="button" class="linkbtn" data-goto="compost">${esc(late >= 0 ? t("td.compost_ok") : t("td.compost_at", {t: clockText(c.h.ready)}))}</button>`,
    !state.server && `<button type="button" class="linkbtn" data-goto="settings">${esc(`${t("srv_none")}: ${t("td.server").toLocaleLowerCase(LOCALE)}`)}</button>`].filter(Boolean).join("");
}
setInterval(renderTdHead, 60000);

// блок: заголовок, ссылка в раздел и содержимое; пустой не показываем
function tdBlock(id, title, body, link = "") {
  const box = $("#" + id);
  box.classList.toggle("hidden", !body);
  box.innerHTML = body ? `<div class="tdh"><h3>${title}</h3>${link}</div>${body}` : "";
}
const allN = n => `${cap(t("all"))} ${num(n)}`;
const tdLink = (tab, text) => `<button type="button" class="linkbtn" data-tdgo="${tab}">${esc(text)}</button>`;

function tdGifts(res) {
  giftDay = res.day; lastGiftPlan = res.plan;
  const left = res.plan.filter(e => state.gifted[e.neighbor] !== giftDay), can = left.filter(e => e.choice), done = res.plan.length - left.length;
  const rows = can.slice(0, 4).map(e => `<div class="tdrow${e.choice.cook ? " long" : ""}" data-fk="${esc(e.neighbor)}">${portrait(e.neighbor)}<div class="tx"><b>${esc(e.loc || e.neighbor)}</b>${
      e.birthday_today ? ` <span class="tdtag">${esc(t("td.bday", {x: t("bday_today")}))}</span>` : ""}
    <div class="sub">${esc(e.choice.loc || label(e.choice.name))}${e.choice.made ? ` · ${esc(t("gift_made"))}` : ""}${e.choice.cook ? ` ${esc(t("cook_first"))} ${esc(t("gift_from", {x: picksText(e.choice.picks)}))}` : ""}</div></div>
    <button type="button" class="sm" data-tdgift="${esc(e.neighbor)}" aria-label="${esc(`${t(e.choice.cook ? "gift_cook_btn" : "gift_btn")}: ${e.loc || e.neighbor}, ${e.choice.loc || label(e.choice.name)}`)}" title="${esc(t(e.choice.cook ? "gift_cook_btn" : "gift_btn"))}">${esc(t(e.choice.cook ? "gift_cook_btn" : "gift_short"))}</button></div>`).join("")
    + (can.length > 4 ? `<p class="empty"><button type="button" class="linkbtn" data-tdgo="gifts">${esc(t("td.more_gifts", {x: list(can.slice(4).map(e => e.loc || e.neighbor))}))}</button></p>` : "")
    + (can.length && left.length > can.length ? `<p class="empty"><button type="button" class="linkbtn" data-tdgo="gifts">${esc(t("td.rest_none", {x: list(left.filter(e => !e.choice).map(e => e.loc || e.neighbor))}))}</button></p>` : "");
  const has = Object.values(lastInv).some(n => n > 0);
  const body = !res.plan.length ? `<p>${esc(t("td.no_nbrs"))}</p><button type="button" class="sm" data-goto="settings">${esc(t("nb_title"))}</button>` : !left.length ? `<p class="status ok">${esc(t("td.gifts_done"))}</p>` : rows
    || (has ? left.slice(0, 2).map(e => `<div class="tdrow">${portrait(e.neighbor)}<div class="tx"><b>${esc(e.loc || e.neighbor)}</b><div class="sub">${esc(t("nothing_fits"))}</div>${giftTips(e)}</div></div>`).join("") : "");
  tdBlock("tdGifts", `${esc(t("tab.gifts"))} <small>${esc(t("gp_note", {a: done, b: res.plan.length}))}</small>`, body, res.plan.length ? tdLink("gifts", allN(res.plan.length)) : "");
}
function tdCook() {
  const can = lastResult ? sortDishes(lastResult.all.filter(d => canCook(d) && mine(d))) : [];
  tdBlock("tdCook", `${esc(t("can_title"))} <small>${esc(t("can_note2", {n: can.length}))}</small>`, can.slice(0, 3).map(d => `<div class="tdrow">${dishImg(d)}
    <div class="tx"><button type="button" class="nm2" data-tddish="${d._i}">${esc(dname(d))}</button>
    <div class="sub">${esc([d.strength ? t("strength", {n: d.strength}) : "", priceText(d)].filter(Boolean).join(" · "))}</div></div><span class="tdn">×${d.times}</span></div>`).join(""),
    tdLink("cook", allN(can.length)));
}
function tdTriage(res) {
  const sum = k => res.items.reduce((a, r) => { const p = partOf(r, k); return p ? {n: a.n + 1, v: a.v + (p.v || 0)} : a; }, {n: 0, v: 0});
  const sell = sum("sell"), mk = res.items.map(r => [r, partOf(r, "market")]).filter(([, p]) => p), comp = sum("compost"), plant = sum("plant");
  // два самых дорогих по имени, остальные числом
  const names = k => { const a = res.items.filter(r => partOf(r, k)).sort((x, y) => (partOf(y, k).v || partOf(y, k).n) - (partOf(x, k).v || partOf(x, k).n));
    return a.slice(0, 2).map(r => `<button type="button" class="nm2" data-item="${esc(r.name)}">${esc(r.loc || r.name)}</button> ×${num(partOf(r, k).n)}`).join(esc(t("list_sep"))) + (a.length > 2 ? ` +${a.length - 2}` : ""); };
  const li = [mk.length && `${esc(t("rec.market"))}: ${mk.map(([r, p]) => `${esc(r.loc || r.name)} ×${num(p.today)}`).join(esc(t("list_sep")))}`,
    sell.n && `${esc(cap(t("rec.sell")))} ≈ ${num(sell.v)} 🪙: ${names("sell")}`, comp.n && `<span id="tdComp">${esc(cap(t("rec.compost")))}: ${names("compost")}</span>`, plant.n && `${esc(cap(t("rec.plant")))}: ${names("plant")}${plant.n === 1 ? ` <span class="sub">${esc(plantWhen(res.items.find(r => partOf(r, "plant")).name))}</span>` : ""}`].filter(Boolean);
  // готовая партия вместо остатков: столько, сколько покажет «Компостер»
  if (comp.n) api("/compost", compostReq()).then(c => { const b = $("#tdComp"); if (b && c.count) b.innerHTML = `<button type="button" class="nm2" data-tdgo="compost">${esc(cap(t("rec.compost")))}, ${esc(t("fert." + state.compostTarget))}: ${t("cp_put", {n: c.count, bags: esc(t("bags_n", {n: c.bags})), time: esc(hm(c.minutes))})}</button>`; }, () => {});
  tdBlock("tdSell", esc(t("tri_title")), li.length ? `<ul class="tdlist">${li.map(x => `<li>${x}</li>`).join("")}</ul>` : "", tdLink("triage", t("td.open")));
}
async function tdCatch() {
  if (!AS) await asRestore();   // отметки «уже есть» общие с Астровояжем
  const r = await catchNow(), top = o => o ? o[1] : 0;
  // своя планета, чего ещё нет; два редких, которые скоро пропадут, остальные — кого реально поймать за вечер
  const own = r.items.filter(({x}) => x.wr !== "islet" && !lastInv[x.en] && !asMarks.found.has(x.id)), rare = own.filter(o => o.until).slice(0, 2);
  // остальные по шансу, но из разных мест: четыре рыбы одной реки не помогают выбрать
  const pool = own.filter(o => !rare.includes(o)).sort((a, b) => (b.x._love.length > 0) - (a.x._love.length > 0) || top(b.odds) - top(a.odds)).filter(o => top(o.odds) >= 2), seen = {};
  const order = pool.map((o, i) => { seen[o.x.wa] = (seen[o.x.wa] || 0) + 1; return [seen[o.x.wa] * 1000 + i, o]; }).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
  const list6 = [...order.slice(0, 3), ...rare.slice(0, 1), ...order.slice(3, TD_FEW - rare.length + 1), ...rare.slice(1)].slice(0, TD_FEW);   // сезонная находка есть и среди четырёх на телефоне
  const soon = o => o.until && o.until - Date.now() < TD_SOON, pct = o => o.odds ? `${o.odds[1] < 1 ? "<1" : NUMF.format(Math.round(o.odds[1]))} %` : "";
  // зачем ловить: любимый подарок соседа, рецепты или цена
  const why = x => { const nb = nbList.filter(n => !state.missingNeighbors.includes(n.name)).map(n => n.loc || n.name).find(n => x._love.includes(n));
    return nb ? t("td.loves", {x: nb}) : x.cook ? t("td.for_dishes", {n: x.cook}) : x.sell ? `${t("price_sell_s", {n: x.sell})} 🪙` : ""; };
  tdBlock("tdCatch", `${esc(t("now.btn"))} <small>${esc(t(r.time === "day" ? "td.day" : "td.night"))}</small>`, list6.length ? `<div class="tdcells">${list6.map(o => `<button type="button" class="tdcell q${o.x.rank || 0}" data-tditem="${o.x._i}">
      ${tdIcon(o.x)}<span class="tx"><b>${esc(o.x.name || o.x.en)}</b><span class="sub">${esc([o.x.where.area, o.x.wr && o.x.where.region, o.x.ww && o.x.where.weather, pct(o)].filter(Boolean).join(" · "))}</span><span class="sub">${esc(why(o.x))}</span>${
      soon(o) || rare.includes(o) ? `<span class="when lim">${esc(t("now.until", {d: dayText(o.until)}))}</span>` : ""}</span></button>`).join("")}</div><p class="empty tnote">${esc(t("td.odds"))}</p>` : "",
    `<button type="button" class="linkbtn" data-tdnow>${esc(allN(r.items.length))}</button>`);
}
async function tdMarket() {
  await fetchCrops();
  const w = crWeek();
  tdBlock("tdMarket", w ? `${esc(t("rec.market"))} <small>${esc(t("td.until", {d: dayText(srvTime(w.to))}))}</small>` : "", w ? crWeekSeeds(w).map(s => CR.bySeed.get(s)).map(c => {
    const gm = c.tier.normal.gm;
    return `<div class="tdrow"><img src="${crIcon(c.icon)}" alt=""><div class="tx"><b>${esc(c.name)}</b><div class="sub">${esc(crSowText(c, w))}</div><div class="sub lv" data-lv="${c.seed}"></div></div><span class="tdn">${gm ? `${num(gm[0])}–${num(gm[1])} 🪙 <small>${esc(t("td.each"))}</small>` : ""}</span></div>`;
  }).join("") + LV_FOOT : "", tdLink("crops", t("td.open")));
  liveFill($("#tdMarket"), 2);
}
async function tdSoon(neighbors) {
  if (!tdEvents) tdEvents = (await request(`/events?lang=${LANG}`)).events;
  const now = Date.now(), out = [];
  for (const e of tdEvents) {
    const a = srvTime(e.from), b = srvTime(e.to);
    if (b > now && a - now < TD_SOON) out.push({ms: a, now: a <= now, html: `<b>${esc(t("td.event"))}</b><br>` + e.text.map(esc).join("<br>")});
  }
  const today = gameDay(now), y = +today.slice(0, 4);
  const bd = neighbors.filter(n => n.birthday).map(n => { const d = [y, y + 1].map(v => `${v}-${n.birthday}`).find(d => d >= today); return {n, d, ms: srvTime(`${d} 06:00:00`)}; }).sort((a, b) => a.ms - b.ms);
  bd.filter((x, i) => !i || x.ms - now < TD_SOON).forEach(({n, d, ms}) => out.push({ms, now: d === today, day: d, nb: n.name, html: esc(t("td.bday", {x: n.loc || n.name}))}));
  const w = CR && crWeek(1), s = CAT && seasonNow();
  if (w) out.push({ms: srvTime(w.from), html: esc(t("td.market_new", {x: list(crWeekSeeds(w).map(k => CR.bySeed.get(k).name))}))});
  if (s && s.until - now < TD_SOON) out.push({ms: s.until, html: esc(t("td.season_end", {s: s.name}))});
  tdBlock("tdSoon", esc(t("td.soon")), out.sort((a, b) => a.ms - b.ms).map(o => `<div class="tdrow date"><span class="tddate">${esc(o.now ? t("bday_today") : o.day ? dateText(o.day) : dayText(o.ms))}</span><div class="tx">${
    o.nb ? `<button type="button" class="linkbtn" data-tnb="${esc(o.nb)}">${o.html}</button>` : o.html}</div></div>`).join(""));
}

// ---- свои дела: список постоянный, галочки снимаются с новым игровым днём
const todoRead = () => { const d = ls("todo", null), items = d && Array.isArray(d.items) ? d.items : [], day = gameDay(Date.now()); return {day, items: items.map(i => ({x: String(i.x), done: !!i.done && d.day === day}))}; };
const todoSave = d => { localStorage.setItem("todo", JSON.stringify(d)); renderTodo(); };
function renderTodo() {
  const d = todoRead();
  $("#tdTodoList").innerHTML = d.items.map((i, k) => `<li data-fk="todo${k}"><label><input type="checkbox" data-todo="${k}"${i.done ? " checked" : ""}> <span>${esc(i.x)}</span></label>
    <button type="button" class="x" data-todorm="${k}" aria-label="${esc(t("td.todo_rm", {x: i.x}))}">×</button></li>`).join("");
}
$("#tdTodoForm").onsubmit = e => {
  e.preventDefault();
  const x = $("#tdTodoNew").value.trim(); if (!x) return;
  const d = todoRead(); d.items.push({x: x.slice(0, 120), done: false}); $("#tdTodoNew").value = ""; todoSave(d);
};
$("#tdTodoList").onchange = e => { const k = e.target.dataset.todo; if (k !== undefined) { const d = todoRead(); d.items[k].done = e.target.checked; todoSave(d); } };
$("#tdTodoList").onclick = e => {
  const b = e.target.closest("[data-todorm]"); if (!b) return;
  const d = todoRead(), k = +b.dataset.todorm, [gone] = d.items.splice(k, 1); todoSave(d);
  toast(t("td.todo_gone", {x: gone.x}), [{label: t("undo"), fn: () => { const n = todoRead(); n.items.splice(k, 0, gone); todoSave(n); }}]);
};
window.addEventListener("storage", e => { if (e.key === "todo") renderTodo(); });

async function loadToday() {
  const my = ++tdSeq, has = Object.values(inventory()).some(n => n > 0), live = f => (...a) => my === tdSeq && state.tab === "today" ? f(...a) : null;
  renderTdHead(); renderTodo();
  if (!loaded || (!lastResult && !readFailed)) {
    tdBlock("tdPaste", "", ""); $("#tdErr").classList.toggle("hidden", !cookFail);
    if (cookFail) failBox($("#tdErr"), cookFail, recalc);
    return;
  }   // снимки ещё читаются: не пугать пустым рюкзаком
  tdBlock("tdPaste", esc(t(Object.keys(lastInv).length ? "tri_used_up" : "td.paste_title")), has ? "" : `<p>${COARSE ? esc(t("start_touch")) : t("td.paste")}</p><button type="button" class="pick primary">${esc(t("pick_files"))}</button>`);
  if (!has) ["tdCook", "tdSell"].forEach(id => tdBlock(id, "", ""));
  else tdCook();
  const errs = [], safe = p => p.catch(e => { errs.push(e); });
  let gifts = null;
  await Promise.all([
    safe(fetchGifts().then(live(r => { gifts = r; tdGifts(r); }))),
    has && safe(api("/triage", {...giftReq(), only_learned: state.onlyLearned, learned: [...state.learned], keep: +$("#triKeep").value || 0}).then(live(tdTriage))),
    safe(fetchCatalog().then(live(() => { renderTdHead(); return tdCatch(); }))),
    safe(tdMarket()),
  ]);
  if (my !== tdSeq || state.tab !== "today") return;
  await safe(tdSoon(gifts ? gifts.neighbors : []));
  // телефон: переходы к блокам, которые не поместились на первый экран
  $("#tdJump").innerHTML = ["tdCook", "tdSell", "tdMarket", "tdCatch", "tdSoon", "tdTodo"].filter(id => !$("#" + id).classList.contains("hidden"))
    .sort((a, b) => $("#" + a).getBoundingClientRect().top - $("#" + b).getBoundingClientRect().top)
    .map(id => `<button type="button" data-tdjump="${id}">${esc($(`#${id} h3`).firstChild.textContent.trim())}</button>`).join("");
  const err = $("#tdErr"); err.classList.toggle("hidden", !errs.length);
  if (errs.length) failBox(err, errs[0], loadToday);
}
$("#main-today").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  const d = b.dataset;
  if (d.tdjump) { const h = $(`#${d.tdjump} h3`); $("#" + d.tdjump).scrollIntoView({block: "start"}); h.tabIndex = -1; h.focus({preventScroll: true}); }
  else if (d.tdgo) {   // раздел должен показать то же, что обещала сводка: прежние фильтры убираем
    if (d.tdgo === "cook") { state.cookFor = ""; localStorage.setItem("cookFor", ""); $("#canFor").value = ""; setKitchen(""); }
    if (d.tdgo === "triage") state.triFilter = "";
    if (d.tdgo === "crops") crSetView("now");
    switchTab(d.tdgo);
  } else if (d.tdgift) { const p = lastGiftPlan.find(x => x.neighbor === d.tdgift); if (p && p.choice) { b.disabled = true; markGift(p.neighbor, p.choice.name, p.choice.picks, p.choice.cook, p.choice.made); } }
  else if (d.tddish !== undefined) openDish(lastResult.all[+d.tddish]);
  else if (d.tditem !== undefined) openCatItem(CAT.items[+d.tditem]);
  else if (d.tdnow !== undefined) { clearCat("*"); switchTab("catalog"); $("#catNow").click(); }
  else if (d.tnb) goNeighbor(d.tnb);
});
