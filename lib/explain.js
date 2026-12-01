'use strict';

// Loads explain.json (the design explanation) and checks it. Lightweight
// checks only, like breakdown.js; schema/explain.schema.json is the contract.

const fs = require('fs');
const path = require('path');

const NODE_TYPES = ['actor', 'component', 'service', 'data', 'external'];
const SHAPES = ['start', 'end', 'step', 'decision', 'io'];
const CHANGES = ['added', 'modified', 'removed', 'unchanged'];
const STEP_KINDS = ['call', 'return', 'error', 'self'];
const TRADEOFFS = ['benefit', 'cost', 'risk'];
const IMPACT = ['compatibility', 'performance', 'operations', 'migration', 'testing'];
const ID = /^[a-z0-9][a-z0-9-]*$/;

const str = (v) => typeof v === 'string' && v.trim() !== '';

function check(x, cardIds) {
  const errors = [];
  const warnings = [];
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { errors: ['explain.json must be an object'], warnings };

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
  const architecture = (g, where) => graph(g, where, (n, nw) => {
    if (!NODE_TYPES.includes(n.type)) errors.push(`${nw}.type: one of ${NODE_TYPES.join(', ')}`);
    opt(n.sub, `${nw}.sub`);
    opt(n.desc, `${nw}.desc`);
    if (n.change !== undefined && n.change !== 'modified') errors.push(`${nw}.change: only "modified" (added and removed are worked out from before.flow and after.flow)`);
    card(n.card, `${nw}.card`);
  });

  need(x.title, 'title');
  need(x.tldr, 'tldr');
  opt(x.stale, 'stale');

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
  if (!x.after || !x.after.flow) warnings.push('after.flow: missing; the architecture diagram is the centre of the explanation');

  if (x.concepts !== undefined) {
    if (!Array.isArray(x.concepts)) errors.push('concepts: must be an array');
    else {
      uniqueIds(x.concepts, 'concepts');
      x.concepts.forEach((c, i) => {
        if (!c || typeof c !== 'object') return;
        const w = `concepts[${i}]`;
        need(c.name, `${w}.name`);
        need(c.what, `${w}.what`);
        opt(c.analogy, `${w}.analogy`);
        if (c.example !== undefined) {
          if (!c.example || typeof c.example !== 'object') errors.push(`${w}.example: must be an object`);
          else {
            for (const k of ['caption', 'lang', 'before', 'after']) opt(c.example[k], `${w}.example.${k}`);
            if (!str(c.example.before) && !str(c.example.after)) errors.push(`${w}.example: give before, after or both`);
          }
        }
        refs(c.refs, `${w}.refs`);
        card(c.card, `${w}.card`);
      });
      if (!x.concepts.some((c) => c && c.example)) warnings.push('concepts: none has an example; a concrete example is what makes an abstraction click');
    }
  } else warnings.push('concepts: missing; name the abstractions a reader needs');

  if (!Array.isArray(x.scenarios) || !x.scenarios.length) errors.push('scenarios: at least one scenario required');
  else {
    uniqueIds(x.scenarios, 'scenarios');
    x.scenarios.forEach((s, i) => {
      if (!s || typeof s !== 'object') return;
      const w = `scenarios[${i}]`;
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
  }

  if (x.sections !== undefined) {
    if (!Array.isArray(x.sections)) errors.push('sections: must be an array');
    else {
      uniqueIds(x.sections, 'sections');
      x.sections.forEach((s, i) => {
        if (!s || typeof s !== 'object') return;
        const w = `sections[${i}]`;
        need(s.title, `${w}.title`);
        need(s.body, `${w}.body`);
        opt(s.before, `${w}.before`);
        opt(s.after, `${w}.after`);
        graph(s.flow, `${w}.flow`, (n, nw) => {
          if (!SHAPES.includes(n.shape)) errors.push(`${nw}.shape: one of ${SHAPES.join(', ')}`);
          if (n.change !== undefined && !CHANGES.includes(n.change)) errors.push(`${nw}.change: one of ${CHANGES.join(', ')}`);
          if (n.ref !== undefined) ref(n.ref, `${nw}.ref`);
        });
        refs(s.refs, `${w}.refs`);
        card(s.card, `${w}.card`);
      });
    }
  }

  if (x.tradeoffs !== undefined) {
    if (!Array.isArray(x.tradeoffs)) errors.push('tradeoffs: must be an array');
    else x.tradeoffs.forEach((t, i) => {
      if (!t || !TRADEOFFS.includes(t.kind)) errors.push(`tradeoffs[${i}].kind: one of ${TRADEOFFS.join(', ')}`);
      need(t && t.title, `tradeoffs[${i}].title`);
      need(t && t.detail, `tradeoffs[${i}].detail`);
    });
  }
  if (x.impact !== undefined) {
    if (!x.impact || typeof x.impact !== 'object') errors.push('impact: must be an object');
    else for (const k of Object.keys(x.impact)) {
      if (!IMPACT.includes(k)) errors.push(`impact.${k}: unknown; use ${IMPACT.join(', ')}`);
      else opt(x.impact[k], `impact.${k}`);
    }
  }
  if (x.faq !== undefined) {
    if (!Array.isArray(x.faq)) errors.push('faq: must be an array');
    else x.faq.forEach((f, i) => { need(f && f.q, `faq[${i}].q`); need(f && f.a, `faq[${i}].a`); });
  }

  // Walls of text are hard to scan: point at every long paragraph so the
  // agent restructures it into bullets or steps.
  const prose = (v, where, max = 320) => {
    if (typeof v !== 'string') return;
    for (const block of v.split(/\n\s*\n/)) {
      const para = block.split('\n').filter((l) => !/^\s*(?:[-*]|\d+[.)])\s+/.test(l) && !/^\s+\S/.test(l) && !/^#{2,4}\s/.test(l.trim())).join(' ');
      if (para.length > max) warnings.push(`${where}: a paragraph of ${para.length} characters; break it into bullets or numbered steps (EXPLAIN_TASK.md, "Writing style")`);
    }
  };
  prose(x.tldr, 'tldr', 400);
  for (const side of ['before', 'after']) if (x[side]) prose(x[side].summary, `${side}.summary`);
  (Array.isArray(x.concepts) ? x.concepts : []).forEach((c, i) => c && prose(c.what, `concepts[${i}].what`));
  (Array.isArray(x.sections) ? x.sections : []).forEach((s, i) => {
    if (!s) return;
    prose(s.body, `sections[${i}].body`);
    prose(s.before, `sections[${i}].before`, 240);
    prose(s.after, `sections[${i}].after`, 240);
  });
  if (x.impact && typeof x.impact === 'object') for (const k of Object.keys(x.impact)) prose(x.impact[k], `impact.${k}`);
  (Array.isArray(x.faq) ? x.faq : []).forEach((f, i) => f && prose(f.a, `faq[${i}].a`));

  const known = new Set(['title', 'tldr', 'stale', 'before', 'after', 'concepts', 'scenarios', 'sections', 'tradeoffs', 'impact', 'faq']);
  for (const k of Object.keys(x)) if (!known.has(k)) errors.push(`${k}: unknown field`);
  return { errors, warnings };
}

// { explain, errors, warnings, missing } for the workspace `dir`.
function loadExplain(dir, cardIds) {
  const file = path.join(dir, 'explain.json');
  if (!fs.existsSync(file)) return { explain: null, errors: [], warnings: [], missing: true };
  let x;
  try { x = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { explain: null, errors: [`explain.json is not valid JSON: ${e.message}`], warnings: [] }; }
  const { errors, warnings } = check(x, cardIds);
  return { explain: errors.length ? null : x, errors, warnings };
}

module.exports = { check, loadExplain };
