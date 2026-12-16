'use strict';

/* diffdeck agent link: query threads (a small chat with the agent per
   question) and the agent side panel with Hand off. Talks to the hub, which
   relays to the agent's diffdeck_wait / diffdeck_reply / diffdeck_status
   tools (diffdeck mcp). Uses app.js globals. Exposes window.Agent. */

(function () {
  const A = { open: false, sending: new Set() };

  const link = () => S.data.agent || { threads: [], items: [], connected: false };
  const md = (t) => (window.Explain ? Explain.md(t) : `<p>${esc(t)}</p>`);
  const sameAnchor = (a, b) => a.type === b.type && (a.type === 'line'
    ? a.file === b.file && a.side === b.side && a.line === b.line
    : a.type === 'card' ? a.cardId === b.cardId : a.type === 'design' ? a.decision === b.decision : true);

  function anchorText(a) {
    if (a.type === 'line') return `${a.file}:${a.line}`;
    if (a.type === 'card') { const c = S.data.cards.find((k) => k.id === a.cardId); return c ? `Card: ${c.title}` : `Card ${a.cardId}`; }
    if (a.type === 'design') { const d = S.data.design && S.data.design.decisions.find((k) => k.id === a.decision); return d ? `Decision: ${d.question}` : `Decision ${a.decision}`; }
    return 'General';
  }

  const time = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

  // The textarea and its send button, side by side.
  function askRow(key, placeholder, act, data) {
    const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
    const busy = A.sending.has(key);
    return `<div class="ask-row"><textarea rows="1" data-draft="${esc(key)}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}">${esc((S.drafts || {})[key] || '')}</textarea>
      <button class="ask-send" data-act="${act}" ${attrs} data-key="${esc(key)}" aria-label="Send" title="Send (Enter)" ${busy ? 'disabled' : ''}>${busy ? '…' : '➤'}</button></div>`;
  }

  function renderThread(t, { withAnchor = false } = {}) {
    const waiting = t.status === 'waiting';
    const msgs = t.messages.map((m) => `<div class="msg ${m.from}"><div class="msg-who">${m.from === 'user' ? 'You' : 'Agent'} <span>${time(m.at)}</span></div><div class="msg-text">${m.from === 'agent' ? md(m.text) : `<p>${esc(m.text)}</p>`}</div></div>`).join('');
    const pending = waiting ? `<div class="msg agent pending">${link().connected ? '<span class="dots"><i></i><i></i><i></i></span> The agent is answering…' : 'No agent is listening yet. Run <code>/diffdeck-listen</code> in your agent (setup: <code>diffdeck init</code>).'}</div>` : '';
    return `<div class="thread${waiting ? ' waiting' : ''}" data-thread="${esc(t.id)}">
      ${withAnchor ? `<button class="th-anchor" data-act="a-goto" data-id="${esc(t.id)}">${esc(anchorText(t.anchor))}</button>` : ''}
      ${msgs}${pending}
      ${askRow(`t:${t.id}`, 'Follow up…', 'a-follow', { id: t.id })}
    </div>`;
  }

  // Threads about `anchor`, then a box to ask a new one.
  function section(anchor, placeholder) {
    const list = link().threads.filter((t) => sameAnchor(t.anchor, anchor)).reverse();
    return `<div class="ask-sec">${list.map((t) => renderThread(t)).join('')}
      ${askRow(`a:${JSON.stringify(anchor)}`, placeholder, 'a-ask', { anchor: JSON.stringify(anchor) })}</div>`;
  }

  // Threads anchored to one diff line, shown under it.
  function lineRows(file, side, line) {
    const list = link().threads.filter((t) => t.anchor.type === 'line' && t.anchor.file === file && t.anchor.side === side && t.anchor.line === line).reverse();
    return list.map((t) => `<tr class="cmt"><td colspan="4"><div class="cbox is-query"><div class="who">Query <span class="where">${esc(file)}:${line}</span></div>${renderThread(t)}</div></td></tr>`).join('');
  }

  function latestHandoff() {
    return link().items.find((i) => i.type === 'handoff');
  }

  const STATUS = { queued: 'Waiting for the agent to pick it up', delivered: 'The agent has it', working: 'The agent is working on it', done: 'Done', failed: 'The agent could not finish', cancelled: 'Withdrawn' };

  function panel() {
    const l = link();
    const h = latestHandoff();
    const mcpCmd = 'claude mcp add --scope user diffdeck -- diffdeck mcp';
    const status = h ? `<div class="ho-status s-${esc(h.status)}"><b>${esc(STATUS[h.status] || h.status)}</b>${h.note ? `<div class="ho-note">${md(h.note)}</div>` : ''}${h.status === 'queued' ? `<button class="btn btn-sm btn-ghost" data-act="a-cancel" data-id="${esc(h.id)}">Withdraw</button>` : ''}</div>` : '';
    const waiting = l.threads.filter((t) => t.status === 'waiting').length;
    return `<div class="ap-head"><div><b>Agent</b> <span class="ap-conn ${l.connected ? 'on' : ''}">${l.connected ? 'connected' : 'not connected'}</span></div>
        <button class="btn btn-icon btn-ghost" data-act="a-panel" aria-label="Close">${ICON.close}</button></div>
      <div class="ap-handoff">
        <div class="ap-row"><div><b>Hand off</b><div class="muted small">Send your comments and choices to the agent to implement.</div></div>
          <button class="btn btn-primary" data-act="a-handoff" ${h && ['queued', 'delivered', 'working'].includes(h.status) ? 'disabled' : ''}>Hand off ➤</button></div>
        ${status}
      </div>
      ${l.connected ? '' : `<div class="ap-setup"><b>Connect your agent once</b><ol>
        <li>Run <code>${esc(mcpCmd)}</code> <button class="btn btn-sm" data-act="copy" data-text="${esc(mcpCmd)}">${ICON.copy}</button> (other agents: see <code>diffdeck init</code>)</li>
        <li>In your agent, run <code>/diffdeck-listen</code>. It waits for your queries and hand-offs; press Esc there to stop it.</li></ol></div>`}
      <div class="ap-threads"><div class="ap-sub">Queries${waiting ? ` <span class="n">${waiting} waiting</span>` : ''}</div>
        ${l.threads.length ? l.threads.map((t) => renderThread(t, { withAnchor: true })).join('') : '<p class="muted small">No queries yet. Ask about a line (choose <b>Query</b>), a card or a design decision, or below.</p>'}
        <div class="ap-sub">Ask about the whole review</div>
        ${askRow('a:{"type":"general"}', 'Ask the agent anything…', 'a-ask', { anchor: '{"type":"general"}' })}
      </div>`;
  }

  function renderPanel() {
    const el = document.getElementById('apanel');
    if (!el) return;
    el.hidden = !A.open;
    if (A.open) el.innerHTML = panel();
  }

  function topbarButton() {
    const l = link();
    const waiting = l.threads.filter((t) => t.status === 'waiting').length;
    const btn = document.getElementById('agent-btn');
    if (!btn) return;
    btn.classList.toggle('on', A.open);
    btn.querySelector('.dot').className = `dot ${l.connected ? 'on' : ''}`;
    const n = btn.querySelector('.count-badge');
    n.hidden = !waiting;
    n.textContent = waiting;
  }

  // Re-render whatever shows threads, keeping the caret in the box being typed in.
  function rerender() {
    keepFocus(() => {
      renderPage();
      if (S.openId) renderSheet();
      renderPanel();
    });
  }

  async function post(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  function upsert(thread) {
    const list = link().threads.filter((t) => t.id !== thread.id);
    S.data.agent = { ...link(), threads: [thread, ...list] };
  }

  async function send(key, url) {
    const text = ((S.drafts || {})[key] || '').trim();
    if (!text || A.sending.has(key)) return;
    A.sending.add(key);
    rerender();
    try {
      const { thread } = await post(url.path, { ...url.body, text });
      delete S.drafts[key];
      upsert(thread);
    } catch (e) { toast(`Could not send: ${e.message}`); }
    A.sending.delete(key);
    rerender();
  }

  async function handOff() {
    await saveNow();
    try {
      const { item } = await post('api/handoff');
      S.data.agent = { ...link(), items: [item, ...link().items.filter((i) => i.id !== item.id)] };
      toast(link().connected ? 'Sent to the agent' : 'Queued: the agent gets it when it starts listening');
    } catch (e) { toast(`Could not hand off: ${e.message}`); }
    A.open = true;
    renderPanel();
    topbarButton();
  }

  function goto(id) {
    const t = link().threads.find((k) => k.id === id);
    if (!t) return;
    const a = t.anchor;
    if (a.type === 'design') { if (S.mode !== 'design') setMode('design'); const el = document.getElementById(`d-card-${a.decision}`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if ((a.type === 'line' || a.type === 'card') && a.cardId && S.data.cards.some((c) => c.id === a.cardId)) {
      if (S.mode !== 'review') setMode('review');
      openCard(a.cardId);
      if (a.type === 'line') focusLines(S.data.cards.find((c) => c.id === a.cardId), { file: a.file, side: a.side, a: a.line, b: a.line, label: 'query' });
    }
  }

  function onAct(act, t) {
    switch (act) {
      case 'a-panel': A.open = !A.open; renderPanel(); topbarButton(); break;
      case 'a-handoff': handOff(); break;
      case 'a-cancel': post(`api/inbox/${encodeURIComponent(t.dataset.id)}/cancel`).then(({ item }) => { S.data.agent = { ...link(), items: link().items.map((i) => (i.id === item.id ? item : i)) }; renderPanel(); }).catch((e) => toast(e.message)); break;
      case 'a-ask': send(t.dataset.key, { path: 'api/threads', body: { anchor: JSON.parse(t.dataset.anchor) } }); break;
      case 'a-follow': send(t.dataset.key, { path: `api/threads/${encodeURIComponent(t.dataset.id)}`, body: {} }); break;
      case 'a-goto': goto(t.dataset.id); break;
    }
  }

  // Enter sends from any ask box; Shift+Enter is a new line.
  function onKey(e) {
    const t = e.target;
    if (!t.dataset || !t.dataset.draft || e.key !== 'Enter' || e.shiftKey || e.isComposing) return false;
    e.preventDefault();
    const btn = t.parentElement.querySelector('.ask-send');
    if (btn && !btn.disabled) btn.click();
    return true;
  }

  // A line query from the comment composer.
  function askLine(anchor, text) {
    S.drafts = S.drafts || {};
    const key = `line:${anchor.file}:${anchor.line}`;
    S.drafts[key] = text;
    return send(key, { path: 'api/threads', body: { anchor } });
  }

  window.Agent = { section, lineRows, renderPanel, topbarButton, onAct, onKey, handOff, askLine, isOpen: () => A.open };
})();
