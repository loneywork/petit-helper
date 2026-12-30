// petit-helper: резервная копия в файл и восстановление (⚙ «Сохранённые данные»).
// Файл — один JSON: все записи IndexedDB (скриншоты — data URL) и localStorage. На сервер ничего не уходит.
"use strict";
const BK_FORMAT = 1, BK_UNDO = "beforeRestore", BK_SKIP = ["sync", "syncOn"];   // связь с телефоном к данным не относится
const blobUrl = b => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => fail(r.error); r.readAsDataURL(b); });
// Blob ↔ {__blob: data URL} на любой глубине записи
async function bkPack(v) {
  if (v instanceof Blob) return {__blob: await blobUrl(v)};
  if (Array.isArray(v)) return Promise.all(v.map(bkPack));
  if (v && typeof v === "object") return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await bkPack(x)])));
  return v;
}
async function bkUnpack(v) {
  if (Array.isArray(v)) return Promise.all(v.map(bkUnpack));
  if (v && typeof v === "object") {
    if (typeof v.__blob === "string") {
      if (!/^data:image\/[a-z+.-]+;base64,/.test(v.__blob)) throw new Error("blob");
      return (await fetch(v.__blob)).blob();
    }
    return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await bkUnpack(x)])));
  }
  return v;
}
async function bkSnapshot() {
  const db = await idb(), kv = {};
  await new Promise((ok, fail) => {
    const tx = db.transaction("kv");
    tx.objectStore("kv").openCursor().onsuccess = e => { const c = e.target.result; if (c) { if (c.key !== BK_UNDO) kv[c.key] = c.value; c.continue(); } };
    tx.oncomplete = ok; tx.onerror = () => fail(tx.error);
  });
  return {app: "petit-helper", format: BK_FORMAT, saved: Date.now(), kv: await bkPack(kv), ls: Object.fromEntries(Object.entries(localStorage).filter(([k]) => !BK_SKIP.includes(k)))};
}
async function bkSave() {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await bkSnapshot())], {type: "application/json"}));
    const a = document.createElement("a"), d = new Date();
    a.href = url; a.download = `petit-helper-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (e) { saveProblem(e); }
}
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
function bkCheck(d) {
  if (!isObj(d) || d.app !== "petit-helper" || !isObj(d.kv) || !isObj(d.ls) || !(d.format >= 1)) return "bk_bad";
  if (d.format > BK_FORMAT) return "bk_new";
  const s = d.kv[KEY];
  if (s !== undefined && !(isObj(s) && Array.isArray(s.shots || []) && Array.isArray(s.history || []) && (s.shots || []).every(x => isObj(x) && Array.isArray(x.cells)))) return "bk_bad";
  return Object.values(d.ls).every(v => typeof v === "string") ? null : "bk_bad";
}
// заменить все данные; прежние остаются в IndexedDB для «отменить» после перезагрузки
async function bkApply(snap, undo) {
  const kv = await bkUnpack(snap.kv), db = await idb();
  loaded = false; clearTimeout(saveTimer);  // текущая страница больше ничего не пишет
  try {
    await new Promise((ok, fail) => {
      const tx = db.transaction("kv", "readwrite"), st = tx.objectStore("kv");
      st.clear();
      Object.entries(kv).forEach(([k, v]) => st.put(v, k));
      if (undo) st.put(undo, BK_UNDO);
      tx.oncomplete = ok; tx.onerror = tx.onabort = () => fail(tx.error);
    });
    const on = syncOn();
    localStorage.clear();
    Object.entries(snap.ls).forEach(([k, v]) => { if (!BK_SKIP.includes(k)) localStorage.setItem(k, v); });
    if (on) localStorage.setItem("syncOn", "1");
  } catch (e) { loaded = true; saveProblem(e); return; }
  sessionStorage.setItem("restored", undo ? "1" : "0");
  location.reload();
}
async function bkLoad(file) {
  let d = null;
  try { d = JSON.parse(await file.text()); } catch { /* не JSON */ }
  const bad = bkCheck(d);
  if (bad) { toast(t(bad), [], 10000); return; }
  const s = d.kv[KEY] || {};
  let book = [];
  try { book = JSON.parse(d.ls.learned || "[]"); } catch { /* покажем 0 */ }
  openDialog(dlgHead("", "", t("bk_title"), t("bk_from", {when: fmtTime(+d.saved || 0, "long")}))
    + `<p>${esc(t("bk_info", {a: (s.shots || []).length, b: (s.history || []).length, c: book.length}))}</p><p class="empty">${esc(t("bk_warn"))}</p>
    <div class="cookrow"><button class="primary" id="bkDo">${esc(t("bk_do"))}</button> <button id="bkNo">${esc(t("cancel"))}</button></div>`);
  $("#bkNo").onclick = () => $("#dlg").close();
  $("#bkDo").onclick = async () => {
    $("#bkDo").disabled = true;
    try { await bkApply(d, await bkSnapshot()); } catch { $("#dlg").close(); toast(t("bk_bad"), [], 10000); }
  };
}
$("#bkSave").onclick = bkSave;
$("#bkLoad").onclick = () => $("#bkFile").click();
$("#bkFile").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) bkLoad(f); };
// после перезагрузки: сообщить и дать отмену
async function bkAfter() {
  const r = sessionStorage.getItem("restored"); if (r === null) return;
  sessionStorage.removeItem("restored");
  if (r === "0") { toast(t("bk_undone")); return; }
  toast(t("bk_done"), [{label: t("undo"), fn: async () => {
    const db = await idb();
    const old = await new Promise((ok, fail) => { const q = db.transaction("kv").objectStore("kv").get(BK_UNDO); q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error); });
    if (old) bkApply(old, null);
  }}], 20000);
}
