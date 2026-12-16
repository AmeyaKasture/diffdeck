'use strict';

// Browser checks for the Explain and Design tabs, driven over the Chrome
// DevTools Protocol. Not part of `npm test` (it needs Chrome):
//
//   node --experimental-websocket test/browser/run.js     (Node 20)
//   node test/browser/run.js                              (Node 22+)
//
// CHROME=/path/to/chrome overrides the browser. It starts its own demo on a
// spare port with a throwaway DIFFDECK_HOME, so a running diffdeck is untouched.

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BIN = path.join(__dirname, '..', '..', 'bin', 'diffdeck.js');
const CHROME = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-browser-'));
const env = { ...process.env, DIFFDECK_HOME: path.join(tmp, 'home'), DIFFDECK_PORT: '4791', DIFFDECK_NO_OPEN: '1' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log(`ok   ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };

async function main() {
  const out = execFileSync(process.execPath, [BIN, 'demo'], { env, encoding: 'utf8' });
  const repo = /created at (\S+)/.exec(out)[1];
  const base = 'http://127.0.0.1:4791/demo/';
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9351', `--user-data-dir=${path.join(tmp, 'chrome')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => { try { chrome.kill(); } catch { /* gone */ } try { execFileSync(process.execPath, [BIN, 'stop', '--all'], { env, stdio: 'ignore' }); } catch { /* gone */ } };
  const timer = setTimeout(() => { console.log('TIMEOUT'); cleanup(); process.exit(2); }, 180000);
  try {
    const page = await connect(9351);
    await explainChecks(page, base, repo);
    await designChecks(page, base, repo);
    await agentChecks(page, base);
    check('no script errors', page.errors.length === 0, page.errors.join(' | ').slice(0, 600));
  } finally {
    clearTimeout(timer);
    cleanup();
  }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exitCode = fail ? 1 : 0;
}

async function connect(port) {
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(200); } }
  const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  await send('Page.enable');
  const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 600 ? 2 : 1, mobile: w < 600 });
  await size(1400, 1000);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`eval failed: ${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
    return r.result.value;
  };
  const go = async (url) => { await send('Page.navigate', { url }); await sleep(1800); };
  const click = (sel, i = 0) => ev(`const el = document.querySelectorAll(${JSON.stringify(sel)})[${i}]; if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true;`);
  const key = async (k, code) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code }); await sleep(150); };
  const count = (sel) => ev(`return document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const text = (sel) => ev(`const el = document.querySelector(${JSON.stringify(sel)}); return el ? el.textContent : ''`);
  return { send, ev, go, click, key, count, text, size, errors };
}

async function explainChecks(p, base, repo) {
  await p.go(`${base}#explain`);
  check('explain: tab is active', (await p.text('.mode-tabs .on')).includes('Explain'));
  check('explain: title and TL;DR', (await p.text('.x-hero h1')).includes('resilient') && (await p.text('.x-tldr')).includes('fetchJson'));
  check('explain: What changed is the default view', (await p.text('.x-arch-seg .on')) === 'What changed');
  check('explain: union diagram has 7 parts', (await p.count('[data-svg="x-arch"] .gnode')) === 7);
  check('explain: added parts are worked out', (await p.ev(`return [...document.querySelectorAll('[data-svg="x-arch"] .gnode.ch-added')].map(g => g.dataset.node).sort().join(',')`)) === 'config,sleep');
  await p.click('[data-act="x-arch"][data-v="before"]');
  check('explain: before view has 5 parts', (await p.count('[data-svg="x-arch"] .gnode')) === 5);
  await p.click('[data-act="x-arch"][data-v="changes"]');
  await p.click('[data-svg="x-arch"] .gnode[data-node="client"]');
  check('explain: a part shows its role before and after', (await p.text('.x-node-detail')).includes('One attempt per call'));
  check('explain: 4 concepts with before/after examples', (await p.count('.x-concept')) === 4 && (await p.ev(`return document.querySelector('#x-c-ttl-cache .x-ex-panes').children.length`)) === 2);
  check('explain: 3 scenarios, 13 steps after', (await p.count('.x-sc-tabs button')) === 3 && (await p.count('.sq-step')) === 13);
  await p.click('[data-act="x-play"][data-v="next"]');
  await p.click('[data-act="x-play"][data-v="next"]');
  check('explain: stepping', (await p.text('.x-cap-num')) === '3');
  await p.click('[data-act="x-side"][data-v="before"]');
  check('explain: before has 4 steps', (await p.count('.sq-step')) === 4);
  await p.click('[data-act="x-play"][data-v="toggle"]');
  await sleep(1900);
  check('explain: play advances by itself', (await p.text('.x-cap-num')) === '2');
  await p.click('[data-act="x-play"][data-v="toggle"]');
  await p.ev(`document.getElementById('x-scenarios').scrollIntoView(); return 1`);
  await p.click('[data-act="x-play"][data-v="first"]');
  await p.key('ArrowRight', 39);
  check('explain: arrow key steps', (await p.text('.x-cap-num')) === '2');
  await p.ev(`[...document.querySelectorAll('.x-ref')].find(b => b.textContent.includes('Classification')).click(); return 1`);
  await sleep(500);
  check('explain: code peek with focus', (await p.text('.x-peek')).includes('fatal: true') && (await p.count('.x-peek tr.focus')) === 8);
  await p.key('Escape', 27);
  check('explain: escape closes peek', (await p.count('.x-peek')) === 0);
  await p.click('[data-svg="x-sec-retry-decision"] .gnode[data-node="wait"]');
  await sleep(400);
  check('explain: flowchart step opens code', (await p.text('.x-peek')).includes('sleep(config.backoffMs'));
  await p.click('[data-act="x-peek-close"]');
  fs.writeFileSync(path.join(repo, 'secret.env'), 'TOKEN=abc');
  check('explain: untracked files are not served', (await p.ev(`return (await fetch('api/file?path=secret.env&side=new')).status`)) === 404);
  check('explain: no literal markdown', !(await p.ev(`return document.getElementById('page').innerText.includes('###')`)));
  await p.size(390, 844);
  await sleep(400);
  check('explain: no sideways scroll at 390px', (await p.ev(`return document.documentElement.scrollWidth`)) <= 390);
  await p.size(1400, 1000);
}

async function designChecks(p, base, repo) {
  await p.go(`${base}#design`);
  check('design: tab is active', (await p.text('.mode-tabs .on')).includes('Design'));
  check('design: title, feature and TL;DR', (await p.text('.x-hero h1')).length > 0 && (await p.text('.d-feature')).length > 0 && (await p.text('.x-tldr')).length > 0);
  check('design: workflow source shown', /proposed|you described/i.test(await p.text('.d-source')));
  check('design: workflow steps as a numbered list', (await p.count('#d-workflow ol li')) >= 3);
  check('design: before/after views say Today / With the design', (await p.ev(`return [...document.querySelectorAll('.x-arch-seg button')].map(b => b.textContent).join(',')`)) === 'Today,With the design,What changes');
  const cards = await p.count('.d-card');
  check('design: one card per decision', cards >= 2, String(cards));
  check('design: each card has a case diagram', (await p.count('.d-card [data-svg^="d-dec-"]')) === cards);
  const firstId = await p.ev(`return document.querySelector('.d-card').dataset.id`);
  const before = await p.ev(`return [...document.querySelectorAll('.d-card[data-id="${firstId}"] [data-svg] .gnode')].map(g => g.dataset.node).join(',')`);
  await p.click(`.d-card[data-id="${firstId}"] [data-act="d-view"]`, 1);
  const after = await p.ev(`return [...document.querySelectorAll('.d-card[data-id="${firstId}"] [data-svg] .gnode')].map(g => g.dataset.node).join(',')`);
  check('design: viewing another option redraws its diagram', before !== after, `${before} | ${after}`);
  check('design: the recommended option is marked', (await p.count(`.d-card[data-id="${firstId}"] .d-opt .d-rec`)) === 1);
  await p.click(`.d-card[data-id="${firstId}"] [data-act="d-choose"]`);
  await sleep(1500);
  const fb = await p.ev(`return (await (await fetch('api/state')).json()).feedback.design || {}`);
  check('design: choosing an option is saved', fb[firstId] && fb[firstId].preferred, JSON.stringify(fb));
  check('design: the card says it was changed', /your choice/i.test(await p.text(`.d-card[data-id="${firstId}"] .d-status`)));
  const md = fs.readFileSync(path.join(repo, '.diffdeck', 'feedback.md'), 'utf8');
  check('design: feedback.md lists the choice', md.includes('## Design choices') && md.includes('chosen by the reviewer'));
  await p.ev(`const t = document.querySelector('.d-card [data-input="design"]'); t.value = 'Keep the breaker per host'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
  await sleep(1500);
  check('design: a note is saved into feedback.md', fs.readFileSync(path.join(repo, '.diffdeck', 'feedback.md'), 'utf8').includes('Keep the breaker per host'));
  await p.click(`.d-card[data-id="${firstId}"] [data-svg] .gnode.clickable`);
  await sleep(500);
  check('design: a diagram step with code opens it', (await p.count('.x-peek')) === 1 || (await p.count(`.d-card[data-id="${firstId}"] [data-svg] .gnode.clickable`)) === 0);
  await p.key('Escape', 27);
  check('design: no literal markdown', !(await p.ev(`return document.getElementById('page').innerText.includes('###')`)));
  await p.size(390, 844);
  await sleep(400);
  check('design: no sideways scroll at 390px', (await p.ev(`return document.documentElement.scrollWidth`)) <= 390);
  await p.size(1400, 1000);
}

// The page side of queries and hand-off, with a simulated agent doing what
// diffdeck mcp does over the hub's API.
async function agentChecks(p, base) {
  const agent = {
    next: async (wait = 10) => (await fetch(`${base}api/agent/next?wait=${wait}`)).json(),
    post: async (path, body) => (await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(),
  };
  await p.go(`${base}#review`);
  await p.ev(`location.hash = ''; return 1`);
  await sleep(400);
  check('agent: Agent button, not connected yet', (await p.count('#agent-btn')) === 1 && !(await p.ev(`return document.querySelector('#agent-btn .dot').classList.contains('on')`)));
  // A query on a line: Comment / Query toggle, send button at the side.
  await p.ev(`openCard('retry-loop'); return 1`);
  await sleep(300);
  await p.ev(`S.sheetTab = 'diff'; renderSheet(); return 1`);
  await sleep(300);
  await p.click('tr.line [data-act="comment"]');
  check('agent: composer offers Comment and Query', (await p.ev(`return [...document.querySelectorAll('[data-act="c-kind"]')].map(b => b.textContent).join(',')`)) === 'Comment,Query');
  await p.click('[data-act="c-kind"][data-v="query"]');
  check('agent: query mode puts the send button beside the box', (await p.count('.ask-row #composer + .ask-send')) === 1);
  await p.ev(`const t = document.getElementById('composer'); t.value = 'Why retry on 500?'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
  await p.click('.ask-send[data-act="save-c"]');
  await sleep(600);
  check('agent: the query shows as a thread, waiting', (await p.count('.cbox.is-query .thread.waiting')) === 1 && (await p.text('.thread .msg.user')).includes('Why retry on 500?'));
  // The agent picks it up and answers; the page updates by itself.
  const got = await agent.next(5);
  check('agent: the agent receives the query with its line', got.item && got.item.type === 'query' && got.thread.anchor.file && got.thread.messages[0].text === 'Why retry on 500?');
  await p.ev(`const t = document.querySelector('.thread textarea[data-draft]'); t.focus(); t.value = 'half-typed'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
  await agent.post('api/agent/reply', { thread: got.thread.id, text: '- **500** is often transient\n- so it is retried like 503' });
  await sleep(3500);
  check('agent: the answer appears without a reload', (await p.text('.thread .msg.agent')).includes('often transient') && (await p.count('.thread .msg.agent b')) === 1);
  check('agent: a half-typed follow-up survives the update, with focus', (await p.ev(`const t = document.querySelector('.thread textarea[data-draft]'); return t.value === 'half-typed' && document.activeElement === t`)));
  check('agent: the page shows the agent as connected', await p.ev(`return document.querySelector('#agent-btn .dot').classList.contains('on')`));
  // Follow up with Enter.
  await p.key('Enter', 13);
  await sleep(600);
  const fu = await agent.next(5);
  check('agent: Enter sends the follow-up to the agent', fu.item && fu.thread.messages.length === 3 && fu.thread.messages[2].text === 'half-typed');
  await agent.post('api/agent/reply', { thread: fu.thread.id, text: 'Yes.' });
  // Hand off from the side panel; progress comes back.
  await p.ev(`document.querySelector('[data-act="close"]') && document.querySelector('[data-act="close"]').click(); return 1`);
  await p.click('#agent-btn');
  await sleep(300);
  check('agent: side panel with Hand off at the top', (await p.count('#apanel:not([hidden]) .ap-handoff [data-act="a-handoff"]')) === 1);
  const waitH = agent.next(10);
  await p.click('#apanel [data-act="a-handoff"]');
  const h = await waitH;
  check('agent: Hand off reaches the agent with feedback.md', h.item && h.item.type === 'handoff' && h.feedback.includes('# Review feedback'));
  await agent.post('api/agent/status', { item: h.item.id, state: 'working' });
  await sleep(3200);
  check('agent: the panel shows the agent working', (await p.text('#apanel .ho-status')).includes('working on it'));
  await agent.post('api/agent/status', { item: h.item.id, state: 'done', note: '- renamed retries' });
  await sleep(3200);
  check('agent: the panel shows done with the note', (await p.text('#apanel .ho-status')).includes('Done') && (await p.text('#apanel .ho-status')).includes('renamed retries'));
  check('agent: the panel lists the threads', (await p.count('#apanel .thread')) >= 1);
  // A query about a design decision.
  await p.click('#agent-btn');
  await p.go(`${base}#design`);
  await p.ev(`const t = document.querySelector('.d-card .d-ask textarea'); t.value = 'Per host or per URL for /v1?'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
  await p.click('.d-card .d-ask .ask-send');
  await sleep(600);
  const dq = await agent.next(5);
  check('agent: a design-decision query carries its decision', dq.item && dq.thread.anchor.type === 'design');
  check('agent: the thread shows on the design card', (await p.count('.d-card .d-ask .thread')) === 1);
}

main().catch((e) => { console.log('ERROR', e.message); process.exitCode = 1; });
