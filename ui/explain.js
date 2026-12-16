'use strict';

/* diffdeck Explain and Design views. Explain renders S.data.explain (the
   design behind a change, before and after); Design renders S.data.design (a
   planned feature: the workflow before and after, and a card per decision).
   They share the architecture views, the scenario player and the code peek,
   and reuse the diagram helpers in app.js. Exposes window.Explain. */

(function () {
  // Per-tab view state; only one tab is on the page at a time.
  const viewState = () => ({
    arch: null,         // 'before' | 'after' | 'changes'
    node: null,         // selected architecture node id
    sc: 0,              // scenario index
    side: 'after',      // scenario version shown
    step: 0,            // current scenario step
    timer: null,        // scenario autoplay
  });
  const X = viewState();
  const D = { ...viewState(), viewing: {} }; // viewing: decision id -> option id shown
  const P = {
    peek: null,         // { file, side, a, b, label, text, error, whole }
    files: new Map(),   // "side:path" -> { text } | { error }
  };

  const design = () => S.mode === 'design';
  const V = () => (design() ? D : X);
  const x = () => (design() ? S.data.design : S.data.explain);
  // Wording that differs between explaining a change and designing a feature.
  const W = () => (design()
    ? { before: 'Today', after: 'With the design', changes: 'What changes', worked: 'How it works today', works: 'With the design', thing: 'the design', added: 'New in this design.', removed: 'Removed by this design.' }
    : { before: 'Before', after: 'After', changes: 'What changed', worked: 'How it worked', works: 'How it works now', thing: 'this change', added: 'New in this change.', removed: 'Removed by this change.' });
  const card = (id) => (id ? S.data.cards.find((c) => c.id === id) : null);
  const cardNum = (id) => S.data.cards.findIndex((c) => c.id === id) + 1;

  // A small Markdown subset, so explanations can be structured rather than
  // walls of text: paragraphs, "- " bullets, "1. " numbered lists (indent two
  // spaces to nest), "### " headings, `code` and **bold**. Everything is escaped.
  function inline(t) {
    return esc(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }

  function md(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const out = [];
    let para = [];
    const stack = []; // open lists: { tag, indent }
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
    const closeTo = (indent) => {
      while (stack.length && stack[stack.length - 1].indent >= indent) out.push(`</li></${stack.pop().tag}>`);
    };
    for (const raw of lines) {
      const m = /^(\s*)(?:([-*])|(\d+)[.)])\s+(.*)$/.exec(raw);
      if (m) {
        flushPara();
        const indent = m[1].length;
        const tag = m[2] ? 'ul' : 'ol';
        const top = stack[stack.length - 1];
        if (top && indent > top.indent) {
          stack.push({ tag, indent });
          out.push(`<${tag} class="x-md-list">`);
        } else {
          closeTo(indent + 1);
          const cur = stack[stack.length - 1];
          if (cur && cur.indent === indent && cur.tag === tag) out.push('</li>');
          else {
            if (cur && cur.indent === indent) out.push(`</li></${stack.pop().tag}>`);
            stack.push({ tag, indent });
            out.push(`<${tag} class="x-md-list"${tag === 'ol' && m[3] !== '1' ? ` start="${Number(m[3])}"` : ''}>`);
          }
        }
        out.push(`<li>${inline(m[4])}`);
        continue;
      }
      if (!raw.trim()) { flushPara(); closeTo(0); continue; }
      const h = /^#{2,4}\s+(.*)$/.exec(raw.trim());
      if (h) { flushPara(); closeTo(0); out.push(`<div class="x-md-h">${inline(h[1])}</div>`); continue; }
      // A line indented under a list item continues that item.
      if (stack.length && /^\s+\S/.test(raw)) { out.push(` ${inline(raw.trim())}`); continue; }
      closeTo(0);
      para.push(raw.trim());
    }
    flushPara();
    closeTo(0);
    return out.join('');
  }

  function refLabel(r) {
    return `${r.file}:${r.lines[0]}${r.lines[1] !== r.lines[0] ? `–${r.lines[1]}` : ''}${r.side === 'old' ? ' (before)' : ''}`;
  }

  function refChips(refs) {
    if (!refs || !refs.length) return '';
    return `<div class="x-refs">${refs.map((r) => `<button class="x-ref${r.side === 'old' ? ' old' : ''}" data-act="x-peek" data-ref="${esc(JSON.stringify(r))}" title="Show this code">
      <span class="x-ref-ic">‹›</span>${r.label ? `<span>${esc(r.label)}</span>` : ''}<span class="mono">${esc(refLabel(r))}</span></button>`).join('')}</div>`;
  }

  function cardLink(id) {
    const c = card(id);
    if (!c) return '';
    return `<button class="x-card-link" data-act="x-card" data-id="${esc(c.id)}" title="Open the change card for this">
      <span class="card-num">${pad2(cardNum(c.id))}</span>${esc(c.title)} →</button>`;
  }

  function codeBlock(text, lang) {
    const re = tokenRe(`x.${lang || 'txt'}`);
    return `<pre class="x-code">${String(text).replace(/\n$/, '').split('\n').map((l) => renderCode(l, re)).join('\n')}</pre>`;
  }

  /* ---------------- architecture ---------------- */

  const edgeKey = (e) => `${e.from}>${e.to}`;

  // One diagram per view, with `change` worked out by comparing the versions.
  function archModel(view) {
    const b = x().before.flow;
    const a = x().after.flow;
    const bNodes = new Map(b ? b.nodes.map((n) => [n.id, n]) : []);
    const aNodes = new Map(a ? a.nodes.map((n) => [n.id, n]) : []);
    const bEdges = new Map(b ? b.edges.map((e) => [edgeKey(e), e]) : []);
    const aEdges = new Map(a ? a.edges.map((e) => [edgeKey(e), e]) : []);
    const node = (n, change) => ({ ...n, change, clickable: true, descBefore: (bNodes.get(n.id) || {}).desc, descAfter: (aNodes.get(n.id) || {}).desc, inBefore: bNodes.has(n.id), inAfter: aNodes.has(n.id) });
    const afterChange = (n) => {
      if (!b) return n.change === 'modified' ? 'modified' : 'unchanged';
      const old = bNodes.get(n.id);
      if (!old) return 'added';
      return n.change === 'modified' || old.label !== n.label || (old.sub || '') !== (n.sub || '') ? 'modified' : 'unchanged';
    };
    const afterEdge = (e) => {
      if (!b) return 'unchanged';
      const old = bEdges.get(edgeKey(e));
      return !old ? 'added' : (old.label || '') !== (e.label || '') ? 'modified' : 'unchanged';
    };
    if (view === 'before') {
      return {
        dir: b.direction || 'LR',
        nodes: b.nodes.map((n) => node(n, a && !aNodes.has(n.id) ? 'removed' : 'unchanged')),
        edges: b.edges.map((e) => ({ ...e, change: a && !aEdges.has(edgeKey(e)) ? 'removed' : 'unchanged' })),
      };
    }
    const nodes = a.nodes.map((n) => node(n, afterChange(n)));
    const edges = a.edges.map((e) => ({ ...e, change: afterEdge(e) }));
    if (view === 'changes' && b) {
      for (const n of b.nodes) if (!aNodes.has(n.id)) nodes.push(node(n, 'removed'));
      const ids = new Set(nodes.map((n) => n.id));
      for (const e of b.edges) if (!aEdges.has(edgeKey(e)) && ids.has(e.from) && ids.has(e.to)) edges.push({ ...e, change: 'removed' });
    }
    return { dir: a.direction || (b && b.direction) || 'LR', nodes, edges };
  }

  function archCounts(model) {
    const n = (list, ch) => list.filter((i) => i.change === ch).length;
    return { added: n(model.nodes, 'added'), modified: n(model.nodes, 'modified'), removed: n(model.nodes, 'removed'), edgesAdded: n(model.edges, 'added'), edgesRemoved: n(model.edges, 'removed') };
  }

  function bullets(list, cls) {
    return list && list.length ? `<ul class="x-bullets ${cls}">${list.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>` : '';
  }

  function renderArch() {
    const e = x();
    const hasB = !!e.before.flow, hasA = !!e.after.flow;
    if (!hasA && !hasB) {
      return `<div class="x-compare">
        <div class="x-side before"><div class="x-side-h">Before</div>${md(e.before.summary)}${bullets(e.before.problems, 'problems')}</div>
        <div class="x-side after"><div class="x-side-h">After</div>${md(e.after.summary)}${bullets(e.after.gains, 'gains')}</div></div>`;
    }
    if (!V().arch || (V().arch === 'before' && !hasB) || (V().arch !== 'before' && !hasA)) V().arch = hasA && hasB ? 'changes' : hasA ? 'after' : 'before';
    const views = [['before', W().before, hasB], ['after', W().after, hasA], ['changes', W().changes, hasA && hasB]].filter((v) => v[2]);
    const model = archModel(V().arch);
    const cnt = archCounts(model);
    const parts = [];
    if (cnt.added) parts.push(`<b class="t-add">${cnt.added} added</b>`);
    if (cnt.modified) parts.push(`<b class="t-mod">${cnt.modified} changed</b>`);
    if (cnt.removed) parts.push(`<b class="t-del">${cnt.removed} removed</b>`);
    const w = W();
    const hint = V().arch === 'before' ? `The system ${design() ? 'today' : 'before this change'}. Parts and connections that go away are marked.`
      : V().arch === 'after' ? `The system with ${w.thing}. New and changed parts are marked.`
        : `Both versions in one picture${parts.length ? `: ${parts.join(', ')} part${cnt.added + cnt.modified + cnt.removed > 1 ? 's' : ''}` : ''}${cnt.edgesAdded || cnt.edgesRemoved ? `, ${cnt.edgesAdded} new and ${cnt.edgesRemoved} removed connection${cnt.edgesAdded + cnt.edgesRemoved === 1 ? '' : 's'}` : ''}.`;
    const seg = `<div class="seg x-arch-seg" role="tablist">${views.map(([v, l]) => `<button class="${V().arch === v ? 'on' : ''}" data-act="x-arch" data-v="${v}" role="tab" aria-selected="${V().arch === v}">${l}</button>`).join('')}</div>`;
    const sel = V().node && model.nodes.find((n) => n.id === V().node);
    const detail = sel ? nodeDetail(sel) : `<div class="x-node-detail empty-hint">Click a part of the diagram to see what it does ${hasA && hasB ? `${design() ? 'today and with the design' : 'before and after the change'}` : 'in this design'}.</div>`;
    const summary = V().arch === 'before'
      ? `<div class="x-side before"><div class="x-side-h">${W().worked}</div>${md(e.before.summary)}${e.before.problems && e.before.problems.length ? `<div class="x-md-h">Problems</div>${bullets(e.before.problems, 'problems')}` : ''}</div>`
      : V().arch === 'after'
        ? `<div class="x-side after"><div class="x-side-h">${W().works}</div>${md(e.after.summary)}${e.after.gains && e.after.gains.length ? `<div class="x-md-h">Gains</div>${bullets(e.after.gains, 'gains')}` : ''}</div>`
        : `<div class="x-compare">
            <div class="x-side before"><div class="x-side-h">${W().before}</div>${md(e.before.summary)}${e.before.problems && e.before.problems.length ? `<div class="x-md-h">Problems</div>${bullets(e.before.problems, 'problems')}` : ''}</div>
            <div class="x-side after"><div class="x-side-h">${W().after}</div>${md(e.after.summary)}${e.after.gains && e.after.gains.length ? `<div class="x-md-h">Gains</div>${bullets(e.after.gains, 'gains')}` : ''}</div></div>`;
    return `<div class="x-arch-head">${seg}<span class="toolbar-hint">${hint}</span></div>
      <div class="x-arch-canvas">${diagramHtml('x-arch', model, 'system', null)}</div>
      ${detail}
      ${summary}`;
  }

  function nodeDetail(n) {
    const tag = CHANGE_TAG[n.change] ? `<span class="chip-inline c-${esc(n.change)}">${CHANGE_TAG[n.change]}</span>` : '';
    const both = n.inBefore && n.inAfter && n.descBefore && n.descAfter && n.descBefore !== n.descAfter;
    let body;
    if (both) body = `<div class="x-compare tight"><div class="x-side before"><div class="x-side-h">${W().before}</div><p>${inline(n.descBefore)}</p></div><div class="x-side after"><div class="x-side-h">${W().after}</div><p>${inline(n.descAfter)}</p></div></div>`;
    else {
      const d = V().arch === 'before' ? n.descBefore || n.descAfter : n.descAfter || n.descBefore;
      const note = n.change === 'added' ? W().added : n.change === 'removed' ? W().removed : '';
      body = `<p>${d ? inline(d) : '<span class="muted">No description.</span>'}${note ? ` <span class="muted">${note}</span>` : ''}</p>`;
    }
    return `<div class="x-node-detail"><div class="x-nd-top"><b>${esc(n.label)}</b>${n.sub ? ` <span class="muted mono">${esc(n.sub)}</span>` : ''} ${tag}
      <span class="spacer"></span>${cardLink(n.card)}<button class="btn btn-icon btn-ghost" data-act="x-node-close" aria-label="Close">${ICON.close}</button></div>${body}</div>`;
  }

  function mountArch() {
    if (document.querySelector('[data-svg="x-arch"]')) {
      mountDiagram('x-arch', `xa:${S.mode}:${S.data.version}:${V().arch}`, { maxFit: 1.1 });
      if (V().node) {
        const g = document.querySelector(`[data-svg="x-arch"] .gnode[data-node="${CSS.escape(V().node)}"]`);
        if (g) g.classList.add('pulse');
      }
    }
  }

  function refreshArch() {
    const wrap = document.getElementById('x-arch');
    if (!wrap) return;
    saveVp('x-arch');
    wrap.innerHTML = renderArch();
    mountArch();
  }

  /* ---------------- concepts ---------------- */

  function renderConcept(c) {
    const ex = c.example;
    let exHtml = '';
    if (ex) {
      const panes = [];
      if (ex.before) panes.push(`<div class="x-ex-pane before"><div class="x-ex-h">Before</div>${codeBlock(ex.before, ex.lang)}</div>`);
      if (ex.after) panes.push(`<div class="x-ex-pane after"><div class="x-ex-h">${ex.before ? 'After' : 'Example'}</div>${codeBlock(ex.after, ex.lang)}</div>`);
      // Long lines (log output, SQL) read better stacked than squeezed side by side.
      const widest = Math.max(...[ex.before, ex.after].filter(Boolean).flatMap((t) => t.split('\n').map((l) => l.length)));
      const cols = widest > 56 ? 1 : panes.length;
      exHtml = `<div class="x-example">${ex.caption ? `<div class="x-ex-cap">${inline(ex.caption)}</div>` : ''}<div class="x-ex-panes n${cols}">${panes.join('')}</div></div>`;
    }
    return `<article class="x-concept" id="x-c-${esc(c.id)}">
      <h3>${esc(c.name)}</h3>
      ${md(c.what)}
      ${c.analogy ? `<div class="x-analogy"><span aria-hidden="true">≈</span><div><b>Think of it as</b> ${inline(c.analogy)}</div></div>` : ''}
      ${exHtml}
      <div class="x-foot">${refChips(c.refs)}${cardLink(c.card)}</div>
    </article>`;
  }

  /* ---------------- scenarios (sequence diagrams) ---------------- */

  const textW = (s, size = 12.5) => String(s).length * size * 0.56;
  // Step labels are monospaced, and the current one is bold: about 0.62em a character.
  const labelW = (s) => String(s).length * 12.5 * 0.62;

  function sequenceSvg(sc, steps) {
    const ps = sc.participants;
    const index = new Map(ps.map((p, i) => [p.id, i]));
    // Each gap between neighbouring participants is as wide as the labels that
    // cross it need, so one long label does not spread every column apart.
    const headW = Math.min(220, Math.max(...ps.map((p) => textW(p.label, 13) + 28)));
    const gaps = ps.slice(1).map(() => Math.max(150, headW + 16));
    let selfRoom = 0;
    const spans = [];
    for (const st of steps) {
      const a = index.get(st.from), b = index.get(st.to);
      const w = labelW(st.label) + (st.new ? 40 : 0) + 26;
      if (a === b) {
        if (a === ps.length - 1) selfRoom = Math.max(selfRoom, w + 50);
        else gaps[a] = Math.max(gaps[a], w + 50);
      } else spans.push([Math.min(a, b), Math.max(a, b), w]);
    }
    spans.sort((p, q) => (p[1] - p[0]) - (q[1] - q[0]));
    for (const [lo, hi, w] of spans) {
      let have = 0;
      for (let i = lo; i < hi; i++) have += gaps[i];
      if (have < w) for (let i = lo; i < hi; i++) gaps[i] += (w - have) / (hi - lo);
    }
    const xs = [54 + headW / 2];
    for (const g of gaps) xs.push(xs[xs.length - 1] + g);
    const X0 = (i) => xs[i];
    const width = X0(ps.length - 1) + Math.max(headW / 2 + 20, selfRoom);
    // Participants go in their own strip that stays visible while the steps scroll.
    const top = 10, headH = 38, headTotal = top + headH + 10, rowH = 50, y0 = 34;
    const height = y0 + steps.length * rowH;

    const heads = ps.map((p, i) => `<g class="sq-head ty-${esc(p.type || 'component')}"><rect x="${X0(i) - headW / 2}" y="${top}" width="${headW}" height="${headH}" rx="${p.type === 'actor' ? headH / 2 : 9}"/>
      <text x="${X0(i)}" y="${top + headH / 2 + 4.5}">${esc(p.label)}</text></g>
      <line class="sq-life" x1="${X0(i)}" y1="${top + headH}" x2="${X0(i)}" y2="${headTotal}"/>`).join('');
    const lifelines = ps.map((p, i) => `<line class="sq-life" x1="${X0(i)}" y1="0" x2="${X0(i)}" y2="${height}"/>`).join('');

    const rows = steps.map((st, k) => {
      const y = y0 + k * rowH;
      const a = X0(index.get(st.from)), b = X0(index.get(st.to));
      const kind = st.from === st.to ? 'self' : st.kind || 'call';
      const state = k < V().step ? 'past' : k === V().step ? 'cur' : 'future';
      const cls = `sq-step k-${kind} ${state}${st.new ? ' is-new' : ''}`;
      const num = `<g class="sq-num"><circle cx="20" cy="${y - 4}" r="10"/><text x="20" y="${y}">${k + 1}</text></g>`;
      const newTag = (x0, y1) => (st.new ? `<g class="sq-new" transform="translate(${x0},${y1})"><rect width="34" height="15" rx="7.5"/><text x="17" y="11">NEW</text></g>` : '');
      if (kind === 'self') {
        const d = `M${a},${y - 12} h34 v18 h-30`;
        const lw = labelW(st.label);
        return `<g class="${cls}" data-act="x-step" data-i="${k}">${num}<rect class="sq-hit" x="${a - 6}" y="${y - 24}" width="${lw + 90}" height="${rowH - 6}"/>
          <path class="sq-line" d="${d}" marker-end="url(#sq-ar-${kind})"/>
          <text class="sq-label self" x="${a + 44}" y="${y + 2}">${esc(st.label)}</text>${newTag(a + 50 + lw, y - 9)}</g>`;
      }
      const dir = b > a ? 1 : -1;
      const lw = labelW(st.label);
      const mid = (a + b) / 2;
      return `<g class="${cls}" data-act="x-step" data-i="${k}">${num}<rect class="sq-hit" x="${Math.min(a, b)}" y="${y - 26}" width="${Math.abs(b - a)}" height="${rowH - 6}"/>
        <line class="sq-line" x1="${a + dir * 5}" y1="${y}" x2="${b - dir * 7}" y2="${y}" marker-end="url(#sq-ar-${kind})"/>
        <text class="sq-label" x="${mid - (st.new ? 20 : 0)}" y="${y - 8}">${esc(st.label)}</text>${newTag(mid - (st.new ? 20 : 0) + lw / 2 + 6, y - 20)}</g>`;
    }).join('');

    const markers = ['call', 'return', 'error', 'self'].map((k) => `<marker id="sq-ar-${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path class="sq-ar k-${k}" d="M0,1 L9,5 L0,9 z"/></marker>`).join('');
    return {
      head: `<svg class="sq sq-heads" width="${width}" height="${headTotal}" viewBox="0 0 ${width} ${headTotal}" aria-hidden="true">${heads}</svg>`,
      body: `<svg class="sq" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Sequence diagram, ${steps.length} steps"><defs>${markers}</defs>${lifelines}${rows}</svg>`,
    };
  }

  function scenarioSteps(sc) {
    return (V().side === 'before' ? sc.before : sc.after) || [];
  }

  function renderScenario() {
    const list = x().scenarios;
    if (V().sc >= list.length) V().sc = 0;
    const sc = list[V().sc];
    if (V().side === 'before' && !sc.before) V().side = 'after';
    const steps = scenarioSteps(sc);
    V().step = Math.max(0, Math.min(steps.length - 1, V().step));
    const st = steps[V().step];
    const newCount = (sc.after || []).filter((s) => s.new).length;
    const sideSeg = `<div class="seg" role="tablist">
      ${sc.before ? `<button class="${V().side === 'before' ? 'on' : ''}" data-act="x-side" data-v="before">${W().before} <span class="n">${sc.before.length} steps</span></button>` : `<button disabled title="This could not happen ${design() ? 'today' : 'before the change'}">${W().before} <span class="n">not possible</span></button>`}
      <button class="${V().side === 'after' ? 'on' : ''}" data-act="x-side" data-v="after">${W().after} <span class="n">${sc.after.length} steps${newCount ? `, ${newCount} new` : ''}</span></button></div>`;
    const player = `<div class="x-player">
      <button class="btn btn-icon btn-ghost" data-act="x-play" data-v="first" aria-label="First step" ${V().step === 0 ? 'disabled' : ''}>⏮</button>
      <button class="btn btn-icon btn-ghost" data-act="x-play" data-v="prev" aria-label="Previous step" ${V().step === 0 ? 'disabled' : ''}>${ICON.left}</button>
      <button class="btn btn-sm ${V().timer ? '' : 'btn-primary'}" data-act="x-play" data-v="toggle">${V().timer ? '❚❚ Pause' : V().step >= steps.length - 1 ? '↻ Replay' : '▶ Play'}</button>
      <button class="btn btn-icon btn-ghost" data-act="x-play" data-v="next" aria-label="Next step" ${V().step >= steps.length - 1 ? 'disabled' : ''}>${ICON.right}</button>
      <button class="btn btn-icon btn-ghost" data-act="x-play" data-v="last" aria-label="Last step" ${V().step >= steps.length - 1 ? 'disabled' : ''}>⏭</button>
      <span class="x-step-count">Step <b>${V().step + 1}</b> of ${steps.length}</span>
    </div>`;
    const kindWord = { call: '', return: 'Response', error: 'Failure', self: 'Internal' }[st.from === st.to ? 'self' : st.kind || 'call'];
    const caption = `<div class="x-caption k-${esc(st.from === st.to ? 'self' : st.kind || 'call')}">
      <div class="x-cap-top"><span class="x-cap-num">${V().step + 1}</span>${kindWord ? `<span class="x-cap-kind">${kindWord}</span>` : ''}<span class="mono x-cap-label">${esc(st.label)}</span>${st.new ? '<span class="chip-inline c-added">NEW</span>' : ''}</div>
      ${st.note ? `<p>${inline(st.note)}</p>` : ''}
      ${st.ref ? refChips([st.ref]) : ''}
    </div>`;
    const outcome = sc.outcome && (sc.outcome.before || sc.outcome.after) ? `<div class="x-compare x-outcome">
      ${sc.outcome.before ? `<div class="x-side before${V().side === 'before' ? ' on' : ''}"><div class="x-side-h">Outcome: ${W().before.toLowerCase()}</div><p>${inline(sc.outcome.before)}</p></div>` : ''}
      ${sc.outcome.after ? `<div class="x-side after${V().side === 'after' ? ' on' : ''}"><div class="x-side-h">Outcome: ${W().after.toLowerCase()}</div><p>${inline(sc.outcome.after)}</p></div>` : ''}</div>` : '';
    return `
      <div class="x-sc-tabs" role="tablist">${list.map((s, i) => `<button class="${i === V().sc ? 'on' : ''}" data-act="x-sc" data-i="${i}" role="tab" aria-selected="${i === V().sc}"><span class="x-sc-n">${i + 1}</span>${esc(s.title)}</button>`).join('')}</div>
      <div class="x-setup"><b>Setup.</b> ${inline(sc.setup)}</div>
      <div class="x-sc-bar">${sideSeg}${player}</div>
      <div class="x-sq">${(() => { const sq = sequenceSvg(sc, steps); return `<div class="x-sq-head" id="x-sq-head">${sq.head}</div><div class="x-sq-wrap" id="x-sq-wrap">${sq.body}</div>`; })()}</div>
      ${caption}
      ${outcome}`;
  }

  function refreshScenario(scroll = true) {
    const wrap = document.getElementById('x-scn');
    if (!wrap) return;
    const old = document.getElementById('x-sq-wrap');
    const keepX = old ? old.scrollLeft : 0;
    wrap.innerHTML = renderScenario();
    const box = document.getElementById('x-sq-wrap');
    if (!box) return;
    syncHeads();
    box.scrollLeft = keepX;
    if (scroll) {
      const cur = box.querySelector('.sq-step.cur');
      if (cur) {
        const r = cur.getBBox();
        const y = r.y - box.clientHeight / 2 + r.height / 2;
        box.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      }
    }
  }

  // The participants strip follows the steps when they scroll sideways.
  function syncHeads() {
    const box = document.getElementById('x-sq-wrap');
    const head = document.getElementById('x-sq-head');
    if (!box || !head) return;
    box.addEventListener('scroll', () => { head.scrollLeft = box.scrollLeft; });
  }

  function stopPlay() {
    if (V().timer) { clearInterval(V().timer); V().timer = null; }
  }

  function play() {
    const v = V();
    const mode = S.mode;
    const sc = x().scenarios[v.sc];
    const n = scenarioSteps(sc).length;
    if (v.step >= n - 1) v.step = 0;
    v.timer = setInterval(() => {
      if (S.mode !== mode || !document.getElementById('x-scn')) { clearInterval(v.timer); v.timer = null; return; }
      v.step++;
      if (v.step >= n - 1) { v.step = n - 1; clearInterval(v.timer); v.timer = null; }
      refreshScenario();
    }, 1700);
    refreshScenario();
  }

  function goStep(i) {
    stopPlay();
    V().step = i;
    refreshScenario();
  }

  /* ---------------- sections ---------------- */

  function sectionModel(sec) {
    return {
      dir: 'TB',
      nodes: sec.flow.nodes.map((n) => ({ ...n, change: n.change || 'unchanged' })),
      edges: sec.flow.edges.map((e) => ({ ...e, change: e.change || 'unchanged' })),
    };
  }

  function renderSection(sec, i) {
    const compare = sec.before || sec.after ? `<div class="x-compare tight">
      ${sec.before ? `<div class="x-side before"><div class="x-side-h">Before</div>${md(sec.before)}</div>` : ''}
      ${sec.after ? `<div class="x-side after"><div class="x-side-h">After</div>${md(sec.after)}</div>` : ''}</div>` : '';
    let flow = '';
    if (sec.flow) {
      const html = diagramHtml(`x-sec-${sec.id}`, sectionModel(sec), 'logic', null);
      // Tall flowcharts get the height they need (up to a point) instead of shrinking to fit.
      const lay = S[`lay_x-sec-${sec.id}`];
      const h = Math.round(Math.min(Math.max(lay.height + 24, 380), 860));
      flow = `<div class="x-sec-flow" style="--flow-h:${h}px">${html}</div>`;
    }
    return `<article class="x-section${sec.flow ? ' has-flow' : ''}" id="x-s-${esc(sec.id)}">
      <div class="x-sec-text">
        <div class="x-sec-num">${pad2(i + 1)}</div>
        <h3>${esc(sec.title)}</h3>
        ${md(sec.body)}
        ${compare}
        <div class="x-foot">${refChips(sec.refs)}${cardLink(sec.card)}</div>
      </div>
      ${flow}
    </article>`;
  }

  /* ---------------- trade-offs, impact, faq ---------------- */

  function renderTradeoffs(list) {
    const cols = [['benefit', 'Benefits', '+'], ['cost', 'Costs', '−'], ['risk', 'Risks', '!']];
    return `<div class="x-trade">${cols.map(([k, label, sym]) => {
      const items = list.filter((t) => t.kind === k);
      if (!items.length) return '';
      return `<div class="x-trade-col k-${k}"><div class="x-trade-h"><span>${sym}</span>${label}</div>${items.map((t) => `<div class="x-trade-item"><b>${inline(t.title)}</b><p>${inline(t.detail)}</p></div>`).join('')}</div>`;
    }).join('')}</div>`;
  }

  const IMPACT_LABEL = { compatibility: 'Compatibility', performance: 'Performance', operations: 'Operations', migration: 'Migration', testing: 'Testing' };

  function renderImpact(imp) {
    return `<dl class="x-impact">${Object.keys(IMPACT_LABEL).filter((k) => imp[k]).map((k) => `<div><dt>${IMPACT_LABEL[k]}</dt><dd>${md(imp[k])}</dd></div>`).join('')}</dl>`;
  }

  function renderFaq(list) {
    return `<div class="x-faq">${list.map((f) => `<details><summary>${inline(f.q)}</summary>${md(f.a)}</details>`).join('')}</div>`;
  }

  /* ---------------- page ---------------- */

  function renderEmpty() {
    const errs = S.data.explainErrors || [];
    if (errs.length) {
      return `<div class="callout error">${ICON.alert}<div class="callout-body"><b>The explanation in <code>.diffdeck/explain.json</code> has problems.</b> Ask the agent to run <code>diffdeck validate</code> and fix:
        <ul>${errs.slice(0, 10).map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>`;
    }
    return `<section class="x-empty">
      <div class="eyebrow">Explain</div>
      <h1>The design behind this change, before and after</h1>
      <p>The review deck explains the change card by card. <b>Explain</b> steps back to the level of the design: how the system worked before, what it does now, the ideas involved, and realistic scenarios played step by step in both versions.</p>
      <ul class="x-empty-list">
        <li><b>Architecture</b>: before, after and what changed, in one diagram</li>
        <li><b>Concepts</b>: the abstractions, with analogies and before/after examples</li>
        <li><b>Scenarios</b>: sequence diagrams you can play, with real requests and values</li>
        <li><b>How it works</b>: each mechanism with a flowchart linked to the code</li>
        <li><b>Trade-offs, impact and FAQ</b></li>
      </ul>
      <p>Ask your coding agent:</p>
      <div class="x-empty-cmds">
        <code>/diffdeck-explain</code><button class="btn btn-sm" data-act="copy" data-text="/diffdeck-explain">${ICON.copy} Copy</button>
        <span class="muted">or, for agents without slash commands,</span>
        <code>Follow .diffdeck/EXPLAIN_TASK.md</code><button class="btn btn-sm" data-act="copy" data-text="Follow .diffdeck/EXPLAIN_TASK.md">${ICON.copy} Copy</button>
      </div>
      <p class="muted">This page updates by itself when the explanation is written.</p>
    </section>`;
  }

  function nav(e) {
    const items = [['x-arch-sec', 'Architecture']];
    if (e.concepts && e.concepts.length) items.push(['x-concepts', 'Concepts']);
    items.push(['x-scenarios', 'Scenarios']);
    if (e.sections && e.sections.length) items.push(['x-how', 'How it works']);
    if (e.tradeoffs && e.tradeoffs.length) items.push(['x-trade', 'Trade-offs']);
    if (e.impact && Object.keys(e.impact).length) items.push(['x-impact', 'Impact']);
    if (e.faq && e.faq.length) items.push(['x-faq', 'FAQ']);
    return `<nav class="x-nav">${items.map(([id, l]) => `<button data-act="x-jump" data-v="${id}">${l}</button>`).join('')}</nav>`;
  }

  function renderExplain() {
    const e = x();
    if (!e) return renderEmpty();
    const n = (a) => (Array.isArray(a) ? a.length : 0);
    const head = (id, num, title, sub) => `<div class="x-h" id="${id}"><span class="x-h-num">${num}</span><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
    let i = 0;
    const num = () => pad2(++i);
    return `
      <section class="x-hero">
        <div class="eyebrow">Design explanation · ${esc(S.data.meta.label)}</div>
        <h1>${esc(e.title)}</h1>
        <div class="x-tldr"><span class="x-tldr-tag">TL;DR</span>${md(e.tldr)}</div>
        <div class="hero-meta"><span><b>${n(e.concepts)}</b> concepts</span><span><b>${n(e.scenarios)}</b> scenarios</span><span><b>${n(e.sections)}</b> mechanisms</span>${S.data.breakdown ? '<span>Linked to the review cards</span>' : ''}</div>
      </section>
      ${e.stale ? `<div class="callout warn">${ICON.alert}<div class="callout-body"><b>This explanation may be out of date.</b> ${inline(e.stale)} Ask the agent to run <code>/diffdeck-explain</code> again.</div></div>` : ''}
      ${nav(e)}
      <section class="x-block">${head('x-arch-sec', num(), 'Architecture', 'The parts of the system involved and how they talk to each other.')}<div id="x-arch">${renderArch()}</div></section>
      ${n(e.concepts) ? `<section class="x-block">${head('x-concepts', num(), 'Concepts', 'The ideas you need to follow the rest.')}<div class="x-concepts">${e.concepts.map(renderConcept).join('')}</div></section>` : ''}
      <section class="x-block">${head('x-scenarios', num(), 'Scenarios', 'Real situations, played step by step. Switch between before and after to compare.')}<div id="x-scn" class="x-scn">${renderScenario()}</div></section>
      ${n(e.sections) ? `<section class="x-block">${head('x-how', num(), 'How it works', 'Each mechanism in turn. Click a step in a flowchart to see its code.')}${e.sections.map(renderSection).join('')}</section>` : ''}
      ${n(e.tradeoffs) ? `<section class="x-block">${head('x-trade', num(), 'Trade-offs')}${renderTradeoffs(e.tradeoffs)}</section>` : ''}
      ${e.impact && Object.keys(e.impact).length ? `<section class="x-block">${head('x-impact', num(), 'Impact')}${renderImpact(e.impact)}</section>` : ''}
      ${n(e.faq) ? `<section class="x-block">${head('x-faq', num(), 'Questions a reviewer might ask')}${renderFaq(e.faq)}</section>` : ''}
      ${renderPeek()}`;
  }

  function mountExplain() {
    const e = x();
    if (!e) return;
    mountArch();
    syncHeads();
    for (const sec of e.sections || []) if (sec.flow) mountDiagram(`x-sec-${sec.id}`, `xs:${S.data.version}:${sec.id}`, { maxFit: 1 });
  }

  /* ---------------- design ---------------- */

  const EFFORT = { small: 'small effort', medium: 'medium effort', large: 'large effort' };
  const choice = (id) => (S.fb.design || {})[id] || {};
  function designFb(id) {
    S.fb.design = S.fb.design || {};
    return (S.fb.design[id] = S.fb.design[id] || { preferred: '', comment: '' });
  }
  // The option that will be built: the reviewer's choice, else the recommendation.
  const decided = (d) => d.options.find((o) => o.id === choice(d.id).preferred) || d.options.find((o) => o.id === d.recommended) || d.options[0];
  // The option whose details and diagram are on screen.
  const viewed = (d) => d.options.find((o) => o.id === D.viewing[d.id]) || decided(d);

  function optionModel(o) {
    return {
      dir: 'TB',
      nodes: o.flow.nodes.map((n) => ({ ...n, change: n.change || 'unchanged' })),
      edges: o.flow.edges.map((e) => ({ ...e, change: e.change || 'unchanged' })),
    };
  }

  function renderDecision(d, i) {
    const c = choice(d.id);
    const pick = decided(d);
    const view = viewed(d);
    const rec = d.options.find((o) => o.id === d.recommended);
    const status = c.preferred && c.preferred !== d.recommended
      ? `<span class="d-status changed">Your choice: ${esc(pick.label)}</span>`
      : c.preferred ? `<span class="d-status ok">${ICON.check} Confirmed: ${esc(pick.label)}</span>`
        : `<span class="d-status">Recommended: ${esc(rec ? rec.label : pick.label)}</span>`;
    const tabs = d.options.map((o) => `<button class="d-opt${o.id === view.id ? ' on' : ''}${o.id === pick.id ? ' picked' : ''}" data-act="d-view" data-id="${esc(d.id)}" data-o="${esc(o.id)}" role="tab" aria-selected="${o.id === view.id}">
        <span class="d-opt-label">${o.id === pick.id ? `<span class="d-pick" title="Will be built">${ICON.check}</span>` : ''}${esc(o.label)}</span>
        <span class="d-opt-meta">${o.id === d.recommended ? '<span class="d-rec">★ recommended</span>' : ''}${o.effort ? `<span class="d-eff">${EFFORT[o.effort]}</span>` : ''}</span></button>`).join('');
    let flow;
    if (view.flow) {
      const html = diagramHtml(`d-dec-${d.id}`, optionModel(view), 'logic', null);
      const lay = S[`lay_d-dec-${d.id}`];
      flow = `<div class="d-flow" style="--flow-h:${Math.round(Math.min(Math.max(lay.height + 24, 340), 720))}px">${html}</div>`;
    } else flow = '<div class="d-flow none">No diagram for this option.</div>';
    const chosen = c.preferred === view.id;
    const button = chosen
      ? `<button class="btn btn-sm is-approve active" data-act="d-choose" data-id="${esc(d.id)}" data-o="${esc(view.id)}" title="Click again to go back to the recommendation">${ICON.check} Chosen</button>`
      : `<button class="btn btn-sm btn-primary" data-act="d-choose" data-id="${esc(d.id)}" data-o="${esc(view.id)}">Choose “${esc(view.label)}”</button>`;
    const list = (items, cls) => (items.length ? `<ul class="x-md-list d-${cls}">${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>` : '<p class="muted small">None given.</p>');
    return `<article class="d-card" id="d-card-${esc(d.id)}" data-id="${esc(d.id)}">
      <div class="d-head"><span class="d-num">${pad2(i + 1)}</span><h3>${esc(d.question)}</h3><span class="spacer"></span>${status}</div>
      <div class="d-why">${md(d.why)}</div>
      <div class="d-case"><span class="d-case-tag">Affects</span><div><b>${inline(d.case.title)}</b>${d.case.setup ? `<div class="d-case-setup">${inline(d.case.setup)}</div>` : ''}</div></div>
      <div class="d-opts" role="tablist" aria-label="Options">${tabs}</div>
      <div class="d-body">
        <div class="d-detail">
          <div class="d-opt-title">${esc(view.label)}${view.id === d.recommended ? ' <span class="d-rec">★ recommended</span>' : ''}${view.effort ? ` <span class="d-eff">${EFFORT[view.effort]}</span>` : ''}</div>
          ${md(view.description)}
          <div class="d-pc"><div><div class="x-md-h">Pros</div>${list(view.pros, 'pros')}</div><div><div class="x-md-h">Cons</div>${list(view.cons, 'cons')}</div></div>
          ${refChips(view.refs)}
          <div class="d-actions">${button}</div>
          <textarea class="d-note" data-input="design" data-key="${esc(d.id)}" rows="2" placeholder="Comment for the implementing agent, sent with Hand off (optional)">${esc(c.comment || '')}</textarea>
          <div class="d-ask"><div class="x-md-h">Ask the agent</div>${Agent.section({ type: 'design', decision: d.id }, 'Ask about this decision…')}</div>
        </div>
        <div class="d-case-flow"><div class="d-flow-cap">The case with <b>${esc(view.label)}</b></div>${flow}</div>
      </div>
      ${d.refs && d.refs.length ? `<div class="x-foot">${refChips(d.refs)}</div>` : ''}
    </article>`;
  }

  function mountDecision(d) {
    const v = viewed(d);
    if (v.flow) mountDiagram(`d-dec-${d.id}`, `dd:${S.data.version}:${d.id}:${v.id}`, { maxFit: 1 });
  }

  function refreshDecision(id) {
    const e = x();
    const i = e.decisions.findIndex((k) => k.id === id);
    const el = document.getElementById(`d-card-${id}`);
    if (i < 0 || !el) return;
    el.outerHTML = renderDecision(e.decisions[i], i);
    mountDecision(e.decisions[i]);
    const tally = document.getElementById('d-tally');
    if (tally) tally.innerHTML = designTally(e);
  }

  function designTally(e) {
    const changed = e.decisions.filter((d) => choice(d.id).preferred && choice(d.id).preferred !== d.recommended).length;
    const confirmed = e.decisions.filter((d) => choice(d.id).preferred === d.recommended).length;
    return `<b>${e.decisions.length}</b> decisions${changed ? ` · <b>${changed}</b> changed by you` : ''}${confirmed ? ` · <b>${confirmed}</b> confirmed` : ''}`;
  }

  function renderDesignEmpty() {
    const errs = S.data.designErrors || [];
    if (errs.length) {
      return `<div class="callout error">${ICON.alert}<div class="callout-body"><b>The design in <code>.diffdeck/design.json</code> has problems.</b> Ask the agent to run <code>diffdeck validate</code> and fix:
        <ul>${errs.slice(0, 10).map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>`;
    }
    return `<section class="x-empty">
      <div class="eyebrow">Design</div>
      <h1>Design a feature before it is built</h1>
      <p>Tell your agent what you are planning. It asks whether you have a workflow in mind (and proposes one if not), reads the code, and lays the design out here:</p>
      <ul class="x-empty-list">
        <li><b>The workflow</b>, step by step, and the system <b>today and with the design</b></li>
        <li><b>A card per decision</b>: the options with pros, cons and effort, and a diagram of the case it affects for each option</li>
        <li><b>Your choices</b>: pick options and add notes, then <b>Hand off to agent</b> to build it as chosen</li>
      </ul>
      <p>Ask your coding agent:</p>
      <div class="x-empty-cmds">
        <code>/diffdeck-design</code><button class="btn btn-sm" data-act="copy" data-text="/diffdeck-design">${ICON.copy} Copy</button>
        <span class="muted">or, for agents without slash commands,</span>
        <code>Follow .diffdeck/DESIGN_TASK.md</code><button class="btn btn-sm" data-act="copy" data-text="Follow .diffdeck/DESIGN_TASK.md">${ICON.copy} Copy</button>
      </div>
      <p class="muted">This page updates by itself when the design is written.</p>
    </section>`;
  }

  function renderDesign() {
    const e = x();
    if (!e) return renderDesignEmpty();
    const head = (id, num, title, sub) => `<div class="x-h" id="${id}"><span class="x-h-num">${num}</span><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
    let i = 0;
    const num = () => pad2(++i);
    const items = [['d-workflow-sec', 'Workflow'], ['x-arch-sec', 'Today and with the design']];
    if (e.scenarios && e.scenarios.length) items.push(['x-scenarios', 'Scenarios']);
    items.push(['d-decisions', 'Decisions']);
    if (e.plan) items.push(['d-plan', 'Plan']);
    if (e.openQuestions && e.openQuestions.length) items.push(['d-questions', 'Open questions']);
    const user = e.workflow.source === 'user';
    return `
      <section class="x-hero">
        <div class="eyebrow">Design · ${esc(S.data.meta.repo || '')}</div>
        <h1>${esc(e.title)}</h1>
        <div class="d-feature"><span class="d-feature-tag">Feature</span>${md(e.feature)}</div>
        <div class="x-tldr"><span class="x-tldr-tag">TL;DR</span>${md(e.tldr)}</div>
        <div class="hero-meta"><span id="d-tally">${designTally(e)}</span><span>workflow ${user ? 'from you' : 'proposed by the agent'}</span></div>
      </section>
      ${e.stale ? `<div class="callout warn">${ICON.alert}<div class="callout-body"><b>This design may be out of date.</b> ${inline(e.stale)}</div></div>` : ''}
      <nav class="x-nav">${items.map(([id, l]) => `<button data-act="x-jump" data-v="${id}">${l}</button>`).join('')}</nav>
      <section class="x-block">${head('d-workflow-sec', num(), 'The workflow', user ? 'As you described it.' : 'You had no workflow in mind, so the agent proposes this one.')}
        <div class="d-workflow" id="d-workflow"><span class="d-source ${user ? 'user' : 'proposed'}">${user ? 'You described this workflow' : 'Proposed by the agent'}</span><h3>${esc(e.workflow.name)}</h3>${md(e.workflow.steps)}</div></section>
      <section class="x-block">${head('x-arch-sec', num(), 'Today and with the design', 'The parts of the system involved, as they are now and as the design changes them.')}<div id="x-arch">${renderArch()}</div></section>
      ${e.scenarios && e.scenarios.length ? `<section class="x-block">${head('x-scenarios', num(), 'Scenarios', 'The workflow played step by step, today and with the design.')}<div id="x-scn" class="x-scn">${renderScenario()}</div></section>` : ''}
      <section class="x-block">${head('d-decisions', num(), 'Decisions', 'One card per choice. Switch options to see how the case flows with each; choose one, or leave the recommendation.')}
        ${e.decisions.map(renderDecision).join('')}
        <div class="callout">${ICON.fork}<div class="callout-body"><b>Ready to build?</b> Click <b>Hand off to agent</b> at the top and run <code>/diffdeck-apply</code>: the agent implements the design with the options chosen here, and the recommendation wherever you did not choose.</div></div>
      </section>
      ${e.plan ? `<section class="x-block">${head('d-plan', num(), 'Implementation plan', 'Assuming the recommended options.')}<div class="d-plan">${md(e.plan)}</div></section>` : ''}
      ${e.openQuestions && e.openQuestions.length ? `<section class="x-block">${head('d-questions', num(), 'Open questions', 'What only you can answer.')}<ul class="x-md-list d-questions">${e.openQuestions.map((q) => `<li>${inline(q)}</li>`).join('')}</ul></section>` : ''}
      ${renderPeek()}`;
  }

  function mountDesign() {
    const e = x();
    if (!e) return;
    mountArch();
    syncHeads();
    e.decisions.forEach(mountDecision);
  }

  const render = () => (design() ? renderDesign() : renderExplain());
  const mount = () => (design() ? mountDesign() : mountExplain());

  function onInput(t) {
    if (t.dataset.input !== 'design') return;
    designFb(t.dataset.key).comment = t.value;
    scheduleSave();
  }

  /* ---------------- code peek ---------------- */

  function renderPeek() {
    const p = P.peek;
    if (!p) return '<div id="x-peek"></div>';
    const where = `${esc(p.file)}:${p.a}${p.b !== p.a ? `–${p.b}` : ''}`;
    let body;
    if (p.error) body = `<div class="binary">${esc(p.error)}</div>`;
    else if (p.text == null) body = `<div class="binary">Loading ${esc(p.file)}…</div>`;
    else {
      const re = tokenRe(p.file);
      const lines = p.text.replace(/\n$/, '').split('\n');
      const from = p.whole ? 1 : Math.max(1, p.a - 8);
      const to = p.whole ? lines.length : Math.min(lines.length, p.b + 8);
      const rows = [];
      for (let k = from; k <= to; k++) rows.push(`<tr class="line ctx${k >= p.a && k <= p.b ? ' focus' : ''}"><td class="ln">${k}</td><td class="sg"></td><td class="code">${renderCode(lines[k - 1], re)}</td></tr>`);
      body = `<table class="diff file-view"><colgroup><col class="ln"><col class="sg"><col></colgroup><tbody>${rows.join('')}</tbody></table>
        ${p.whole || (from === 1 && to === lines.length) ? '' : `<button class="btn btn-sm x-peek-more" data-act="x-peek-whole">Show the whole file (${lines.length} lines)</button>`}`;
    }
    return `<div id="x-peek"><div class="x-peek-backdrop" data-act="x-peek-close"></div>
      <div class="x-peek" role="dialog" aria-modal="true" aria-label="Code">
        <div class="x-peek-head"><span class="fstatus">${p.side === 'old' ? 'before the change' : 'after the change'}</span><span class="mono">${where}</span>${p.label ? `<span class="muted">${esc(p.label)}</span>` : ''}
          <span class="spacer"></span><button class="btn btn-icon btn-ghost" data-act="x-peek-close" aria-label="Close">${ICON.close}</button></div>
        <div class="x-peek-body">${body}</div>
      </div></div>`;
  }

  function refreshPeek() {
    const el = document.getElementById('x-peek');
    if (!el) return;
    el.outerHTML = renderPeek();
    const f = document.querySelector('.x-peek .focus');
    if (f && !P.peek.whole) f.scrollIntoView({ block: 'center' });
    else if (f) f.scrollIntoView({ block: 'center' });
  }

  async function openPeek(ref) {
    const side = ref.side === 'old' ? 'old' : 'new';
    P.peek = { file: ref.file, side, a: ref.lines[0], b: ref.lines[1], label: ref.label || '', text: null, error: null, whole: false };
    const key = `${side}:${ref.file}`;
    if (P.files.has(key)) Object.assign(P.peek, P.files.get(key));
    refreshPeek();
    if (P.files.has(key)) return;
    let got;
    try {
      const res = await fetch(`api/file?path=${encodeURIComponent(ref.file)}&side=${side}`);
      const body = await res.json();
      got = res.ok ? { text: body.text } : { error: body.error || res.statusText };
    } catch (e) { got = { error: e.message }; }
    if (got.text != null) P.files.set(key, got);
    if (P.peek && P.peek.file === ref.file && P.peek.side === side) { Object.assign(P.peek, got); refreshPeek(); }
  }

  function closePeek() {
    P.peek = null;
    refreshPeek();
  }

  /* ---------------- events ---------------- */

  function onAct(act, t) {
    switch (act) {
      case 'x-arch': V().arch = t.dataset.v; refreshArch(); break;
      case 'x-node-close': V().node = null; refreshArch(); break;
      case 'x-sc': stopPlay(); V().sc = Number(t.dataset.i); V().step = 0; V().side = 'after'; refreshScenario(false); break;
      case 'x-side': stopPlay(); V().side = t.dataset.v; V().step = 0; refreshScenario(false); break;
      case 'x-step': goStep(Number(t.dataset.i)); break;
      case 'x-play': {
        const n = scenarioSteps(x().scenarios[V().sc]).length;
        const v = t.dataset.v;
        if (v === 'toggle') { if (V().timer) { stopPlay(); refreshScenario(false); } else play(); }
        else goStep(v === 'first' ? 0 : v === 'last' ? n - 1 : Math.max(0, Math.min(n - 1, V().step + (v === 'next' ? 1 : -1))));
        break;
      }
      case 'x-peek': try { openPeek(JSON.parse(t.dataset.ref)); } catch { /* bad ref */ } break;
      case 'x-peek-close': closePeek(); break;
      case 'x-peek-whole': if (P.peek) { P.peek.whole = true; refreshPeek(); } break;
      case 'x-card': stopPlay(); setMode('review'); openCard(t.dataset.id); break;
      case 'd-view': D.viewing[t.dataset.id] = t.dataset.o; refreshDecision(t.dataset.id); break;
      case 'd-choose': {
        const f = designFb(t.dataset.id);
        f.preferred = f.preferred === t.dataset.o ? '' : t.dataset.o;
        D.viewing[t.dataset.id] = t.dataset.o;
        refreshDecision(t.dataset.id);
        scheduleSave();
        break;
      }
      case 'x-jump': {
        const el = document.getElementById(t.dataset.v);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
    }
  }

  function onNode(name, n) {
    if (name === 'x-arch') { V().node = V().node === n.id ? null : n.id; refreshArch(); return; }
    if (n.ref) openPeek(n.ref);
  }

  function tip(name, n) {
    const tag = CHANGE_TAG[n.change] ? ` <span class="chip-inline c-${esc(n.change)}">${CHANGE_TAG[n.change]}</span>` : '';
    if (name === 'x-arch') {
      const d = V().arch === 'before' ? n.descBefore || n.descAfter : n.descAfter || n.descBefore;
      return `<b>${esc(n.label)}</b>${tag}${n.sub ? `<p class="mono">${esc(n.sub)}</p>` : ''}${d ? `<p>${inline(d.length > 240 ? d.slice(0, 240) + '…' : d)}</p>` : ''}<div class="tip-foot"><span class="go">Click for details →</span></div>`;
    }
    return `<b>${esc(n.label)}</b>${tag}${n.ref ? `<p class="mono">${esc(refLabel(n.ref))}</p><div class="tip-foot"><span class="go">Click to see the code →</span></div>` : '<p class="muted">No code is linked to this step.</p>'}`;
  }

  // Returns true when the key was handled.
  function onKey(e, typing) {
    if (e.key === 'Escape' && P.peek) { closePeek(); return true; }
    if (typing || P.peek || !x()) return false;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const box = document.getElementById('x-scn');
      const r = box && box.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight) return false;
      const n = scenarioSteps(x().scenarios[V().sc]).length;
      goStep(Math.max(0, Math.min(n - 1, V().step + (e.key === 'ArrowRight' ? 1 : -1))));
      e.preventDefault();
      return true;
    }
    return false;
  }

  window.Explain = { render, mount, onAct, onNode, tip, onKey, onInput, md };
})();
