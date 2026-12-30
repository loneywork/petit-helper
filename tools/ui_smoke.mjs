// Дымовой тест интерфейса: вставляет samples/*.png, проходит все разделы и окна, проверяет отсутствие ошибок JS,
// горизонтальной прокрутки и (для всех языков, кроме ru) кириллицы в видимом тексте/подсказках/placeholder,
// плюс регрессии: первый запуск, отмена по id, замена снимка по вкладке, ошибки сети/сервера, доступность,
// ранжирование поиска каталога и «Все рецепты» по ингредиенту, «Астровояж» (фильтры, окна, «хочу найти» в IndexedDB, связь с каталогом).
// Запуск: cp tools/ui_smoke.mjs .devtools/ && nice -n 10 node .devtools/ui_smoke.mjs [язык] [ширина высота]
//   язык: en ru chs cht jp kr de fr es pt it id th tr vi (по умолчанию ru); скриншоты — /tmp/smoke_<язык>_<ширина>_*.png
// (в .devtools: npm i playwright-core). Код выхода 1, если были ошибки, кириллица или проваленные проверки.
import { chromium } from 'playwright-core';
import fs from 'fs';

const ROOT = process.env.PETIT_COOK_ROOT || `${process.env.HOME}/projects/petit-cook`;
const BASE = process.env.PETIT_COOK_URL || 'http://127.0.0.1:8765/';
const LANG = process.argv[2] || 'ru';
const [W, H] = [+(process.argv[3] || 1080), +(process.argv[4] || 1920)];
const MOBILE = W < 700;
const exe = `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`;
const browser = await chromium.launch({ executablePath: exe, args: ['--renderer-process-limit=2'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, ...(MOBILE ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
const page = await ctx.newPage();
await page.addInitScript(l => { if (!localStorage.getItem('lang')) localStorage.setItem('lang', l); }, LANG);
const errs = [], cyr = [], fails = [];
let expectErrors = false;
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errs.push('console: ' + m.text()); });
// 404 иконок ожидаемы (у части предметов нет картинки, страница их прячет); остальные 4xx/5xx — ошибка
page.on('response', r => { if (!expectErrors && (r.status() >= 500 || (r.status() >= 400 && !/\/(icon|dish|gicon)\b/.test(r.url())))) errs.push(`HTTP ${r.status()} ${r.url()}`); });
page.on('dialog', d => { fails.push('native dialog: ' + d.message().slice(0, 80)); d.accept(); });
const tag = `${LANG}_${W}`;
const shot = name => page.screenshot({ path: `/tmp/smoke_${tag}_${name}.png` });
const check = (ok, what) => { if (!ok) fails.push(what); console.log(ok ? '  ✓' : '  ✗', what); };
const wait = ms => page.waitForTimeout(ms);
const go = async tab => {
  const nav = { search: 'cook', compost: 'triage', clothes: 'triage', crops: 'flowers', ...(MOBILE ? { astro: 'catalog' } : {}) }[tab] || tab;
  await page.click(`#tabs [data-tab=${nav}]`);
  if (nav !== tab) await page.click(`main[data-tab=${nav}] .seg [data-go=${tab}]`);
  await wait(400);
};

// кириллица в видимом тексте, placeholder, title и aria-label (кроме названия языка «Русский» в переключателе)
async function checkCyr(where) {
  if (LANG === 'ru') return;
  const found = await page.evaluate(() => {
    const re = /[\u0400-\u04FF]+/;
    const out = [];
    const root = document.querySelector('dialog[open]') || document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      const el = n.parentElement;
      if (!el || el.closest('.langs') || !re.test(n.textContent)) continue;
      if (el.closest('dialog:not([open])') || !el.getClientRects().length) continue;
      out.push(n.textContent.trim().slice(0, 120));
    }
    for (const el of root.querySelectorAll('[placeholder],[title],[aria-label]')) {
      if (el.closest('.langs') || !el.getClientRects().length) continue;
      for (const a of ['placeholder', 'title', 'aria-label']) if (re.test(el.getAttribute(a) || '')) out.push(`@${a}: ${el.getAttribute(a)}`);
    }
    return [...new Set(out)];
  });
  if (found.length) cyr.push(`${where}: ${found.slice(0, 8).join(' | ')}`);
}
// горизонтальная прокрутка и (на узком экране) нижняя панель вкладок в пределах экрана
async function checkLayout(where) {
  const r = await page.evaluate(() => {
    const nav = document.querySelector('#tabs').getBoundingClientRect();
    const over = [...document.querySelectorAll('#tabs [role=tab]:not([data-tab=settings]) span')].filter(s => s.scrollWidth > s.clientWidth + 1).length;
    const unlabeled = [...document.querySelectorAll('#tabs [role=tab]:not([data-tab=settings])')].filter(b => b.getClientRects().length && !b.innerText.trim()).length;
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, navBottom: nav.bottom, ih: innerHeight, over, unlabeled };
  });
  check(!r.unlabeled && !r.over, `${where}: tab labels visible and not cut (${r.unlabeled} empty, ${r.over} cut)`);
  check(r.sw <= W && r.iw <= W, `${where}: no horizontal overflow (${r.sw}, viewport ${r.iw} ≤ ${W})`);
  // содержимое не шире экрана, даже если страница это прячет
  const wide = await page.evaluate(() => [...document.querySelectorAll('main:not(.hidden) section, main:not(.hidden) .tdrow > .sm, main:not(.hidden) .trow > .sm')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).length);
  const thin = await page.evaluate(() => [...document.querySelectorAll('.trow .tx, .tdrow .tx')].filter(e => e.getClientRects().length && e.getBoundingClientRect().width < 90).length);
  check(!thin, `${where}: list text is not squeezed (${thin})`);
  check(!wide, `${where}: nothing sticks out of the screen (${wide})`);
  if (MOBILE) check(r.navBottom <= r.ih + 1, `${where}: bottom tab bar on screen (${Math.round(r.navBottom)} ≤ ${r.ih})`);
}
async function paste(f) {
  const b64 = fs.readFileSync(`${ROOT}/samples/${f}.png`).toString('base64');
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bin], 'p.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, b64);
}
const scanned = n => page.waitForFunction(n => state.shots.length === n && state.shots.every(s => !s.scanning), n, { timeout: 300000 });

await page.goto(BASE);
console.log('lang', await page.evaluate(() => [LANG, document.documentElement.lang, document.title]));
await wait(800);
// ---- первый запуск: карточка настройки
check(await page.isVisible('#setupCard'), 'first run: setup card shown');
await checkCyr('start'); await shot('start');
// «Готово» без уровня не завершает настройку молча (аудит 3, 3.3)
await page.click('#obDone'); await wait(200);
check(await page.isVisible('#setupCard') && await page.getAttribute('#obLevel', 'aria-invalid') === 'true' && await page.isVisible('#obLevelErr'),
  'setup: “Done” without a level asks to choose one');
await checkCyr('setup validation');
await page.click('#obSkip'); await wait(300);
check(await page.evaluate(() => state.tab === 'today'), 'after the first setup “Today” opens'); await go('cook');
const st0 = await page.evaluate(() => ({ only: ['#canSec', '#invSec', '#almostSec'].every(s => !$(s).getClientRects().length), pick: $('#drop .drop-big .pick').getBoundingClientRect().bottom, links: document.querySelectorAll('#startLinks [data-goto]').length }));
check(st0.only && st0.pick < H && st0.links === 4, `start without a screenshot: one action on the first screen (button bottom ${Math.round(st0.pick)})`);
check(!(await page.isVisible('#setupCard')), 'setup card hidden after skip');

for (const f of ['creatures', 'crops', 'clothing']) await paste(f);
const t0 = Date.now();
await scanned(3);
console.log('scan seconds', (Date.now() - t0) / 1000, '| tabs', await page.evaluate(() => state.shots.map(s => s.tab).join(',')));
await wait(1500);
check(!(await page.isVisible('#toast')), 'cooking tab: adding screenshots shows no toast over the cards');
if (MOBILE) {
  // ответ на первом экране: загрузка и «Проверь» свёрнуты, число спорных ячеек видно, переходы работают
  const ph = await page.evaluate(() => {
    const c = document.querySelector('#can .dish').getBoundingClientRect(), nav = document.querySelector('#tabs').getBoundingClientRect();
    return { top: Math.round(c.top + scrollY), bottom: Math.round(c.bottom + scrollY), nav: Math.round(nav.top), ask: $('#cookBar [data-fold=unsureBox]').textContent,
      left: [...unsureGroups().values()].filter(g => g[0].chosen === undefined).length, inSec: !!$('#inSec').getClientRects().length };
  });
  check(ph.top < 480 && (H < 800 || ph.bottom <= ph.nav + 40), `phone: first dish on the first screen (y ${ph.top}–${ph.bottom}, tab bar ${ph.nav})`);
  const wide = await page.evaluate(() => [...document.querySelectorAll('#main-cook > *')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth - 9).map(e => e.id));
  check(!wide.length, `phone: cooking blocks keep the side margin (${wide.join(', ') || 'ok'})`);
  check(!ph.inSec && ph.ask.includes(String(ph.left)), `phone: upload is folded, number of unsure cells is visible (“${ph.ask}”)`);
  await page.click('#cookBar [data-fold=unsureBox]'); await wait(200);
  check(await page.isVisible('#unsure .ustep'), 'phone: “Check” opens the questions');
  await page.click('#cookBar [data-fold=unsureBox]');
  await page.click('#cookJump [data-jump=almostSec]'); await wait(300);
  const j = await page.evaluate(() => [Math.round($('#almostSec').getBoundingClientRect().top), Math.round($('#cookJump').getBoundingClientRect().bottom)]);
  check(j[0] >= j[1] - 1 && j[0] < 140, `phone: jump to “missing one” lands below the sticky bar (${j})`);
  await page.click('#cookJump [data-jump=invSec]'); await wait(300);
  check(await page.evaluate(() => $('#invBox').open && $('#invSec').getBoundingClientRect().top < 140), 'phone: jump to the inventory opens it');
  await page.evaluate(() => { $('#invBox').open = false; scrollTo(0, 0); });
}
check(await page.isVisible('#lvlWarn'), 'level warning shown while level is unknown');
const canTop = await page.evaluate(() => Math.round(document.querySelector('#canSec').getBoundingClientRect().top + scrollY));
console.log('can', await page.locator('#can .dish').count(), 'almost', await page.locator('#almost .dish').count(),
  'unsure', await page.locator('#unsure .ustep').count(), 'canTop', canTop, 'docWidth', await page.evaluate(() => document.documentElement.scrollWidth));
if (!MOBILE) check(canTop < 700, `results start high on the page (#canSec top ${canTop} < 700)`);
await page.evaluate(() => { $('#invBox').open = true; });
await shot('cook'); await checkCyr('cook'); await checkLayout('cook');
// поиск в инвентаре — по всем видам, даже когда выбран чип «еда» (поиск 2, N7)
for (const [iq, ok] of LANG === 'ru' ? [['паку', n => n >= 1], ['серебрестый', n => n >= 1], ['еж', () => true]] : [['Silver Pacu', n => n >= 1]]) {
  await page.evaluate(() => { state.invKind = 'food'; renderInventory(inventory()); });
  await page.fill('#invSearch', iq); await wait(250);
  const r = await page.evaluate(() => ({ n: document.querySelectorAll('#inv .it').length, names: [...document.querySelectorAll('#inv .it span')].map(s => s.textContent).slice(0, 3) }));
  check(ok(r.n), `inventory search “${iq}” across all kinds → ${r.n}: ${r.names.join(' | ')}`);
  if (iq === 'еж') check(!r.names.some(x => /одежд|снеж/i.test(x)), 'inventory search “еж” does not match “одежда”/“снежинка”');
}
await page.fill('#invSearch', ''); await wait(200);
// тот же файл ещё раз — не добавляется (аудит 3, 4.14)
await paste('creatures'); await wait(1500);
check(await page.evaluate(() => state.shots.length === 3), 'duplicate screenshot is not added twice');
const stored = await page.evaluate(() => state.shots.map(s => s.blob.size));
check(stored.every(n => n < 400000), `screenshots are stored as small copies (${stored.map(n => Math.round(n / 1024) + ' KB').join(', ')})`);

// ---- доступность
const a11y = await page.evaluate(() => ({
  noalt: [...document.querySelectorAll('img:not([alt])')].length,
  tabs: [...document.querySelectorAll('#tabs [role=tab]')].filter(b => b.getClientRects().length).length, sel: document.querySelectorAll('#tabs [aria-selected=true]').length,
  roleBtnCards: document.querySelectorAll('.dish[role=button], .catcard[role=button]').length,
  pressed: document.querySelectorAll('#searchBook [aria-pressed]').length,
}));
check(a11y.noalt === 0, `all images have alt (${a11y.noalt} without)`);
check(a11y.tabs === (MOBILE ? 7 : 8) && a11y.sel === 1, `tablist: ${a11y.tabs} visible tabs (Starsea Voyage is inside Catalog on a phone), ${a11y.sel} selected`);
check(a11y.roleBtnCards === 0, 'no role=button cards with nested controls');
check(a11y.pressed > 0, 'toggle chips expose aria-pressed');
if (!MOBILE) {
  // с только что открытой страницы: Tab → «Перейти к результатам» → Enter → … → «Отметить готовку»
  await page.reload(); await page.waitForFunction(() => document.querySelectorAll('#can .dish').length > 0, null, { timeout: 30000 });
  await page.keyboard.press('Tab');
  let n = 1;
  for (; n < 40; n++) {
    const onCook = await page.evaluate(() => !!document.activeElement.closest('[data-cook]'));
    if (onCook) break;
    await page.keyboard.press(n === 1 ? 'Enter' : 'Tab');
  }
  check(n <= 15, `keyboard: first “Done” reached in ${n} key presses (skip link)`);
}

// ---- отмена по id: компостер, потом блюдо; отмена компостера не трогает блюдо
await go('compost'); await page.click('#fert [data-t=vigor]'); await wait(1200);
console.log('compost:', (await page.locator('#cpResult').innerText()).replace(/\s+/g, ' ').slice(0, 160));
await shot('compost'); await checkCyr('compost'); await checkLayout('compost');
if (await page.locator('#cpDone').count()) {
  await page.click('#cpDone'); await wait(800);
  check(await page.locator('#cpUndo').count() === 1 && await page.locator('#cpDone').count() === 0, 'compost: summary replaces the plan (no double submit)');
  await checkCyr('compost done');
  const dishName = await page.evaluate(async () => { const d = lastResult.all.find(canCook); await cookDish(d, 1); return d.name; });
  await wait(600);
  await page.click('#cpUndo'); await wait(800);
  const hist = await page.evaluate(() => state.history.map(e => e.h.k));
  check(hist.length === 1 && hist[0] === 'dish', `compost undo removes its own entry (history: ${hist.join(',')}, dish ${dishName})`);
  // отмена через «×» в журнале: подарок после блюда, отменяем блюдо
  await page.evaluate(() => undoHistory());
}
await go('cook');
await page.locator('#can [data-cook]').first().click(); await wait(600);
console.log('toast', await page.locator('#toast .msg').textContent());
await checkCyr('cook+toast');
// тост на телефоне: текст занимает строку, кнопки переносятся (аудит 3, 3.4)
const toastW = await page.evaluate(() => Math.round($('#toast .msg').getBoundingClientRect().width));
check(toastW >= Math.min(220, W - 120), `toast message is not squeezed (${toastW}px)`);
// сортировка по примерной цене продажи: цена = сумма цен показанных ингредиентов, порядок по убыванию
const pr = await page.evaluate(() => {
  const old = state.sortBy, sel = $('#sortBy');
  sel.value = 'price'; sel.onchange({ target: sel });
  const p = [...document.querySelectorAll('#can .dish')].map(c => lastResult.all[+c.dataset.i]);
  const out = { n: p.length, prices: p.map(d => d.price), shown: document.querySelectorAll('#can .dish .price').length, kinds: [...new Set(p.map(d => d.price_kind))].join() };
  sel.value = old; sel.onchange({ target: sel });
  return out;
});
check(pr.n > 1 && pr.shown === pr.n && pr.kinds === 'picks' && pr.prices.every((x, i) => x > 0 && (!i || x <= pr.prices[i - 1])),
  `cookable dishes sorted by sell price (${pr.prices.slice(0, 5).join(', ')}…)`);
// карточка: действие названо действием, число порций внизу, 💡 с подписью
const card = await page.evaluate(() => ({ badge: document.querySelectorAll('.dish .times').length, btn: $('#can [data-cook]').textContent,
  max: [...document.querySelectorAll('#can .dish')].every(c => { const d = lastResult.all[+c.dataset.i], m = c.querySelector('.max'); return d.times > 1 ? m && m.textContent.includes(d.times) : !m; }),
  bulbs: [...document.querySelectorAll('#can .learnable')].map(b => b.innerText.replace('💡', '').trim()) }));
check(!card.badge && !card.btn.includes('✓') && card.max, `dish card: “${card.btn}”, servings next to the button, no corner badge`);
check(card.bulbs.length === 0, '💡 is silent until the recipe book is known');
const bulbs = await page.evaluate(() => { const d = lastResult.all.find(x => canCook(x) && !x.freestyle); state.learned.add(d.name); render(); const b = [...document.querySelectorAll('#can .learnable')].map(e => e.innerText.replace('💡', '').trim()); state.learned.delete(d.name); render(); return b; });
check(bulbs.length > 0 && bulbs.every(x => x.length > 3), `💡 has a visible label (${bulbs[0]})`);
const feast = await page.evaluate(() => { const f = lastResult.all.filter(d => d.feast); return [f.length, f.filter(d => /\?\?\?/.test(statusLine(d))).length]; });
check(feast[0] === 8 && !feast[1], `Miracle Feast dishes explain themselves (${feast})`);
// эффекты: описание, шанс и длительность есть у всех блюд с эффектом; «Для чего» работает в обоих списках
const fx = await page.evaluate(() => {
  const all = lastResult.all.filter(d => d.effect), bad = all.filter(d => !d.fx || !d.fx.desc || !d.fx.chance || !(d.fx.secs || d.fx.uses || d.fx.gift));
  const n0 = document.querySelectorAll('#can .dish').length, n = {};
  for (const k of FOR_KEYS) { setCookFor(k); n[k] = [...document.querySelectorAll('#can .dish')].filter(c => lastResult.all[+c.dataset.i].fx?.for === k && c.querySelector('.fx')).length; if (n[k] !== document.querySelectorAll('#can .dish').length) n.bad = k; }
  setCookFor(''); const back = document.querySelectorAll('#can .dish').length;
  openDish(lastResult.all.find(d => d.effect && d.fx.secs)); const box = $('#dlg .fxbox').innerText;
  return { all: all.length, bad: bad.map(d => d.name), n, n0, back, box };
});
check(fx.all > 90 && !fx.bad.length, `dish effects: ${fx.all} dishes have a description, chance and duration`);
check(!fx.n.bad && fx.n.fish > 0 && fx.back === fx.n0, `“good for” filter in cookable dishes (${JSON.stringify(fx.n)}, all ${fx.back})`);
check(/\d/.test(fx.box) && fx.box.length > 60, `dish dialog explains the effect: ${fx.box.replace(/\s+/g, ' ').slice(0, 120)}`);
await checkCyr('dish dialog with effect'); await page.keyboard.press('Escape'); await wait(200);
await page.evaluate(() => { state.kitchen = 'Blender'; setCookFor('fell'); }); await wait(200);
check(await page.locator('#can .empty button').count() === 1 || await page.locator('#can .dish').count() > 0, 'empty result says which filter to remove');
await checkCyr('filters'); await page.evaluate(() => { setKitchen(''); setCookFor(''); });
// «Чем закрыть»: предметы из окна действительно закрывают слот, у каждого есть источник; сводка считает верно
const fill = await page.evaluate(async () => {
  const almost = lastResult.all.filter(almostCook), keys = [...new Set(almost.map(d => d.missing_keys[0]))], bad = [];
  for (const k of keys) {
    const r = await request(`/slot?key=${encodeURIComponent(k)}&lang=${LANG}`), ds = almost.filter(d => d.missing_keys[0] === k);
    if (!r.items.length || r.items.some(x => !x.shop && !x.where && !x.get)) { bad.push(k + ': source'); continue; }
    for (const x of [r.items[0], r.items.at(-1)]) {
      const inv = inventory(); inv[x.name] = (inv[x.name] || 0) + 1;
      const c = await api('/cook', { inventory: inv, level: +state.level || null, missing_neighbors: state.missingNeighbors });
      if (!ds.every(d => c.all.find(y => y.name === d.name).picks)) bad.push(k + ': ' + x.name);
    }
  }
  return { keys: keys.length, bad, top: [...document.querySelectorAll('#almostTop [data-fill]')].map(b => [b.dataset.fill, +b.textContent.match(/(\d+)\D*$/)[1]]),
    real: Object.fromEntries(keys.map(k => [k, almost.filter(d => d.missing_keys[0] === k).length])) };
});
check(fill.keys > 3 && !fill.bad.length, `“what fits”: first and last item close the slot for all ${fill.keys} missing ingredients (${fill.bad.join('; ') || 'ok'})`);
check(fill.top.length > 0 && fill.top.every(([k, n]) => fill.real[k] === n) && fill.top[0][1] === Math.max(...Object.values(fill.real)), `ingredients that open the most dishes: ${fill.top.map(x => x[1]).join(', ')}`);
await page.locator('#almost [data-fill]').first().click(); await page.waitForSelector('#dlg .fits .fit'); await wait(200);
const dh = await page.evaluate(() => { const c = $('#dlgClose').getBoundingClientRect(), d = $('#dlg').getBoundingClientRect(); return Math.round(d.right - c.right); });
check(dh < 40, `“what fits” window: close button in the corner (${dh}px)`);
await shot('fill'); await checkCyr('what fits'); await checkLayout('what fits');
await page.locator('#dlg .fits [data-item]').first().click(); await page.waitForFunction(() => !$('#fits') && $('#dlg').open, null, { timeout: 30000 });
await checkCyr('what fits → item'); await page.keyboard.press('Escape'); await wait(300);
const crop = await page.evaluate(async () => { for (const d of lastResult.all.filter(almostCook)) { const r = await request(`/slot?key=${encodeURIComponent(d.missing_keys[0])}&lang=${LANG}`); if (r.items.some(x => x.seed)) return d.missing_keys[0]; } });
if (crop) {
  await page.evaluate(k => openFill(k), crop); await page.waitForSelector('#dlg [data-grow]'); await wait(200);
  const seed = await page.evaluate(() => +$('#dlg [data-grow]').dataset.grow);
  await page.locator('#dlg [data-grow]').first().click();
  await page.waitForFunction(() => state.tab === 'crops' && document.querySelectorAll('#crList .crtier').length > 0, null, { timeout: 30000 });
  check(await page.evaluate(s => crState.crop === s && +$('#crCrop').value === s, seed), 'missing crop leads to its grades in the Garden');
  await page.evaluate(() => crSetView('now')); await go('cook');
}
// карточки «Можно приготовить» без кнопок книги (аудит 3, 4.6)
check(await page.locator('#can .dish .book').count() === 0, 'cookable cards have no recipe-book buttons');
await go('gifts'); await wait(1500);
const gl = await page.evaluate(() => ({ cards: document.querySelectorAll('#giftPlan .pl').length, h: document.documentElement.scrollHeight,
  npc: [...document.querySelectorAll('#giftPlan .npc')].filter(i => i.complete && i.naturalWidth === 128).length,
  other: [...document.querySelectorAll('#giftPlan .pl')].filter(c => c.querySelector('[data-other], [data-ungift]')).length }));
check(gl.cards === 10 && gl.npc === 10 && gl.other === 10, `gifts: one card per neighbor (${gl.cards}), portraits (${gl.npc}), “other gift” everywhere (${gl.other})`);
check(gl.h < (MOBILE ? 3150 : 2000), `gifts page is short (${gl.h}px)`);
await shot('gifts'); await checkCyr('gifts'); await checkLayout('gifts');
const planW = await page.evaluate(() => { const w = [...document.querySelectorAll('#giftPlan .pl .txt')].map(e => e.getBoundingClientRect().width); return w.length ? Math.round(Math.min(...w)) : null; });
check(planW === null || planW >= 140, `gift plan text column is not squeezed (min ${planW}px)`);
if (['chs', 'cht', 'jp', 'kr', 'th'].includes(LANG)) {
  const latin = await page.evaluate(() => [...document.querySelectorAll('#giftPlan .pref')].map(e => e.textContent).join(' ').match(/(Peach Grove|Recycling Bin|Laptop|Wildgrass|Orchard Salad)/g));
  check(!latin, `neighbor preferences have no English item names (${latin ? latin.join(', ') : 'none'})`);
}
if (await page.locator('#giftPlan [data-gift]').count()) {
  await page.locator('#giftPlan [data-gift]').first().click(); await wait(1500);
  console.log('gifted', await page.locator('#giftDay').textContent());
  await checkCyr('gifts+toast');
  const r = await page.evaluate(() => {
    const dish = state.history.find(e => e.h.k === 'dish'), before = state.history.length;
    undoHistory(dish.id);
    return { before, after: state.history.map(e => e.h.k), used: Object.values(state.used).reduce((a, b) => a + b, 0) };
  });
  await wait(600);
  check(r.after.length === r.before - 1 && r.after.includes('gift') && !r.after.includes('dish'), `undo by id removes the dish, keeps the gift (${r.after.join(',')})`);
  await page.evaluate(() => undoHistory(state.history.find(e => e.h.k === 'gift').id)); await wait(900);
  check(await page.evaluate(() => !Object.values(state.gifted).length), 'gift undo clears the “gifted” mark');
  const again = await page.evaluate(() => { const ok = undoHistory(123); return ok; });
  check(again === false, 'undo of a missing entry says “already undone”');
}

// план выполним целиком: суммы продуктов не больше запаса; у выполненного видно, что подарено; отмена в строке убирает уведомление
const gp = await page.evaluate(async () => {
  const r = await api('/gifts', { inventory: { Apple: 2 }, level: 8, missing_neighbors: [], gifted: [] });
  const c = r.plan.filter(e => e.choice), n = c.flatMap(e => e.choice.picks).length;
  const full = await api('/gifts', { inventory: inventory(), level: 8, missing_neighbors: [], gifted: [] }), sum = {};
  full.plan.forEach(e => e.choice && e.choice.picks.forEach(x => { sum[x] = (sum[x] || 0) + 1; }));
  return { c: c.length, n, ok: Object.entries(sum).every(([k, v]) => v <= inventory()[k]) };
});
check(gp.c >= 1 && gp.n <= 2 && gp.ok, `gift plan can be carried out as a whole (2 apples → ${gp.c} gifts, ${gp.n} items)`);
if (await page.locator('#giftPlan [data-gift]').count()) {
  const nm = await page.evaluate(() => { const p = lastGiftPlan[+document.querySelector('#giftPlan [data-gift]').dataset.gift]; return p.choice.loc || label(p.choice.name); });
  await page.locator('#giftPlan [data-gift]').first().click(); await wait(1200);
  check((await page.locator('#giftPlan .pl.done .what').first().innerText()).includes(nm), `a finished gift shows what was given (${nm})`);
  await page.locator('#giftPlan [data-ungift]').first().click(); await wait(1200);
  check(!(await page.isVisible('#toast')), 'undo in the row hides the outdated notification');
}

// «другой подарок»: выбор меняет план, один остаток на всех, живёт до конца игрового дня; «подарено другое» вычитает предмет
const pick = await page.evaluate(async () => {
  const inv = { ...inventory(), Apple: 1 }, day = giftDay, ask = picked => api('/gifts', { inventory: inv, level: 8, missing_neighbors: [], gifted: {}, picked });
  const of = (r, n) => r.plan.find(e => e.neighbor === n), P = x => ({ day, x });
  const a = await ask({ Tika: P('Apple') }), b = await ask({ Tika: P('Apple'), Yunguo: P('Apple') }), c = await ask({ Tika: { day: '2020-01-01', x: 'Apple' } });
  return { a: of(a, 'Tika').choice.name, ay: of(a, 'Yunguo').choice?.name, lost: b.plan.filter(e => e.lost).length, apples: b.plan.filter(e => e.choice?.picks.includes('Apple')).length, old: of(c, 'Tika').picked };
});
check(pick.a === 'Apple' && pick.ay !== 'Apple' && pick.lost === 1 && pick.apples === 1 && !pick.old, `own gift choice takes from the shared stock (${JSON.stringify(pick)})`);
await page.locator('#giftPlan .pl[data-nb=Medowlyn] [data-other]').click(); await wait(400);
await checkCyr('gift dialog'); await shot('gift_dialog');
const other = await page.evaluate(() => { const b = document.querySelector('#dlg [data-pick]:not(.on)'); b.click(); return b.dataset.pick; }); await wait(1200);
const picked = await page.evaluate(() => ({ x: lastGiftPlan.find(e => e.neighbor === 'Medowlyn').choice.name, open: $('#dlg').open, saved: JSON.parse(localStorage.giftPick).Medowlyn.day === giftDay,
  focus: document.activeElement.closest('.pl')?.dataset.nb }));
check(picked.x === other && !picked.open && picked.saved && picked.focus === 'Medowlyn', `“other gift” changes the plan (${other}), focus stays on the card`);
await page.locator('#giftPlan .pl[data-nb=Heyu] [data-other]').click(); await wait(400);
await page.fill('#gfind', LANG === 'ru' ? 'манго' : 'Mango'); await wait(200);
const m0 = await page.evaluate(() => inventory().Mango);
await page.click('#gfound [data-given=Mango]'); await wait(1200);
const gv = await page.evaluate(() => ({ n: inventory().Mango, x: state.history.at(-1).h.x, card: $('#giftPlan .pl[data-nb=Heyu] .what').innerText, nm: label('Mango') }));
check(gv.n === m0 - 1 && gv.x === 'Mango' && gv.card.includes(gv.nm), `“gave something else” is recorded and subtracted (mango ${m0} → ${gv.n})`);
await checkCyr('gave something else');
await page.evaluate(() => { undoHistory(); state.giftPick = {}; saveGiftPick(); recalc(); }); await wait(900);
check(await page.evaluate(m => inventory().Mango === m && state.gifted.Heyu === undefined, m0), 'undo returns the item given');

// ---- сервер игры: сутки меняются в 06:00 по серверу, программа и сервер считают одинаково, отметка «подарено» переживает выбор
const srv = await page.evaluate(async () => {
  const keep = state.server, at = (s, ...a) => { state.server = s; return gameDay(Date.UTC(...a)); }, out = {};
  out.eu = [at('europe', 2026, 11, 30, 4, 59), at('europe', 2026, 11, 30, 5, 0)];
  out.am = [at('america', 2026, 11, 30, 10, 59), at('america', 2026, 11, 30, 11, 0)];
  out.as = [at('asia', 2026, 11, 29, 21, 59), at('tw', 2026, 11, 29, 22, 0)];
  out.same = true;
  for (const s of ['', ...Object.keys(SERVERS)]) { state.server = s; out.same = out.same && (await api('/gifts', { inventory: {} })).day === gameDay(Date.now()); }
  state.server = keep; state.gifted = { Mousse: gameDay(Date.now()) }; setServer('asia'); setServer('europe');
  out.kept = state.gifted.Mousse === gameDay(Date.now());
  state.gifted = {}; saveGifted(); setServer(''); out.opts = $('#server').options.length;
  return out;
});
check(srv.eu.join() === '2026-12-29,2026-12-30' && srv.am.join() === srv.eu.join() && srv.as.join() === srv.eu.join() && srv.same && srv.kept && srv.opts === 5,
  `game day follows the chosen server (${JSON.stringify(srv)})`);

// ---- «Все рецепты»: поиск по ингредиенту
await go('search');
console.log('all recipes', await page.locator('#searchList .dish').count(), '|', await page.locator('#searchNote').textContent());
await checkCyr('search'); await checkLayout('search');
// книга: неотмеченные рецепты сразу «нет в книге», отметка и её снятие переводят туда и обратно
check(await page.evaluate(() => document.querySelectorAll('#searchList .dish').length === 40 && !$('#searchMore').classList.contains('hidden')), 'all recipes are shown in portions');
const book = await page.evaluate(() => {
  renderSearch.max = 999; renderSearch();
  const keep = new Set(state.learned), out = {};
  const real = lastResult.all.filter(d => !d.freestyle && d.released !== false), d = real[0];
  const count = f => lastResult.all.filter(x => bookOk(f, x) && x.released !== false).length;
  const btn = v => [...document.querySelectorAll('#searchList [data-book]')].find(b => b.dataset.book === d.name).querySelector(`[data-v=${v}]`);
  state.learned = new Set(); render();
  out.total = real.length; out.free = lastResult.all.filter(x => x.freestyle).map(x => x.name); out.none = count('missing'); out.off = btn('missing').getAttribute('aria-pressed');
  btn('have').click(); out.one = [count('mine'), count('missing')]; out.note = $('#learnedNote').textContent;
  btn('missing').click(); out.back = [count('mine'), count('missing')];
  btn('have').click(); btn('have').click(); out.toggle = [count('mine'), count('missing')];
  state.learned = keep; saveBook(); render();
  return out;
});
console.log('book', JSON.stringify(book));
check(book.none === book.total && book.off === 'true', `recipe book: unmarked recipes count as “not in book” (${book.none}/${book.total})`);
check(book.one[0] === 1 && book.one[1] === book.total - 1 && book.back[0] === 0 && book.toggle[0] === 0 && book.toggle[1] === book.total,
  `recipe book: mark and unmark (${book.one} → ${book.back} → ${book.toggle})`);
const sFor = await page.evaluate(() => { const s = $('#searchFor'); s.value = 'fish'; s.onchange({ target: s }); const n = document.querySelectorAll('#searchList .dish').length, ok = searchFound.every(d => d.fx?.for === 'fish');
  s.value = ''; s.onchange({ target: s }); return { n, ok, all: searchFound.length }; });
check(sFor.ok && sFor.n >= 10 && sFor.all > sFor.n, `all recipes: “good for fishing” → ${sFor.n} of ${sFor.all}`);
// часть имени и формы слова тоже дают плашку ингредиента (поиск 2, N4, N13)
const ingQ = [['Mango', 38], ['Silver Pacu', 28],
  ...({ru: [['манго', 38], ['паку', 28], ['клубнику', 36], ['манг', 38]], en: [['strawberries', 36], ['mangos', 38]],
       chs: [['银板', 28]], jp: [['メチニス', 28], ['まんごー', 38]]}[LANG] || [])];
for (const [q, want] of ingQ) {
  await page.fill('#search', q); await wait(900);
  const n = await page.locator('#searchList .dish').count(), plaque = await page.isVisible('#ingPlaque');
  check(plaque && n >= want, `all recipes by ingredient “${q}”: ${n} (want ≥ ${want}), plaque ${plaque}`);
}
if (MOBILE) {
  const r = await page.evaluate(() => ({ open: $('#searchFilters').open, y: Math.round(document.querySelector('#searchList .dish').getBoundingClientRect().top) }));
  check(!r.open && r.y < H, `all recipes on phone: filters collapsed, first recipe on screen (y ${r.y})`);
}
await page.fill('#search', ''); await wait(300);
await page.evaluate(() => { $('#searchFilters').open = true; });
await page.locator('#searchFilter [data-f=blocked]').click(); await wait(300);
await page.locator('#searchList .dish .nm').first().click(); await wait(300);
await shot('dialog'); await checkCyr('blocked dish dialog'); await page.keyboard.press('Escape');
await page.locator('#searchFilter [data-f=""]').click();

// культура периода идёт на рынок, а не Гленну: не больше 50 в день, цена диапазоном; остальные культуры — Гленну
const mkT = await page.evaluate(async () => {
  await loadCrops();
  const ws = w => (w ? w.groups.flatMap(g => g.seeds) : []), w0 = ws(crWeek()), w1 = ws(crWeek(1)), now = CR.crops.find(c => w0.includes(c.seed)), other = CR.crops.find(c => !w0.includes(c.seed) && !w1.includes(c.seed));
  const en = c => [...nameInfo.values()].find(x => x.loc === c.name && x.kind === 'food')?.name, a = en(now), b = en(other);
  const r = await api('/triage', { inventory: { [a]: 80, [b]: 80 }, level: 8, missing_neighbors: [], keep: 10 });
  const of = n => r.items.find(x => x.name === n).parts;
  return { a, b, ma: of(a).find(p => p.k === 'market'), sa: of(a).some(p => p.k === 'sell'), sb: of(b).find(p => p.k === 'sell')?.n, mb: of(b).some(p => p.k === 'market'), sum: of(a).reduce((x, p) => x + p.n, 0) };
});
check(mkT.ma && mkT.ma.today === 50 && mkT.ma.hi > mkT.ma.lo && mkT.sa && mkT.sb > 0 && !mkT.mb && mkT.sum === 80, `crop of the week goes to the Greenmarket, others to Glenn (${JSON.stringify(mkT)})`);
await go('triage'); await wait(1500);
const tri = await page.evaluate(() => {
  const it = lastTriage.items, sell = it.reduce((a, r) => a + (r.parts.find(p => p.k === 'sell')?.v || 0), 0), inv = inventory();
  return { n: it.length, sums: it.every(r => r.parts.reduce((a, p) => a + p.n, 0) === r.count && r.count === inv[r.name]), sell, sum: $('#triSum').textContent.includes(String(num(sell))),
    first: Math.round(document.querySelector('.trow').getBoundingClientRect().top + scrollY), seeds: it.find(r => r.name === 'Corn Seeds').parts.map(p => p.k).join(), chips: [...document.querySelectorAll('#triFilter button')].every(b => /\d/.test(b.textContent)),
    gifts: it.flatMap(r => r.parts.filter(p => p.k === 'gift')).reduce((a, p) => a + p.n, 0), h: document.documentElement.scrollHeight };
});
check(tri.sums && tri.sum && tri.sell > 0 && tri.chips, `sort-out: parts of every stack add up (${tri.n} items), total is what is advised to sell (${tri.sell}), chips have numbers`);
check(tri.seeds === 'plant' && tri.gifts <= 10, `sort-out: crop seeds are for planting (${tri.seeds}), gifts follow today's plan (${tri.gifts})`);
check(tri.first < H - 100, `sort-out: first row on the first screen (y ${tri.first}, page ${tri.h})`);
await shot('triage'); await checkCyr('triage'); await checkLayout('triage');
// «продано»: строка и группа вычитаются одной записью и отменяются; пустой фильтр объяснён; советы ведут к блюду, соседу и в «Сад»
{
  const before = await page.evaluate(() => ({ inv: JSON.stringify(inventory()), x: document.querySelector('[data-sold]').dataset.sold }));
  await page.locator('#triList [data-sold]').first().click(); await wait(1300);
  const one = await page.evaluate(x => { const h = state.history.at(-1).h; return { k: h.k, x: h.x, left: inventory()[x], n: h.n, focus: document.activeElement !== document.body }; }, before.x);
  await checkCyr('sold toast');
  await page.click('#toast .tbtns button'); await wait(1300);
  check(one.k === 'sell' && one.x === before.x && one.focus && await page.evaluate(b => JSON.stringify(inventory()) === b, before.inv), `sold one row (${one.x} ×${one.n}) and undone`);
  await page.click('#triList [data-soldall]'); await wait(1300);
  await page.click('#triFilter [data-f=sell]'); await wait(200);
  const z = await page.evaluate(() => ({ rows: document.querySelectorAll('.trow').length, btn: !!$('#triList .tzero button'), v: state.history.at(-1).h.v }));
  await checkCyr('sort-out empty filter');
  check(z.rows === 0 && z.btn && z.v === tri.sell, `sold the whole group (${z.v}), empty filter explains itself`);
  await page.click('#triList .tzero button'); await wait(200);
  await page.evaluate(() => undoHistory()); await wait(1200);
  check(await page.evaluate(b => JSON.stringify(inventory()) === b && document.querySelectorAll('.trow').length > 10, before.inv), 'undo returns everything that was sold');
  await page.locator('#triList [data-tdish]').first().click(); await wait(300);
  check(await page.evaluate(() => $('#dlg').open), 'sort-out: “cook X” opens the dish'); await page.keyboard.press('Escape'); await wait(300);
  const nb = await page.evaluate(() => { const b = document.querySelector('#triList [data-tnb]'); b.click(); return b.dataset.tnb; }); await wait(1500);
  check(await page.evaluate(nb => state.tab === 'gifts' && document.activeElement.closest('.pl')?.dataset.nb === nb, nb), `sort-out: “gift to ${nb}” leads to the neighbor`);
  await go('triage'); await wait(900); await page.click('#triList [data-tcrops]'); await wait(900);
  check(await page.evaluate(() => state.tab === 'crops' && crState.view === 'now'), 'sort-out: seeds lead to the Garden');
}
await go('cook'); await page.click('#menuBtn'); await wait(1500);
console.log('menu:', (await page.locator('#menuPanel').innerText()).replace(/\s+/g, ' ').slice(0, 160));
await shot('menu'); await checkCyr('menu');
const over = await page.evaluate(() => [...document.querySelectorAll('.menu-row')].filter(r => { const a = r.querySelector('.mn').getBoundingClientRect(), b = r.querySelector('[data-mrow]').getBoundingClientRect(); return a.right > b.left + 1 && a.bottom > b.top + 1; }).length);
check(!over, `menu: buttons do not cover the dish names (${over})`);
if (await page.locator('#menuPanel [data-mrow]').count()) {
  await page.locator('#menuPanel [data-mrow]').first().click(); await wait(1500);
  check(await page.evaluate(() => state.history.at(-1).h.k === 'dish'), 'menu: one row can be marked as cooked');
}
// ингредиент → окно «сколько у тебя»
await page.locator('#can .dish .nm').first().click(); await wait(400);  // центр карточки на телефоне это чип ингредиента
const dt = await page.evaluate(() => $('#dlg').open ? $('#dlgClose').getBoundingClientRect().top : -1);
check(dt >= 0, `dish dialog opens at its beginning (close button y ${Math.round(dt)})`);
await checkCyr('dish dialog');
if (await page.locator('#dlg .ing[data-edit]').count()) {
  await page.locator('#dlg .ing[data-edit]').first().click(); await wait(300);
  check(await page.isVisible('#qdlg'), 'ingredient chip opens the amount editor');
  await checkCyr('amount dialog');
  await page.click('#qdlg [value=cancel]');
}
await page.keyboard.press('Escape');
if (await page.locator('#menuDone').count()) { await page.click('#menuDone'); await wait(1000); }
console.log('after menu can', await page.locator('#can .dish').count(), '| done list', (await page.locator('#cooked .list').innerText()).replace(/\s+/g, ' ').slice(0, 120));
await checkCyr('after menu');

// ---- «Сегодня»: ответ из всех разделов, подарок отмечается прямо тут, свои дела переживают перезагрузку
await go('today'); await wait(2500);
const td = await page.evaluate(() => { const n = s => document.querySelectorAll('#main-today ' + s).length;
  return { gifts: n('#tdGifts [data-tdgift]'), cook: n('#tdCook .tdrow') - Math.min(3, lastResult.all.filter(d => canCook(d) && mine(d)).length), catch: n('#tdCatch .tdcell'), market: n('#tdMarket .tdrow'), sell: n('#tdSell li'), soon: n('#tdSoon .tdrow'), err: !$('#tdErr').classList.contains('hidden'),
    y: Math.round($('#tdGifts').getBoundingClientRect().top), line: $('#tdLine').innerText.length }; });
check(td.gifts >= 1 && td.cook === 0 && td.catch === 6 && td.market === 3 && td.sell >= 1 && td.soon >= 1 && !td.err && td.line > 5 && td.y < 420, `today: gifts, dishes, creatures, market, selling and dates on one screen (${JSON.stringify(td)})`);
await shot('today'); await checkCyr('today'); await checkLayout('today');
const g0 = await page.evaluate(() => state.history.length); await page.locator('#tdGifts [data-tdgift]').first().click(); await wait(1800);
check(await page.evaluate(n => state.history.length === n + 1 && state.history.at(-1).h.k === 'gift', g0), 'today: a gift can be marked right there');
await page.evaluate(() => undoHistory()); await wait(900);
await page.fill('#tdTodoNew', 'Test 1'); await page.keyboard.press('Enter'); await page.click('#tdTodoList [data-todo="0"]'); await wait(200);
const todo = await page.evaluate(() => { const a = todoRead().items[0].done, d = JSON.parse(localStorage.todo); localStorage.todo = JSON.stringify({ ...d, day: '2020-01-01' }); const b = todoRead().items[0]; return [a, b.x, b.done]; });
check(todo[0] === true && todo[1] === 'Test 1' && todo[2] === false, `today: own to-do is kept, its tick clears with the new game day (${todo})`);
await page.click('#tdTodoList [data-todorm="0"]'); await wait(200);
await page.locator('#tdCatch .tdcell').first().click(); await wait(400); check(await page.isVisible('#dlg'), 'today: a creature opens its card'); await page.keyboard.press('Escape'); await wait(300);
await page.click('#tdCatch [data-tdnow]'); await wait(900);
check(await page.evaluate(() => state.tab === 'catalog' && catState.now), 'today: “show all” opens “Can be caught now”');
await page.evaluate(() => clearCat('*'));

await go('clothes'); await wait(1500);
await page.evaluate(() => { $('#clHow').open = true; });
const clN = await page.evaluate(() => [document.querySelectorAll('#clList .trow').length, document.querySelectorAll('#clList .clwhy .ing').length, Math.round(($('#clList .trow') || $('#clList')).getBoundingClientRect().top)]);
check(clN[0] + clN[1] === 18 && clN[2] < H, `clothes: all 18 items grouped by verdict, the first one on the first screen (${clN})`);
console.log('clothes rows', clN[0], '|', (await page.locator('#clUnlock').innerText()).replace(/\s+/g, ' ').slice(0, 160));
await shot('clothes'); await checkCyr('clothes'); await checkLayout('clothes');

// ---- цветы: схемы, скриншот «Объектов» и панели посадки (названия в порядке игры), саженцы, цвета для урожая
// скриншот «Объектов» на вкладке готовки не становится инвентарём, а предлагает открыть «Цветы»
await go('cook');
const nShots = await page.evaluate(() => { $('#toast').classList.add('hidden'); return state.shots.length; });
await paste('flower_build');
await page.waitForFunction(n => state.shots.length === n && !$('#toast').classList.contains('hidden') && $('#toast .msg').textContent === t('fl.squares_toast'), nShots, { timeout: 60000 });
check(await page.locator('#toast .tbtns button').count() === 1, `build-mode screenshot on Cooking → “open in Flowers” toast: ${await page.locator('#toast .msg').textContent()}`);
await checkCyr('flowers toast');
await page.locator('#toast .tbtns button').click();
await page.waitForFunction(() => state.tab === 'flowers' && flState.shot && !flState.shot.busy && document.querySelectorAll('#flShot .flcell').length > 0, null, { timeout: 120000 });
await page.waitForFunction(() => document.querySelectorAll('#flList .flcard').length > 0, null, { timeout: 30000 });
const fb = await page.evaluate(() => {
  const cells = flState.shot.cells, fl = cells.filter(c => c.flowerOf);
  const want = [50195, 50201, 50203, 50205, 50308];  // первый ряд: белая лилия, розовая/синяя/бирюзовая чайная роза, жёлтая маргаритка
  const shown = [...document.querySelectorAll('#flShot .flcell:not(.other):not(.unsure) .nm')].map(e => e.textContent);
  return { kind: flState.shot.kind, n: cells.length, fl: fl.length, ok: want.every(f => fl.some(c => c.flowerOf === f)),
           names: want.map(f => FL.byFlower.get(f).name).every(n => shown.includes(n)), first: shown.slice(0, 6),
           order: fl.slice(0, 5).map(c => [c.row, c.col]).join(' '), pairsOk: document.querySelectorAll('#flList .flcard.ok').length };
});
check(fb.kind === 'build' && fb.n === 56 && fb.fl >= 15 && fb.ok && fb.names, `flowers: build screenshot → ${fb.n} cells, ${fb.fl} flowers, names shown: ${fb.first.join(' | ')}`);
check(fb.order === '0,8 0,9 0,10 0,11 0,12', `flowers: cells keep the game order (${fb.order})`);
check(fb.pairsOk >= 1, `flowers: pairs you can plant now are highlighted (${fb.pairsOk})`);
await shot('flowers'); await checkCyr('flowers'); await checkLayout('flowers');
await paste('flower_hotbar');
await page.waitForFunction(() => flState.shot && !flState.shot.busy && flState.shot.kind === 'hotbar', null, { timeout: 60000 });
const hb = await page.evaluate(() => ({ n: flState.shot.cells.length, counts: flState.shot.cells.map(c => c.count).join(','),
  first: FL.byFlower.get(flState.shot.cells[0].flowerOf)?.en.flower, txt: $('#flShot').innerText.slice(0, 200) }));
check(hb.n === 5 && hb.counts === '3,1,3,2,4' && hb.first === 'Blue Mooncycle Rose', `flowers: planting bar → ${hb.n} cells, counts ${hb.counts}, first ${hb.first}`);
await checkCyr('flowers hotbar');
if (await page.locator('#flShot .flcell.unsure [data-fi]').count()) {
  await page.locator('#flShot .flcell.unsure [data-fi]').first().click(); await wait(500);
  check(await page.locator('#flShot .flcell.unsure').count() === 0, 'flowers: answering “check what this is” names the cell');
}
await page.evaluate(() => { $('#flList details') && ($('#flList details').open = true); }); await wait(200);
check(await page.locator('#flList .flgrid img').count() >= 6, 'flowers: bed layout diagram shows parent icons');
await checkCyr('flowers layout');
await page.click('#flViews [data-v=plants]'); await wait(400);
check(await page.locator('#flList .flplant').count() >= 90, `flowers: “plants” view lists ${await page.locator('#flList .flplant').count()}`);
await shot('flowers_plants'); await checkCyr('flowers plants'); await checkLayout('flowers plants');
await page.click('#flViews [data-v=pairs]'); await wait(300);
await page.fill('#flSearch', await page.evaluate(() => FL.byFlower.get(56242).name)); await wait(400);
check(await page.locator('#flList .flcard').count() >= 1 && await page.locator('#flList .flcard').count() <= 4, `flowers: search by flower name (${await page.locator('#flList .flcard').count()})`);
await page.fill('#flSearch', ''); await wait(200);

// ---- «Сад» → «Овощи»: «Цвета для урожая» из «Цветов» открывает общий блок в «Овощах»
await page.click('#flViews [data-v=crops]');
await page.waitForFunction(() => state.tab === 'crops' && typeof CR !== 'undefined' && CR && document.querySelectorAll('#crList .flmut').length > 0, null, { timeout: 30000 });
check(await page.locator('#crList .flmut').count() >= 60 && await page.locator('#tabs [data-tab=flowers][aria-selected=true]').count() === 1,
  `crops: “crop colors” in Flowers opens the Radiant colours list in Crops (${await page.locator('#crList .flmut').count()} variants, Garden tab selected)`);
check(await page.evaluate(() => [...document.querySelectorAll('#crList .flsrc')].every(e => e.children.length > 0)), 'crops: every Radiant variant shows helper plant icons');
await shot('crops_radiant'); await checkCyr('crops radiant'); await checkLayout('crops radiant');
await page.click('#crColors [data-c=yellow]'); await wait(300);
const yel = await page.locator('#crList .flcard').count();
check(yel >= 5 && yel < 17, `crops: colour filter (yellow → ${yel} crops)`);
await page.click('#crColors [data-c=""]'); await wait(200);
for (const v of ['now', 'profit', 'grades', 'layouts']) {
  await page.click(`#crViews [data-v=${v}]`); await wait(400);
  const r = await page.evaluate(v => ({
    now: document.querySelectorAll('#crNow .crnow').length, week: document.querySelectorAll('#crNow .crweek .crchip').length,
    pair: document.querySelectorAll('#crNow .crgrid img').length, seeds: CR.crops.filter(c => (lastInv || {})[c.seed_en]).length,
    cards: document.querySelectorAll('#crList .crtile').length, groups: document.querySelectorAll('#crList .crgroup').length, units: document.querySelector('#crList .crbig')?.textContent.includes('🪙'), hot: document.querySelectorAll('#crList .crtile.mk').length, tiers: document.querySelectorAll('#crList .crtier').length,
    odds: document.querySelectorAll('#crList .crodds tbody tr').length, lays: document.querySelectorAll('#crList .crlay').length,
    grids: document.querySelectorAll('#crList .crlay .crgrid').length, best: document.querySelectorAll('#crList .crlay.ok').length,
    nums: [...document.querySelectorAll('#crList .crbig b')].map(b => b.textContent) }), v);
  if (v === 'now') check(r.now >= 1 && r.week >= 3 && r.pair >= 24, `crops: “plant now” — ${r.now} cards (${r.seeds} seed kinds from the backpack), ${r.week} Greenmarket crops this/next week, 2×2 block diagram`);
  if (v === 'profit') check(r.cards === 17 && r.nums.every(n => /\d/.test(n)), `crops: income per plot for all ${r.cards} crops (${r.nums.slice(0, 3).join(', ')}…)`);
  if (v === 'profit') check(r.groups < 6 && new Set(r.nums).size === r.nums.length && r.units && r.hot === 3, `crops: equal incomes are grouped (${r.groups} groups), with units, ${r.hot} market crops highlighted`);
  if (v === 'grades') check(r.tiers === 6 && r.odds === 5, `crops: grade ladder (${r.tiers}) and chance table (${r.odds} neighbour types)`);
  if (v === 'layouts') check(r.lays === 10 && r.grids === 10 && r.best === 1, `crops: ${r.lays} bed layouts with diagrams, best marked`);
  await shot('crops_' + v); await checkCyr('crops ' + v); await checkLayout('crops ' + v);
}
// рынок: сроки посадки к периоду, подразделы одной строкой, серверный и браузерный периоды совпадают
const mk = await page.evaluate(() => {
  const w = { from: '2027-01-03 06:00:00', to: '2027-01-10 05:59:59' }, by = s => CR.bySeed.get(s), row = [...document.querySelectorAll('#crViews button')].map(b => Math.round(b.getBoundingClientRect().top));
  crSetView('now');
  return { corn: crSowing(by(120094), w), wheat: crSowing(by(30212), w), note: $('#crNow').textContent.includes('50'), when: document.querySelectorAll('#crNow .crsow small').length, rows: new Set(row).size };
});
check(mk.corn.from === '2027-01-01' && mk.corn.by === '2027-01-07' && mk.wheat.from === '2027-01-02' && mk.wheat.by === '2027-01-08' && mk.when >= 2 && mk.note,
  `crops: sowing dates for the market period (corn ${mk.corn.from}…${mk.corn.by}, wheat ${mk.wheat.from}…${mk.wheat.by})`);
if (MOBILE) check(await page.evaluate(() => [...document.querySelectorAll('#crViews button')].every(b => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.left >= 0; })) && mk.rows <= 3, `crops: every sub-section is visible on a phone (${mk.rows} rows)`);
await page.click('main[data-tab=crops] .seg [data-go=flowers]'); await wait(300);
check(await page.evaluate(() => state.tab === 'flowers' && !$('#main-flowers').classList.contains('hidden')), 'garden: Flowers / Crops switch goes back to Flowers');

// ---- каталог
await go('catalog');
await page.waitForFunction(() => document.querySelectorAll('#catList .catcard').length > 0, null, { timeout: 60000 });
console.log('catalog cards', await page.locator('#catList .catcard').count(), '|', await page.locator('#catNote').textContent());
await shot('catalog'); await checkCyr('catalog'); await checkLayout('catalog');
const firstCardY = await page.evaluate(() => Math.round(document.querySelector('#catList .catcard').getBoundingClientRect().top));
if (MOBILE) check(firstCardY < H, `catalog: first card on the first screen (y ${firstCardY})`);
check(await page.evaluate(() => !$('#catFilters').open && !$('#catSlot').getClientRects().length && !!$('#catSort').getClientRects().length), 'catalog: filters are closed, sorting stays visible');
// «ловится сейчас»: сезон по датам, время суток, погода, запрос словом, пометки
const cn = await page.evaluate(async () => {
  const U = (...a) => Date.UTC(...a), keep = state.server, by = en => CAT.items.find(x => x.en === en), out = {};
  state.server = 'europe';
  out.season = [seasonNow(U(2027, 1, 25, 4, 59)).key, seasonNow(U(2027, 1, 25, 5, 0)).key];
  const win = U(2026, 11, 30, 12), spr = U(2027, 2, 10, 12), end = U(2027, 1, 25, 4, 59, 59);
  const salmon = catchState(by('Chum Salmon'), win), back = catchState(by('Chum Salmon'), spr), moth = CAT.items.find(x => x.ws && x.ws.join() === 'Spring,Summer');
  const rainy = CAT.items.filter(x => x.ww === 'rain' && !x.wr && x.ws.includes('AllSeason'));
  out.salmon = [salmon.now, salmon.until === end, back.now, back.back === U(2027, 10, 26, 5)];
  out.spring = [catchState(moth, win).now, catchState(moth, win).back === end + 1000, catchState(moth, spr).now];
  out.rain = [rainy.length, rainy.every(x => !catchState(x, win).now), rainy.every(x => catchState(x, spr).now)];
  out.part = [dayPart(U(2026, 11, 30, 4, 59)), dayPart(U(2026, 11, 30, 5)), dayPart(U(2026, 11, 30, 17))];
  out.odds = catchOdds(by('Chum Salmon'), { ms: win });
  const d = await catchNow({ ms: win, time: 'day' }), dry = await catchNow({ ms: win, time: 'day', weather: 'dry' }), river = await catchNow({ ms: win, time: 'day', area: 'InlandRiver' });
  out.n = [d.items.length, dry.items.length, river.items.length]; out.first = !!d.items[0].until;
  out.bad = d.items.filter(({ x }) => !x.ws || x.wt === 'night' || !(x.ws.includes('AllSeason') || x.ws.includes('Winter')) || x.ww === 'rain').length;
  state.server = keep;
  return out;
});
check(cn.season.join() === 'Winter,Spring' && cn.salmon.every((x, i) => x === [true, true, false, true][i]) && cn.spring.join() === 'false,true,true' && cn.rain[0] >= 8 && cn.rain[1] && cn.rain[2] && cn.part.join() === 'night,day,night',
  `season by date, “only until” and “back on” (${JSON.stringify(cn)})`);
check(cn.bad === 0 && cn.first && cn.n[0] > cn.n[1] && cn.n[1] > cn.n[2] && cn.n[2] > 0 && cn.odds[0] > 0 && cn.odds[1] < 5, `catchNow() lists only what can be caught (day ${cn.n[0]}, dry ${cn.n[1]}, river ${cn.n[2]}, chum salmon ${cn.odds.join('–')}%)`);
await page.click('#catNow'); await wait(300);
const nb1 = await page.evaluate(async () => ({ n: document.querySelectorAll('#catList .catcard').length, want: (await catchNow()).items.length, note: $('#catNote').textContent, place: document.querySelectorAll('#catList .place').length, bar: !$('#catNowBar').classList.contains('hidden'), off: document.querySelectorAll('#catList .when.off').length, url: location.hash }));
check(nb1.bar && nb1.n === Math.min(120, nb1.want) && nb1.place === nb1.n && !nb1.off && /now=1/.test(nb1.url), `“catchable now” in one click: ${nb1.want}, place and time on every card`);
await shot('catalog_now'); await checkCyr('catalog now'); await checkLayout('catalog now');
await page.click('#catWhen [data-w=weather][data-v=dry]'); await wait(200);
check(await page.evaluate(() => catState.weather === 'dry' && $('#catWhen [data-v=dry]').classList.contains('on')), 'weather can be chosen');
await page.click('#catNow'); await wait(200);
const word = await page.evaluate(() => { const w = t('now.words').split(',')[0].trim(); const n = q => { catState.q = q; renderCatalog(); return $('#catNow').classList.contains('on') + ':' + document.querySelectorAll('#catList .catcard').length; };
  const r = { now: n(w), other: n('Mango') }; clearCat('*'); return r; });
check(word.now === 'true:' + nb1.n && word.other.startsWith('false:'), `the word “now” in the search turns the filter on (${word.now})`);
// цены блюд — оценка «от», а не 10/20/50 из таблицы; вещи с будущей датой продажи
const cd = await page.evaluate(() => {
  const d = CAT.items.filter(x => x.kind === 'dish' && x.sell_from), r = new Map(lastResult.all.map(x => [x.name, x])), same = d.filter(x => r.get(x.en)?.price_kind === 'from');
  Object.assign(catState, { kind: 'dish', sort: 'sell' }); renderCatalog();
  const s = [...document.querySelectorAll('#catList [data-cat]')].map(c => CAT.items[+c.dataset.cat].sell || 0);
  clearCat('*');
  const f = CAT.items.filter(x => x._from), sp = f.find(x => x.en === 'Spring Renewal Mamianqun' ); openCatItem(sp || f[0]); const dlg = $('#dlg').innerText.toLowerCase().includes(t('sale_from', { d: dayText((sp || f[0])._from) }).toLowerCase()); $('#dlg').close();
  const past = CAT.items.flatMap(x => x.shop || []).filter(o => o.to && srvTime(o.to) < Date.now()).length;
  return { n: d.length, same: same.length, ok: same.every(x => r.get(x.en).price === x.sell), desc: s.every((x, i) => !i || x <= s[i - 1]), future: f.length, dlg, past };
});
check(cd.n > 100 && cd.same > 20 && cd.ok && cd.desc, `catalog: dish prices are the “from” estimate, as in recipes (${cd.n} dishes, ${cd.same} compared)`);
if (new Date() < new Date('2027-01-25')) check(cd.future === 6 && cd.dlg && !cd.past, `catalog: ${cd.future} items on sale later show the date`);
await wait(400);  // закрытое окно убирает свою запись из истории
// окна каталога: по одной вещи каждого вида + одежда со соседской версией, существо, блюдо
const picks = await page.evaluate(() => {
  const seen = new Set(), out = [];
  CAT.items.forEach((x, i) => { if (!seen.has(x.kind)) { seen.add(x.kind); out.push(i); } });
  const extra = [CAT.items.findIndex(x => x.twin), CAT.items.findIndex(x => x.nb?.own), CAT.items.findIndex(x => x.where),
                 CAT.items.findIndex(x => x.diy), CAT.items.findIndex(x => x.react?.dislike?.some(n => n.includes('('))),
                 CAT.items.findIndex(x => x.get?.length > 2), CAT.items.findIndex(x => x.en === 'Mango')];
  return [...out, ...extra.filter(i => i >= 0)];
});
for (const i of picks) {
  await page.evaluate(i => openCatItem(CAT.items[i]), i); await wait(150);
  if (await page.locator('#catUses').count()) { await page.click('#catUses summary'); await wait(700); }
  await checkCyr(`catalog dialog #${i}`);
  if (i === picks[0]) await shot('catdialog');
  await page.keyboard.press('Escape');
}
// «Назад» при открытом окне закрывает окно и не меняет вкладку (поиск 2, N5)
await page.locator('#catList .catcard').first().click(); await wait(300);
await page.goBack(); await wait(500);
const back = await page.evaluate(() => ({ open: $('#dlg').open, tab: state.tab }));
check(!back.open && back.tab === 'catalog', `Back closes the item dialog first (open ${back.open}, tab ${back.tab})`);
const mangoUses = await page.evaluate(async () => { const x = CAT.items.find(x => x.en === 'Mango'); openCatItem(x); $('#catUses').open = true; await fillUses(x); const n = document.querySelectorAll('#catUsesList [data-dish]').length; $('#dlg').close(); return n; });
check(mangoUses === 38, `catalog: Mango dialog lists ${mangoUses} recipes (want 38)`);
for (const k of ['clothing', 'furniture', 'creature']) {
  await page.locator(`#catKinds [data-k=${k}]`).click(); await wait(300);
  await checkCyr(`catalog ${k}`); await checkLayout(`catalog ${k}`);
}
await page.click('#catActive [data-catclear="*"]'); await wait(300);
// фильтр «подарки» работает и до, и после выбора соседа (раньше его id совпадал с подсказкой)
const dupIds = await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(e => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); });
check(!dupIds.length, `no duplicate ids (${dupIds.join(', ') || 'none'})`);
await page.evaluate(() => { $('#catFilters').open = true; });
const total0 = await page.evaluate(() => $('#catNote').textContent);
await page.selectOption('#catGift', 'no'); await wait(300);
const giftNo = await page.evaluate(() => $('#catNote').textContent);
await page.selectOption('#catNb', { index: 1 }); await wait(900);
const giftF = await page.evaluate(() => ({ opts: $('#catGift').options.length, vis: !!$('#catGift').getClientRects().length }));
check(giftNo !== total0 && giftF.opts === 3 && giftF.vis, `catalog gift filter works and stays after choosing a neighbor (${giftNo})`);
await checkCyr('catalog gift filter');
await page.click('#catActive [data-catclear="*"]'); await wait(300);
// ранжирование
const q = async s => page.evaluate(s => { catState.q = s; renderCatalog(); const f = [...document.querySelectorAll('#catList [data-cat]')].map(c => CAT.items[+c.dataset.cat]);
  return { n: searchAll(CAT.items, prepQuery(s)).found.length, en: f.slice(0, 3).map(x => x.en), name: f.slice(0, 3).map(x => x.name), hints: $('#catHints').textContent, typo: $('#catTypo').textContent }; }, s);
const rank = [
  ['Mango', r => r.en[0] === 'Mango'], ['Silver Pacu', r => r.en[0] === 'Silver Pacu'], ['Pacy', r => /Pacu/.test(r.en[0]) && /Pacu/.test(r.en[1])],
  ['Ｍａｎｇｏ', r => r.en[0] === 'Mango'], ['strawberries', r => r.en[0] === 'Strawberry'], ['mangos', r => r.en[0] === 'Mango'],
  ['strawbery', r => r.en[0] === 'Strawberry' && !!r.typo],
];
if (LANG === 'jp') rank.push(['まんごー', r => r.en[0] === 'Mango'], ['ﾏﾝｺﾞｰ', r => r.en[0] === 'Mango'], ['いちご', r => r.en[0] === 'Strawberry'],
  ['うに', r => /Urchin/.test(r.en[0])], ['冬', r => r.n > 20], ['靴', r => /靴/.test(r.hints)]);
if (LANG === 'chs') rank.push(['缇卡', r => /缇卡/.test(r.hints)], ['鞋子', r => /鞋子/.test(r.hints)], ['家具', r => /家具/.test(r.hints)],
  ['蛋糕', r => !/^菜谱/.test(r.name[0])], ['圣诞树', r => r.n > 0], ['冬天', r => r.n > 20]);
if (LANG === 'ru') rank.push(
  ['манго', r => r.en[0] === 'Mango'], ['паку', r => r.en[0] === 'Silver Pacu' && r.n <= 3], ['серебрестый паку', r => r.en[0] === 'Silver Pacu' && !!r.typo],
  ['ёж', r => r.n > 0 && r.n < 20 && /urchin/i.test(r.en[0])], ['еж', r => r.n < 20], ['клубнику', r => r.n > 0 && /клубник/i.test(r.name[0])],
  ['очки', r => /(^|\s)очки/i.test(r.name[0])], ['тапки', r => r.n > 0], ['обувь', r => r.n > 20], ['Тика', r => /Тика/.test(r.hints)],
  ['Гленн', r => /Гленн/.test(r.hints)], ['река', r => r.n > 0 && !/^Перекати/.test(r.name[0])], ['зима', r => r.n > 20], ['ёлка', r => true],
  ['клубнику', r => r.name[0] === 'Клубника'], ['рыбы', r => r.n >= 100], ['ежа', r => /urchin/i.test(r.en[0])],
  ['Тика', r => !/^Карта идей/.test(r.name[0])]);
for (const [s, ok] of rank) { const r = await q(s); check(ok(r), `catalog “${s}” → ${r.n}: ${r.name.join(' | ')}`); }
await page.evaluate(() => { catState.q = ''; renderCatalog(); });
// данные каталога: сезоны и место переведены, «где взять» без дублей, числа с разделителями (поиск 2, N1, N11; аудит 3, 4.13)
const data = await page.evaluate(() => {
  const pacu = CAT.items.find(x => x.en === 'Silver Pacu'), names = Object.values(CAT.meta.srcs).map(v => v.name);
  return { seasons: Object.values(CAT.meta.seasons).join(' '), where: Object.values(pacu.where || {}).join(' '), dupSrc: names.filter((n, i) => names.indexOf(n) !== i),
           note: $('#catNote').textContent, fmt: new Intl.NumberFormat(LOCALE).format(CAT.items.length) };
});
check(!/空洞|充实|松散|紧凑/.test(data.seasons), `catalog seasons: ${data.seasons}`);
if (['chs', 'cht', 'jp', 'kr', 'th'].includes(LANG)) check(!/[A-Za-z]{3,}/.test(data.where), `Silver Pacu “where” is translated: ${data.where}`);
if (LANG === 'en') check(/^River/.test(data.where), `EN habitat is capitalized: ${data.where}`);
check(!data.dupSrc.length, `“where to get” has no duplicate names (${data.dupSrc.join(', ') || 'none'})`);
check(data.note.includes(data.fmt), `catalog counts use the locale's number format (${data.fmt}): ${data.note}`);
// пустой результат с объяснением; L-размер и обувь
const empty = await page.evaluate(() => {
  const fit = [...$('#catFit').options].map(o => o.value).find(v => /Дорджеланг|Dorjelang/.test(v)) || $('#catFit').options[1].value;
  const shoes = Object.keys(CAT.slots).find(s => /Обувь|Shoes/.test(s)) || Object.keys(CAT.slots)[0];
  Object.assign(catState, { kind: 'clothing', fit, slot: shoes }); syncCatControls(); renderCatalog();
  return { text: $('#catList').innerText, tips: document.querySelectorAll('#catList [data-catclear]').length };
});
console.log('empty state:', empty.text.replace(/\s+/g, ' ').slice(0, 200));
check(empty.tips >= 2, 'empty catalog result explains which filter to remove');
await checkCyr('catalog empty');
await page.click('#catList [data-catclear="*"]'); await wait(300);
check(await page.evaluate(() => !catState.fit && !catState.slot), 'reset all clears catalog filters');
// состояние в адресе
await page.evaluate(() => { catState.kind = 'furniture'; renderCatalog(); });
check(/#catalog\?.*kind=furniture/.test(page.url()), `catalog state in URL hash (${page.url().split('#')[1]})`);

// ---- «Астровояж»: список, фильтры, окна предмета и островка, «хочу найти» с маршрутом, отметки в IndexedDB, связь с каталогом
await go('astro');
await page.waitForFunction(() => typeof AS !== 'undefined' && AS && document.querySelectorAll('#asList .ascard').length > 0, null, { timeout: 30000 });
const asNav = await page.evaluate(() => ({ sel: $$('#tabs [aria-selected=true]').map(b => b.dataset.tab).join(), seg: !!$('#main-astro .phoneseg').getClientRects().length,
  cards: document.querySelectorAll('#asList .ascard').length, icons: document.querySelectorAll('#asList .ascard img').length }));
while (await page.isVisible('#asMore')) await page.click('#asMore');
Object.assign(asNav, await page.evaluate(() => ({ cards: document.querySelectorAll('#asList .ascard').length, icons: document.querySelectorAll('#asList .ascard img').length })));
check(asNav.cards === 335 && asNav.icons === 335, `astro: all ${asNav.cards} voyage items listed with icons (${asNav.icons})`);
check(MOBILE ? asNav.sel === 'catalog' && asNav.seg : asNav.sel === 'astro' && !asNav.seg,
  `astro: ${MOBILE ? 'phone — Catalog tab selected, Catalog / Starsea Voyage switch shown' : 'own tab selected, no inner switch'} (${asNav.sel})`);
await shot('astro'); await checkCyr('astro'); await checkLayout('astro');
const asQ = { ru: 'нерка', chs: '红鲑', jp: 'ベニザケ', de: 'Rotlachs' }[LANG] || 'Sockeye';
await page.fill('#asSearch', asQ); await wait(400);
const asFirst = await page.evaluate(() => { const c = $('#asList [data-as]'); return c ? +c.dataset.as : 0; });
check(asFirst === 41018, `astro: search “${asQ}” finds Sockeye Salmon first (${asFirst})`);
await page.fill('#asSearch', ''); await wait(300);
await page.evaluate(() => { $('#asFilters').open = true; });
await page.click('#asGroups [data-g=fish]'); await page.click('#asZones [data-z="2"]'); await page.click('#asExcl'); await wait(300);
const asF = await page.evaluate(() => [...document.querySelectorAll('#asList [data-as]')].map(c => AS.byId.get(+c.dataset.as)));
check(asF.length >= 10 && asF.every(x => x.grp === 'fish' && x.excl && x.zones.includes(2)), `astro: fish + H84 + voyage-only filter → ${asF.length} items`);
await checkCyr('astro filters'); await checkLayout('astro filters');
await page.click('#asList [data-asreset]').catch(() => {}); await page.evaluate(() => { Object.assign(asState, { grp: '', zone: 0, excl: false }); renderAstro(); });
await page.evaluate(() => openAsItem(41018)); await wait(300);
const asDlg = await page.evaluate(() => ({ zones: document.querySelectorAll('#dlg .asdlg h3').length, isl: document.querySelectorAll('#dlg .asisls [data-isl]').length,
  txt: $('#dlg .aswhere').textContent, cat: !!$('#dlg [data-ascat]') }));
check(asDlg.zones === 3 && asDlg.isl >= 10 && /7[.,]5/.test(asDlg.txt) && asDlg.cat, `astro: Sockeye Salmon card — ${asDlg.zones} zones, ${asDlg.isl} islet links, chance by level, link to Catalog`);
await shot('astro_item'); await checkCyr('astro item dialog');
await page.locator('#dlg .asisls [data-isl="87"]').first().click(); await wait(300);
const lv = async q => { await page.click(`#dlg .aslv [data-lv="${q}"]`); await wait(200);
  return page.evaluate(() => [...document.querySelectorAll('#dlg .asirow')].find(r => r.querySelector('[data-asitem="41018"]'))?.querySelector('.flmeta').textContent || ''); };
const l0 = await lv(0), l2 = await lv(2);
check(/0[.,]5/.test(l0) && /7[.,]5/.test(l2), `astro: islet level switch changes the chance (lv0 “${l0.trim()}”, lv2 “${l2.trim()}”)`);
await shot('astro_islet'); await checkCyr('astro islet dialog');
await page.keyboard.press('Escape'); await wait(200);
await page.evaluate(() => { asMarks.want.clear(); asMarks.found.clear(); for (const id of [41018, 41021, 44155, 52070]) asToggle('want', id, true); });
await page.click('#asViews [data-v=wish]'); await wait(300);
const wish = await page.evaluate(() => ({ chips: document.querySelectorAll('#asWish .aschip').length, routes: document.querySelectorAll('#asWish .asroute').length,
  best: $('#asWish .asroute.ok b')?.textContent, plan: document.querySelectorAll('#asWish .asroute.ok .asplan li').length }));
check(wish.chips === 4 && wish.routes >= 2 && wish.plan >= 1, `astro: wish list → ${wish.routes} zones ranked, best “${wish.best}” with ${wish.plan} islet(s)`);
await shot('astro_wish'); await checkCyr('astro wish'); await checkLayout('astro wish');
await page.locator('#asWish [data-found="41021"]').click(); await wait(300);
check(await page.evaluate(() => document.querySelectorAll('#asWish .aschip').length === 3 && !!$('#asDone .aschip.got')), 'astro: “found ✓” moves the item to the found list');
await checkCyr('astro found toast');
await page.click('#asViews [data-v=zones]'); await wait(300);
check(await page.locator('#asIslands .asisl').count() === 12, `astro: zone view lists 12 islets (${await page.locator('#asIslands .asisl').count()})`);
await shot('astro_zones'); await checkCyr('astro zones'); await checkLayout('astro zones');
await page.reload();
await page.waitForFunction(() => typeof AS !== 'undefined' && AS, null, { timeout: 30000 }); await wait(300);
const kept = await page.evaluate(() => ({ want: asMarks.want.size, found: [...asMarks.found].join() }));
check(kept.want === 4 && kept.found === '41021', `astro: wish list and “found” survive a reload (IndexedDB: ${kept.want} wanted, found ${kept.found})`);
await page.evaluate(() => asSetView('items'));
await go('catalog');
await page.waitForFunction(() => typeof CAT !== 'undefined' && CAT, null, { timeout: 60000 });
await page.evaluate(() => openCatItem(CAT.items.find(x => x.en === 'Sockeye Salmon'))); await wait(300);
check(await page.locator('#dlg [data-goastro]').count() === 1, 'catalog: item dialog has “Where on the Starsea Voyage”');
await page.click('#dlg [data-goastro]');
await page.waitForFunction(() => state.tab === 'astro' && $('#dlg').open && $('#dlg .asdlg')?.dataset.item === '41018', null, { timeout: 10000 });
check(true, 'catalog → Starsea Voyage opens the item card');
await page.keyboard.press('Escape'); await wait(300);
check(await page.evaluate(() => state.tab === 'astro' && !$('#dlg').open), 'astro: closing the card stays on the Starsea Voyage tab');

// ---- новый снимок по вкладке: старый скриншот той же вкладки заменяется, другие остаются
await go('cook');
const before = await page.evaluate(() => { const s = state.shots.find(s => s.tab === 'plants') || state.shots[1]; s.time -= 40 * 60 * 1000; s.hash = null; return { n: state.shots.length, tab: s.tab, id: s.id }; });
await paste('crops');
await page.waitForFunction(id => !state.shots.some(s => s.id === id) && state.shots.every(s => !s.scanning), before.id, { timeout: 120000 }); await wait(800);
const after = await page.evaluate(id => ({ n: state.shots.length, old: state.shots.some(s => s.id === id), tabs: state.shots.map(s => s.tab).join(','), toast: $('#toast .msg').textContent }), before.id);
check(after.n === before.n && !after.old, `new “${before.tab}” screenshot replaces the old one only (${after.tabs})`);
await checkCyr('replaced toast');
await page.locator('#toast .tbtns button').first().click(); await wait(600);
check(await page.evaluate(([n, id]) => state.shots.length === n && state.shots.some(s => s.id === id), [before.n, before.id]), '“keep the old one” restores it instead of the new one'); await page.evaluate(() => state.shots.forEach(s => { s.time = Date.now(); }));

// ---- повторный снимок той же вкладки через минуту обновляет количества, а не складывает; другая страница прокрутки остаётся
await page.evaluate(() => { const s = state.shots.filter(s => s.tab === 'plants'); state.shots = state.shots.filter(x => x.tab !== 'plants' || x === s.at(-1)); state.shots.forEach(x => { x.hash = null; }); state.used = {}; state.history = []; recalc(); });
await wait(800);
const inv0 = await page.evaluate(() => { const i = inventory(); state.used = { Apple: 1 }; return { Mango: i.Mango, Apple: i.Apple, Wildgrass: i.Wildgrass, stone: i.Stone }; });
let mode = 'retake';
await page.route('**/scan?*', async r => {
  const res = await r.fetch(), j = await res.json();
  if (mode === 'retake') {  // манго 52, яблок меньше, помидор кончился — ячейки сдвинулись
    j.cells = j.cells.filter(c => c.name !== 'Tomato').map(c => c.name === 'Mango' ? { ...c, count: 52 } : c.name === 'Apple' ? { ...c, count: 2 } : c);
  } else {  // следующая страница: последний ряд прошлой и новые предметы
    const other = await page.evaluate(() => allNames.filter(x => x.kind === 'material' && !(x.name in inventory())).slice(0, 12).map(x => x.name));
    j.cells = [...j.cells.slice(-4), ...j.cells.slice(0, 12).map((c, i) => ({ ...c, name: other[i], count: 3, sure: true }))];
  }
  await r.fulfill({ response: res, json: j });
});
const plantShots = () => page.evaluate(() => state.shots.filter(s => s.tab === 'plants').length);
await paste('crops'); await wait(300); await page.waitForFunction(() => state.shots.every(s => !s.scanning), null, { timeout: 60000 }); await wait(500);
const re = await page.evaluate(() => { const i = inventory(); return { Mango: i.Mango, Apple: i.Apple, Tomato: i.Tomato, Wildgrass: i.Wildgrass }; });
check(re.Mango === 52 && re.Apple === 2 && !re.Tomato && re.Wildgrass === inv0.Wildgrass && await plantShots() === 1,
  `retaken tab updates counts instead of adding (mango ${inv0.Mango} → ${re.Mango}, apple ${re.Apple}, tomato ${re.Tomato ?? 0})`);
await page.locator('#toast .tbtns button').first().click(); await wait(500);
check(await plantShots() === 1 && await page.evaluate(n => baseInventory().Mango === n, inv0.Mango), 'retaken tab: “keep the old one” brings the previous amounts back');
await page.evaluate(() => { const s = state.shots.filter(s => s.tab === 'plants'); state.shots = state.shots.filter(x => x !== s[1]); state.used = {}; state.shots.forEach(x => { x.hash = null; }); recalc(); });
mode = 'page2'; await wait(400);
const pg0 = await page.evaluate(() => inventory());
await paste('crops'); await wait(300); await page.waitForFunction(() => state.shots.every(s => !s.scanning), null, { timeout: 60000 }); await wait(500);
const pg = await page.evaluate(b => { const i = inventory(); return { same: Object.keys(b).every(n => i[n] === b[n]), more: Object.keys(i).length - Object.keys(b).length }; }, pg0);
check(pg.same && pg.more === 12 && await plantShots() === 2, `next scrolled page is added, shared row is not doubled (${pg.more} new items)`);
await page.unroute('**/scan?*');
await page.evaluate(() => { const s = state.shots.filter(s => s.tab === 'plants'); state.shots = state.shots.filter(x => x !== s[1]); state.used = {}; state.history = []; recalc(); }); await wait(500);
// несуществующее название не становится предметом, похожие предлагаются
await page.evaluate(() => { $('#invBox').open = true; });
await page.fill('#addName', LANG === 'ru' ? 'мнго' : 'Mngo'); await page.click('#addBtn'); await wait(200);
const sug = await page.evaluate(() => ({ s: [...document.querySelectorAll('.addrow [data-sug]')].map(b => b.dataset.sug), bad: Object.keys(state.extras) }));
check(sug.s.includes('Mango') && !sug.bad.some(n => /мнго|mngo/i.test(n)), `unknown item name is not accepted, suggestions: ${sug.s.join(', ')}`);
await checkCyr('unknown name');
await page.click('.addrow [data-sug="Mango"]'); await wait(300);
check(await page.evaluate(() => state.extras.Mango === 1 && !document.querySelector('.addrow .suggest')), 'picking a suggestion adds the item');
// карточка предмета из инвентаря, а из неё — правка количества
await page.locator('#inv [data-item="Mango"]').first().click(); await wait(700);
check(await page.evaluate(() => $('#dlg').open && $('#dlgTitle').textContent === label('Mango') && !!$('#dlg [data-myqty=Mango]')), 'an item name in the inventory opens its card');
await page.keyboard.press('Escape'); await wait(300);
await page.evaluate(() => { state.extras = {}; recalc(); });
const teachBad = await page.evaluate(async () => (await fetch('/teach', { method: 'POST', body: JSON.stringify({ name: 'коралловая вет', patch: '' }) })).json());
check(teachBad.ok === false, 'server refuses to learn an unknown name');

// ---- отметки не теряются: перезагрузка сразу после «Готово», второе окно, файл мимо рамки, запрос с чужого сайта
await wait(900);
await page.evaluate(() => { const d = lastResult.all.find(canCook); window.__d = d.name; const p = d.picks.map(p => p.name); pushHistory({ k: 'dish', name: d.name, n: 1 }, p); recalc(); });
await page.reload(); await page.waitForFunction(() => typeof lastResult !== 'undefined' && lastResult && lastResult.hasInv, null, { timeout: 30000 });
check(await page.evaluate(() => state.history.length === 1 && Object.values(state.used).some(x => x > 0) && state.shots.length === 3), 'reload right after “Done” keeps the entry and the ingredients used');
const page2 = await ctx.newPage(); await page2.goto(BASE); await page2.waitForFunction(() => typeof lastResult !== 'undefined' && lastResult && lastResult.hasInv, null, { timeout: 30000 });
await page2.evaluate(() => { const d = lastResult.all.find(canCook); pushHistory({ k: 'dish', name: d.name, n: 1 }, d.picks.map(p => p.name)); recalc(); }); await wait(900);
const w1 = await page.evaluate(() => state.history.length);
await page.evaluate(() => { const d = lastResult.all.find(canCook); pushHistory({ k: 'dish', name: d.name, n: 1 }, d.picks.map(p => p.name)); recalc(); }); await wait(900);
const w2 = await page2.evaluate(() => [state.history.length, state.shots.length]); await page2.close();
check(w1 === 2 && w2[0] === 3 && w2[1] === 3, `two windows share the journal (${w1}, ${w2[0]})`);
await go('triage');
const dropped = await page.evaluate(() => { const f = (n, ty) => { const dt = new DataTransfer(); dt.items.add(new File(['x'], n, { type: ty })); const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }); document.querySelector('#triList').dispatchEvent(e); return e.defaultPrevented; };
  return { pdf: f('a.pdf', 'application/pdf'), msg: $('#toast .msg').textContent === t('need_media') }; });
check(dropped.pdf && dropped.msg, 'a file dropped anywhere does not leave the page; wrong type is explained');
const foreign = await (await ctx.request.post(BASE + 'cook', { headers: { Origin: 'https://example.com' }, data: '{}' })).status();
check(foreign === 403, `requests from other sites are refused (${foreign})`);
await go('cook'); await page.evaluate(() => { state.used = {}; state.history = []; recalc(); }); await wait(800);
await page.evaluate(() => { IDBObjectStore.prototype.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new Error('quota'); }; save(); }); await wait(700);
check(await page.isVisible('#saveFail'), 'storage failure is shown to the player'); await checkCyr('save failed');
await page.evaluate(() => { IDBObjectStore.prototype.put = IDBObjectStore.prototype.__put; }); await page.click('#saveRetry'); await wait(700);
check(!(await page.isVisible('#saveFail')), 'storage failure bar hides after a successful retry');

// ---- неудачный снимок и ход распознавания видны на любой вкладке; удалённый снимок возвращается с правками
expectErrors = true; await go('today'); await wait(800);
await page.route('**/scan?*', async r => { await new Promise(ok => setTimeout(ok, 700)); await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Boom"}' }); });
await page.evaluate(() => { const c = new OffscreenCanvas(300, 200); c.getContext('2d').fillRect(0, 0, 300, 200); c.convertToBlob().then(b => addShot(new File([b], 'x.png', { type: 'image/png' }))); }); 
const busyB = await page.waitForFunction(() => !!$('#invBar .busybar'), null, { timeout: 5000 }).then(() => true, () => false); await page.waitForFunction(() => state.shots.every(s => !s.scanning)); await wait(400);
console.log('scan fail', busyB, await page.evaluate(() => $('#toast .msg').textContent + '|' + $('#toast .tbtns').textContent));
check(busyB && await page.evaluate(() => /Boom/.test($('#toast .msg').textContent) && $('#toast .tbtns button').textContent === t('retry')), 'scan progress and failure are shown on Today');
await page.unroute('**/scan?*'); expectErrors = false; await page.evaluate(() => { state.shots = state.shots.filter(s => s.st && s.st.n); $('#toast').classList.add('hidden'); renderShots(); });
check(await page.evaluate(() => !!$('#invBar .pick')), 'the screenshot can be renewed from any section');
await go('cook'); const n0 = await page.evaluate(() => { folds.inSec = true; renderCookBar(); return [state.shots.length, Object.keys(inventory()).length]; });
await page.locator('#shots [data-rm]').first().click(); await wait(500); const n1 = await page.evaluate(() => state.shots.length); await page.locator('#toast .tbtns button').first().click(); await wait(500);
check(n1 === n0[0] - 1 && await page.evaluate(n => state.shots.length === n[0] && Object.keys(inventory()).length === n[1], n0), 'a removed screenshot can be brought back');
// компостер не берёт сегодняшние подарки и запас мастерской; «уже есть» убирает существо из «Сегодня»
const cpT = await page.evaluate(async () => {
  const b = { inventory: { 'Broken Seashell': 70, 'Indigo Beetle': 1 }, target: 'maturity', size: 50, keep: 0, no_rare: true, protect_food: true, level: 8, missing_neighbors: [], farm_level: 10 };
  const a = await api('/compost', b), c = await api('/compost', { ...b, use_reserve: true }), n = (r, k) => (r.picks.find(p => p.name === k) || {}).count || 0;
  return [n(a, 'Broken Seashell'), n(c, 'Broken Seashell'), n(a, 'Indigo Beetle')];
});
check(cpT[0] <= 10 && cpT[1] > 10 && cpT[2] === 0, `composter leaves the DIY reserve and today's gifts alone (${cpT})`);
await go('today'); await wait(1500);
const have0 = await page.evaluate(() => +document.querySelector('#tdCatch [data-tditem]').dataset.tditem); await page.locator('#tdCatch [data-tditem]').first().click(); await wait(300); await page.click('#dlgHave'); await page.keyboard.press('Escape'); await wait(1500);
check(await page.evaluate(i => !document.querySelector(`#tdCatch [data-tditem="${i}"]`), have0), 'today: “already have it” hides the creature');
await page.evaluate(i => { asToggle('found', CAT.items[i].id, false); asMarks.want.clear(); loadToday(); }, have0); await go('cook');

// ---- разделы не спорят: меню бережёт подарки, срок посадки один, пара на грядке сажается в один день, числа видны целиком
const agree = await page.evaluate(async () => {
  const b = { ...giftReq(), level: 8, missing_neighbors: [] }, g = await api('/gifts', b), n0 = g.plan.filter(e => e.choice).length;
  const m = await api('/menu', { ...b, learned: [], keep_gifts: true }), left = { ...inventory() }; m.dishes.forEach(d => d.picks.forEach(p => p.forEach(x => { left[x.name]--; })));
  const g2 = await api('/gifts', { ...b, inventory: left }); await fetchCrops();
  const pairs = CR.crops.map(c => [c, crPartner(c)]).filter(([a, b]) => b).filter(([a, b]) => { const w = c => { const w = [crWeek(), crWeek(1)].find(w => w && crWeekSeeds(w).includes(c.seed)); return w && crSowing(c, w); }, A = w(a), B = w(b); return A && B && (A.from > B.by || B.from > A.by); });
  return { n0, n1: g2.plan.filter(e => e.choice).length, sum: m.dishes.every(d => menuMix(d.picks).reduce((a, x) => a + x[1], 0) === d.count), pairs: pairs.length, seeds: plantWhen('Corn Seeds') === (() => { const c = CR.crops.find(c => c.seed_en === 'Corn Seeds'), w = [crWeek(), crWeek(1)].find(w => w && crWeekSeeds(w).includes(c.seed)); return w ? `${t('rec.market')}: ${crSowText(c, w)}` : ''; })() };
});
check(agree.n1 >= agree.n0 && agree.sum && !agree.pairs && agree.seeds, `sections agree: menu keeps today's gifts, bed pairs share a planting day (${JSON.stringify(agree)})`);
await page.evaluate(() => { $('#invBox').open = true; state.invKind = ''; renderInventory(inventory()); });
check(await page.evaluate(() => [...document.querySelectorAll('#inv input[type=number]')].every(i => i.scrollWidth <= i.clientWidth + 1)), 'inventory: amounts are not cut off');

// ---- числа продажи, быстрый F5, скрытые вопросы, приготовленное в подарок, лимит после очистки журнала
await page.evaluate(() => { state.used = {}; state.history = []; recalc(); }); await go('triage'); await wait(1500);
const bad = await page.evaluate(async () => {
  state.extras.Mango = 100; await loadTriage(); const row = [...document.querySelectorAll('.trow')].find(r => r.querySelector('[data-sold="Mango"]')), i = row.querySelector('[data-soldn]'), b = row.querySelector('[data-sold]'), out = [];
  for (const v of ['', '0', '1.5', '99999']) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); out.push(b.disabled); b.click(); }
  const h0 = state.history.length; i.value = '3'; i.dispatchEvent(new Event('input', { bubbles: true })); const sum = row.querySelector('.tv b').textContent; b.click();
  const h = state.history.at(-1); delete state.extras.Mango; return { out, h0, n: h.h.n, picks: h.picks.length, v: h.h.v, sum };
});
check(bad.out.every(Boolean) && bad.h0 === 0 && bad.n === 3 && bad.picks === 3 && bad.sum.startsWith(String(bad.v)), `selling: bad amounts are refused, a part is sold exactly (${JSON.stringify(bad)})`);
await page.evaluate(() => { undoHistory(); recalc(); }); await wait(900);
const cellT = await page.evaluate(() => { const s = state.shots.find(s => s.cells.some(c => c.chosen === 'Mango')), i = s.cells.findIndex(c => c.chosen === 'Mango'), c = s.cells[i], was = c.count; shotView = { id: s.id, i: -1 }; setCell(c, { count: 41 }, ''); return [s.id, i, was]; });
await wait(60); await page.reload(); await page.waitForFunction(() => typeof lastResult !== 'undefined' && lastResult && lastResult.hasInv, null, { timeout: 30000 });
check(await page.evaluate(([id, i]) => state.shots.find(s => s.id === id).cells[i].count === 41, cellT), 'a corrected cell survives an immediate reload');
await page.evaluate(([id, i, was]) => { shotView = { id, i: -1 }; setCell(state.shots.find(s => s.id === id).cells[i], { count: was }, ''); }, cellT); await wait(900);
await go('cook'); const hid = await page.evaluate(() => { const b = $('#unsureBox'), was = b.style.display; b.style.display = 'none'; const n = answerLog.length; $('#lvlChip').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })); b.style.display = was; return answerLog.length === n; });
check(hid, 'number keys do not answer a hidden question');
const made = await page.evaluate(async () => {
  const b = { inventory: { Apple: 0 }, level: 8, missing_neighbors: [], gifted: {}, picked: {} }, p = async made => (await api('/gifts', { ...b, made })).plan.filter(e => e.choice);
  const a = await p({ 'Aromatic Fruit Tea': 1 }), z = await p({}); return { n: a.length, z: z.length, c: a[0] && a[0].choice };
});
check(made.n === 1 && made.z === 0 && made.c.made && made.c.picks.length === 0 && !made.c.cook, `a dish cooked today can be given without using ingredients again (${JSON.stringify(made.c && made.c.name)})`);
const keepL = await page.evaluate(() => { const h = state.history; state.history = []; pushHistory({ k: 'sell', n: 5, v: 1, x: '', gm: { 1: 5 } }, []); const a = marketSold()[1]; clearHistory(); const b = marketSold()[1]; $('#toast .tbtns button').click(); const c = marketSold()[1]; state.history = h; localStorage.removeItem('soldDay'); return [a, b, c]; });
check(keepL.join() === '5,5,5', `the market limit survives clearing the log (${keepL})`);

// ---- счётчики «Разбора» сходятся, продукты подписаны, названия после перезагрузки на языке интерфейса, без длинных тире
await go('triage'); await wait(1500);
const cntr = await page.evaluate(() => { const n = x => (x.match(/\d[\d\s.,]*/) || [''])[0].replace(/\D/g, ''), chip = Object.fromEntries([...document.querySelectorAll('#triFilter [data-f]')].map(b => [b.dataset.f, n(b.querySelector('small').textContent)]));
  return [...document.querySelectorAll('#triList .tgroup')].map(g => [n(g.querySelector('h3').textContent.split('·').at(-1)), Object.entries(chip).find(([k]) => k && t('rec.' + k).toLowerCase() === g.getAttribute('aria-label').toLowerCase())?.[1]]); });
check(cntr.length && cntr.every(([a, b]) => a === b), `triage: group and chip numbers match (${cntr.map(x => x.join('=')).join(' ')})`);
await go('cook'); await wait(400);
check(await page.evaluate(() => { const i = document.querySelector('#can .dish .ing'); return !i || parseFloat(getComputedStyle(i).fontSize) >= 12; }), 'cookable dishes: ingredients are named on the card');
if (LANG !== 'jp') check(await page.evaluate(() => !Object.values(I18N.ui).some(v => /\u2014/.test(JSON.stringify(v)))), 'no long dashes in the texts');

// ---- готовка, подарок и отмена согласованы; невышедшие рецепты в книгу не попадают; повторная настройка помнит соседей
const chain = await page.evaluate(async () => {
  const keep = { shots: state.shots, extras: state.extras, overrides: state.overrides, used: state.used, history: state.history, gifted: state.gifted }, out = {};
  Object.assign(state, { shots: [], extras: { Apple: 2 }, overrides: {}, used: {}, history: [], gifted: {} }); localStorage.removeItem('soldDay');
  giftDay = gameDay(Date.now());
  const get = async () => { const r = await api('/cook', { inventory: inventory(), level: 8, missing_neighbors: [] }); lastResult = { ...r, hasInv: true }; r.all.forEach((d, i) => { d._i = i; }); return r.all.find(d => d.name === 'Aromatic Fruit Tea'); };
  const d = await get(); state.extras.Apple = 0; out.stale = await cookDish(d, 1); out.h0 = state.history.length;
  state.extras.Apple = 2; const id = await cookDish(await get(), 1); out.made = madeToday()['Aromatic Fruit Tea']; out.apple = inventory().Apple;
  markGift('Manna', 'Aromatic Fruit Tea', [], false, true); out.after = madeToday()['Aromatic Fruit Tea'] || 0;
  undoHistory(id); out.left = [state.history.length, inventory().Apple, Object.keys(state.gifted).length];
  const id2 = await cookDish(await get(), 1); clearHistory(); out.kept = madeToday()['Aromatic Fruit Tea'];
  localStorage.removeItem('soldDay'); Object.assign(state, keep); saveGifted(); recalc(); return out;
});
check(chain.stale === null && chain.h0 === 0 && chain.made === 1 && chain.apple === 0 && chain.after === 0 && chain.left.join() === '0,2,0' && chain.kept === 1, `cooking, gifting and undo agree (${JSON.stringify(chain)})`);
await wait(1200); await go('search'); await wait(500);
const bookN = await page.evaluate(() => { const was = new Set(state.learned); state.learned = new Set(); renderSearch(); $('#markAll').click(); const n = [...state.learned].filter(x => { const d = lastResult.all.find(d => d.name === x); return d.freestyle || d.released === false; }).length, all = state.learned.size; state.learned = was; saveBook(); render(); return [n, all]; });
check(bookN[0] === 0 && bookN[1] > 100, `recipe book: only released recipes are marked (${bookN})`);
const nbK = await page.evaluate(() => { const m = state.missingNeighbors, had = localStorage.getItem('missingNeighbors'); setMissing(nbList.slice(3).map(n => n.name)); state.setupDone = false; renderSetup(); const n = document.querySelectorAll('#obNbrs .on').length; state.setupDone = true; localStorage.removeItem('setupDraft'); renderSetup(); setMissing(m); if (had === null) localStorage.removeItem('missingNeighbors'); return n; });
check(nbK === 3, `setup again keeps the chosen neighbors (${nbK})`);
await go('cook'); await wait(400);

// ---- готовка предупреждает о подарке, вопросы видны на любой вкладке, «всё продано» по введённым числам, ссылка в компостер
const hurt = await page.evaluate(async () => {
  const k = { shots: state.shots, extras: state.extras, overrides: state.overrides, used: state.used, history: state.history }; Object.assign(state, { shots: [], extras: { Apple: 1, Milk: 2 }, overrides: {}, used: {}, history: [] });
  lastInv = inventory(); await fetchGifts(); const a = giftsHurt(['Apple']).length; state.extras.Apple = 40; lastInv = inventory(); await fetchGifts(); const b = giftsHurt(['Apple']).length;
  Object.assign(state, k); giftsData = null; recalc(); return [a, b];
});
check(hurt[0] === 1 && hurt[1] === 0, `cooking warns when it uses up a planned gift (${hurt})`); await wait(1200);
const askB = await page.evaluate(() => { const c = state.shots[0].cells[0], was = [c.sure, c.chosen]; c.sure = false; c.chosen = undefined; switchTab('gifts'); renderInvBar(); const ok = !!$('#invBar [data-ask]'); [c.sure, c.chosen] = was; renderInvBar(); return ok; });
check(askB, 'cells to check are shown in the inventory bar of every section'); await go('triage'); await wait(1500);
const allS = await page.evaluate(async () => {
  state.extras.Mango = 100; await loadTriage(); const i = document.querySelector('[data-sold="Mango"]').closest('.trow').querySelector('[data-soldn]'); i.value = '2'; i.dispatchEvent(new Event('input', { bubbles: true }));
  const sum = $('#triList .tsum').textContent; $('#triList [data-soldall]').click(); const h = state.history.at(-1), n = h.picks.filter(x => x === 'Mango').length; undoHistory(); delete state.extras.Mango; recalc(); return [n, sum.includes(String(h.h.v))];
});
check(allS[0] === 2 && allS[1], `“all sold” uses the typed amounts (${allS})`); await wait(1200);
// отменённое распознавание не трогает старый снимок; каталог сразу видит новый инвентарь; сводка и «Компостер» считают одно
const ab = await page.evaluate(async () => { const keep = state.shots.slice(), n = state.shots.length, p = addShot(new File([new Uint8Array([...new Uint8Array(await (await fetch('/static/ic/cook.svg')).arrayBuffer()), 1])], 'x.png', { type: 'image/png' })); await new Promise(r => setTimeout(r, 5)); const s = state.shots.at(-1); s.abort?.abort(); state.shots = state.shots.filter(x => x !== s); await p; return state.shots.length === n && keep.every(x => state.shots.includes(x)); });
check(ab, 'a cancelled scan changes nothing');
const cat2 = await page.evaluate(async () => { switchTab('catalog'); await fetchCatalog(); clearCat('*'); catState.mine = true; syncCatControls(); catChanged(); const q = () => document.querySelectorAll('#catList [data-cat]').length, a = q(); state.extras['Dragon Fruit'] = 3; recalc(); await new Promise(r => setTimeout(r, 1500)); const b = q(); delete state.extras['Dragon Fruit']; clearCat('*'); recalc(); return [a, b]; });
check(cat2[1] === cat2[0] + 1, `catalog follows the inventory (${cat2})`);
const sameC = await page.evaluate(async () => { const v = $('#cpSize').value; $('#cpSize').value = 5; const r = await api('/compost', compostReq()); switchTab('today'); await loadToday(); await new Promise(x => setTimeout(x, 700)); const txt = $('#tdComp') ? $('#tdComp').innerText : ''; $('#cpSize').value = v; return [r.count, txt]; });
check(!sameC[1] || sameC[1].includes(String(sameC[0])), `today shows the same compost batch (${sameC})`);

// ---- «Очистить всё» возвращается и после перезагрузки; поиск при «Ловится сейчас» говорит о скрытом; из правки чисел есть дорога назад
const inv00 = await page.evaluate(() => JSON.stringify(inventory())); await page.evaluate(() => resetAll()); await wait(1200);
await page.reload(); await page.waitForFunction(() => typeof lastResult !== 'undefined' && lastResult, null, { timeout: 30000 }); await go('cook'); await wait(500);
const canBack = await page.isVisible('#restoreCleared'); if (canBack) await page.click('#restoreCleared'); await wait(1200);
check(canBack && await page.evaluate(x => JSON.stringify(inventory()) === x && !localStorage.getItem('cleared'), inv00), '“clear all” can be undone after a reload'); await wait(600);
await go('catalog'); await wait(500); await page.click('#catNow'); await page.fill('#catSearch', LANG === 'ru' ? 'манго' : 'Mango'); await wait(500);
const hid2 = await page.evaluate(() => !$('#catNowOut').classList.contains('hidden')); await page.click('#catNowOut'); await wait(400);
check(hid2 && await page.evaluate(() => !catEff().now && CAT.items[+$('#catList [data-cat]').dataset.cat].en === 'Mango'), 'catalog: hidden matches are announced and can be shown'); await page.evaluate(() => clearCat('*'));
await go('gifts'); await wait(900); await page.click('#invBar [data-edit-inv]'); await wait(400); const bk = await page.isVisible('#invBack'); await page.click('#invBack'); await wait(400);
check(bk && await page.evaluate(() => state.tab === 'gifts'), 'editing amounts leads back to the section you came from');

// ---- введённый остаток не складывается с добавленным; лимит рынка помнит проданное; продать можно часть
const cntT = await page.evaluate(async () => {
  const m = () => inventory().Mango, out = [m()];
  addExtra('Mango', 1); out.push(m()); setCount('Mango', 2); out.push(m()); addExtra('Mango', 1); out.push(m());
  delete state.overrides.Mango; delete state.extras.Mango; recalc(); out.push(m());
  return out;
});
check(cntT[1] === cntT[0] + 1 && cntT[2] === 2 && cntT[3] === 3 && cntT[4] === cntT[0], `typed amount is the final amount (${cntT.join(' → ')})`);
const lim = await page.evaluate(async () => {
  await fetchCrops();
  const c = CR.bySeed.get(crWeekSeeds(crWeek())[0]), en = [...nameInfo.values()].find(x => x.loc === c.name && x.kind === 'food').name;
  state.extras[en] = 130; state.triFilter = ''; await loadTriage(); const row = () => lastTriage.items.find(r => r.name === en), today = () => partOf(row(), 'market')?.today ?? 0;
  const a = today(); markSold([row()], 'market', 12); await loadTriage(); const b = today(); markSold([row()], 'market'); await loadTriage(); const c2 = today();
  undoHistory(); await loadTriage(); const d = today(); undoHistory(); delete state.extras[en]; recalc();
  return [a, b, c2, d];
});
check(lim.join() === '50,38,0,38', `market daily limit counts what was already sold (${lim})`);
// сводка ведёт к той же выдаче, хотя в разделах остались фильтры
await page.evaluate(() => { state.triFilter = 'keep'; crSetView('profit'); switchTab('today'); }); await wait(1500);
await page.click('#tdSell [data-tdgo]'); await wait(900);
const ctx1 = await page.evaluate(() => state.triFilter); await go('today'); await wait(1200); await page.click('#tdMarket [data-tdgo]'); await wait(700);
check(ctx1 === '' && await page.evaluate(() => state.tab === 'crops' && crState.view === 'now'), 'today: links open the list they promise');
// очистка поиска и сразу «Ловится сейчас»: стёртое слово не возвращается
await go('catalog'); await wait(600); await page.fill('#catSearch', 'xyz'); await wait(300); await page.fill('#catSearch', ''); await page.click('#catNow'); await wait(400);
check(await page.evaluate(() => catState.q === '' && $('#catSearch').value === '' && catEff().now), 'catalog: a cleared query does not come back'); await page.evaluate(() => clearCat('*'));
// день сменился ночью, пока страница открыта
const part = await page.evaluate(async () => { switchTab('today'); await loadToday(); const real = partNow || dayPart(); partNow = real === 'day' ? 'night' : 'day'; const s = tdSeq; timeChanged(); return [tdSeq > s, partNow === real]; });
check(part[0] && part[1], 'today refreshes when day turns into night'); await wait(900);

// ---- P0 (аудит 3, 2.1): вчера приготовил → сегодня свежие скриншоты → отмена вчерашней записи не меняет сегодняшний инвентарь
await page.evaluate(() => { state.used = {}; state.history = []; recalc(); }); await wait(1500);
const y = await page.evaluate(async () => {
  const d = lastResult.all.find(canCook);
  const id = await cookDish(d, 1);
  const DAY = 26 * 3600 * 1000;
  state.shots.forEach(s => { s.time -= DAY; s.hash = null; });
  state.history.forEach(e => { e.t -= DAY; });
  return { id, picks: d.picks.map(p => p.name) };
});
for (const f of ['creatures', 'crops', 'clothing']) await paste(f);
await page.waitForFunction(() => state.shots.length === 3 && state.shots.every(s => !s.scanning && Date.now() - s.time < 600000), null, { timeout: 300000 });
await wait(1200);
const p0 = await page.evaluate(async y => {
  const inv0 = inventory(), e = state.history.find(x => x.id === y.id), base = !!(e && e.base);
  renderCooked();
  const shownOld = !!document.querySelector(`#cooked [data-hid="${y.id}"]`);
  undoHistory(y.id);
  const inv1 = inventory();
  return { base, shownOld, same: y.picks.every(n => inv0[n] === inv1[n]), clear: $('#clearHist').textContent };
}, y);
await wait(600);
check(p0.base && p0.same, `undo of yesterday's entry after a fresh snapshot keeps today's inventory (base ${p0.base}, unchanged ${p0.same})`);
check(!p0.shownOld, '“Done” shows only today\'s entries');
await checkCyr('after snapshot replacement');

await page.evaluate(() => { folds.inSec = folds.unsureBox = true; renderCookBar(); });  // на телефоне снимки свёрнуты в кнопку
// ---- снимок не целиком: обрезанный с вкладками читается полностью; срезанные вкладки или часть сетки дают предупреждение, а не молчание
const pasteCut = (f, l, r) => page.evaluate(async ([b64, l, r]) => {
  const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))]));
  const x0 = Math.round(bm.width * l), c = new OffscreenCanvas(Math.round(bm.width * r) - x0, bm.height);
  c.getContext('2d').drawImage(bm, -x0, 0);
  await addShot(new File([await c.convertToBlob()], 'cut.png', { type: 'image/png' }));
  const s = state.shots.at(-1), el = document.querySelector(`#shots [data-shot="${s.id}"]`), x = el.querySelector('.x').getBoundingClientRect();
  return { n: s.cells.length, tab: s.tab, warn: (el.querySelector('.st.warn') || {}).textContent || '', partial: t('st.partial'), x: [x.width, x.height],
    cut: [...el.querySelectorAll('.st')].some(e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1), plants: state.shots.filter(x => x.tab === 'plants').length };
}, [fs.readFileSync(`${ROOT}/samples/${f}.png`).toString('base64'), l, r]);
await go('cook');
const keepShots = await page.evaluate(() => { window.__keep = state.shots; state.shots = []; renderShots(); recalc(); return window.__keep.length; });
const half = await pasteCut('crops', 0.4, 1);
check(half.n === 32 && half.tab === 'plants' && !half.warn, `left 40% cut off: all ${half.n} cells, tab ${half.tab}, no warning`);
await page.evaluate(() => { state.shots = []; });
const noRail = await pasteCut('crops', 0.5, 0.925);
check(noRail.tab === 'plants' && noRail.warn === noRail.partial, `tabs cut off → “${noRail.warn}”`);
check(!noRail.cut && noRail.x[0] === noRail.x[1] && (!MOBILE || noRail.x[0] >= 40), `thumbnail: status not cut, round remove button ${noRail.x.join('×')}`);
await checkCyr('partial screenshot'); await shot('partial');
const again = await pasteCut('crops', 0, 1);
check(again.n === 32 && !again.warn && again.plants === 1, 'a full screenshot replaces the partial one of the same tab');

// ---- окно снимка: любую ячейку можно исправить за 3 нажатия, меняется только она, отмена возвращает и ответ, и образец
await page.evaluate(() => { state.shots = window.__keep.filter(s => s.tab === 'creatures').slice(0, 1); renderShots(); renderUnsure(); recalc(); });
const taughtNow = () => page.evaluate(async () => { await teachQ; return (await (await fetch('/taught')).json()).items.map(x => x.name); });
const cellsNow = () => page.evaluate(() => state.shots[0].cells.map(c => c.chosen + '×' + c.count));
const taught0 = await taughtNow(), cells0 = await cellsNow();
const ci = await page.evaluate(() => state.shots[0].cells.findIndex(c => c.sure && !c.tid && c.candidates.length > 1 && c.candidates[1].name !== c.chosen));
await page.click('#shots .shot .open'); await wait(400);
check(await page.locator('#cellGrid .cellbtn').count() === 32, 'thumbnail opens the snapshot with its 32 cells');
await page.click(`#cellGrid [data-ci="${ci}"]`); await wait(200);
await checkCyr('cell editor'); await shot('cells');
const ed = await page.evaluate(() => ({ over: $('#dlg').scrollWidth - $('#dlg').clientWidth, h: Math.min(...[...document.querySelectorAll('#cellEd button, #cellEd input')].map(b => b.getBoundingClientRect().height)),
  now: document.querySelectorAll('#cellEd [aria-pressed=true]').length }));
check(ed.over <= 0 && ed.h >= 43.5 && ed.now === 1, `cell editor fits, controls at least 44 px (${ed.h}), current name marked`);
await page.locator('#cellEd [data-pick][aria-pressed=false]').first().click(); await wait(300);
const cells1 = await cellsNow(), taught1 = await taughtNow(), want1 = await page.evaluate(i => state.shots[0].cells[i].candidates[1].name, ci);
check(cells1.filter((x, i) => x !== cells0[i]).length === 1 && cells1[ci].startsWith(want1), `3 taps rename one confident cell only (${cells0[ci]} → ${cells1[ci]})`);
check(taught1.length === taught0.length + 1 && taught1[0] === want1, 'the answer is remembered on the server');
await page.click('#cellMsg button'); await wait(300);
check((await cellsNow()).join() === cells0.join() && (await taughtNow()).join() === taught0.join(), 'undo returns the name and forgets the sample');
await page.click(`#cellGrid [data-ci="${ci}"]`); await page.click('#cellEd [data-d="1"]'); await page.click('#cellEd [data-d="1"]');
const cnt = await page.evaluate(i => state.shots[0].cells[i].count, ci);
check(cnt === +cells0[ci].split('×')[1] + 2 && await page.evaluate(() => document.activeElement.dataset.d === '1'), `count changed with + (${cnt}), focus stays`);
// ответ по названию, затем другой ответ на ту же ячейку: образец один
for (const n of ['Emperor Angelfish', 'Corn Seeds']) {
  if (!(await page.isVisible('#cellEd'))) await page.click(`#cellGrid [data-ci="${ci}"]`);
  await page.fill('#cellEd .other input', await page.evaluate(n => label(n), n)); await page.keyboard.press('Enter'); await wait(300);
}
const taught2 = await taughtNow();
check((await cellsNow())[ci].startsWith('Corn Seeds') && taught2.length === taught0.length + 1 && taught2[0] === 'Corn Seeds', `a second answer for the same cell replaces the first one (${(await cellsNow())[ci]}; ${taught0.join()} → ${taught2.join()})`);
await checkCyr('cell message'); await page.click('#dlgClose'); await wait(400);
// «Настройки»: список с удалением и отменой
await go('settings'); await wait(500);
check(await page.locator('#taught .taughtrow').count() === taught2.length, `settings list remembered names (${taught2.length})`);
await checkCyr('remembered names'); await checkLayout('remembered names');
await page.locator('#taught [data-forget]').first().click(); await wait(600);
check((await taughtNow()).join() === taught0.join(), 'a remembered name can be removed');
await checkCyr('remembered name removed');
await page.locator('#toast .tbtns button').click(); await wait(600);
check((await taughtNow())[0] === 'Corn Seeds', 'removal can be undone');
await page.locator('#taught [data-forget]').first().click(); await wait(600);
await go('cook');
// вопрос «Проверь, что это»: «изменить» удаляет запомненный ответ
await page.evaluate(() => { const c = state.shots[0].cells[0]; Object.assign(c, { sure: false, chosen: undefined }); renderShots(); renderUnsure(); recalc(); }); await wait(300);
await page.locator('#unsure .ustep [data-n]').nth(1).click(); const t3 = await taughtNow(); await wait(300);
await page.locator('#unsure [data-undo]').last().click(); await wait(300);
check(t3.length === taught0.length + 1 && (await taughtNow()).join() === taught0.join(), '“change” forgets the wrong answer on the server');

await page.evaluate(() => { state.shots = window.__keep; renderShots(); renderUnsure(); recalc(); }); await wait(600);
check(keepShots === 3, 'snapshots restored after the partial check');

// ---- ошибки: сеть и сервер
expectErrors = true;
await page.route('**/cook', r => r.abort());
await page.evaluate(() => recalc()); await wait(1200);
check(await page.isVisible('#offline'), 'network error → offline banner with retry');
await checkCyr('offline');
await page.unroute('**/cook');
await page.click('#offRetry'); await wait(1200);
check(!(await page.isVisible('#offline')), 'banner hides after “check now”');
await page.route('**/triage', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Boom"}' }));
await go('triage'); await wait(1200);
check(await page.locator('#triList .errbox button').count() === 1, 'server error → error box with retry');
await page.unroute('**/triage');
await page.click('#triList .errbox button'); await wait(1500);
check(await page.locator('#triList .tgroup').count() > 1, 'retry reloads the tab');
expectErrors = false;

// ---- резервная копия: сохранить, стереть, загрузить, отменить; чужой файл не принимается
await go('settings');
await page.evaluate(() => { state.learned.add('Aromatic Fruit Tea'); saveBook(); recalc(); }); await wait(900);
const bkSum = () => page.evaluate(() => JSON.stringify([state.shots.length, state.learned.size, state.level, asMarks.want.size, Object.keys(inventory()).length]));
const bk0 = await bkSum();
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bkSave')]);
const bkPath = `/tmp/smoke_${tag}_backup.json`; await dl.saveAs(bkPath);
check(fs.statSync(bkPath).size < 900000, `backup file is small (${Math.round(fs.statSync(bkPath).size / 1024)} KB)`);
await page.setInputFiles('#bkFile', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"other"}') }); await wait(400);
check(await page.evaluate(() => !$('#dlg').open && $('#toast .msg').textContent === t('bk_bad')), 'a foreign file is refused, data unchanged');
await page.evaluate(() => { resetAll(); state.learned = new Set(); saveBook(); }); await wait(900);
const bk1 = await bkSum();
await page.setInputFiles('#bkFile', bkPath); await page.waitForSelector('#bkDo'); await checkCyr('restore dialog');
const booted = () => page.waitForFunction(() => typeof lastResult !== 'undefined' && lastResult && !$('#toast').classList.contains('hidden'), null, { timeout: 30000 });
await Promise.all([page.waitForNavigation(), page.click('#bkDo')]); await booted(); await wait(500);
const bk2 = await bkSum(); await checkCyr('restored');
await Promise.all([page.waitForNavigation(), page.locator('#toast .tbtns button').first().click()]); await booted(); await wait(500);
const bk3 = await bkSum();
check(bk1 !== bk0 && JSON.parse(bk2).filter((_, i) => i !== 3).join() === JSON.parse(bk0).filter((_, i) => i !== 3).join() && JSON.parse(bk3)[0] === 0, `backup restores everything, undo brings the previous data back (${bk0} → ${bk1} → ${bk2} → ${bk3})`);
await page.setInputFiles('#bkFile', bkPath); await page.waitForSelector('#bkDo'); await Promise.all([page.waitForNavigation(), page.click('#bkDo')]); await booted(); await wait(500);
fs.unlinkSync(bkPath);

// ---- фокус после действий с клавиатуры остаётся на той же или соседней карточке (списки перерисовываются через innerHTML)
await page.evaluate(() => { state.used = {}; state.history = []; state.gifted = {}; saveGifted(); recalc(); }); await wait(900);
const focusIn = () => page.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, fk: a.closest('[data-fk]')?.dataset.fk || '', sec: a.closest('section')?.id || '' }; });
const press = async (sel, i = 0) => { const l = page.locator(sel).nth(i); await l.focus(); const was = await focusIn(); await page.keyboard.press('Enter'); await wait(1600); return [was, await focusIn()]; };
const onSame = ([a, b]) => b.tag === 'BUTTON' && b.fk === a.fk;
await go('cook');
const f1 = await press('#can [data-cook]', 1), f2 = await press('#undoCook');
check(f1[1].tag === 'BUTTON' && f1[1].fk, `focus after “Done” stays in the dish list (${f1[1].fk})`);
check(f2[1].tag !== 'BODY' && f2[1].sec === 'canSec', `focus after undoing the last entry stays in the section (${f2[1].tag})`);
if (await page.locator('#unsure .ustep [data-skip]').count()) { if (!(await page.isVisible('#unsureBox'))) { await page.click('.cookbar [data-fold=unsureBox]'); await wait(300); } const f = await press('#unsure .ustep [data-skip]'); check(f[1].tag === 'BUTTON' && f[1].sec === 'unsureBox', 'focus after answering “Check what this is” goes to the next question'); }
await go('gifts'); await wait(1200);
const f3 = await press('#giftPlan [data-gift]'), f4 = await press('#giftPlan [data-ungift]');
check(onSame(f3) && onSame(f4), `focus after “Gifted” and its undo stays on the neighbor (${f3[1].fk}, ${f4[1].fk})`);
await go('search'); await wait(400);
const f5 = await press('#searchList [data-v=have]', 2), f6 = await press('#searchList [data-v=missing]', 2);
check(onSame(f5) && onSame(f6), `focus after a recipe book mark stays on the recipe (${f5[1].fk})`);
await page.locator('#searchList .nm').nth(1).focus(); const opened = (await focusIn()).fk;
await page.keyboard.press('Enter'); await wait(300); await page.keyboard.press('Escape'); await wait(500);
check((await focusIn()).fk === opened, `closing the dish dialog returns focus to its card (${opened})`);
await page.evaluate(() => { state.gifted = {}; saveGifted(); state.used = {}; state.history = []; $('#toast').classList.add('hidden'); recalc(); });

// ---- тема: как в системе / светлая / тёмная; один main; поля поиска одного вида; меню не прыгает
await go('settings');
const theme = () => page.evaluate(() => ({ t: document.documentElement.dataset.theme, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), meta: document.querySelector('meta[name=theme-color]').content }));
await page.emulateMedia({ colorScheme: 'dark' }); await wait(200); const th1 = await theme();
await page.selectOption('#theme', 'light'); const th2 = await theme();
await page.emulateMedia({ colorScheme: 'light' }); await page.selectOption('#theme', 'dark'); await page.reload({ waitUntil: 'commit' });
await page.waitForFunction(() => document.body); const th3 = await theme(); await page.waitForFunction(() => typeof lastResult !== 'undefined' && lastResult && lastResult.hasInv, null, { timeout: 30000 });
check(th1.t === 'dark' && th1.meta === th1.bg && th2.t === 'light' && th2.meta === th2.bg && th3.t === 'dark' && th3.meta === th3.bg, `theme follows the system, can be chosen and is set before the first paint (${th1.t}, ${th2.t}, ${th3.t} ${th3.meta})`);
await go('settings'); await shot('settings_dark'); await checkCyr('settings theme'); await page.selectOption('#theme', '');
check((await theme()).t === 'light', 'theme: back to “same as system”');
const look = await page.evaluate(() => { const f = [...document.querySelectorAll('input[type=search]')].map(e => { const c = getComputedStyle(e); return [c.borderTopStyle, c.borderTopColor, c.borderTopLeftRadius, c.minHeight].join(); });
  return { fields: new Set(f).size, n: f.length, main: document.querySelectorAll('[role=main], main:not([role])').length }; });
check(look.n >= 6 && look.fields === 1, `all ${look.n} search fields look the same`);
check(look.main === 1, `one main landmark (${look.main})`);
if (!MOBILE) {
  const xs = new Set();
  for (const x of ['cook', 'clothes', 'catalog', 'settings']) { await go(x); xs.add(await page.evaluate(() => Math.round($('#tabs').getBoundingClientRect().left))); }
  check(xs.size === 1, `the menu does not jump between sections (x ${[...xs].join(', ')})`);
}

// ---- настройки и первый запуск заново
await go('settings');
console.log('neighbors', await page.locator('#nbrs input').count());
await shot('settings'); await checkCyr('settings'); await checkLayout('settings');
await page.click('#setupAgain'); await wait(400);
if (MOBILE) {
  await page.evaluate(() => scrollTo(0, 0)); await wait(200); await shot('setup');
  const free = await page.evaluate(() => ['#obDone', '#obSkip'].every(s => { const e = $(s), r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 3)); }));
  check(free, 'setup on phone: “Done” and “Skip” are visible above the bottom bar right away');
}
await page.selectOption('#obLevel', '3'); await page.selectOption('#obServer', 'europe');
await page.locator('#obNbrs button').first().click();
await page.click('#obDone'); await wait(800);
const st = await page.evaluate(() => ({ server: [state.server, $('#server').value, $('.srvhint').textContent.length > 20].join(), level: state.level, missing: state.missingNeighbors.length, nb: nbList.length, chip: $('#lvlChip').textContent }));
check(st.level === '3' && st.missing === st.nb - 1, `setup: level ${st.level}, missing neighbors ${st.missing}/${st.nb}, chip “${st.chip}”`);
check(st.server === 'europe,europe,true', `setup: game server is saved and shown in Settings (${st.server})`);
check(!(await page.isVisible('#lvlWarn')), 'level warning hidden once level is set');
await checkCyr('setup done toast');
// «без соседей» — одним нажатием, уровень действует сразу при выборе
await go('settings'); await page.click('#setupAgain'); await wait(400);
await page.selectOption('#obLevel', '2'); await page.click('#obNone'); await page.click('#obDone'); await wait(300);
const c1 = await page.evaluate(() => state.level === '2');
const c2 = await page.evaluate(() => ({ vis: !$('#setupCard').classList.contains('hidden'), missing: state.missingNeighbors.length, nb: nbList.length }));
check(c1 && !c2.vis && c2.missing === c2.nb, `setup: level applies at once, no second press without neighbors (${c2.missing}/${c2.nb})`);
// кэш: повторное открытие каталога — 304 по ETag, без повторной загрузки (поиск 2, N10)
await page.goto(BASE + '#catalog'); await page.reload();
await page.waitForFunction(() => document.querySelectorAll('#catList .catcard').length > 0, null, { timeout: 60000 });
const tr = await page.evaluate(() => performance.getEntriesByType('resource').filter(e => /\/(catalog|static\/js\/app\.js)/.test(e.name)).map(e => [e.name.replace(/^.*\//, ''), e.transferSize]));
check(tr.length && tr.every(([, n]) => n < 2000), `catalog and scripts are revalidated, not downloaded again (${tr.map(([n, s]) => `${n} ${s} B`).join(', ')})`);

console.log('errors', errs);
console.log('cyrillic', cyr.length ? cyr : 'none');
console.log('failed checks', fails.length ? fails : 'none');
await page.evaluate(() => { indexedDB.deleteDatabase('petit-cook'); localStorage.clear(); });
await browser.close();
process.exit(errs.length || cyr.length || fails.length ? 1 : 0);
