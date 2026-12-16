'use strict';

// The live link between the review page and a connected agent (diffdeck mcp):
// query threads (a small chat per question) and a queue of work items (a
// query to answer, a hand-off to implement). Only the hub writes these files,
// so the page and the agent never race. An agent waiting for work holds one
// request open and is woken the moment something is queued.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_TEXT = 20000;
const STATES = ['working', 'done', 'failed'];

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

const newId = (prefix) => `${prefix}${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const clean = (v, n = MAX_TEXT) => String(v == null ? '' : v).slice(0, n);

// What a query is about. Anything unknown is a general question.
function sanitizeAnchor(a) {
  if (!a || typeof a !== 'object') return { type: 'general' };
  switch (a.type) {
    case 'line': return { type: 'line', cardId: clean(a.cardId, 100), file: clean(a.file, 500), side: a.side === 'old' ? 'old' : 'new', line: Number(a.line) || 0, code: clean(a.code, 500) };
    case 'card': return { type: 'card', cardId: clean(a.cardId, 100) };
    case 'design': return { type: 'design', decision: clean(a.decision, 100) };
    default: return { type: 'general' };
  }
}

function anchorLabel(a) {
  if (a.type === 'line') return `${a.file}:${a.line}${a.side === 'old' ? ' (before the change)' : ''}${a.cardId ? `, card ${a.cardId}` : ''}`;
  if (a.type === 'card') return `card ${a.cardId}`;
  if (a.type === 'design') return `design decision ${a.decision}`;
  return 'the review in general';
}

function agentLink(dir) {
  const threadsFile = path.join(dir, 'threads.json');
  const inboxFile = path.join(dir, 'inbox.json');
  const waiters = new Set();
  let lastSeen = 0;

  const threads = () => readJson(threadsFile, {});
  const inbox = () => readJson(inboxFile, []);
  const wake = () => { for (const w of [...waiters]) w(); };

  function enqueue(item) {
    const q = inbox();
    q.push(item);
    writeJson(inboxFile, q.slice(-300));
    wake();
    return item;
  }

  function ask(anchor, text) {
    if (!clean(text).trim()) throw new Error('empty question');
    const all = threads();
    const now = new Date().toISOString();
    const t = { id: newId('t'), anchor: sanitizeAnchor(anchor), status: 'waiting', createdAt: now, updatedAt: now, messages: [{ from: 'user', text: clean(text), at: now }] };
    all[t.id] = t;
    writeJson(threadsFile, all);
    enqueue({ id: newId('q'), type: 'query', thread: t.id, status: 'queued', createdAt: now });
    return t;
  }

  function followUp(id, text) {
    const all = threads();
    const t = all[id];
    if (!t) throw new Error('no such thread');
    if (!clean(text).trim()) throw new Error('empty message');
    const now = new Date().toISOString();
    t.messages.push({ from: 'user', text: clean(text), at: now });
    t.status = 'waiting';
    t.updatedAt = now;
    writeJson(threadsFile, all);
    enqueue({ id: newId('q'), type: 'query', thread: id, status: 'queued', createdAt: now });
    return t;
  }

  function reply(id, text) {
    const all = threads();
    const t = all[id];
    if (!t) throw new Error(`no thread "${id}"`);
    if (!clean(text).trim()) throw new Error('empty reply');
    const now = new Date().toISOString();
    t.messages.push({ from: 'agent', text: clean(text), at: now });
    t.status = 'answered';
    t.updatedAt = now;
    writeJson(threadsFile, all);
    const q = inbox();
    for (const it of q) if (it.type === 'query' && it.thread === id && ['queued', 'delivered'].includes(it.status)) { it.status = 'done'; it.doneAt = now; }
    writeJson(inboxFile, q);
    return t;
  }

  function handoff() {
    const q = inbox();
    const open = q.find((i) => i.type === 'handoff' && ['queued', 'delivered', 'working'].includes(i.status));
    if (open) return open;
    return enqueue({ id: newId('h'), type: 'handoff', status: 'queued', createdAt: new Date().toISOString() });
  }

  // The reviewer withdrew a request the agent has not picked up yet.
  function cancel(id) {
    const q = inbox();
    const it = q.find((i) => i.id === id);
    if (!it) throw new Error('no such item');
    if (it.status !== 'queued') throw new Error(`already ${it.status}`);
    it.status = 'cancelled';
    writeJson(inboxFile, q);
    return it;
  }

  function setStatus(id, state, note) {
    if (!STATES.includes(state)) throw new Error(`state must be one of ${STATES.join(', ')}`);
    const q = inbox();
    const it = q.find((i) => i.id === id);
    if (!it) throw new Error(`no item "${id}"`);
    it.status = state;
    if (note) it.note = clean(note, 4000);
    it.updatedAt = new Date().toISOString();
    writeJson(inboxFile, q);
    return it;
  }

  function takeNext() {
    const q = inbox();
    const it = q.find((i) => i.status === 'queued');
    if (!it) return null;
    it.status = 'delivered';
    it.deliveredAt = new Date().toISOString();
    writeJson(inboxFile, q);
    return it;
  }

  // Long poll: the next queued item, or null after waitMs. `signal` aborts
  // the wait when the agent's request goes away.
  async function next(waitMs, signal) {
    lastSeen = Date.now();
    let it = takeNext();
    if (it || waitMs <= 0) return it;
    await new Promise((resolve) => {
      const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
      const timer = setTimeout(done, waitMs);
      waiters.add(done);
      if (signal) signal.addEventListener('abort', done, { once: true });
    });
    lastSeen = Date.now();
    it = signal && signal.aborted ? null : takeNext();
    return it;
  }

  const connected = () => waiters.size > 0 || Date.now() - lastSeen < 15000;

  // Threads for the page, newest first. Answers an agent without the MCP
  // tools wrote to replies.json (keyed by thread id) are shown too.
  function view(replies = {}) {
    const all = threads();
    for (const [id, list] of Object.entries(replies)) {
      const t = all[id];
      if (!t) continue;
      for (const r of list) {
        if (!t.messages.some((m) => m.from === 'agent' && m.text === r.text)) t.messages.push({ from: 'agent', text: r.text, at: r.at || t.updatedAt, via: 'replies.json' });
      }
      if (t.messages[t.messages.length - 1].from === 'agent') t.status = 'answered';
    }
    const list = Object.values(all).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const items = inbox().slice(-30).reverse();
    return { threads: list, items, connected: connected() };
  }

  return { ask, followUp, reply, handoff, cancel, setStatus, next, connected, view, threads, threadsFile, inboxFile };
}

module.exports = { agentLink, sanitizeAnchor, anchorLabel };
