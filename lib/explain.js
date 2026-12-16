'use strict';

// Loads explain.json (the design explanation) and checks it. Lightweight
// checks only, like breakdown.js; schema/explain.schema.json is the contract.

const fs = require('fs');
const path = require('path');

const { checker, str } = require('./checks');

const TRADEOFFS = ['benefit', 'cost', 'risk'];
const IMPACT = ['compatibility', 'performance', 'operations', 'migration', 'testing'];

function check(x, cardIds) {
  const errors = [];
  const warnings = [];
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { errors: ['explain.json must be an object'], warnings };
  const c = checker(errors, warnings, { cardIds, task: 'EXPLAIN_TASK.md' });

  c.need(x.title, 'title');
  c.need(x.tldr, 'tldr');
  c.opt(x.stale, 'stale');
  c.beforeAfter(x, 'explanation');

  if (x.concepts !== undefined) {
    if (!Array.isArray(x.concepts)) errors.push('concepts: must be an array');
    else {
      c.uniqueIds(x.concepts, 'concepts');
      x.concepts.forEach((k, i) => {
        if (!k || typeof k !== 'object') return;
        const w = `concepts[${i}]`;
        c.need(k.name, `${w}.name`);
        c.need(k.what, `${w}.what`);
        c.opt(k.analogy, `${w}.analogy`);
        if (k.example !== undefined) {
          if (!k.example || typeof k.example !== 'object') errors.push(`${w}.example: must be an object`);
          else {
            for (const f of ['caption', 'lang', 'before', 'after']) c.opt(k.example[f], `${w}.example.${f}`);
            if (!str(k.example.before) && !str(k.example.after)) errors.push(`${w}.example: give before, after or both`);
          }
        }
        c.refs(k.refs, `${w}.refs`);
        c.card(k.card, `${w}.card`);
      });
      if (!x.concepts.some((k) => k && k.example)) warnings.push('concepts: none has an example; a concrete example is what makes an abstraction click');
    }
  } else warnings.push('concepts: missing; name the abstractions a reader needs');

  c.scenarios(x.scenarios, 'scenarios', { required: true });

  if (x.sections !== undefined) {
    if (!Array.isArray(x.sections)) errors.push('sections: must be an array');
    else {
      c.uniqueIds(x.sections, 'sections');
      x.sections.forEach((s, i) => {
        if (!s || typeof s !== 'object') return;
        const w = `sections[${i}]`;
        c.need(s.title, `${w}.title`);
        c.need(s.body, `${w}.body`);
        c.opt(s.before, `${w}.before`);
        c.opt(s.after, `${w}.after`);
        c.logic(s.flow, `${w}.flow`);
        c.refs(s.refs, `${w}.refs`);
        c.card(s.card, `${w}.card`);
      });
    }
  }

  if (x.tradeoffs !== undefined) {
    if (!Array.isArray(x.tradeoffs)) errors.push('tradeoffs: must be an array');
    else x.tradeoffs.forEach((t, i) => {
      if (!t || !TRADEOFFS.includes(t.kind)) errors.push(`tradeoffs[${i}].kind: one of ${TRADEOFFS.join(', ')}`);
      c.need(t && t.title, `tradeoffs[${i}].title`);
      c.need(t && t.detail, `tradeoffs[${i}].detail`);
    });
  }
  if (x.impact !== undefined) {
    if (!x.impact || typeof x.impact !== 'object') errors.push('impact: must be an object');
    else for (const k of Object.keys(x.impact)) {
      if (!IMPACT.includes(k)) errors.push(`impact.${k}: unknown; use ${IMPACT.join(', ')}`);
      else c.opt(x.impact[k], `impact.${k}`);
    }
  }
  if (x.faq !== undefined) {
    if (!Array.isArray(x.faq)) errors.push('faq: must be an array');
    else x.faq.forEach((f, i) => { c.need(f && f.q, `faq[${i}].q`); c.need(f && f.a, `faq[${i}].a`); });
  }

  c.prose(x.tldr, 'tldr', 400);
  for (const side of ['before', 'after']) if (x[side]) c.prose(x[side].summary, `${side}.summary`);
  (Array.isArray(x.concepts) ? x.concepts : []).forEach((k, i) => k && c.prose(k.what, `concepts[${i}].what`));
  (Array.isArray(x.sections) ? x.sections : []).forEach((s, i) => {
    if (!s) return;
    c.prose(s.body, `sections[${i}].body`);
    c.prose(s.before, `sections[${i}].before`, 240);
    c.prose(s.after, `sections[${i}].after`, 240);
  });
  if (x.impact && typeof x.impact === 'object') for (const k of Object.keys(x.impact)) c.prose(x.impact[k], `impact.${k}`);
  (Array.isArray(x.faq) ? x.faq : []).forEach((f, i) => f && c.prose(f.a, `faq[${i}].a`));

  c.onlyKnown(x, ['title', 'tldr', 'stale', 'before', 'after', 'concepts', 'scenarios', 'sections', 'tradeoffs', 'impact', 'faq']);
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
