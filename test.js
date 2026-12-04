// Click-tests build/index.html in headless Chrome: every screen at 360, 390 and 414 px in light and dark with no
// horizontal overflow (study-kit's width helper), the lane picker, routes, the theme switch, persistence after a
// reload, and study-kit's idle-write check against a database stand-in that sorts keys.
// The stand-in lives in the test process (exposeBinding), as in Blast Radius after its Nov 24 fix, so it survives
// the reload that plays the second device.
// Run: node build.js && node test.js
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = (() => { try { return require('playwright'); } catch (e) { return require('/opt/npm-tools/node_modules/playwright'); } })();
const { overflow, shell, WIDTHS, SCHEMES } = require('./vendor/study-kit/widths.js');

const SCRATCH = process.env.SCRATCH || require('os').tmpdir();
// claude.ai serves the artifact body inside its own document; shell() reproduces that wrapper.
const html = fs.readFileSync(path.join(__dirname, 'build', 'index.html'), 'utf8');
const body = html.replace(/^[\s\S]*?<head>/, '').replace(/<\/head>\s*<body>/, '').replace(/<\/body>\s*<\/html>\s*$/, '').replace(/<meta[^>]*>/g, '').replace(/<title>.*?<\/title>/, '');
const file = path.join(SCRATCH, 'throughput-test.html');
fs.writeFileSync(file, shell(body));
const URL = 'file://' + file;
const BANK = JSON.parse(/const BANK = (.*?);<\/script>/s.exec(html)[1]);

let pass = 0; const fails = [];
function ok(c, m) { if (c) pass++; else { fails.push(m); console.log('FAIL', m); } }

(async () => {
  const browser = await chromium.launch();
  const errs = [];
  const newPage = async (opts, init) => {
    const binds = (opts || {}).__bindings; if (opts) delete opts.__bindings;
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, opts));
    for (const k in (binds || {})) await ctx.exposeBinding(k, binds[k]);
    await ctx.route('**/*', r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
    // The claude.ai artifact frame refuses native dialogs, so the app must never call them: any call is an error.
    await ctx.addInitScript(() => { for (const f of ['alert', 'confirm', 'prompt']) window[f] = () => { console.error('native ' + f + ' called'); return false; }; });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage(); page.setDefaultTimeout(6000);
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    return { ctx, page };
  };
  const fit = async (page, label) => { const r = await overflow(page); ok(r.ok, 'overflow ' + label + ' ' + JSON.stringify(r)); };
  const act = (page, a, id) => page.locator('[data-act="' + a + '"]' + (id ? '[data-id="' + id + '"]' : '')).first().click();

  // ---- 1. every screen, every width, both themes (system scheme and the forced opposite theme)
  for (const w of WIDTHS) for (const scheme of SCHEMES) {
    const { ctx, page } = await newPage({ viewport: { width: w, height: 800 }, colorScheme: scheme });
    const tag = w + ' ' + scheme;
    await page.goto(URL); await page.waitForSelector('.lanebtn');
    await fit(page, tag + ' home');
    await page.goto(URL + '#lane-quality'); await page.waitForSelector('.secrow');
    await fit(page, tag + ' quality lane');
    for (const h of ['#beer-game', '#mock', '#mock-cscp', '#lane-coo', '#lane-supply-chain', '#packet-tp-1', '#packet-tp-2', '#packet-tp-3', '#stage-tp-3-2', '#rp-tpl-1', '#rp-tpl-2'].concat(BANK.decks.flatMap(d => ['#deck-' + d.id, '#cards-' + d.id].concat(d.lessons.map(l => '#lesson-' + l.id))))) {
      await page.goto(URL + h); await page.waitForTimeout(120); await fit(page, tag + ' ' + h);
    }
    // a lesson with every question answered (long why/whyNot text), practice, a flipped card
    await page.goto(URL + '#lesson-ms-9'); await page.waitForSelector('[data-act="pick"]');
    for (let i = 0; i < 6; i++) { const b = page.locator('[data-act="pick"]:not([disabled])').nth(1); if (await b.count()) await b.click(); }
    await fit(page, tag + ' lesson ms-9 answered');
    await page.goto(URL + '#practice-measure'); await page.waitForSelector('[data-act="ppick"]'); await page.locator('[data-act="ppick"]').nth(2).click(); await page.waitForSelector('.verdict');
    await fit(page, tag + ' practice answered');
    await page.goto(URL + '#cards-measure'); await page.waitForSelector('[data-act="card-flip"]'); await act(page, 'card-flip'); await fit(page, tag + ' card flipped');
    // Beer Game: play screen and debrief
    await page.goto(URL + '#beer-game'); await page.waitForSelector('[data-act="beer-start"]'); await page.locator('[data-act="beer-start"]').click(); await page.waitForSelector('#beer-qty');
    await fit(page, tag + ' beer play');
    await page.evaluate(() => { window.__tp.beer.put('game', { ts: Date.now(), seat: 2, orders: Array.from({ length: 32 }, (x, i) => (i * 7) % 23) }); window.__tp.host.go('beer', {}); });
    await page.waitForSelector('#beer-table'); await fit(page, tag + ' beer debrief');
    // Supply chain lane and the inventory sim: intro, a review, the debrief
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('.secrow'); await fit(page, tag + ' supply chain lane');
    await page.goto(URL + '#inventory-sim'); await page.waitForSelector('#inv-q'); await fit(page, tag + ' inventory intro');
    await page.fill('#inv-q', '300'); await page.fill('#inv-rop', '250'); await act(page, 'inv-start'); await page.waitForSelector('#inv-news'); await fit(page, tag + ' inventory review');
    await act(page, 'inv-keep'); await page.waitForSelector('#inv-news'); await act(page, 'inv-keep'); await page.waitForSelector('#inv-news'); await act(page, 'inv-keep'); await page.waitForSelector('#inv-compare');
    await fit(page, tag + ' inventory debrief');
    await page.goto(URL + '#bottleneck-sim'); await page.waitForSelector('[data-act="bn-start"]'); await fit(page, tag + ' bottleneck intro');
    await act(page, 'bn-start'); await page.waitForSelector('#bn-line'); await page.locator('[data-act="bn-buy"][data-id="3"]').click(); await page.waitForSelector('#bn-hist'); await fit(page, tag + ' bottleneck round');
    for (let k = 0; k < 11; k++) await page.locator('[data-act="bn-buy"][data-id="-1"]').click();
    await page.waitForSelector('#bn-compare'); await fit(page, tag + ' bottleneck debrief');
    await page.goto(URL + '#run-tpn-1'); await page.waitForSelector('[data-act="dm-start"]'); await fit(page, tag + ' dmaic intro');
    await act(page, 'dm-start'); await page.waitForSelector('#dm-causes'); await act(page, 'dm-pick', '0'); await act(page, 'dm-pick', '1'); await act(page, 'dm-run'); await page.waitForSelector('#dm-hist'); await fit(page, tag + ' dmaic month');
    for (let k = 1; k < 8; k++) { await act(page, 'dm-run'); await page.waitForTimeout(30); }
    await page.waitForSelector('#dm-compare'); await fit(page, tag + ' dmaic debrief');
    // a Phase 2 lesson with every question answered, and the mock: question, review and result screens
    await page.goto(URL + '#lesson-an-6'); await page.waitForSelector('[data-act="pick"]');
    for (let i = 0; i < 4; i++) { const b = page.locator('[data-act="pick"]:not([disabled])').nth(0); if (await b.count()) await b.click(); }
    await fit(page, tag + ' lesson an-6 answered');
    await page.evaluate(() => { localStorage.removeItem('throughput:mock:v1'); window.__tp.mock.loadLocal(); });
    await page.goto(URL + '#mock'); await page.waitForSelector('[data-act="mock-start"]'); await page.locator('[data-act="mock-start"]').click(); await page.waitForSelector('#mq');
    await page.locator('[data-act="mock-pick"]').nth(1).click(); await page.locator('[data-act="mock-flag"]').click();
    await fit(page, tag + ' mock question');
    await page.locator('[data-act="mock-review"]').first().click(); await page.waitForSelector('.mgrid'); await fit(page, tag + ' mock review');
    await page.locator('[data-act="mock-submit"]').click(); await page.waitForSelector('.cfm'); await fit(page, tag + ' confirm dialog'); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('#mock-by'); await fit(page, tag + ' mock result');
    await page.goto(URL + '#mock-cscp'); await page.waitForSelector('[data-act="mock-start"]'); await fit(page, tag + ' CSCP mock intro');
    await page.locator('[data-act="mock-start"]').click(); await page.waitForSelector('#mq'); await page.locator('[data-act="mock-pick"]').nth(2).click(); await fit(page, tag + ' CSCP mock question');
    await page.locator('[data-act="mock-review"]').first().click(); await page.waitForSelector('.mgrid'); await page.locator('[data-act="mock-submit"]').click(); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('#mock-by'); await fit(page, tag + ' CSCP mock result');
    await page.goto(URL + '#craft'); await page.waitForTimeout(150); await fit(page, tag + ' craft list');
    await page.goto(URL + '#sims'); await page.waitForTimeout(150); await fit(page, tag + ' sims list');
    await page.goto(URL); await page.waitForSelector('.lanebtn');
    await act(page, 'theme', scheme === 'dark' ? 'light' : 'dark');
    ok(await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === (scheme === 'dark' ? 'light' : 'dark'), tag + ' theme switch sets data-theme');
    await fit(page, tag + ' home, forced other theme');
    await page.goto(URL + '#lane-quality'); await page.waitForSelector('.secrow');
    await fit(page, tag + ' quality lane, forced other theme');
    for (const h of ['#lesson-df-8', '#deck-define', '#beer-game', '#lesson-an-1', '#lesson-im-2', '#lesson-co-1', '#lesson-an-3', '#mock']) { await page.goto(URL + h); await page.waitForTimeout(150); await fit(page, tag + ' ' + h + ', forced other theme'); }
    await ctx.close();
  }

  // ---- 2. lane picker, routes, reload
  {
    const { ctx, page } = await newPage();
    await page.goto(URL); await page.waitForSelector('.lanebtn');
    ok(/Throughput/.test(await page.locator('.brand').textContent()), 'brand reads Throughput');
    const lanes = await page.locator('.lanebtn').evaluateAll(b => b.map(x => ({ id: x.dataset.id, off: x.disabled, t: x.textContent })));
    ok(lanes.map(l => l.id).join() === 'quality,supply-chain,coo', 'lane order ' + lanes.map(l => l.id).join());
    ok(lanes.every(l => !l.off), 'all three lanes are active (Phase 4)');
    ok(/Quality and process improvement/.test(lanes[0].t) && /Supply chain/.test(lanes[1].t) && /Chief Operating Officer \(COO\)/.test(lanes[2].t), 'lane names');
    ok(lanes.every(l => !/\b(CDO|CRO|CPO|CCO)\b/.test(l.t)), 'no colliding bare acronyms in lane names');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('.secrow');
    const scs = await page.locator('.secrow').evaluateAll(r => r.map(x => x.id));
    ok(scs.join() === 'supply-chain-inventory,supply-chain-bottleneck,supply-chain-beer,supply-chain-sc1,supply-chain-sc2,supply-chain-sc3,supply-chain-sc4,supply-chain-sc5,supply-chain-sc6,supply-chain-sc7,supply-chain-sc8,supply-chain-mock,supply-chain-cpo1', 'supply chain sections ' + scs.join());
    const sct = await page.locator('.secrow').allTextContents();
    ok([10, 10, 17, 19, 9, 17, 10, 8].every((n, i) => sct[i + 3].indexOf(n + '% of the exam') !== -1), 'ASCM module weights shown');
    ok(/150 questions \(130 scored, 20 unscored pretest\), 3\.5 hours/.test(await page.locator('main').textContent()) && /pass at 300/.test(await page.locator('main').textContent()), 'CSCP exam facts shown');
    ok(await page.locator('#supply-chain-beer a[href="#beer-game"]').count() === 1 && await page.locator('#supply-chain-inventory a[href="#inventory-sim"]').count() === 1, 'lane links the Beer Game and the inventory sim');
    await page.goto(URL); await page.waitForSelector('.lanebtn');
    await act(page, 'lane', 'quality'); await page.waitForSelector('.secrow');
    ok(/#lane-quality$/.test(page.url()), 'opening Quality sets #lane-quality');
    const secs = await page.locator('.secrow').evaluateAll(r => r.map(x => x.id));
    ok(secs.join() === 'quality-overview,quality-define,quality-measure,quality-analyze,quality-improve,quality-control,quality-mock,quality-dmaic', 'quality sections ' + secs.join());
    const qs = await page.locator('.secrow').allTextContents();
    ok([11, 20, 20, 18, 16, 15].every((n, i) => qs[i].indexOf(n + ' of 100 scored questions') !== -1), 'section weights shown');
    ok(/110 questions \(100 scored\), 4 h 18 min/.test(await page.locator('main').textContent()), 'exam facts shown');
    await page.reload(); await page.waitForSelector('.secrow');
    ok(await page.locator('.secrow').count() === 8, 'lane route survives a reload');
    await act(page, 'home'); await page.waitForSelector('.lanebtn');
    ok(/last visited/.test(await page.locator('.lanebtn[data-id="quality"]').textContent()), 'home marks the last lane');
    ok(/Saved on this device/.test(await page.locator('#prefs-saved').textContent()), 'save line without Claude');
    // Engines load with role-play rules on (no content yet).
    ok(BANK.craft.map(p => p.id).join() === 'TP-1,TP-2,TP-3' && BANK.runs.length === 0 && BANK.roleplays.map(r => r.id).join() === 'TPL-1,TPL-2', 'Phase 4: packets TP-1..3, role-plays TPL-1..2, no kit runs (TPN-1 is app-side)');
    ok(/^v0\.2\.2$/.test(BANK.kitVersion), 'study-kit pinned to v0.2.2');
    await page.goto(URL + '#sims'); await page.waitForTimeout(150);
    ok(/Simulations/.test(await page.locator('.playtop .ttl').textContent()), '#sims opens the Simulations list');
    await ctx.close();
  }

  // ---- 2b. decks and the Beer Game
  {
    const BG = require('./math/beer.js');
    const { ctx, page } = await newPage();
    await page.goto(URL + '#lane-quality'); await page.waitForSelector('.secrow');
    for (const id of ['overview', 'define', 'measure', 'analyze', 'improve', 'control']) ok(await page.locator('#quality-' + id + ' a[href="#deck-' + id + '"]').count() === 1, 'lane links the ' + id + ' deck');
    ok(await page.locator('#quality-mock a[href="#mock"]').count() === 1 && await page.locator('.secrow .soon').count() === 0, 'lane links the mock; no section shows "Phase n" any more');
    // Approved outlines: lessons / questions / cards per deck (Phase 1 and Phase 2 proposals)
    const OUT = { overview: [6, 16, 16], define: [9, 30, 20], measure: [9, 30, 24], analyze: [9, 27, 22], improve: [7, 24, 20], control: [7, 23, 22],
      // Phase 3: ASCM weights (lessons / questions / cards)
      sc1: [5, 15, 11], sc2: [5, 15, 11], sc3: [8, 26, 19], sc4: [9, 29, 22], sc5: [4, 13, 10], sc6: [8, 25, 19], sc7: [5, 15, 11], sc8: [4, 12, 9],
      // Phase 4: COO lane and the CPO deck
      coo1: [5, 12, 10], coo2: [5, 12, 10], coo3: [5, 12, 10], coo4: [5, 12, 10], coo5: [5, 12, 10], coo6: [5, 12, 10], cpo1: [5, 12, 10] };
    ok(BANK.decks.filter(d => d.lane === 'quality').map(d => d.id).join() === 'overview,define,measure,analyze,improve,control', 'quality decks in BoK order');
    ok(BANK.decks.filter(d => d.lane === 'supply-chain').every(d => /^(sc[1-8]|cpo1)$/.test(d.id)), 'supply chain decks are sc1..sc8 and cpo1');
    for (const d of BANK.decks) {
      await page.goto(URL + '#deck-' + d.id); await page.waitForSelector('.itemrow');
      ok(await page.locator('main .itemrow').count() === OUT[d.id][0], d.id + ': ' + OUT[d.id][0] + ' lessons listed');
      ok(/Draft/.test(await page.locator('main').textContent()), d.id + ': Draft label');
      ok(d.questions.length === OUT[d.id][1] && d.cards.length === OUT[d.id][2], d.id + ': approved question and card counts');
      ok(d.questions.every(q => q.status === 'Draft') && d.lessons.every(l => l.status === 'Draft'), d.id + ': every lesson and question is Draft');
      for (const l of d.lessons) {
        await page.goto(URL + '#lesson-' + l.id); await page.waitForSelector('.prose');
        const n = await page.locator('[data-act="pick"]').evaluateAll(b => new Set(b.map(x => x.dataset.id)).size);
        ok(n === d.questions.filter(q => q.lesson === l.id).length, l.id + ': its questions shown (' + n + ')');
        ok(await page.locator('.src:not(.outside) li').count() === l.sources.length && l.sources.length > 0, l.id + ': sources listed');
        ok(await page.locator('figure.lfig svg.fig').count() === (l.figs || []).length, l.id + ': ' + (l.figs || []).length + ' figure(s) drawn');
        if (['overview', 'analyze', 'improve', 'control'].includes(d.id) || d.lane === 'supply-chain') {   // Phase 2 and 3: every keyed answer is marked right in the page
          for (const q of d.questions.filter(x => x.lesson === l.id)) {
            await page.locator('[data-act="pick"][data-id="' + q.id + '"][data-j="' + q.answer + '"]').click();
            ok(/Right/.test(await page.locator('#q-' + q.id.toLowerCase() + ' .verdict').textContent()), q.id + ': keyed answer marked right');
          }
        }
      }
    }
    // figures carry a text alternative and name numbers that match the lesson text
    await page.goto(URL + '#lesson-co-1'); await page.waitForSelector('figure.lfig');
    ok(/UCL 51\.24, center 50\.20 and LCL 49\.16/.test(await page.locator('figure.lfig svg').getAttribute('aria-label')) && /51\.24/.test(await page.locator('.prose').textContent()), 'co-1 chart label and text agree on the limits');
    await page.goto(URL + '#lesson-im-2'); await page.waitForSelector('figure.lfig');
    ok(await page.locator('figure.lfig').count() === 2, 'im-2 draws the main-effects and interaction plots');
    ok(!/\{\{|NaN|undefined/.test(JSON.stringify(BANK.decks)), 'no unfilled placeholder or NaN in deck text');
    // answering saves; the deck page counts it
    await page.goto(URL + '#lesson-df-8'); await page.waitForSelector('[data-act="pick"]');
    const q24 = BANK.decks.find(d => d.id === 'define').questions.find(q => q.id === 'DF-24');
    await page.locator('[data-act="pick"][data-id="DF-24"][data-j="' + q24.answer + '"]').click(); await page.waitForSelector('#q-df-24 .verdict');
    ok(/Right/.test(await page.locator('#q-df-24 .verdict').textContent()) && /30,000/.test(await page.locator('#q-df-24').textContent()), 'DF-24 keyed answer is right and shows 30,000 DPMO');
    await page.locator('[data-act="pick"][data-id="DF-25"][data-j="0"]').click(); await page.waitForSelector('#q-df-25 .verdict');
    ok(/Not quite/.test(await page.locator('#q-df-25 .verdict').textContent()) && /84\.8%/.test(await page.locator('#q-df-25').textContent()), 'DF-25 wrong pick explained; RTY 84.8%');
    await page.goto(URL + '#deck-define'); await page.waitForSelector('.stat');
    ok(/1\/30/.test(await page.locator('.stat').textContent()), 'deck counts one right');
    // practice: ten questions, unseen first
    await page.goto(URL + '#deck-define'); await act(page, 'practice', 'define'); await page.waitForSelector('[data-act="ppick"]');
    let seenIds = [];
    for (let i = 0; i < 10; i++) { const id = await page.locator('[data-act="ppick"]').first().getAttribute('data-id'); seenIds.push(id); await page.locator('[data-act="ppick"]').first().click(); await page.waitForSelector('.verdict'); await act(page, 'pnext'); }
    await page.waitForSelector('main h2');
    ok(/of 10 right/.test(await page.locator('main h2').first().textContent()) && new Set(seenIds).size === 10, 'practice runs ten distinct questions to a result');
    ok(!seenIds.includes('DF-24') && !seenIds.includes('DF-25'), 'practice puts unseen questions first');
    // cards
    await page.goto(URL + '#cards-define'); await act(page, 'card-flip'); await page.waitForSelector('.flash .back');
    ok(/Suppliers, inputs/.test(await page.locator('.flash .back').textContent()), 'first card is SIPOC');
    await page.locator('[data-act="card-mark"][data-id="again"]').click(); await page.waitForTimeout(80);
    await act(page, 'cards-only'); await page.waitForSelector('.flash');
    ok(/1\/1/.test(await page.locator('.playtop .meta').textContent()), 'Again-only shows the one card marked Again');
    await act(page, 'card-flip'); await page.locator('[data-act="card-mark"][data-id="got"]').click(); await page.waitForTimeout(80);
    ok(/No cards marked Again/.test(await page.locator('main').textContent()), 'marking it Got it empties the Again list');
    // Beer Game: a full game with "same as last week", Enter key, a bad entry, then the debrief against the engine
    await page.goto(URL + '#beer-game'); await page.waitForSelector('[data-act="beer-seat"]');
    ok(await page.locator('[data-act="beer-seat"][aria-pressed="true"]').getAttribute('data-id') === '1', 'Wholesaler suggested first');
    await act(page, 'beer-start'); await page.waitForSelector('#beer-qty');
    ok(/Week 5/.test(await page.locator('.playtop .meta').textContent()), 'play starts at week 5');
    const st5 = await page.locator('#beer-status .v').allTextContents();
    ok(st5.slice(0, 5).join() === '12,0,4,4,12', 'week 5 position for the Wholesaler: on hand 12, backlog 0, order in 4, delivered 4, on order 12 (' + st5.join() + ')');
    await page.fill('#beer-qty', '-3'); await act(page, 'beer-order'); await page.waitForTimeout(100);
    ok(await page.locator('.toast').count() === 1 && /Week 5/.test(await page.locator('.playtop .meta').textContent()), 'a negative order is refused');
    await page.fill('#beer-qty', '9'); await page.press('#beer-qty', 'Enter'); await page.waitForFunction(() => /Week 6/.test(document.querySelector('.playtop .meta').textContent));
    for (let i = 0; i < 31; i++) await act(page, 'beer-same');
    await page.waitForSelector('#beer-table');
    const want = BG.stats(BG.game(1, [9].concat(Array(31).fill(9))));
    const score = await page.locator('#beer-score .v').allTextContents();
    const d$ = h => '$' + (h / 2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    ok(score[0] === d$(want.stages[1].cost2) && score[1] === d$(want.team2), 'debrief costs match the engine (' + score.slice(0, 2).join(' ') + ')');
    ok(score[2] === '$204.00' && score[3] === '$2,694.00', 'benchmark $204.00 and all-average $2,694.00 shown');
    const rows = await page.locator('#beer-table tbody tr').allTextContents();
    ok(rows.length === 4 && rows.every((r, i) => r.indexOf(String(want.stages[i].peak)) !== -1), 'debrief table shows each stage');
    ok(await page.locator('svg.fig polyline').count() === 5, 'bullwhip chart draws four stages and demand');
    await page.goto(URL); await page.goto(URL + '#beer-game'); await page.waitForSelector('[data-act="beer-seat"]');
    ok(/best \$/.test(await page.locator('[data-act="beer-seat"][data-id="1"]').textContent()), 'best cost per stage remembered');
    // abandon
    await page.locator('[data-act="beer-seat"][data-id="3"]').click(); await act(page, 'beer-start'); await page.waitForSelector('#beer-qty');
    await act(page, 'beer-quit'); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('[data-act="beer-seat"]');
    ok(!(await page.evaluate(() => { const g = window.__tp.beer.get('game'); return g && !g.done; })), 'abandoning ends the game');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('.itemrow[href="#beer-game"]');
    ok(/Draft/.test(await page.locator('.itemrow[href="#beer-game"]').textContent()), 'the Supply chain lane lists the Beer Game as Draft');
    await ctx.close();
  }

  // ---- 2c. timed mock
  {
    const { ctx, page } = await newPage();
    const M = BANK.mock;
    ok(M.total === 110 && M.minutes === 258 && Object.values(M.draw).reduce((a, b) => a + b, 0) === 110, 'mock: 110 questions in 258 minutes');
    ok(JSON.stringify(M.draw) === JSON.stringify({ overview: 12, define: 22, measure: 22, analyze: 20, improve: 18, control: 16 }), 'mock: drawn in the BoK ratio ' + JSON.stringify(M.draw));
    ok(/550 of a possible 750/.test(M.scoring) && /no pass line/.test(M.scoring), 'mock: ASQ scoring stated, no pass line');
    await page.goto(URL + '#mock'); await page.waitForSelector('[data-act="mock-start"]');
    ok(!/pass(ing)? (score|mark|line) (is|of) \d/i.test(await page.locator('main').textContent()), 'mock: no pass mark shown');
    ok(await page.locator('[data-act="mock-pause-opt"]').getAttribute('aria-pressed') === 'false', 'mock: pausing off by default');
    ok(await page.locator('[data-act="mock-pool"][data-id="held"]').getAttribute('aria-pressed') === 'true', 'mock: held-out pool chosen by default');
    // held-out pool: 110 mock-only questions, none in any deck, in the draw per section, ids all claimed
    {
      const P = M.pool, all = Object.values(P).flat(), deckIds = new Set(BANK.decks.flatMap(d => d.questions.map(q => q.id)));
      ok(all.length === 110 && new Set(all.map(q => q.id)).size === 110 && all.every(q => !deckIds.has(q.id) && q.held && q.status === 'Draft'), 'pool: 110 distinct Draft questions, none shared with a deck');
      ok(JSON.stringify(Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.length]))) === JSON.stringify(M.draw), 'pool: counts per section match the draw');
      ok(all.every(q => !/\{\{/.test(q.stem + q.options.join('') + q.why)), 'pool: every number placeholder filled');
      const lessons = new Set(BANK.decks.flatMap(d => d.lessons.map(l => l.id)));
      ok(all.every(q => lessons.has(q.lesson)), 'pool: every question links to a real lesson');
      await page.locator('[data-act="mock-start"]').click(); await page.waitForSelector('#mq');
      const hid = await page.evaluate(() => window.__tp.mock.get('run'));
      ok(hid.pool === 'held' && hid.ids.length === 110 && new Set(hid.ids).size === 110 && hid.ids.every(id => all.some(q => q.id === id)), 'mock: held-out run uses all 110 pool questions');
      const q0 = all.find(q => q.id === hid.ids[0]);
      ok((await page.locator('#mq .stem').textContent()) === q0.stem, 'mock: held-out question renders');
      await page.locator('[data-act="mock-pick"][data-j="' + ((q0.answer + 1) % 4) + '"]').click();
      await page.locator('[data-act="mock-review"]').first().click(); await page.locator('[data-act="mock-submit"]').click(); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('#mock-by');
      ok(/held-out questions/.test(await page.locator('main').textContent()) && await page.locator('#mock-misses details.miss').count() === 110, 'mock result: held-out run, 110 misses listed');
      const d0 = page.locator('#mock-misses details.miss').first(); await d0.locator('summary').click();
      ok(await d0.locator('.stem').isVisible() && await d0.locator('.mopts li').count() === 4 && await d0.locator('.mopts li.is-right').count() === 1 && await d0.locator('.mopts li.is-wrong').count() === 1 && /Why:/.test(await d0.textContent()) && /Your pick:/.test(await d0.textContent()), 'mock result: a miss opens to stem, options, answer, your pick and why');
      ok(await page.evaluate(() => window.__tp.mock.get('last').pool) === 'held', 'mock: result records the pool');
      ok(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('throughput:decks:v1') || '{}')).every(k => !/^MK-/.test(k))), 'pool: held-out answers never enter deck progress');
      await page.goto(URL + '#lane-quality'); await page.goto(URL + '#mock'); await page.waitForSelector('[data-act="mock-start"]');
    }
    await page.locator('[data-act="mock-pool"][data-id="decks"]').click();
    ok(await page.locator('[data-act="mock-pool"][data-id="decks"]').getAttribute('aria-pressed') === 'true', 'mock: deck pool can be chosen');
    await page.locator('[data-act="mock-start"]').click(); await page.waitForSelector('#mq');
    const ids = await page.evaluate(() => window.__tp.mock.get('run').ids);
    const QSEC = {}; BANK.decks.forEach(d => d.questions.forEach(q => { QSEC[q.id] = d.id; }));
    const per = {}; ids.forEach(id => { per[QSEC[id]] = (per[QSEC[id]] || 0) + 1; });
    ok(ids.every(id => BANK.decks.flatMap(d => d.questions).find(q => q.id === id).mock) && ids.length === 110 && new Set(ids).size === 110 && JSON.stringify(per) === JSON.stringify(M.draw), 'mock: 110 distinct questions, counts per section match the draw');
    ok(/^4:1[78]:\d\d$/.test(await page.locator('#mock-clock').textContent()), 'mock: clock starts at 4:18:00 (' + await page.locator('#mock-clock').textContent() + ')');
    ok(await page.locator('[data-act="mock-pause"]').count() === 0, 'mock: no Pause button when pausing is off');
    ok(!/Draft|BoK|Remember|Understand|Apply|Analyze|Evaluate|Create/.test(await page.locator('#mq .row').textContent()), 'mock: question shows no section, level or key hints');
    // answer the first three with the key, the fourth wrongly; flag the fourth
    for (let k = 0; k < 4; k++) {
      const q = BANK.decks.flatMap(d => d.questions).find(x => x.id === ids[k]);
      await page.locator('[data-act="mock-pick"][data-j="' + (k < 3 ? q.answer : (q.answer + 1) % 4) + '"]').click();
      if (k === 3) await page.locator('[data-act="mock-flag"]').click();
      if (k < 3) await page.locator('[data-act="mock-go"]', { hasText: 'Next' }).click();
    }
    ok(await page.locator('.opt.is-picked').count() === 1 && await page.locator('[data-act="mock-flag"]').getAttribute('aria-pressed') === 'true', 'mock: pick and flag shown');
    const t1 = await page.evaluate(() => window.__tp.mock.get('run').start);
    await page.waitForTimeout(1200); await page.reload(); await page.waitForSelector('#mq');
    const r2 = await page.evaluate(() => window.__tp.mock.get('run'));
    ok(r2.start === t1 && r2.i === 3 && Object.keys(r2.picks).length === 4 && r2.flags[ids[3]] === 1, 'mock: a reload keeps the start time, position, answers and flag');
    ok(/Mock · 4 of 110/.test(await page.locator('.playtop .ttl').textContent()), 'mock: reload returns to question 4');
    const c1 = await page.locator('#mock-clock').textContent(); await page.waitForTimeout(2100); const c2 = await page.locator('#mock-clock').textContent();
    ok(c1 !== c2, 'mock: the clock runs (' + c1 + ' then ' + c2 + ')');
    await page.locator('[data-act="mock-review"]').first().click(); await page.waitForSelector('.mgrid');
    ok(await page.locator('.mgrid button').count() === 110 && await page.locator('.mgrid button.ans').count() === 4 && await page.locator('.mgrid button.flg').count() === 1, 'mock: review grid shows 110, 4 answered, 1 flagged');
    await page.locator('[data-act="mock-flagged"]').click();
    ok(await page.locator('.mgrid button').count() === 1, 'mock: "Only flagged" shows the flagged question');
    await page.locator('.mgrid button').first().click(); await page.waitForSelector('#mq');
    ok(/Mock · 4 of 110/.test(await page.locator('.playtop .ttl').textContent()), 'mock: review jumps to the flagged question');
    await page.locator('[data-act="mock-review"]').first().click(); await page.waitForSelector('.mgrid');
    await page.locator('[data-act="mock-submit"]').click(); await page.waitForSelector('.cfm');
    const msg = await page.locator('.cfm').textContent();
    ok(await page.locator('.cfm').getAttribute('role') === 'alertdialog' && await page.evaluate(() => document.activeElement.dataset.cfm) === 'cancel', 'confirm: in-page alertdialog, focus on Cancel');
    await page.keyboard.press('Escape');
    ok(await page.locator('.cfm').count() === 0 && await page.locator('.mgrid').count() === 1, 'confirm: Escape cancels and keeps the review screen');
    await page.locator('[data-act="mock-submit"]').click(); await page.locator('[data-cfm="cancel"]').click();
    ok(await page.locator('.mgrid').count() === 1 && !(await page.evaluate(() => window.__tp.mock.get('run').done)), 'confirm: Cancel leaves the mock running');
    await page.locator('[data-act="mock-submit"]').click(); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('#mock-by');
    ok(/106 questions are unanswered/.test(msg), 'mock: submit warns about unanswered questions');
    ok((await page.locator('#mock-score .v').allTextContents()).join() === '3/110,3%', 'mock: score 3 of 110 (' + (await page.locator('#mock-score .v').allTextContents()).join() + ')');
    const cells = await page.locator('#mock-by tbody tr td:nth-child(2)').allTextContents();
    ok(cells.length === 6 && cells.map(c => +c.split('/')[1]).join() === Object.values(M.draw).join() && cells.reduce((a, c) => a + +c.split('/')[0], 0) === 3, 'mock: results by section for six sections (' + cells.join(' ') + ')');
    ok(await page.locator('#mock-misses details.miss').count() === 107 && await page.locator('#mock-misses a[href^="#lesson-"]').count() === 107, 'mock: each miss links to its lesson');
    ok(/550 of a possible 750/.test(await page.locator('main').textContent()), 'mock result: ASQ scoring note shown, no pass line');
    await page.goto(URL + '#lane-quality'); await page.waitForSelector('#quality-mock');
    ok(/last: 3 of 110/.test(await page.locator('#quality-mock').textContent()), 'lane shows the last mock result');
    // time runs out: a run started 4 h 19 min ago submits itself on opening
    await page.evaluate(ids => { window.__tp.mock.put('run', { ts: Date.now(), ids, picks: {}, flags: {}, start: Date.now() - 259 * 60000, allowPause: false, pausedAt: 0, pausedMs: 0, i: 0 }); }, ids);
    await page.goto(URL + '#mock'); await page.waitForSelector('#mock-by');
    ok(/Time ran out/.test(await page.locator('main').textContent()) && /4:18:00 used/.test(await page.locator('main').textContent()), 'mock: submits itself at 0:00:00');
    // pausing, when allowed, stops the clock and hides the question
    await page.goto(URL + '#lane-quality'); await page.goto(URL + '#mock'); await page.waitForSelector('[data-act="mock-start"]');
    await page.locator('[data-act="mock-pause-opt"]').click(); await page.locator('[data-act="mock-start"]').click(); await page.waitForSelector('#mq');
    await page.locator('[data-act="mock-pause"]').click(); await page.waitForSelector('[data-act="mock-resume"]');
    const p1 = await page.locator('#mock-clock').textContent(); await page.waitForTimeout(2100);
    ok(p1 === await page.locator('#mock-clock').textContent() && await page.locator('#mq').count() === 0, 'mock: pause stops the clock and hides the question');
    await page.locator('[data-act="mock-resume"]').click(); await page.waitForSelector('#mq');
    await page.locator('[data-act="mock-review"]').first().click(); await page.locator('[data-act="mock-quit"]').click(); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('[data-act="mock-start"]');
    ok(!(await page.evaluate(() => { const r = window.__tp.mock.get('run'); return r && !r.done; })), 'mock: abandoning ends the run');
    await ctx.close();
  }

  // ---- 2d2. CSCP timed mock (Phase 3b)
  {
    const { ctx, page } = await newPage(), C = BANK.mocks.cscp, Q = BANK.mocks.mock;
    ok(C.total === 150 && C.minutes === 210 && JSON.stringify(C.draw) === JSON.stringify({ sc1: 15, sc2: 15, sc3: 26, sc4: 29, sc5: 13, sc6: 25, sc7: 15, sc8: 12 }), 'CSCP mock: 150 questions in 210 minutes, drawn by module weight ' + JSON.stringify(C.draw));
    ok(/200 to 350/.test(C.scoring) && /no pass line/.test(C.scoring), 'CSCP mock: ASCM scoring stated, no pass line');
    const all = [].concat(...Object.values(C.pool)), deckIds = new Set(BANK.decks.flatMap(d => d.questions.map(q => q.id)));
    ok(all.length === 150 && new Set(all.map(q => q.id)).size === 150 && all.every(q => /^MK-SC[1-8]-\d\d$/.test(q.id) && !deckIds.has(q.id)), 'CSCP pool: 150 mock-only questions, none in a deck');
    ok(C.order.every(id => C.pool[id].length === C.draw[id]), 'CSCP pool: counts per module equal the draw');
    ok(all.every(q => q.options.concat([q.stem, q.why], Object.values(q.whyNot)).every(t => !/\{\{|NaN|undefined/.test(t))), 'CSCP pool: every placeholder filled');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('#supply-chain-mock');
    ok(await page.locator('#supply-chain-mock a[href="#mock-cscp"]').count() === 1 && /150 questions · 3 h 30 min/.test(await page.locator('#supply-chain-mock').textContent()), 'lane links the CSCP mock');
    await page.goto(URL + '#mock-cscp'); await page.waitForSelector('[data-act="mock-start"]');
    ok(/ASCM CSCP/.test(await page.locator('main').textContent()) && await page.locator('#mock-draw tbody tr').count() === 8 && await page.locator('[data-act="mock-pool"][data-id="held"]').getAttribute('aria-pressed') === 'true', 'CSCP mock intro: eight modules, held-out by default');
    ok(/Supply chain lane/.test(await page.locator('.playtop, header').first().innerHTML()), 'CSCP mock: back link goes to the Supply chain lane');
    await page.locator('[data-act="mock-start"]').click(); await page.waitForSelector('#mq');
    const run = await page.evaluate(() => window.__tp.mock.get('cscpRun'));
    ok(run && run.pool === 'held' && run.ids.length === 150 && new Set(run.ids).size === 150 && run.ids.every(id => all.some(q => q.id === id)), 'CSCP mock: held-out run uses all 150 pool questions');
    ok(!(await page.evaluate(() => { const r = window.__tp.mock.get('run'); return r && !r.done; })), 'CSCP mock: the Green Belt run is untouched');
    ok(/^3:(30:00|29:5\d)$/.test(await page.locator('#mock-clock').textContent()), 'CSCP mock: clock starts at 3:30:00 (' + await page.locator('#mock-clock').textContent() + ')');
    const q0 = all.find(q => q.id === run.ids[0]);
    await page.locator('[data-act="mock-pick"][data-j="' + q0.answer + '"]').click();
    await page.reload(); await page.waitForSelector('#mq');
    ok(/Mock · 1 of 150/.test(await page.locator('.playtop .ttl').textContent()) && await page.locator('.opt.is-picked').count() === 1, 'CSCP mock: a reload keeps the run and the pick');
    await page.locator('[data-act="mock-review"]').first().click(); await page.locator('[data-act="mock-submit"]').click(); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('#mock-by');
    ok((await page.locator('#mock-score .v').allTextContents()).join() === '1/150,1%', 'CSCP mock: score 1 of 150');
    const cells = await page.locator('#mock-by tbody tr td:nth-child(2)').allTextContents();
    ok(cells.length === 8 && cells.map(c => +c.split('/')[1]).join() === Object.values(C.draw).join(), 'CSCP mock: results by module for eight modules (' + cells.join(' ') + ')');
    ok(/Module/.test(await page.locator('#mock-by thead').textContent()) && /200 to 350/.test(await page.locator('main').textContent()), 'CSCP mock result: module table and ASCM scoring note');
    ok(await page.locator('#mock-misses details.miss').count() === 149 && await page.locator('#mock-misses a[href^="#lesson-sc"]').count() === 149, 'CSCP mock: each miss links to a supply chain lesson');
    ok(await page.evaluate(() => window.__tp.mock.get('cscpLast').total) === 150 && !(await page.evaluate(() => window.__tp.mock.get('last'))), 'CSCP mock: result saved under its own key');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('#supply-chain-mock');
    ok(/last: 1 of 150/.test(await page.locator('#supply-chain-mock').textContent()), 'lane shows the last CSCP mock result');
    await page.goto(URL + '#lane-quality'); await page.waitForSelector('#quality-mock');
    ok(!/last:/.test(await page.locator('#quality-mock').textContent()) && Q.total === 110, 'Green Belt mock row unaffected by the CSCP result');
    await ctx.close();
  }

  // ---- 2e. inventory sim (Phase 3)
  {
    const IE = require('./math/inventory.js'), INVD = require('./data/inventory.json');
    const { ctx, page } = await newPage();
    const B = BANK.inventory;
    ok(B && B.data.demand.length === 26 && B.textbook.length === 4 && B.textbook[0].q === 283, 'inventory: 26 weeks of demand and a textbook policy with EOQ 283');
    ok(B.lesson.every(p => !/\{[A-Za-z0-9]+\}/.test(p)) && B.briefing.concat(B.news).every(p => !/\{[A-Za-z0-9]+\}/.test(p)), 'inventory: every placeholder filled');
    await page.goto(URL + '#inventory-sim'); await page.waitForSelector('#inv-q');
    await page.fill('#inv-q', ''); await act(page, 'inv-start'); await page.waitForTimeout(150);
    ok(await page.locator('#inv-news').count() === 0 && await page.evaluate(() => !window.__tp.inv.get('game')), 'inventory: blank Q is refused');
    await page.fill('#inv-q', '-5'); await page.fill('#inv-rop', '100'); await act(page, 'inv-start'); await page.waitForTimeout(150);
    ok(await page.locator('#inv-news').count() === 0, 'inventory: negative Q is refused');
    // play the textbook policy through the page; the debrief must match the engine and the build's reference
    const tb = B.textbook;
    await page.fill('#inv-q', String(tb[0].q)); await page.fill('#inv-rop', String(tb[0].rop)); await act(page, 'inv-start'); await page.waitForSelector('#inv-news');
    ok(/After week 6/.test(await page.locator('main').textContent()) && /promotion in weeks 9 and 10/.test(await page.locator('#inv-news').textContent()), 'inventory: review 1 after week 6 with the promotion news');
    const r6 = IE.play(INVD, [tb[0]]);
    ok((await page.locator('#inv-status .v').first().textContent()) === String(r6.h.onHand[5]), 'inventory: on hand after week 6 matches the engine (' + r6.h.onHand[5] + ')');
    ok(await page.locator('#inv-table tbody tr').count() === 6, 'inventory: six recent weeks shown');
    await page.reload(); await page.waitForSelector('#inv-news');
    ok(/Review 1 of 3/.test(await page.locator('.playtop .meta').textContent()), 'inventory: a reload returns to the same review');
    for (let p = 1; p < 4; p++) {
      await page.fill('#inv-q', String(tb[p].q)); await page.fill('#inv-rop', String(tb[p].rop)); await act(page, 'inv-next');
      await page.waitForSelector(p < 3 ? '#inv-news' : '#inv-compare');
      if (p === 1) ok(/week 14 onward, delivery takes 4 weeks/.test(await page.locator('#inv-news').textContent()), 'inventory: review 2 brings the lead-time news');
    }
    const tbs = IE.stats(IE.play(INVD, tb), INVD), cents = c => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const sc = await page.locator('#inv-score .v').allTextContents();
    ok(sc[0] === cents(tbs.total) && sc[1] === (100 * tbs.fill).toFixed(1) + '%', 'inventory: debrief total and fill match the engine (' + sc.slice(0, 2).join(' ') + ')');
    const rows = await page.locator('#inv-compare tbody tr').allTextContents();
    ok(rows.length === 4 && rows[0].indexOf(cents(tbs.total)) !== -1 && rows[1].indexOf(cents(B.ref.textbook.total)) !== -1 && rows[3].indexOf(cents(B.hindsight.total)) !== -1, 'inventory: comparison table has you, textbook, unchanged and hindsight');
    ok(B.ref.unchanged.total > B.ref.textbook.total && B.hindsight.total <= B.ref.textbook.total, 'inventory: unchanged costs more than textbook; hindsight costs no more');
    ok(await page.locator('svg.fig polyline').count() === 2 && await page.locator('svg.fig').getAttribute('aria-label') !== null, 'inventory: chart with on hand and reorder point lines');
    ok(await page.evaluate(() => window.__tp.inv.get('best').total) === tbs.total, 'inventory: best total saved');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('#supply-chain-inventory');
    ok(new RegExp('best ' + cents(tbs.total).replace(/[$.]/g, '\\$&')).test(await page.locator('#supply-chain-inventory').textContent()), 'inventory: the lane shows the best total');
    // keep button carries the settings forward; abandon ends the game
    await page.goto(URL + '#inventory-sim'); await page.waitForSelector('#inv-q'); await page.fill('#inv-q', '400'); await page.fill('#inv-rop', '300'); await act(page, 'inv-start'); await page.waitForSelector('#inv-news');
    await act(page, 'inv-keep'); await page.waitForSelector('#inv-news');
    ok(JSON.stringify(await page.evaluate(() => window.__tp.inv.get('game').dec)) === JSON.stringify([{ q: 400, rop: 300 }, { q: 400, rop: 300 }]), 'inventory: Keep repeats the last settings');
    await act(page, 'inv-quit'); await page.waitForSelector('.cfm'); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('#inv-q');
    ok(await page.evaluate(() => { const g = window.__tp.inv.get('game'); return !g || g.done; }), 'inventory: abandoning ends the game');
    await ctx.close();
  }

  // ---- 2f. bottleneck line (Phase 3)
  {
    const BNE = require('./math/bottleneck.js'), R = BNE.RULES;
    const { ctx, page } = await newPage(), B = BANK.bottleneck;
    const cache = require('./data/bottleneck-best.json');
    ok(B && B.best.searched === cache.best.searched && B.best.searched > 3e6 && B.best.release === 'rope', 'bottleneck: best plan from the agreed exhaustive search (' + B.best.searched + ' plans) and it paces release');
    ok(B.lesson.concat(B.briefing, [B.blurb]).every(p => !/\{[A-Za-z0-9]+\}/.test(p)), 'bottleneck: every placeholder filled');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('#supply-chain-bottleneck');
    ok(await page.locator('#supply-chain-bottleneck a[href="#bottleneck-sim"]').count() === 1, 'lane links the bottleneck sim');
    await page.goto(URL + '#bottleneck-sim'); await page.waitForSelector('[data-act="bn-start"]');
    ok(await page.locator('[data-act="bn-rel"][data-id="rope"]').getAttribute('aria-pressed') === 'true', 'bottleneck: pacing release chosen by default');
    // play the best plan through the page
    const bp = B.best;
    if (bp.release === 'push') await page.locator('[data-act="bn-rel"][data-id="push"]').click();
    await act(page, 'bn-start'); await page.waitForSelector('#bn-line');
    ok(/slowest/.test(await page.locator('#bn-line tbody tr').nth(3).textContent()), 'bottleneck: Assemble marked slowest at the start');
    ok(await page.locator('[data-act="bn-buy"]').count() === 20, 'bottleneck: 19 purchase buttons (capacity, setup, overtime at five stations; buffer at four) and no purchase');
    for (let t = 0; t < R.rounds; t++) {
      await page.locator('[data-act="bn-buy"][data-id="' + bp.buys[t] + '"]').click();
      await page.waitForSelector(t < R.rounds - 1 ? '#bn-hist' : '#bn-compare');
      if (t === 0) { ok(await page.locator('#bn-hist tbody tr').count() === 1, 'bottleneck: one round in the history'); await page.reload(); await page.waitForSelector('#bn-line'); ok(/Round 2 of 12/.test(await page.locator('.playtop .meta').textContent()), 'bottleneck: a reload keeps the run'); }
    }
    const s = BNE.stats(BNE.play(bp)), usd = d => (d < 0 ? '−$' : '$') + Math.abs(d).toLocaleString('en-US');
    const sc = await page.locator('#bn-score .v').allTextContents();
    ok(sc[0] === usd(s.profit) && sc[0] === usd(bp.profit), 'bottleneck: debrief profit matches the best plan (' + sc[0] + ')');
    const rows = await page.locator('#bn-compare tbody tr').allTextContents();
    ok(rows.length === 4 && rows[2].indexOf(usd(B.ref.rope.profit)) !== -1 && rows[3].indexOf(usd(B.ref.push.profit)) !== -1, 'bottleneck: comparison has you, best, pace and push');
    ok(B.ref.push.profit < B.ref.rope.profit && B.ref.push.out >= B.ref.rope.out, 'bottleneck: push sells at least as much and earns less than pacing');
    ok(await page.evaluate(() => window.__tp.bn.get('best').profit) === s.profit, 'bottleneck: best profit saved');
    // abandon
    await act(page, 'bn-again'); await page.waitForSelector('[data-act="bn-start"]'); await act(page, 'bn-start'); await page.waitForSelector('#bn-line');
    for (const c of [10, 11, 12]) { await page.locator('[data-act="bn-buy"][data-id="' + c + '"]').click(); await page.waitForSelector('#bn-hist'); }
    ok(await page.evaluate(() => [...document.querySelectorAll('[data-act="bn-buy"]')].filter(b => b.dataset.id !== '-1').every(b => b.disabled)), 'bottleneck: every purchase disabled after three purchases');
    ok(/Overtime/.test(await page.locator('#bn-hist').textContent()), 'bottleneck: history names the purchase kind');
    await act(page, 'bn-quit'); await page.waitForSelector('.cfm'); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('[data-act="bn-start"]');
    ok(await page.evaluate(() => { const g = window.__tp.bn.get('game'); return !g || g.done; }), 'bottleneck: abandoning ends the run');
    await page.evaluate(() => { window.__tp.bn.put('best', { ts: Date.now(), profit: 1 }); window.__tp.bn.put('last', { ts: Date.now(), release: 'rope', buys: Array(12).fill(-1) }); });
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('#supply-chain-bottleneck');
    ok(!/\$1\b/.test(await page.locator('#supply-chain-bottleneck').textContent()), 'bottleneck: a run saved under the first rules is set aside');
    await ctx.close();
  }

  // ---- 2g. COO lane, level filter, Craft packets and role-plays (Phase 4)
  {
    const { ctx, page } = await newPage();
    await page.goto(URL + '#lane-coo'); await page.waitForSelector('.secrow');
    const secs = await page.locator('.secrow').evaluateAll(r => r.map(x => x.id));
    ok(secs.join() === 'coo-coo1,coo-coo2,coo-coo3,coo-coo4,coo-coo5,coo-coo6,coo-cases,coo-role-plays,coo-dmaic', 'COO sections ' + secs.join());
    ok(await page.locator('.secrow .soon').count() === 0, 'COO: no section shows "Phase n"');
    const tog = () => page.locator('[data-act="level"]').evaluateAll(b => b.map(x => x.dataset.id + ':' + x.getAttribute('aria-pressed')).join());
    ok(await tog() === 'director:true,vp:true,c-level:true', 'level filter: three levels, all on by default');
    const packets = () => page.locator('#coo-cases .itemrow').evaluateAll(a => a.map(x => x.getAttribute('href')).join());
    const rps = () => page.locator('#coo-role-plays .itemrow').evaluateAll(a => a.map(x => x.getAttribute('href')).join());
    ok(await packets() === '#packet-tp-1,#packet-tp-2,#packet-tp-3', 'COO lane lists TP-1..TP-3 ' + await packets());
    ok(await rps() === '#rp-tpl-1,#rp-tpl-2', 'COO lane lists TPL-1 and TPL-2 ' + await rps());
    ok(/Draft/.test(await page.locator('#coo-cases').textContent()) && /Director/.test(await page.locator('#coo-cases').textContent()), 'packet rows show Draft and level chips');
    await act(page, 'level', 'director'); await page.waitForTimeout(150);
    await act(page, 'level', 'vp'); await page.waitForTimeout(150);
    ok(await tog() === 'director:false,vp:false,c-level:true', 'level filter: C-level only');
    ok(await packets() === '#packet-tp-3' && /2 more hidden by the level filter/.test(await page.locator('#coo-cases').textContent()), 'C-level only: TP-3 shows, two packets hidden');
    ok(await rps() === '#rp-tpl-2', 'C-level only: TPL-2 shows');
    ok(/3 lessons at your levels/.test(await page.locator('#coo-coo1').textContent()), 'deck row counts lessons at the chosen levels: ' + await page.locator('#coo-coo1 .itemrow').textContent());
    await act(page, 'level', 'c-level'); await page.waitForTimeout(150);
    ok(await tog() === 'director:false,vp:false,c-level:true', 'the last level cannot be turned off');
    await page.reload(); await page.waitForSelector('.secrow'); await page.waitForTimeout(300);
    ok(await tog() === 'director:false,vp:false,c-level:true', 'level filter survives a reload');
    await page.goto(URL + '#deck-coo1'); await page.waitForSelector('.itemrow');
    ok(await page.locator('main a.itemrow[href^="#lesson-"]').count() === 3 && /2 more hidden/.test(await page.locator('main').textContent()), 'deck screen filters lessons');
    await page.goto(URL + '#lesson-coo1-5'); await page.waitForSelector('.stem');
    const shown = await page.locator('.stem').count(), all = BANK.decks.find(d => d.id === 'coo1').questions.filter(q => q.lesson === 'coo1-5');
    ok(shown === all.filter(q => q.levels.indexOf('c-level') !== -1).length, 'lesson questions follow the filter (' + shown + ')');
    ok((await page.locator('#lesson-outside a').evaluateAll(as => as.map(a => a.getAttribute('href')))).join() === ['bd-1', 'bd-3', 'bd-4', 'bd-6'].map(x => 'https://claude.ai/artifact/QbeJDU4G7k8QAM4pEM5DJw#lesson-' + x).join() && /Blast Radius/.test(await page.locator('.prose').first().textContent()), 'coo1-5 links the Blast Radius board lessons');
    ok(await page.locator('#lesson-outside').evaluate(u => u.previousElementSibling.textContent) === 'Linked from the other apps', 'coo1-5: outside links headed "Linked from the other apps"');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('#supply-chain-cpo1');
    ok(await page.locator('#lv-h').count() === 0, 'supply chain lane has no level filter');
    ok(await page.locator('#supply-chain-cpo1 a[href="#deck-cpo1"]').count() === 1, 'supply chain lane links the CPO deck');
    await page.goto(URL + '#deck-cpo1'); await page.waitForSelector('.itemrow');
    ok(await page.locator('#lv-h').count() === 1, 'CPO deck shows the level filter');
    await page.goto(URL + '#deck-measure'); await page.waitForSelector('.itemrow');
    ok(await page.locator('#lv-h').count() === 0 && await page.locator('main a.itemrow[href^="#lesson-"]').count() === BANK.decks.find(d => d.id === 'measure').lessons.length, 'untagged decks ignore the filter');
    await page.goto(URL + '#packet-tp-3'); await page.waitForTimeout(300);
    ok(/The executive S&OP meeting/.test(await page.locator('main').textContent()), 'packet route opens TP-3');
    await page.goto(URL + '#rp-tpl-2'); await page.waitForTimeout(300);
    ok(/gross margin/.test(await page.locator('main').textContent()), 'role-play route opens TPL-2');
    for (const d of BANK.decks.filter(x => x.leveled)) ok([].concat(d.lessons, d.questions, d.cards).every(x => Array.isArray(x.levels) && x.levels.length), 'every item in ' + d.id + ' has levels');
    ok(BANK.decks.filter(x => x.leveled).map(x => x.id).join() === 'coo1,coo2,coo3,coo4,coo5,coo6,cpo1', 'leveled decks');
    await ctx.close();
  }

  // ---- 2h. DMAIC on a P&L (TPN-1, Phase 4b)
  {
    const DME = require('./math/dmaic.js'), R = DME.RULES, D = BANK.dmaic, cache = require('./data/dmaic-best.json');
    const { ctx, page } = await newPage();
    const usd = d => (d < 0 ? '−$' : '$') + Math.abs(d).toLocaleString('en-US');
    ok(D && D.id === 'TPN-1' && JSON.stringify(D.best) === JSON.stringify(cache.best['8']) && JSON.stringify(D.best6) === JSON.stringify(cache.best['6']), 'dmaic: best plans from the agreed search (8 and 6 months)');
    ok(D.lesson.concat(D.briefing, [D.blurb]).every(p => !/\{[A-Za-z0-9]+\}/.test(p)), 'dmaic: every placeholder filled');
    ok([].concat(...D.best.moves).filter(m => m >= 4 && m <= 6).length === 2 && [].concat(...D.best6.moves).filter(m => m >= 4 && m <= 6).length === 0, 'dmaic: the 8-month best pilots both fixes; the 6-month best pilots none');
    for (const lane of ['coo', 'quality']) { await page.goto(URL + '#lane-' + lane); await page.waitForSelector('#' + lane + '-dmaic'); ok(await page.locator('#' + lane + '-dmaic a[href="#run-tpn-1"]').count() === 1, 'dmaic: listed in the ' + lane + ' lane'); }
    await page.goto(URL + '#run-tpn-1'); await page.waitForSelector('[data-act="dm-start"]');
    ok(/Director/.test(await page.locator('main').textContent()) && /Draft/.test(await page.locator('main').textContent()), 'dmaic: intro shows level chips and Draft');
    await act(page, 'dm-start'); await page.waitForSelector('#dm-causes');
    ok(/Plant log/.test(await page.locator('#dm-causes').textContent()) && /^1 \(40%\)/.test(await page.locator('#dm-causes tbody tr').nth(2).locator('td').nth(1).textContent()), 'dmaic: before Measure the table shows the plant log, bar stock first');
    ok(await page.locator('[data-act="dm-pick"][data-id="1"]').isDisabled() && await page.locator('[data-act="dm-pick"][data-id="10"]').isDisabled(), 'dmaic: Analyze and Control unavailable at the start');
    await act(page, 'dm-pick', '0');
    ok(!(await page.locator('[data-act="dm-pick"][data-id="1"]').isDisabled()), 'dmaic: Analyze opens once Measure is chosen the same month');
    await act(page, 'dm-pick', '0');
    ok(await page.locator('[data-act="dm-pick"][data-id="1"]').isDisabled(), 'dmaic: dropping Measure closes Analyze again');
    // play the best plan through the page
    for (let t = 0; t < R.months; t++) {
      for (const m of D.best.moves[t]) await act(page, 'dm-pick', String(m));
      await act(page, 'dm-run');
      if (t === 0) { await page.waitForSelector('#dm-hist'); ok(/True rank/.test(await page.locator('#dm-causes').textContent()) && /45%/.test(await page.locator('#dm-causes').textContent()), 'dmaic: after Measure and Analyze, true rank and the fixture-wear share show');
        await page.reload(); await page.waitForSelector('#dm-causes'); ok(/Month 2 of 8/.test(await page.locator('.playtop .meta').textContent()), 'dmaic: a reload keeps the run'); }
      if (t === 2) ok(/removes 80%/.test(await page.locator('#dm-causes').textContent()), 'dmaic: the pilot shows how much the fixture-wear fix removes');
    }
    await page.waitForSelector('#dm-compare');
    const sc = await page.locator('#dm-score .v').allTextContents();
    ok(sc[0] === usd(D.ref.best8.score) && sc[0] === usd(cache.best['8'].score), 'dmaic: playing the best plan scores the best score (' + sc[0] + ')');
    const rows = await page.locator('#dm-compare tbody tr').allTextContents();
    ok(rows.length === 7 && rows[6].indexOf(usd(D.ref.nothing.score)) !== -1, 'dmaic: comparison has you, five named plans and do nothing');
    ok(D.ref.logFirst.score < D.ref.nothing.score && D.ref.noMeasure.score < D.ref.best8.score && D.ref.noPilot8.score < D.ref.best8.score && D.ref.noControl.counted === 0, 'dmaic: the named plans fall short as the lesson says');
    ok(await page.locator('main a[href="#lesson-ms-7"]').count() === 1 && await page.locator('main a[href="#packet-tp-2"]').count() === 1, 'dmaic: debrief links the Measure lesson and TP-2');
    ok(await page.evaluate(() => window.__tp.dm.get('best').score) === D.ref.best8.score, 'dmaic: best score saved');
    // a second run: an unpiloted fix shows a disrupted month; abandon ends the run
    await act(page, 'dm-again'); await page.waitForSelector('[data-act="dm-start"]'); await act(page, 'dm-start'); await page.waitForSelector('#dm-causes');
    await act(page, 'dm-pick', '7'); await act(page, 'dm-run'); await page.waitForSelector('#dm-hist'); await act(page, 'dm-run'); await page.waitForTimeout(50);
    ok(/disrupted/.test(await page.locator('#dm-hist').textContent()), 'dmaic: an unpiloted fix disrupts the next month');
    await act(page, 'dm-quit'); await page.locator('[data-cfm="ok"]').click(); await page.waitForSelector('[data-act="dm-start"]');
    ok(await page.evaluate(() => { const g = window.__tp.dm.get('game'); return !g || g.done; }), 'dmaic: abandoning ends the run');
    await ctx.close();
  }

  // ---- 3. idle-write check (study-kit's method): a database that returns keys sorted; no writes once idle
  {
    const STORE = {};
    const { ctx, page } = await newPage({ __bindings: { __dbGet: () => JSON.stringify(STORE), __dbPut: (src, p, d) => { STORE[p] = d; } } }, () => {
      const sortKeys = v => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { o[k] = sortKeys(v[k]); return o; }, {}) : v;
      const docs = {}, ready = window.__dbGet().then(j => Object.assign(docs, JSON.parse(j))), sets = {}; window.__docs = docs; window.__sets = sets;
      const mkRef = p => { const ls = []; const snap = () => ({ exists: !!docs[p], data: () => docs[p] ? JSON.parse(JSON.stringify(docs[p])) : undefined });
        return { set: async d => { sets[p] = (sets[p] || 0) + 1; docs[p] = sortKeys(JSON.parse(JSON.stringify(d))); window.__dbPut(p, docs[p]); setTimeout(() => ls.forEach(f => f(snap())), 5); }, onSnapshot: next => { ls.push(next); ready.then(() => setTimeout(() => next(snap()), 30)); return () => {}; } }; };
      const refs = {}, db = { doc: p => refs[p] || (refs[p] = mkRef(p)) };
      window.claude = { use: async n => n === 'db' ? db : n === 'user' ? { id: async () => 'u_loop' } : null };
    });
    await page.goto(URL); await page.waitForSelector('.lanebtn');
    await page.waitForTimeout(800);
    ok(/Saved to your account/.test(await page.locator('#prefs-saved').textContent()), 'save line shows the account once db attaches');
    await act(page, 'lane', 'quality'); await page.waitForSelector('.secrow');
    await page.goto(URL + '#lesson-df-1'); await page.waitForSelector('[data-act="pick"]'); await page.locator('[data-act="pick"][data-id="DF-01"][data-j="1"]').click();
    await page.goto(URL + '#beer-game'); await page.waitForSelector('[data-act="beer-start"]'); await act(page, 'beer-start'); await page.waitForSelector('#beer-qty'); await act(page, 'beer-order'); await page.waitForTimeout(200);
    await page.goto(URL + '#inventory-sim'); await page.waitForSelector('#inv-q'); await page.fill('#inv-q', '300'); await page.fill('#inv-rop', '250'); await act(page, 'inv-start'); await page.waitForSelector('#inv-news');
    await page.goto(URL + '#run-tpn-1'); await page.waitForSelector('[data-act="dm-start"]'); await act(page, 'dm-start'); await page.waitForSelector('#dm-causes'); await act(page, 'dm-pick', '0'); await act(page, 'dm-run'); await page.waitForSelector('#dm-hist');
    await page.goto(URL + '#mock'); await page.waitForSelector('[data-act="mock-start"]'); await act(page, 'mock-start'); await page.waitForSelector('#mq'); await page.locator('[data-act="mock-pick"]').first().click();
    await page.waitForTimeout(5000);   // stays on the mock screen with its clock ticking
    const n = await page.evaluate(() => Object.assign({}, window.__sets));
    await page.waitForTimeout(3000);
    const n2 = await page.evaluate(() => Object.assign({}, window.__sets));
    ok((n['data/users/u_loop/prefs'] || 0) >= 1, 'idle-write: prefs document written (' + JSON.stringify(n) + ')');
    ok(JSON.stringify(n2) === JSON.stringify(n), 'idle-write: no further writes once idle (' + JSON.stringify(n) + ' then ' + JSON.stringify(n2) + ')');
    ok(!n['data/users/u_loop/craft'] && !n['data/users/u_loop/sims'], 'idle-write: empty Craft and Simulations documents are never written');
    const dmd = await page.evaluate(() => window.__docs['data/users/u_loop/dm']);
    ok((n['data/users/u_loop/dm'] || 0) >= 1 && dmd && dmd.dm.game && JSON.stringify(dmd.dm.game.moves) === '[[0]]', 'idle-write: the DMAIC run in progress is in the account');
    ok((n['data/users/u_loop/decks'] || 0) >= 1 && (n['data/users/u_loop/beer'] || 0) >= 1 && (n['data/users/u_loop/mock'] || 0) >= 1 && (n['data/users/u_loop/inv'] || 0) >= 1, 'idle-write: decks, Beer Game, mock and inventory documents written');
    const iv = await page.evaluate(() => window.__docs['data/users/u_loop/inv']);
    ok(iv && iv.inv.game && iv.inv.game.dec.length === 1 && iv.inv.game.dec[0].q === 300, 'idle-write: the inventory game in progress is in the account');
    const md = await page.evaluate(() => window.__docs['data/users/u_loop/mock']);
    ok(md && md.mock.run && md.mock.run.ids.length === 110 && Object.keys(md.mock.run.picks).length === 1, 'idle-write: the mock in progress is in the account');
    const dd = await page.evaluate(() => window.__docs['data/users/u_loop/decks']), bd = await page.evaluate(() => window.__docs['data/users/u_loop/beer']);
    ok(dd && dd.decks['DF-01'] && dd.decks['DF-01'].last === 1 && bd && bd.beer.game && bd.beer.game.orders.length === 1, 'idle-write: the answer and the game in progress are in the account');
    const d = await page.evaluate(() => window.__docs['data/users/u_loop/prefs']);
    ok(d && d.prefs && d.prefs.lane && d.prefs.lane.v === 'quality', 'idle-write: prefs hold the lane ' + JSON.stringify(d && d.prefs));
    // a second device: the stored copy loads, and loading it writes nothing
    await page.evaluate(() => localStorage.clear()); await page.goto(URL); await page.reload(); await page.waitForSelector('.lanebtn'); await page.waitForTimeout(3000);
    ok(/last visited/.test(await page.locator('.lanebtn[data-id="quality"]').textContent()), 'second device: last lane comes from the account');
    await page.goto(URL + '#lane-supply-chain'); await page.waitForSelector('.itemrow[href="#beer-game"]'); await page.waitForTimeout(500);
    ok(/In progress · Wholesaler/.test(await page.locator('.itemrow[href="#beer-game"]').textContent()), 'second device: the game in progress comes from the account');
    await page.goto(URL + '#lane-quality'); await page.waitForSelector('#quality-mock'); await page.waitForTimeout(1500);
    ok(/In progress · 4:1\d:\d\d left · 1 of 110 answered/.test(await page.locator('#quality-mock').textContent()), 'second device: the mock in progress comes from the account (' + await page.locator('#quality-mock').textContent() + ')');
    const n3 = await page.evaluate(() => Object.assign({}, window.__sets));
    ok(JSON.stringify(n3) === '{}', 'second device: loading writes nothing (' + JSON.stringify(n3) + ')');
    await ctx.close();
  }

  await browser.close();
  ok(!errs.length, 'page errors: ' + errs.join(' | '));
  console.log(pass + ' passed, ' + fails.length + ' failed');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
