'use strict';

// Agent-facing instructions. Plain Markdown so any agent (Claude Code, Cursor,
// OpenCode, Codex, Aider, ...) can follow them without special integration.

const fs = require('fs');
const path = require('path');

function agentTask(meta, files) {
  const hunkCount = files.reduce((n, f) => n + f.hunks.length, 0);
  const suggested = Math.max(1, Math.min(12, Math.round(hunkCount / 3) || 1));
  return `# diffdeck: write the breakdown

You are explaining a code change so a human can review it as a deck of cards.
Source: ${meta.label}${meta.title ? ` — "${meta.title}"` : ''}
${meta.source === 'commit' ? `This is one commit (${meta.head}) compared with the commit before it (${meta.base}); explain what this commit changed and why.\n` : ''}${meta.source === 'branch' ? `This is branch \`${meta.branch}\` compared with \`${meta.base}\` from where it forked, like a pull request.\n` : ''}${meta.readRef ? `That code is not checked out here. Read files as they are in this change with \`git show ${meta.readRef.slice(0, 12)}:<path>\` instead of opening them from disk.\n` : ''}
Size: ${files.length} files, ${hunkCount} hunks.
${meta.previousRound ? `
**This is review round ${meta.round}.** The breakdown from round ${meta.previousRound} was carried
over: cards whose code did not change are kept as they are. Read
\`.diffdeck/refresh.md\` and only update what it lists (stale cards and
uncovered hunks) instead of writing the breakdown from scratch.
` : ''}
## Inputs (all in \`.diffdeck/\`)
- \`diff.patch\` — the raw unified diff. Read this to understand the change.
- \`hunks.md\` — every file with its hunk indexes and line ranges.
- \`breakdown.schema.json\` — the exact output format.
- You may also read the repository's source files for context.

## Output
Write \`.diffdeck/breakdown.json\` that conforms to the schema. Then run:

    diffdeck validate

Fix every error it reports. Warnings about uncovered hunks mean some hunks
are not in any card; add them to a fitting card.

## How to break it down
1. Group by **intent**, not by file. One card = one idea a reviewer can judge
   on its own (e.g. "Retry failed uploads", "Rename config keys", "Tests for
   retry"). A card may span several files; a file may be split across cards.
   Aim for roughly ${suggested} cards; never more than 15.
2. Every hunk belongs to exactly one card. Use \`{ "file": "...", "hunks": [0, 2] }\`
   with the indexes from \`hunks.md\`. Omit \`hunks\` to take the whole file.
3. Order cards in the order a reviewer should read them: core logic first,
   then call sites, then tests, config and docs. Use \`group\` for sections.
4. \`summary\` says what changed; \`why\` says what problem it solves. Be concrete:
   name functions, types and behaviours. No filler.
5. \`risk\`: high = could break production behaviour, data, security or public
   API; medium = logic change with limited blast radius; low = tests, docs,
   renames, formatting. Explain in \`riskNote\`.

## Design decisions (the most valuable part)
For each card with a real design choice, add 1-3 \`decisions\`:
- \`question\`: the choice that was made, phrased as a question
  ("How should the cache be invalidated?").
- \`chosen\`: what this diff actually does.
- \`alternatives\`: 1-3 realistic options a senior engineer would consider.
- \`pros\` / \`cons\`: specific to this codebase and change (performance,
  correctness, complexity, testability, compatibility). 2-4 each. No generic
  statements like "more flexible" without saying how.
- \`effort\` on alternatives: how much work switching would take.
Skip decisions for trivial cards (renames, formatting, test-only changes).
Do not invent behaviour that is not in the diff.

## Diagrams (the reviewer explores the change visually — always include them)
The review UI opens on a diagram, not on text. Both diagrams are clickable.

**System flow — top-level \`flow\`.** An architecture / data-flow diagram of
the parts of the system this change touches: callers (\`actor\`), modules and
functions in this repo (\`component\`), remote APIs (\`service\`), stores,
caches and config (\`data\`), and unchanged libraries (\`external\`).
- 5-14 nodes. Edges say how things interact: "calls", "reads", "HTTP GET",
  "writes", "emits".
- Mark \`change\` on nodes and edges: \`added\` (new in this diff), \`modified\`,
  \`removed\` (existed before, gone now — keep it in the diagram so the reviewer
  sees what disappeared), or \`unchanged\` (context).
- Set \`card\` on each changed node to the card that explains it; clicking the
  node opens that card.

**Logic flow — \`card.flow\`.** For every card with real control flow
(features, fixes, refactors of logic), a flowchart of what the code does
**after** the change:
- \`start\` / \`end\` pills, \`step\` boxes, \`decision\` diamonds (label as a
  question; label outgoing edges "yes" / "no" or the condition), \`io\` for
  network, disk or cache access. 4-12 nodes; loops are fine.
- \`ref: { "file", "lines": [start, end] }\` on each step points to the
  new-file lines that implement it (use \`"side": "old"\` and old line numbers
  for removed steps). Clicking the step highlights those lines.
- \`decision: <index>\` links a node to one of the card's design decisions;
  clicking it shows the alternatives with pros and cons.
- Mark \`change\` so new branches stand out from untouched logic.
Skip \`flow\` for docs, config-only and test-only cards.

## When done
Then open the review for the user by running:

    diffdeck serve

It returns immediately, opens the browser and prints this repository's own
review address, for example \`http://127.0.0.1:4777/<repository-name>/\`. One
background server hosts every repository the user reviews, each at its own
address, so nothing else needs to be stopped or started. Your final message must
start with that address, copied exactly as printed, for example: "The review is
open at http://127.0.0.1:4777/${meta.repo || 'my-repo'}/ (all reviews:
http://127.0.0.1:4777/)." Then, briefly, the most important findings. In the
page, the reviewer can either hand the feedback back to you (**Hand off to
agent**) or publish it on the PR (**Post on GitHub**).
`;
}

// How every agent-written explanation and design should read.
const WRITING_STYLE = `## Writing style: structured, not walls of text
The reader scans before they read. Text fields are rendered as Markdown:
\`- \` bullets, \`1. \` numbered steps (indent two spaces to nest), \`### \` small
headings, \`code\` and **bold**.
- **Lead with one short sentence**, then bullets or numbered steps. No paragraph
  longer than about three lines; \`diffdeck validate\` warns about long ones.
- **Numbered lists for sequences** (what happens, in order); bullets for sets
  (cases, properties, consequences).
- **Bold the key term** at the start of a bullet: "- **409 + code + reason**: ...".
- **One fact per bullet.** Put identifiers in \`code\`.
- \`before\` / \`after\` contrasts are one or two lines each.
`;

function explainTask(meta, files) {
  const hunkCount = files.reduce((n, f) => n + f.hunks.length, 0);
  return `# diffdeck: explain the design

You are explaining the **design** behind a code change to an engineer who does
not know this part of the codebase. The breakdown (\`AGENT_TASK.md\`) explains
the change card by card; this explanation works one level up, at the level of
abstractions: what the system looked like before, what it looks like now, the
ideas involved, and concrete examples that make the difference obvious.

Source: ${meta.label}${meta.title ? ` — "${meta.title}"` : ''}
Size: ${files.length} files, ${hunkCount} hunks.
${meta.readRef ? `The new code is not checked out here. Read files as they are in this change with \`git show ${meta.readRef.slice(0, 12)}:<path>\`.\n` : ''}${meta.baseSha ? `Read the code as it was before the change with \`git show ${meta.baseSha.slice(0, 12)}:<path>\`.\n` : ''}
## Inputs (all in \`.diffdeck/\`)
- \`diff.patch\` — the change. \`hunks.md\` — files and line ranges.
- \`explain.schema.json\` — the exact output format.
- \`breakdown.json\`, if it exists — link concepts and sections to its cards
  with \`card\`.
- **The rest of the repository.** You cannot explain "before" from the diff
  alone: read the callers, the types, the tests and the code around the change
  until you could draw the old design from memory.

## Output
Write \`.diffdeck/explain.json\` that conforms to the schema, then run:

    diffdeck validate

Fix every error. Take warnings seriously: each one marks a gap a reader would
notice.

## What makes a good explanation
1. **Realistic, not generic.** Use the real names from this codebase: types,
   functions, config keys, endpoints, table names, error messages. Use
   realistic values: an actual-looking request, a user id, a payload with the
   fields this code reads, timings that follow from the config. Never write
   "foo", "bar", "some data" or "the service".
2. **Before, then after.** For every idea, say what happened before and what
   happens now. A reader should be able to predict the old and the new
   behaviour for an input they have not seen.
3. **True to the code.** Every claim must follow from the code you read.
   Where the code does not settle a question (for example a timeout that
   depends on deployment config), say so instead of guessing. Do not describe
   behaviour the change does not have.
4. **Explain why.** For each part of the design, the problem it solves and
   the alternative it was chosen over, if that is visible.

${WRITING_STYLE}
## The parts
- \`title\`, \`tldr\`: the problem, the idea of the solution, and its most
  important consequence, as one sentence plus 2-4 bullets.
- \`before\` / \`after\`: a summary each, the old design's concrete
  \`problems\` and the new design's \`gains\`, and an architecture \`flow\` each:
  5-12 components (\`actor\`, \`component\`, \`service\`, \`data\`, \`external\`)
  and how they interact. **Use the same node id for the same component in
  both**; diffdeck compares the two diagrams to show what was added, removed
  and rewired. Give each node a \`desc\` of what it does in that version. Mark
  \`"change": "modified"\` on an after node that keeps its name but behaves
  differently.
- \`concepts\`: 2-6 abstractions the reader must understand (a new type, a
  state machine, an invariant, a protocol, a pattern). For each: \`what\` it is
  and why it exists, an optional \`analogy\`, and an \`example\` with
  \`before\` and/or \`after\` (a short code excerpt, a data shape or a log
  line; keep each under about 15 lines). Point \`refs\` at the code.
- \`scenarios\`: 2-4 concrete situations, each a sequence diagram played step
  by step. Include the main success path and at least one edge case or
  failure the change is about. \`setup\` gives the realistic inputs.
  \`participants\` are the actors and components involved (left to right in
  call order). \`before\` and \`after\` are the steps: \`label\` is the message
  with real values ("GET /v1/users/42", "503 Service Unavailable", "sleep
  400 ms"), \`kind\` is call, return, error or self, \`note\` explains the step
  and any state it changes, \`new: true\` marks after-steps that did not exist
  before, \`ref\` points at the code. \`outcome\` says how each version ends.
- \`sections\`: one per design aspect, in reading order ("How a retry is
  decided", "Where the cache sits"). \`body\` explains it, structured as above
  (a lead sentence, then steps or bullets); \`before\` / \`after\`
  contrast it; \`flow\` is an optional flowchart of the mechanism (shapes
  start, end, step, decision, io; \`ref\` on steps).
- \`tradeoffs\`: benefits, costs and risks of the design, specific to it.
- \`impact\`: compatibility, performance, operations, migration, testing;
  only those that apply.
- \`faq\`: 3-6 questions a reviewer will ask, answered.

\`ref\` is \`{ "file", "lines": [start, end] }\` with new-file line numbers, or
\`"side": "old"\` with old-file line numbers. Any tracked file works, not only
files in the diff, so you can show unchanged code that matters.

## When done
Run \`diffdeck serve --explain\` and start your final message with the address it prints,
then give the TL;DR in two or three sentences. The explanation is under
**Explain** at the top of the review page.
`;
}

function designTask(meta) {
  return `# diffdeck: design a feature or workflow

The user is planning a feature or workflow that is **not built yet**. Your job
is to design it with them: show the workflow before and after, and turn every
real design decision into a card with options, each option drawn as a
diagram of the case it affects. The user picks options in the page; then you
(or another agent) implement the design as chosen.

Repository: ${meta.repo || 'this repository'}

## 1. Ask first, and wait for each answer
1. If the user did not already say it, ask: "Which feature or workflow are you
   planning?" Do nothing else until they answer.
2. Then ask: "Do you have a particular workflow in mind? Describe it step by
   step, or say no and I will propose one."
   - If they describe one, use it (\`workflow.source: "user"\`), filling gaps
     only where the code forces an answer, and say what you filled in.
   - If not, propose the workflow you would build (\`workflow.source:
     "proposed"\`), from the user's point of view.

## 2. Study the code before designing
- Read the parts of this repository the feature touches: entry points,
  types, storage, the API, tests. "Before" must describe what exists today,
  from the code, not from guesses. If nothing exists yet, say what users do
  instead.
- Reuse what is there. A design that ignores an existing mechanism is wrong.

## 3. Write \`.diffdeck/design.json\`
Follow \`.diffdeck/design.schema.json\`, then run:

    diffdeck validate

Fix every error. Treat warnings as gaps a reader will notice.

${WRITING_STYLE}
**A design is bullet points only.** Every text field (\`feature\`, \`tldr\`,
\`workflow.steps\`, the summaries, each \`why\` and option \`description\`,
\`plan\`) is a list: at most one short lead line, then \`- \` bullets or
numbered steps. No paragraphs. \`diffdeck validate\` warns about any prose.

## The parts
- \`title\`, \`feature\`: the design's name, and the feature restated as 2-3
  bullets so the user can confirm you understood.
- \`workflow\`: its \`name\`, \`source\`, and \`steps\` as a numbered list from
  the user's point of view.
- \`tldr\`: one sentence plus 2-4 bullets.
- \`before\` / \`after\`: today and with the design, each with a summary, the
  \`problems\` today or the \`gains\` after, and an architecture \`flow\`.
  **Use the same node id for the same component in both**: diffdeck compares
  them to show what is added, removed and rewired.
- \`scenarios\` (optional): the workflow played step by step as sequence
  diagrams, today and with the design, with realistic values.
- \`decisions\`: every real choice the design has to make, one card each,
  in the order they should be decided (2-8 is typical). For each:
  - \`question\` and \`why\` it matters, and what depends on it.
  - \`case\`: the concrete case of the workflow the decision changes
    ("The migrate job dies at 60% of the rows"), with a realistic \`setup\`.
  - \`options\`: 2-4 realistic options, each with a concrete \`description\`,
    \`pros\`, \`cons\` and \`effort\`, and a \`flow\`: a flowchart of how the
    case plays out **with that option**. Use the same node ids across options
    for shared steps and mark \`change\` on what differs, so switching options
    in the page shows exactly what changes. \`ref\` on steps points at
    existing code they build on.
  - \`recommended\`: the option you would pick, and say why in its pros.
- \`plan\` (optional): implementation steps, assuming the recommended options.
- \`openQuestions\`: what only the user can answer.

Be realistic: real names from this codebase, real values, real limits. Do
not decide for the user what is theirs to decide; make it a card.

## 4. When done
Run \`diffdeck serve --design\` and start your final message with the address
it prints. Then list the decisions in one line each with your recommendation,
and ask the user to choose in the page and then use **Hand off to agent**.
`;
}

const APPLY_TASK = `# diffdeck: apply review feedback

1. Read \`.diffdeck/feedback.md\`. It lists, per change card, the design
   decisions the reviewer wants switched, line comments with file:line
   references, card-level comments, and questions.
2. Implement every item under "Requested changes". Do not modify cards
   listed under "Approved".
3. For a switched decision, implement the preferred option as described,
   including its consequences in tests and call sites.
4. Answer every item under "Questions" in \`.diffdeck/replies.json\`, keyed by
   the comment id shown next to it: \`{ "c1a2b3": "It is needed because ..." }\`.
   Keep answers that are already in the file. A question is not a request to
   change code; change code only if it also asks for a change. You may also
   reply to a requested change there, for example to explain how you did it.
5. If an item is ambiguous or conflicts with another, stop and ask instead of
   guessing.
6. Run the project's tests/linters.
7. Update the review so the reviewer sees the new code: run \`diffdeck refresh\`.
   It re-collects the same PR, branch or commit, keeps the cards whose code did
   not change (with their approvals) and writes \`.diffdeck/refresh.md\`
   listing the stale cards. Update only those cards and any uncovered hunks in
   \`.diffdeck/breakdown.json\`, run \`diffdeck validate\` until it passes, then
   \`diffdeck serve\`. A pull request only shows changes once they are pushed,
   and a commit never changes: in those cases tell the user instead (for a PR,
   push only if the user asks you to, then refresh).
8. Summarise what you changed per item, and start your final message with the
   review address printed by \`diffdeck serve\`.
`;

// Slash-command style prompts for agents that support custom commands.
const COMMANDS = {
  'diffdeck-breakdown': {
    description: 'Break a pull request, branch or commit into an interactive diffdeck review',
    args: '<PR link | branch | commit>',
    body: `What to review: $ARGUMENTS

1. If nothing was given above, ask the user: "What should I break down? Paste a pull request link, a branch name (compared against main), or a commit id (compared with the commit before it)." Wait for the answer and do nothing else until you have it.
2. Run \`diffdeck prepare <what the user gave>\` in the root of the repository it belongs to. diffdeck detects whether it is a PR, a branch or a commit; it prints which one it used, so check that this matches what the user meant. To be explicit, use \`--pr <link>\`, \`--branch <name>\` (add \`--base <branch>\` to compare against something other than main) or \`--commit <id>\`. If a PR belongs to a different repository than the current folder, use the user's local clone of that repository (look for it, or ask where it is). If \`gh\` is missing or not logged in for a PR, tell the user to run \`diffdeck login\` and stop.
3. Read \`.diffdeck/AGENT_TASK.md\` and follow it exactly.
4. When \`diffdeck validate\` passes, run \`diffdeck serve\` from the same folder. It adds this repository to the shared review server (starting it if needed), opens the browser and prints the repository's address, like \`http://127.0.0.1:4777/<repository-name>/\`. Begin your final message with "The review is open at <that address>", copied exactly, then summarise the key findings.`,
  },
  'diffdeck-explain': {
    description: 'Explain the design behind a pull request, branch or commit, before and after, with examples',
    args: '<PR link | branch | commit>',
    body: `What to explain: $ARGUMENTS

1. If nothing was given above and \`.diffdeck/diff.json\` does not exist, ask the user: "What should I explain? Paste a pull request link, a branch name (compared against main), or a commit id." Wait for the answer and do nothing else until you have it.
2. If something was given, run \`diffdeck prepare <what the user gave>\` in the root of the repository it belongs to (it keeps an existing breakdown when the code is the same). If nothing was given, use the change that is already prepared.
3. Read \`.diffdeck/EXPLAIN_TASK.md\` and follow it exactly. Take the time to read the surrounding code: the explanation must describe the design before and after the change with realistic examples.
4. When \`diffdeck validate\` passes, run \`diffdeck serve --explain\` from the same folder. Begin your final message with "The explanation is open at <the address it prints>", copied exactly, then give the TL;DR.`,
  },
  'diffdeck-design': {
    description: 'Design a planned feature or workflow: before and after, and a card per decision with options and diagrams',
    args: '<feature or workflow>',
    body: `Feature or workflow to design: $ARGUMENTS

1. If nothing was given above, ask the user: "Which feature or workflow are you planning?" Wait for the answer and do nothing else until you have it.
2. Ask the user: "Do you have a particular workflow in mind? Describe it step by step, or say no and I will propose one." Wait for the answer.
3. Run \`diffdeck design\` in the root of the repository the feature belongs to. It prepares \`.diffdeck/\` (no pull request or branch is needed) and writes \`.diffdeck/DESIGN_TASK.md\`.
4. Read \`.diffdeck/DESIGN_TASK.md\` and follow it exactly: study the code, then write \`.diffdeck/design.json\` and run \`diffdeck validate\` until it passes.
5. Run \`diffdeck serve --design\`. Begin your final message with "The design is open at <the address it prints>", copied exactly, then list each decision with your recommendation and ask the user to choose in the page.`,
  },
  'diffdeck-listen': {
    description: 'Listen to the diffdeck page: answer queries and implement hand-offs as they arrive',
    body: `Listen to the reviewer in the diffdeck page through the diffdeck MCP tools.

1. If the diffdeck MCP tools (diffdeck_wait, diffdeck_reply, diffdeck_status) are not available, tell the user to connect them (the command is printed by \`diffdeck init\`) and stop.
2. Call \`diffdeck_wait\`. Repeat after every result, until the user interrupts you.
3. For a **query**: read the code it is about, then answer with \`diffdeck_reply\` in short bullet points. Do not change code for a query unless the reviewer asks.
4. For a **hand-off**: call \`diffdeck_status\` with "working", implement the feedback it contains (following its instructions), then call \`diffdeck_status\` with "done" and a short summary, or "failed" with the reason.
5. When \`diffdeck_wait\` says there was no request, call it again; do not stop on your own.`,
  },
  'diffdeck-apply': {
    description: 'Implement the feedback left in diffdeck',
    body: 'Read `.diffdeck/feedback.md` and implement it, following these rules:\n\n' + APPLY_TASK.split('\n').slice(2).join('\n'),
  },
};

// `dir` is inside a repository (init --repo); `home` is the per-user folder
// each agent also reads, so the default install leaves repositories untouched.
const TARGETS = {
  claude: { dir: '.claude/commands', home: '.claude/commands', fmt: (c) => `---\ndescription: ${c.description}\n${c.args ? `argument-hint: ${c.args}\n` : ''}---\n\n${c.body}\n` },
  cursor: { dir: '.cursor/commands', home: '.cursor/commands', fmt: (c) => `${c.body.replace('$ARGUMENTS', 'the link or number the user typed after this command (it may be empty)')}\n` },
  opencode: { dir: '.opencode/command', home: '.config/opencode/command', fmt: (c) => `---\ndescription: ${c.description}\n---\n\n${c.body}\n` },
};

// `where` is { root } for a repository or { home } for the user's folder.
function commandDir(where, spec) {
  return where.home ? path.join(where.home, spec.home) : path.join(where.root, spec.dir);
}

function shown(where, file) {
  return where.home ? path.join('~', path.relative(where.home, file)) : path.relative(where.root, file);
}

// `fallback` is how to run this installation of diffdeck directly, for agent
// shells where nvm (and so the diffdeck command) is not loaded.
function installCommands(where, targets, fallback) {
  const written = [];
  const note = fallback ? `\n\nIf the shell says \`diffdeck: command not found\`, run it as \`${fallback}\` instead (for example \`${fallback} prepare <target>\`).` : '';
  for (const t of targets) {
    const spec = TARGETS[t];
    if (!spec) throw new Error(`Unknown agent "${t}". Use: ${Object.keys(TARGETS).join(', ')}`);
    const dir = commandDir(where, spec);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, cmd] of Object.entries(COMMANDS)) {
      const file = path.join(dir, `${name}.md`);
      fs.writeFileSync(file, spec.fmt({ ...cmd, body: cmd.body + note }));
      written.push({ file, shown: shown(where, file) });
    }
  }
  return written;
}

// The command files `init` wrote (in `where`), for removal.
function commandFiles(where) {
  const found = [];
  for (const spec of Object.values(TARGETS)) {
    const dir = commandDir(where, spec);
    for (const name of Object.keys(COMMANDS)) {
      const file = path.join(dir, `${name}.md`);
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      if (text.includes('diffdeck')) found.push({ file, shown: shown(where, file) });
    }
  }
  return found;
}

// Removes the given command files, and their folders if left empty.
function removeCommands(where, files) {
  const top = where.home || where.root;
  for (const f of files) {
    fs.unlinkSync(f.file);
    for (let d = path.dirname(f.file); d !== top && d.startsWith(top); d = path.dirname(d)) {
      try { fs.rmdirSync(d); } catch { break; }
    }
  }
  return files;
}

function uninstallCommands(where) {
  return removeCommands(where, commandFiles(where));
}

// Which agents an existing install covers.
function installedCommands(where) {
  return Object.entries(TARGETS).filter(([, spec]) => fs.existsSync(path.join(commandDir(where, spec), 'diffdeck-breakdown.md'))).map(([t]) => t);
}

// Paths, relative to the repository, that `init --repo` writes.
function repoCommandPaths(targets) {
  return targets.map((t) => TARGETS[t].dir + '/diffdeck-*.md');
}

const AGENTS_MD_SNIPPET = `## diffdeck (interactive diff review)
- To break down a change: the user gives a pull request link, a branch name (compared against main) or a commit id (compared with its parent). If they gave none, ask before doing anything. Then run \`diffdeck prepare <what they gave>\`, follow \`.diffdeck/AGENT_TASK.md\`, and finish with \`diffdeck serve\`, starting your reply with the address it prints.
- To explain the design of a change (before and after, with examples and diagrams): run \`diffdeck prepare <what they gave>\` if it is not prepared yet, follow \`.diffdeck/EXPLAIN_TASK.md\`, and finish with \`diffdeck serve\`.
- To design a planned feature or workflow: ask which feature, and whether the user has a workflow in mind (propose one if not); run \`diffdeck design\`, follow \`.diffdeck/DESIGN_TASK.md\`, and finish with \`diffdeck serve --design\`.
- To apply review feedback: read \`.diffdeck/feedback.md\` and implement every item under "Requested changes"; leave "Approved" cards alone; answer "Questions" in \`.diffdeck/replies.json\`; then run \`diffdeck refresh\` and update the cards listed in \`.diffdeck/refresh.md\`.
`;

module.exports = { agentTask, explainTask, designTask, APPLY_TASK, installCommands, uninstallCommands, installedCommands, commandFiles, removeCommands, repoCommandPaths, AGENTS_MD_SNIPPET, AGENT_TARGETS: Object.keys(TARGETS) };
