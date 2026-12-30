// Окно снимка: распознанные ячейки, исправление любой из них; запомненные названия (образцы на сервере).

// ---- образцы: запросы строго по очереди, чтобы быстрое «изменить» не обогнало ответ сервера
let teachQ = Promise.resolve();
const teachRun = f => (teachQ = teachQ.then(f).catch(e => { if (!e.net) toast(errText(e)); }));
const post = (path, body) => request(path, {method: "POST", body: JSON.stringify(body)});
// образец бывает общим для одинаковых ячеек: пока он нужен остальным, не заменяем и не удаляем его
const shared = cells => state.shots.some(s => s.cells.some(c => c.tid === cells[0].tid && !cells.includes(c)));
// запомнить ответ на ячейку (cells — её копии); прежний ответ на неё сервер заменяет и возвращает в gone
async function teachCells(cells, name) {
  const c = cells[0];
  if (!c.patch || !!c.clothing !== name.startsWith("cloth:")) return;
  const r = await post("/teach", {name, patch: c.patch, replace: c.tid && !shared(cells) ? c.tid : undefined, was: c.name === name ? undefined : c.name});
  cells.forEach(x => { x.tid = r.id; x.gone = r.gone; });
  save();
}
// забыть этот ответ, вернуть образцы, которые он заменил, и снова спросить про ячейки, узнанные по нему
async function forgetCells(cells) {
  const {tid, gone} = cells[0];
  if (!tid) return;
  const keep = shared(cells);
  cells.forEach(c => { delete c.tid; delete c.gone; });
  if (keep) { save(); return; }
  await post("/unteach", {id: tid});
  for (const g of gone || []) {
    if (!g.patch) continue;
    const r = await post("/teach", {name: g.name, patch: g.patch});
    cells.forEach(c => { if (c.chosen === g.name) c.tid = r.id; });
  }
  let n = 0;
  state.shots.forEach(s => s.cells.forEach(c => { if (c.by === tid) { c.chosen = undefined; delete c.by; n++; } }));
  if (n) { renderUnsure(); recalc(); } else save();
}

// ---- окно снимка
let shotView = null;  // {id — снимок, i — открытая ячейка, msg, undo}
const picUrl = p => `data:image/${p.startsWith("iVBOR") ? "png" : "webp"};base64,${p}`;
const cellLabel = c => c.chosen ? label(c.chosen) : c.chosen === null ? t("skipped") : candName(c.candidates[0]) + "?";
function openShot(id) {
  const s = state.shots.find(x => x.id === id);
  if (!s || !s.cells.length) return;
  shotView = {id, i: -1};
  openDialog(`${dlgHead(`<img class="shotpic" src="${s.url}" alt="">`, "", tabName(s) || t("stab.unknown"), "")}
    <p class="empty cellshint" id="cellsInfo"></p><div class="cellgrid" id="cellGrid"></div><div class="cellmsg hidden" id="cellMsg" role="status"></div>`);
  renderCells();
}
function cellEditor(c) {
  const names = c.candidates.map(o => o.name), opts = c.chosen && !names.includes(c.chosen) ? [{name: c.chosen, icon: true}, ...c.candidates] : c.candidates;
  return `<div class="celled uc" id="cellEd"><div class="opts">
    ${opts.map(o => `<button data-pick="${esc(o.name)}" aria-pressed="${o.name === c.chosen}">${o.icon ? `<img src="${iconUrl(o.name)}" alt="">` : ""}${esc(candName(o))}</button>`).join("")}
    <div class="other"><input type="text" data-fld="name" list="allnames" placeholder="${esc(t("other_ph"))}" aria-label="${esc(t("item_aria"))}"><button data-other="1">${esc(t("ok"))}</button></div>
    <div class="cellcnt">${c.clothing ? "" : `<button data-d="-1" aria-label="−1">−</button><input type="number" data-fld="count" inputmode="numeric" min="1" max="99999" value="${c.count}" aria-label="${esc(t("count_aria", {x: cellLabel(c)}))}"><button data-d="1" aria-label="+1">+</button>`}
      <button class="skip" data-pick="" aria-pressed="${c.chosen === null}">${esc(t("skip"))}</button></div>
  </div></div>`;
}
function renderCells(focus) {
  const s = shotView && state.shots.find(x => x.id === shotView.id);
  if (!s || !$("#cellGrid")) return;
  const warn = shotWarn(s);
  $("#cellsInfo").innerHTML = `${esc(t("cells_hint"))}${warn ? ` <span class="warn">${esc(warn)}</span>` : ""}`;
  $("#cellGrid").innerHTML = s.cells.map((c, i) => `<button class="cellbtn${c.chosen === undefined ? " ask" : c.chosen === null ? " off" : ""}" data-ci="${i}" aria-expanded="${i === shotView.i}" title="${esc(cellLabel(c))}">
      <span class="pic"><img src="${c.patch ? picUrl(c.patch) : iconUrl(c.chosen || c.name)}" alt="">${c.clothing ? "" : `<b>×${c.count}</b>`}</span><span class="nm">${esc(cellLabel(c))}</span></button>${i === shotView.i ? cellEditor(c) : ""}`).join("");
  $("#cellMsg").classList.toggle("hidden", !shotView.msg);
  $("#cellMsg").innerHTML = shotView.msg ? `<span>${esc(shotView.msg)}</span> <button data-undo="1">${esc(t("undo"))}</button>` : "";
  if (focus) $(focus)?.focus({preventScroll: true});
  $("#cellEd")?.scrollIntoView({block: "nearest"});
}
// исправить одну ячейку: ch — {chosen} и/или {count}; остальные ячейки снимка не меняются
function setCell(c, ch, msg) {
  const prev = {chosen: c.chosen, count: c.count, own: c.own}, over = {}, taught = !!c.tid;
  const apply = v => { Object.assign(c, v); renderUnsure(); recalc(); };
  // количество, поправленное раньше в списке инвентаря, перекрыло бы это исправление
  [c.chosen, ch.chosen].forEach(n => { if (n && n in state.overrides) { over[n] = state.overrides[n]; delete state.overrides[n]; } });
  apply("chosen" in ch ? {...ch, own: true} : ch);
  if ("chosen" in ch) teachRun(() => ch.chosen && !(c.sure && ch.chosen === c.name) ? teachCells([c], ch.chosen) : forgetCells([c]));
  shotView.msg = msg;
  shotView.undo = () => {
    Object.assign(state.overrides, over); apply(prev);
    if ("chosen" in ch) teachRun(async () => { await forgetCells([c]); if (taught && !c.tid && prev.chosen) await teachCells([c], prev.chosen); });
  };
}
function pickCell(c, name) {
  const i = shotView.i;
  if (name !== c.chosen) { const old = cellLabel(c); setCell(c, {chosen: name}, `${old} → ${name ? label(name) : t("skipped")}`); }
  shotView.i = -1;
  renderCells(`[data-ci="${i}"]`);
}
function countCell(c, n, focus) {
  n = Math.min(99999, Math.max(1, Math.round(+n) || c.count));
  if (n !== c.count) setCell(c, {count: n}, `${cellLabel(c)}: ×${c.count} → ×${n}`);
  renderCells(focus);
}
$("#dlgBody").addEventListener("click", e => {
  const b = e.target.closest("#cellGrid button, #cellMsg button"), s = b && shotView && state.shots.find(x => x.id === shotView.id);
  if (!s) return;
  if (b.dataset.undo) { const u = shotView.undo; shotView.msg = shotView.undo = null; u(); renderCells("#dlgTitle"); return; }
  if (b.dataset.ci) { const i = +b.dataset.ci; shotView.i = i === shotView.i ? -1 : i; renderCells(`[data-ci="${i}"]`); return; }
  const c = s.cells[shotView.i];
  if (b.dataset.d) countCell(c, c.count + +b.dataset.d, `#cellEd [data-d="${b.dataset.d}"]`);
  else if (b.dataset.sug) pickCell(c, b.dataset.sug);
  else if (b.dataset.other) typedCell(c);
  else if (b.dataset.pick !== undefined) pickCell(c, b.dataset.pick || null);
});
function typedCell(c) {
  const inp = $("#cellEd .other input");
  if (!inp.value.trim()) return;
  const n = resolveName(inp.value);
  if (n) pickCell(c, n); else showSuggest(inp.parentElement, inp.value);
}
const openCell = () => shotView && state.shots.find(x => x.id === shotView.id)?.cells[shotView.i];
$("#dlgBody").addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.matches("#cellEd input")) {
    e.preventDefault();
    if (e.target.type === "number") countCell(openCell(), e.target.value, "#cellEd .cellcnt input"); else typedCell(openCell());
  }
});
$("#dlgBody").addEventListener("change", e => { if (e.target.matches("#cellEd .cellcnt input")) { const c = openCell(), v = e.target.value; setTimeout(() => countCell(c, v), 0); } });   // после Tab фокус уже на следующей кнопке, перерисовка его вернёт
$("#dlg").addEventListener("close", () => { shotView = null; });

// ---- «Настройки»: запомненные названия
async function loadTaught() {
  const box = $("#taught");
  let r;
  try { r = await request(`/taught?lang=${LANG}`); } catch (e) { failBox(box, e, loadTaught); return; }
  box.innerHTML = r.items.map(x => `<div class="taughtrow"><img src="/sample?id=${encodeURIComponent(x.id)}" alt=""><span>${esc(x.loc)}</span>
    <button class="sm" data-forget="${esc(x.id)}" data-x="${esc(x.loc)}" aria-label="${esc(t("taught_del", {x: x.loc}))}">${esc(t("remove"))}</button></div>`).join("")
    || `<p class="empty">${esc(t("taught_none"))}</p>`;
}
$("#taught").onclick = e => {
  const b = e.target.closest("[data-forget]"); if (!b) return;
  teachRun(async () => {
    const r = await post("/unteach", {id: b.dataset.forget});
    await loadTaught(); $("#taughtH").focus({preventScroll: true});
    toast(t("taught_gone", {x: b.dataset.x}), r.patch ? [{label: t("undo"), fn: () => teachRun(async () => { await post("/teach", {name: r.name, patch: r.patch}); await loadTaught(); })}] : []);
  });
};
