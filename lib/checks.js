'use strict';

// Building blocks for validating what an agent wrote (explain.json,
// design.json): each helper appends to `errors` or `warnings` with the path of
// the offending field, so the agent knows exactly what to fix.

const path = require('path');

const NODE_TYPES = ['actor', 'component', 'service', 'data', 'external'];
const SHAPES = ['start', 'end', 'step', 'decision', 'io'];
const CHANGES = ['added', 'modified', 'removed', 'unchanged'];
const STEP_KINDS = ['call', 'return', 'error', 'self'];
const ID = /^[a-z0-9][a-z0-9-]*$/;

const str = (v) => typeof v === 'string' && v.trim() !== '';

// `task` names the instructions file quoted in long-paragraph warnings.
function checker(errors, warnings, { cardIds = null, task = 'EXPLAIN_TASK.md' } = {}) {
  const need = (v, where) => { if (!str(v)) errors.push(`${where}: required string`); };
  const opt = (v, where) => { if (v !== undefined && typeof v !== 'string') errors.push(`${where}: must be a string`); };
  const strings = (v, where) => { if (v !== undefined && (!Array.isArray(v) || v.some((s) => typeof s !== 'string'))) errors.push(`${where}: must be an array of strings`); };
  const card = (v, where) => {
    if (v === undefined) return;
    if (typeof v !== 'string') errors.push(`${where}: must be a card id`);
    else if (cardIds && !cardIds.has(v)) warnings.push(`${where}: no card "${v}" in breakdown.json`);
  };
  const ref = (r, where) => {
    if (!r || typeof r !== 'object') { errors.push(`${where}: must be an object`); return; }
    need(r.file, `${where}.file`);
    if (str(r.file) && (path.isAbsolute(r.file) || r.file.split(/[\\/]/).includes('..'))) errors.push(`${where}.file: must be a path inside the repository`);
    if (!Array.isArray(r.lines) || r.lines.length !== 2 || !r.lines.every(Number.isInteger) || r.lines[0] < 1 || r.lines[1] < r.lines[0]) errors.push(`${where}.lines: [start, end] with 1 <= start <= end`);
    if (r.side !== undefined && r.side !== 'new' && r.side !== 'old') errors.push(`${where}.side: new or old`);
    opt(r.label, `${where}.label`);
  };
  const refs = (v, where) => {
    if (v === undefined) return;
    if (!Array.isArray(v)) { errors.push(`${where}: must be an array`); return; }
    v.forEach((r, i) => ref(r, `${where}[${i}]`));
  };
  const uniqueIds = (list, where) => {
    const seen = new Set();
    list.forEach((item, i) => {
      if (!item || typeof item !== 'object') { errors.push(`${where}[${i}]: must be an object`); return; }
      if (typeof item.id !== 'string' || !ID.test(item.id)) errors.push(`${where}[${i}].id: kebab-case string required`);
      else if (seen.has(item.id)) errors.push(`${where}[${i}].id: duplicate "${item.id}"`);
      seen.add(item.id);
    });
    return seen;
  };
  const graph = (g, where, nodeCheck) => {
    if (g === undefined) return null;
    if (!g || typeof g !== 'object') { errors.push(`${where}: must be an object`); return null; }
    if (!Array.isArray(g.nodes) || g.nodes.length < 2) { errors.push(`${where}.nodes: at least two nodes required`); return null; }
    const ids = new Set();
    g.nodes.forEach((n, i) => {
      const nw = `${where}.nodes[${i}]`;
      if (!n || !str(n.id)) { errors.push(`${nw}.id: required string`); return; }
      if (ids.has(n.id)) errors.push(`${nw}.id: duplicate "${n.id}"`);
      ids.add(n.id);
      need(n.label, `${nw}.label`);
      nodeCheck(n, nw);
    });
    if (!Array.isArray(g.edges)) errors.push(`${where}.edges: required array`);
    else g.edges.forEach((e, i) => {
      const ew = `${where}.edges[${i}]`;
      if (!e || !ids.has(e.from)) errors.push(`${ew}.from: unknown node "${e && e.from}"`);
      if (!e || !ids.has(e.to)) errors.push(`${ew}.to: unknown node "${e && e.to}"`);
      opt(e && e.label, `${ew}.label`);
      if (e && e.change !== undefined && !CHANGES.includes(e.change)) errors.push(`${ew}.change: one of ${CHANGES.join(', ')}`);
    });
    return ids;
  };
  // Components and how they interact (before.flow / after.flow).
  const architecture = (g, where) => graph(g, where, (n, nw) => {
    if (!NODE_TYPES.includes(n.type)) errors.push(`${nw}.type: one of ${NODE_TYPES.join(', ')}`);
    opt(n.sub, `${nw}.sub`);
    opt(n.desc, `${nw}.desc`);
    if (n.change !== undefined && n.change !== 'modified') errors.push(`${nw}.change: only "modified" (added and removed are worked out from before.flow and after.flow)`);
    card(n.card, `${nw}.card`);
  });
  // A flowchart of one mechanism or case.
  const logic = (g, where) => graph(g, where, (n, nw) => {
    if (!SHAPES.includes(n.shape)) errors.push(`${nw}.shape: one of ${SHAPES.join(', ')}`);
    if (n.change !== undefined && !CHANGES.includes(n.change)) errors.push(`${nw}.change: one of ${CHANGES.join(', ')}`);
    if (n.ref !== undefined) ref(n.ref, `${nw}.ref`);
  });
  // before / after, each with a summary, a list and an optional architecture.
  const beforeAfter = (x, what) => {
    let beforeIds = null;
    let afterIds = null;
    for (const side of ['before', 'after']) {
      const s = x[side];
      if (!s || typeof s !== 'object') { errors.push(`${side}: required object with a summary`); continue; }
      need(s.summary, `${side}.summary`);
      strings(s[side === 'before' ? 'problems' : 'gains'], `${side}.${side === 'before' ? 'problems' : 'gains'}`);
      const ids = architecture(s.flow, `${side}.flow`);
      if (side === 'before') beforeIds = ids; else afterIds = ids;
    }
    if (afterIds && !beforeIds) warnings.push('before.flow: missing, so the diagram cannot show what changed. Add it unless nothing existed before.');
    if (beforeIds && afterIds && ![...afterIds].some((id) => beforeIds.has(id))) {
      warnings.push('before.flow and after.flow share no node ids: use the same id for the same component in both, or every part shows as replaced');
    }
    if (!x.after || !x.after.flow) warnings.push(`after.flow: missing; the architecture diagram is the centre of the ${what}`);
  };
  // Sequence-diagram scenarios, played step by step.
  const scenarios = (list, where, { required }) => {
    if (list === undefined && !required) return;
    if (!Array.isArray(list) || (required && !list.length)) { errors.push(`${where}: ${required ? 'at least one scenario required' : 'must be an array'}`); return; }
    uniqueIds(list, where);
    list.forEach((s, i) => {
      if (!s || typeof s !== 'object') return;
      const w = `${where}[${i}]`;
      need(s.title, `${w}.title`);
      need(s.setup, `${w}.setup`);
      const pids = new Set();
      if (!Array.isArray(s.participants) || s.participants.length < 2) errors.push(`${w}.participants: at least two required`);
      else s.participants.forEach((p, j) => {
        if (!p || !str(p.id)) { errors.push(`${w}.participants[${j}].id: required string`); return; }
        if (pids.has(p.id)) errors.push(`${w}.participants[${j}].id: duplicate "${p.id}"`);
        pids.add(p.id);
        need(p.label, `${w}.participants[${j}].label`);
        if (p.type !== undefined && !NODE_TYPES.includes(p.type)) errors.push(`${w}.participants[${j}].type: one of ${NODE_TYPES.join(', ')}`);
      });
      for (const side of ['before', 'after']) {
        const steps = s[side];
        if (steps === undefined && side === 'before') continue;
        if (!Array.isArray(steps) || (side === 'after' && !steps.length)) { errors.push(`${w}.${side}: ${side === 'after' ? 'at least one step required' : 'must be an array'}`); continue; }
        steps.forEach((st, k) => {
          const sw = `${w}.${side}[${k}]`;
          if (!st || typeof st !== 'object') { errors.push(`${sw}: must be an object`); return; }
          if (!pids.has(st.from)) errors.push(`${sw}.from: unknown participant "${st.from}"`);
          if (!pids.has(st.to)) errors.push(`${sw}.to: unknown participant "${st.to}"`);
          need(st.label, `${sw}.label`);
          opt(st.note, `${sw}.note`);
          if (st.kind !== undefined && !STEP_KINDS.includes(st.kind)) errors.push(`${sw}.kind: one of ${STEP_KINDS.join(', ')}`);
          if (st.new !== undefined && typeof st.new !== 'boolean') errors.push(`${sw}.new: true or false`);
          if (st.ref !== undefined) ref(st.ref, `${sw}.ref`);
        });
      }
      if (s.before === undefined) warnings.push(`${w}.before: missing; show what happened before the change so the reader can compare (omit only if the scenario was impossible)`);
      if (s.outcome !== undefined) {
        if (!s.outcome || typeof s.outcome !== 'object') errors.push(`${w}.outcome: must be an object`);
        else { opt(s.outcome.before, `${w}.outcome.before`); opt(s.outcome.after, `${w}.outcome.after`); }
      }
    });
  };
  // Walls of text are hard to scan: point at every long paragraph so the
  // agent restructures it into bullets or steps.
  const prose = (v, where, max = 320) => {
    if (typeof v !== 'string') return;
    for (const block of v.split(/\n\s*\n/)) {
      const para = block.split('\n').filter((l) => !/^\s*(?:[-*]|\d+[.)])\s+/.test(l) && !/^\s+\S/.test(l) && !/^#{2,4}\s/.test(l.trim())).join(' ');
      if (para.length > max) warnings.push(`${where}: a paragraph of ${para.length} characters; break it into bullets or numbered steps (${task}, "Writing style")`);
    }
  };
  // Stricter than prose(): one short lead line at most, everything else bullets
  // or numbered steps.
  const bullets = (v, where, lead = 110) => {
    if (typeof v !== 'string' || !v.trim()) return;
    const text = v.split('\n').filter((l) => l.trim() && !/^\s*(?:[-*]|\d+[.)])\s+/.test(l) && !/^\s+\S/.test(l) && !/^#{2,4}\s/.test(l.trim()));
    if (text.length > 1 || (text[0] && text[0].trim().length > lead)) {
      warnings.push(`${where}: write it as bullet points ("- ..."), with at most one short lead line (${task}, "Writing style")`);
    }
  };
  const onlyKnown = (x, known) => { for (const k of Object.keys(x)) if (!known.includes(k)) errors.push(`${k}: unknown field`); };
  return { need, opt, strings, card, ref, refs, uniqueIds, graph, architecture, logic, beforeAfter, scenarios, prose, bullets, onlyKnown };
}

module.exports = { checker, str, NODE_TYPES, SHAPES, CHANGES, ID };
