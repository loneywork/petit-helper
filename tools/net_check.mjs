// Проверка цен других планет и общих данных с телефоном: два браузера, компьютер (127.0.0.1) и телефон (адрес домашней сети, QR-ссылка).
// Нужны интернет и домашняя сеть. Меняет data/settings.json и data/sync, поэтому запускать только на копии программы, не на рабочей:
// PETIT_COOK_URL=http://127.0.0.1:8768/ node .devtools/net_check.mjs  (из папки копии). Снимки — /tmp/lan/*.png
import { chromium } from 'playwright-core';
import fs from 'fs'; fs.mkdirSync('/tmp/lan', { recursive: true });
const PC = process.env.PETIT_COOK_URL;
if (!PC || /:8765/.test(PC)) { console.error('нужен PETIT_COOK_URL копии программы'); process.exit(2); }
const b = await chromium.launch({ executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome' });
await fetch(PC + 'settings', { method: 'POST', body: JSON.stringify({ prices: false, lan: false, server: '' }) });
let bad = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) bad++; };
const mk = async (o, n) => { const c = await b.newContext(o), p = await c.newPage(); p.on('pageerror', e => ok(false, n + ' ERR ' + e.message)); p.on('console', m => m.type() === 'warning' && console.log(n, m.text())); return p; };
const pc = await mk({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Tbilisi', locale: 'ru' }, 'pc'), wait = ms => pc.waitForTimeout(ms);
await pc.addInitScript(() => { localStorage.setItem('lang', 'ru'); localStorage.setItem('setupDone', '1'); localStorage.setItem('level', localStorage.getItem('level') || '8'); });
await pc.goto(PC + '#settings'); await wait(800);
await pc.setInputFiles('#file', ['crops', 'creatures'].map(n => `${process.cwd()}/samples/${n}.png`)); await pc.waitForFunction(() => state.shots.length === 2 && state.shots.every(s => !s.scanning)); await wait(800);
// цены: выключены → включить → выбрать сервер
ok(await pc.evaluate(async () => (await (await fetch('/market?server=europe')).json()).off), 'цены выключены по умолчанию');
await pc.evaluate(() => switchTab('today')); await wait(1200); await pc.locator('#tdMarket [data-lvset=netPrices]').click(); await wait(300);
await pc.locator('#netPrices').check(); await wait(500); await pc.evaluate(() => switchTab('today')); await wait(1000);
await pc.locator('#tdMarket [data-lvset=server]').click(); await pc.selectOption('#server', 'europe'); await wait(500); await pc.evaluate(() => switchTab('today'));
await pc.waitForFunction(() => document.querySelectorAll('#tdMarket .code').length >= 3, null, { timeout: 20000 }).catch(() => {});
ok(await pc.locator('#tdMarket .code').count() >= 3, 'цены других планет на «Сегодня»: ' + (await pc.locator('#tdMarket .lv').first().innerText())); await pc.screenshot({ path: '/tmp/lan/today.png' });
await pc.evaluate(() => { state.extras['Eggplant'] = 80; recalc(); switchTab('triage'); }); await wait(1800); await pc.screenshot({ path: '/tmp/lan/triage.png' });
await pc.evaluate(() => { delete state.extras['Eggplant']; recalc(); switchTab('crops'); }); await wait(1800); await pc.screenshot({ path: '/tmp/lan/crops.png' });
await pc.evaluate(async () => { await fetchCatalog(); const L = await fetchLive(); openCatItem(CAT.byId.get(+Object.keys(L.shop)[5])); }); await wait(900); await pc.locator('[data-lvcodes]').click(); await wait(1500); await pc.screenshot({ path: '/tmp/lan/item.png' });
ok(await pc.locator('#lvItem .code').count() > 0, 'карточка: коды планет с вещью'); await pc.keyboard.press('Escape');
// телефон
await pc.evaluate(() => switchTab('settings')); await pc.locator('[data-ph=on]').click(); await wait(1500); await pc.locator('#phone').scrollIntoViewIfNeeded(); await pc.screenshot({ path: '/tmp/lan/phone.png' });
const url = await pc.locator('.purl').innerText(), base = url.split('?')[0]; console.log(base);
ok((await fetch(base)).status === 403 && (await fetch(base + 'sync')).status === 403 && (await fetch(base + '?k=wrong', { redirect: 'manual' })).status === 403 && (await fetch(base + 'cook', { method: 'POST', body: '{}' })).status === 403, 'без ключа всё закрыто');
const ph = await mk({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Tbilisi', locale: 'ru' }, 'phone');
await ph.goto(url); await ph.waitForFunction(() => state.shots.length === 2 && lastResult?.hasInv, null, { timeout: 15000 });
const sum = p => p.evaluate(() => JSON.stringify([inventory().Mango, Object.keys(inventory()).length, state.level, state.server, state.setupDone, state.history.length, Object.keys(state.gifted), state.shots.length]));
const same = async m => { await wait(7000); const [x, y] = [await sum(pc), await sum(ph)]; ok(x === y, `${m}: ${x}` + (x === y ? '' : ` ≠ ${y}`)); };
await same('телефон получил рюкзак'); ok(!/[?]/.test(ph.url()), 'ключа в адресе нет: ' + ph.url());
await ph.evaluate(() => switchTab('gifts')); await ph.waitForTimeout(1200); await ph.locator('#giftPlan [data-gift]').first().click(); await same('подарок с телефона виден на компьютере');
await pc.evaluate(async () => { switchTab('cook'); await cookDish(lastResult.all.find(d => d.picks && !d.freestyle), 1); }); await same('готовка с компьютера видна на телефоне');
await Promise.all([ph, pc].map((p, i) => p.evaluate(i => { const id = pushHistory({ k: 'sell', n: 1, v: 1, x: i ? 'Apple' : 'Mango' }, [i ? 'Apple' : 'Mango']); recalc(); return id; }, i))); await same('одновременные действия сложились'); ok(await pc.evaluate(() => state.history.length === 4 && new Set(state.history.map(e => e.id)).size === 4 && state.used.Mango >= 1 && state.used.Apple >= 1), 'в журнале обе записи');
await ph.evaluate(() => { undoHistory(); }); await same('отмена на телефоне');
await ph.evaluate(() => { const c = state.shots[0].cells.find(c => c.chosen === 'Mango') || state.shots[1].cells.find(c => c.chosen === 'Mango'); c.count = 20; renderShots(); recalc(); }); await same('исправленная на телефоне ячейка');
await pc.evaluate(() => { const s = state.shots[0]; state.shots = state.shots.filter(x => x !== s); renderShots(); recalc(); }); await same('удалённый снимок');
await ph.setInputFiles('#file', process.cwd() + '/samples/clothing.png'); await ph.waitForFunction(() => state.shots.length === 2 && state.shots.every(s => !s.scanning), null, { timeout: 30000 }); await same('снимок с телефона');
await Promise.all([pc.reload(), ph.reload()]); await wait(2500); await same('после перезагрузки обоих');
await ph.evaluate(() => switchTab('settings')); await ph.waitForTimeout(500); await ph.locator('#phone').scrollIntoViewIfNeeded(); await ph.screenshot({ path: '/tmp/lan/phone2.png' });
ok(await ph.evaluate(async () => (await fetch('/settings', { method: 'POST', body: '{"lan":false}' })).status) === 404, 'телефон не меняет настройки компьютера');
await ph.evaluate(() => switchTab('today')); await ph.waitForTimeout(2500); await ph.screenshot({ path: '/tmp/lan/phone3.png' });
await pc.evaluate(() => switchTab('settings')); await pc.locator('[data-ph=off]').click(); await wait(1200);
ok(await fetch(base).then(() => false, () => true), 'после отключения адрес закрыт'); ok(!fs.existsSync(process.cwd() + '/data/sync'), 'общие данные удалены');
ok(await pc.evaluate(() => state.shots.length === 2 && !syncOn()), 'данные на компьютере остались');
console.log('провалов', bad); await b.close(); process.exit(bad ? 1 : 0);
