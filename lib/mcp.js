'use strict';

// diffdeck's MCP server: JSON-RPC 2.0 over stdio, newline-delimited, written
// directly against the protocol (no SDK). It lets an agent take queries and
// hand-offs from the review page without the terminal. Every call goes to
// the hub, which is the only writer of the workspace files.

const path = require('path');
const { spawnSync } = require('child_process');
const hub = require('./hub');
const { repoRoot } = require('./source');
const { anchorLabel } = require('./agentlink');
const { version } = require('../package.json');

const PROTOCOL = '2025-06-18';
const BIN = path.join(__dirname, '..', 'bin', 'diffdeck.js');

const TOOLS = [
  {
    name: 'diffdeck_wait',
    description: 'Wait for the reviewer in the diffdeck page: returns their next query (answer it with diffdeck_reply) or hand-off (implement the feedback, reporting with diffdeck_status). Returns "no request" after timeout_seconds; call it again to keep listening. Cancelling the call stops waiting at once.',
    inputSchema: { type: 'object', properties: { timeout_seconds: { type: 'integer', minimum: 1, maximum: 600, description: 'How long to wait (default 120).' } } },
  },
  {
    name: 'diffdeck_reply',
    description: 'Answer a query thread in the diffdeck page. Markdown is rendered: prefer short bullet points. Read the code before answering; a query is a question, not a request to change code.',
    inputSchema: { type: 'object', required: ['thread_id', 'text'], properties: { thread_id: { type: 'string' }, text: { type: 'string' } } },
  },
  {
    name: 'diffdeck_status',
    description: 'Report progress on a hand-off from diffdeck_wait: "working" when you start, then "done" (with a short summary in note) or "failed" (with the reason). The reviewer sees it in the page.',
    inputSchema: { type: 'object', required: ['item_id', 'state'], properties: { item_id: { type: 'string' }, state: { enum: ['working', 'done', 'failed'] }, note: { type: 'string' } } },
  },
];

const INSTRUCTIONS = 'diffdeck review pages talk to you through these tools. To listen, call diffdeck_wait in a loop until the user stops you: answer each query with diffdeck_reply, and for a hand-off call diffdeck_status(item_id, "working"), implement the feedback it contains, then diffdeck_status(item_id, "done", note).';

// The hub address of the repository this server was started in, starting
// the hub (diffdeck serve) when it is not running or does not know the repo.
async function base() {
  const root = repoRoot(process.env.DIFFDECK_REPO || process.cwd());
  const slugFor = () => Object.entries(hub.repos()).find(([, r]) => path.resolve(r.root) === path.resolve(root));
  let info = await hub.running();
  let entry = slugFor();
  if (!info || !entry || info.version !== version) {
    const r = spawnSync(process.execPath, [BIN, 'serve', '--no-open'], { cwd: root, encoding: 'utf8', env: { ...process.env, DIFFDECK_NO_OPEN: '1' } });
    if (r.status !== 0) throw new Error(`could not open the review for ${root}: ${(r.stderr || r.stdout || '').trim().split('\n').pop()}. Prepare it first (diffdeck prepare <target> or diffdeck design).`);
    info = await hub.running();
    entry = slugFor();
  }
  if (!info || !entry) throw new Error('the diffdeck server did not start');
  return `${info.url}${entry[0]}/`;
}

async function call(pathAndQuery, body, signal) {
  const url = `${await base()}${pathAndQuery}`;
  const res = await fetch(url, body === undefined ? { signal } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function describeQuery(item, thread) {
  if (!thread) return `Query ${item.id}: its thread is gone; nothing to answer. Call diffdeck_wait again.`;
  const a = thread.anchor;
  const lines = [`Query from the reviewer. Thread id: ${thread.id}`, `About: ${anchorLabel(a)}`];
  if (a.type === 'line' && a.code) lines.push(`Code on that line: ${a.code}`);
  lines.push('', 'Conversation so far:');
  for (const m of thread.messages) lines.push(`- ${m.from === 'user' ? 'Reviewer' : 'You'}: ${m.text.replace(/\n/g, '\n  ')}`);
  lines.push('', `Read the code it is about, then answer with diffdeck_reply(thread_id: "${thread.id}", text). Use short bullet points. Do not change code for a query unless the reviewer asks you to. Then call diffdeck_wait again.`);
  return lines.join('\n');
}

function describeHandoff(item, feedback) {
  return [
    `Hand-off from the reviewer. Item id: ${item.id}`,
    `1. Call diffdeck_status(item_id: "${item.id}", state: "working").`,
    '2. Implement the feedback below, following its instructions.',
    `3. Call diffdeck_status(item_id: "${item.id}", state: "done", note: "<what you changed, in a few bullets>"), or "failed" with the reason.`,
    '4. Call diffdeck_wait again.',
    '',
    '---',
    feedback || '(feedback.md is empty: ask the reviewer what to do with diffdeck_status failed.)',
  ].join('\n');
}

async function runTool(name, args, signal) {
  if (name === 'diffdeck_wait') {
    const total = Math.max(1, Math.min(600, Number(args.timeout_seconds) || 120)) * 1000;
    const deadline = Date.now() + total;
    while (Date.now() < deadline) {
      const wait = Math.ceil(Math.min(50000, deadline - Date.now()) / 1000);
      const r = await call(`api/agent/next?wait=${wait}`, undefined, signal);
      if (r.item) return r.item.type === 'handoff' ? describeHandoff(r.item, r.feedback) : describeQuery(r.item, r.thread);
    }
    return `No request from the reviewer in ${Math.round(total / 1000)} s. Call diffdeck_wait again to keep listening, or stop if the user wants.`;
  }
  if (name === 'diffdeck_reply') {
    const r = await call('api/agent/reply', { thread: args.thread_id, text: args.text }, signal);
    return `Replied in thread ${r.thread.id}; the reviewer sees it now.`;
  }
  if (name === 'diffdeck_status') {
    const r = await call('api/agent/status', { item: args.item_id, state: args.state, note: args.note }, signal);
    return `Hand-off ${r.item.id} is now ${r.item.status}.`;
  }
  throw new Error(`unknown tool ${name}`);
}

function serve(input = process.stdin, output = process.stdout) {
  const inflight = new Map();
  const write = (msg) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  const fail = (id, code, message) => write({ id, error: { code, message } });

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    switch (method) {
      case 'initialize':
        return write({ id, result: { protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'diffdeck', version }, instructions: INSTRUCTIONS } });
      case 'ping':
        return write({ id, result: {} });
      case 'tools/list':
        return write({ id, result: { tools: TOOLS } });
      case 'tools/call': {
        const ctl = new AbortController();
        inflight.set(id, ctl);
        try {
          const text = await runTool(params.name, params.arguments || {}, ctl.signal);
          if (!ctl.signal.aborted) write({ id, result: { content: [{ type: 'text', text }] } });
        } catch (e) {
          if (!ctl.signal.aborted) write({ id, result: { content: [{ type: 'text', text: `diffdeck: ${e.message}` }], isError: true } });
        } finally {
          inflight.delete(id);
        }
        return undefined;
      }
      case 'notifications/cancelled': {
        const ctl = inflight.get(params.requestId);
        if (ctl) ctl.abort();
        return undefined;
      }
      default:
        if (id !== undefined && !String(method || '').startsWith('notifications/')) return fail(id, -32601, `unknown method ${method}`);
        return undefined;
    }
  }

  let buf = '';
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { fail(null, -32700, 'parse error'); continue; }
      handle(msg).catch((e) => { if (msg.id !== undefined) fail(msg.id, -32603, e.message); });
    }
  });
  input.on('end', () => { for (const c of inflight.values()) c.abort(); process.exit(0); });
}

module.exports = { serve, TOOLS, describeQuery, describeHandoff };
