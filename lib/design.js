'use strict';

// Loads design.json (a planned feature or workflow: before and after, and one
// card per design decision) and checks it. schema/design.schema.json is the
// contract; lib/checks.js holds the shared checks.

const fs = require('fs');
const path = require('path');
const { checker, str } = require('./checks');

const EFFORTS = ['small', 'medium', 'large'];

function check(x, cardIds) {
  const errors = [];
  const warnings = [];
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { errors: ['design.json must be an object'], warnings };
  const c = checker(errors, warnings, { cardIds, task: 'DESIGN_TASK.md' });

  c.need(x.title, 'title');
  c.need(x.feature, 'feature');
  c.need(x.tldr, 'tldr');
  c.opt(x.stale, 'stale');

  if (!x.workflow || typeof x.workflow !== 'object') errors.push('workflow: required object with name, source and steps');
  else {
    c.need(x.workflow.name, 'workflow.name');
    if (!['user', 'proposed'].includes(x.workflow.source)) errors.push('workflow.source: "user" (the user described it) or "proposed" (you created it)');
    c.need(x.workflow.steps, 'workflow.steps');
  }

  c.beforeAfter(x, 'design');
  c.scenarios(x.scenarios, 'scenarios', { required: false });

  if (!Array.isArray(x.decisions) || !x.decisions.length) errors.push('decisions: at least one decision required');
  else {
    c.uniqueIds(x.decisions, 'decisions');
    x.decisions.forEach((d, i) => {
      if (!d || typeof d !== 'object') return;
      const w = `decisions[${i}]`;
      c.need(d.question, `${w}.question`);
      c.need(d.why, `${w}.why`);
      if (!d.case || typeof d.case !== 'object') errors.push(`${w}.case: required object: the case of the workflow this decision affects`);
      else { c.need(d.case.title, `${w}.case.title`); c.opt(d.case.setup, `${w}.case.setup`); }
      if (!Array.isArray(d.options) || d.options.length < 2) { errors.push(`${w}.options: at least two options required`); return; }
      const ids = c.uniqueIds(d.options, `${w}.options`);
      d.options.forEach((o, j) => {
        if (!o || typeof o !== 'object') return;
        const ow = `${w}.options[${j}]`;
        c.need(o.label, `${ow}.label`);
        c.need(o.description, `${ow}.description`);
        for (const k of ['pros', 'cons']) {
          if (!Array.isArray(o[k]) || o[k].some((s) => typeof s !== 'string')) errors.push(`${ow}.${k}: required array of strings`);
        }
        if (o.effort !== undefined && !EFFORTS.includes(o.effort)) errors.push(`${ow}.effort: one of ${EFFORTS.join(', ')}`);
        if (o.flow === undefined) warnings.push(`${ow}.flow: missing; draw how "${d.case && d.case.title ? d.case.title : 'the case'}" flows with this option, so the options can be compared visually`);
        else c.logic(o.flow, `${ow}.flow`);
        c.refs(o.refs, `${ow}.refs`);
        c.bullets(o.description, `${ow}.description`);
      });
      if (!str(d.recommended)) errors.push(`${w}.recommended: required: the id of the option you recommend`);
      else if (!ids.has(d.recommended)) errors.push(`${w}.recommended: no option with id "${d.recommended}"`);
      c.refs(d.refs, `${w}.refs`);
      c.bullets(d.why, `${w}.why`);
    });
  }

  c.opt(x.plan, 'plan');
  c.strings(x.openQuestions, 'openQuestions');

  // A design is read as bullet points: every text field is a list.
  c.bullets(x.tldr, 'tldr');
  c.bullets(x.feature, 'feature');
  if (x.workflow) c.bullets(x.workflow.steps, 'workflow.steps');
  for (const side of ['before', 'after']) if (x[side]) c.bullets(x[side].summary, `${side}.summary`);
  c.bullets(x.plan, 'plan');

  c.onlyKnown(x, ['title', 'feature', 'workflow', 'tldr', 'stale', 'before', 'after', 'scenarios', 'decisions', 'plan', 'openQuestions']);
  return { errors, warnings };
}

// { design, errors, warnings, missing } for the workspace `dir`.
function loadDesign(dir, cardIds) {
  const file = path.join(dir, 'design.json');
  if (!fs.existsSync(file)) return { design: null, errors: [], warnings: [], missing: true };
  let x;
  try { x = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { design: null, errors: [`design.json is not valid JSON: ${e.message}`], warnings: [] }; }
  const { errors, warnings } = check(x, cardIds);
  return { design: errors.length ? null : x, errors, warnings };
}

module.exports = { check, loadDesign };
