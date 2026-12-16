<div align="center">

# diffdeck

**See a pull request instead of reading it.**

Turn a pull request, a branch or a single commit into an interactive flow diagram,
review it visually, and send your feedback to a coding agent or to GitHub.

Runs on your machine. No dependencies. Node 18+.

<br>

<img src="docs/flow.png" alt="diffdeck system flow diagram: changed components are colored, hovering a node traces its connections" width="100%">

</div>

---

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Installation](#installation)
- [Usage](#usage)
  - [1. Add the slash commands](#1-add-the-slash-commands)
  - [2. Break down a change](#2-break-down-a-change)
  - [3. Review in the browser](#3-review-in-the-browser)
  - [4. Finish the review](#4-finish-the-review)
  - [Explain the design](#explain-the-design)
  - [Design a feature](#design-a-feature)
  - [Work from the page: queries and one-click hand-off](#work-from-the-page-queries-and-one-click-hand-off)
  - [Review rounds](#review-rounds)
  - [Reviewing several repositories](#reviewing-several-repositories)
- [Commands](#commands)
- [Features](#features)
- [How it works](#how-it-works)
- [Help](#help)
- [FAQ](#faq)
- [Development](#development)

---

## What it does

- **Breaks down a change** (a PR, a branch or a commit) into cards grouped by intent, with the help of your coding agent
- **Draws a system flow diagram** of the parts the change touches, with added, changed and removed parts in different colors
- **Draws a logic flowchart** for each change; click a step to see its exact lines of code
- **Shows the design decisions** behind the change, with alternatives and their pros and cons
- **Collects your feedback**: line notes, approvals, requested changes and preferred alternatives
- **Finishes in one click**: hand the feedback to your agent to implement, or post it on the pull request as a GitHub review

Works with Claude Code, Cursor and OpenCode out of the box, and with any other agent (Codex, Aider, ...) through plain files.

## Requirements

- **Node.js 18 or newer** and **git**
- **GitHub CLI (`gh`)**, only for pull requests and for posting reviews:

  ```sh
  brew install gh                      # macOS
  winget install --id GitHub.cli       # Windows
  ```

  Linux: see [cli.github.com](https://github.com/cli/cli#installation).

## Quick start

```sh
# 1. Install (once per machine)
npm install -g github:AmeyaKasture/diffdeck

# 2. Add the slash commands for your user (once per machine; nothing is written to your repositories)
diffdeck init
```

```
# 3. In your coding agent, break down a change
/diffdeck-breakdown https://github.com/your-org/your-repo/pull/42
```

The agent analyses the change and opens the review in your browser. Review it, then click
**Hand off to agent** (and run `/diffdeck-apply`) or **Post on GitHub**.

Just want a look? Open a finished sample review, with nothing to install:

```sh
npx github:AmeyaKasture/diffdeck demo
```

---

## Installation

**Install**

```sh
npm install -g github:AmeyaKasture/diffdeck
diffdeck --version
```

If that fails with a permission error (`EACCES`), do not use `sudo`. Install into your home
folder instead:

```sh
npm config set prefix ~/.local
npm install -g github:AmeyaKasture/diffdeck
```

`~/.local/bin` must be on your `PATH`. If `diffdeck --version` is not found, add this line to
`~/.zshrc` or `~/.bashrc` and open a new terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

If your Node is older than 18 (`node --version`), install a current one with
[nvm](https://github.com/nvm-sh/nvm) first:

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
nvm install 22
npm install -g github:AmeyaKasture/diffdeck
```

Then check that everything is in place, including that your agent can find `diffdeck`:

```sh
diffdeck doctor
```

**Upgrade**

```sh
diffdeck upgrade              # install the latest version, if there is one
diffdeck upgrade --force      # reinstall even if you are up to date
```

After installing, `upgrade`:

1. **Refreshes your slash commands** in your home folder, adding any new ones (0.6.0 adds
   `/diffdeck-explain`). Commands installed with `init --repo` are refreshed in the repository you
   run it from.
2. **Restarts the review server** on the new version. Your reviews keep their addresses, and open
   review pages reload by themselves.
3. **Shows what's new** since the version you had, once. `diffdeck changes` lists every release.

> Versions before 0.2.0 have no `upgrade` command. Update those once with
> `npm install -g github:AmeyaKasture/diffdeck`.

**Uninstall**

```sh
diffdeck init --uninstall     # remove the slash commands from your home folder
diffdeck stop --all           # stop the review server
npm uninstall -g diffdeck
rm -rf ~/.diffdeck            # list of reviewed repositories
```

Each repository you reviewed also has a `.diffdeck/` folder, which you can delete. git ignores it
(diffdeck lists it in `.git/info/exclude`), so it never shows up in `git status`.

---

## Usage

A review has four steps:

| Step | Where | What you do |
|---|---|---|
| 1 | terminal | `diffdeck init` (once per machine) |
| 2 | your agent | `/diffdeck-breakdown <PR link, branch or commit>` |
| 3 | browser | explore, comment, approve, pick alternatives |
| 4 | browser, then agent | **Hand off to agent** and run `/diffdeck-apply`, or **Post on GitHub** |

### 1. Add the slash commands

```sh
diffdeck init                 # all supported agents
diffdeck init claude          # or only one: claude, cursor or opencode
```

This adds four slash commands:

- `/diffdeck-breakdown` analyses a change and opens the review
- `/diffdeck-explain` explains the design behind a change, before and after (see [Explain the design](#explain-the-design))
- `/diffdeck-design` designs a feature before it is built (see [Design a feature](#design-a-feature))
- `/diffdeck-apply` implements the feedback you leave in the review

The files go in your home folder, where each agent looks for per-user commands, so every
repository can use them and none of your repositories gain any files:

- `~/.claude/commands/` for Claude Code
- `~/.cursor/commands/` for Cursor
- `~/.config/opencode/command/` for OpenCode

Run it from inside a repository that has copies from an older diffdeck (in `.claude/commands/`
and so on) and it deletes those copies, unless they are committed to git.

To keep the commands with one repository instead, use `diffdeck init --repo`. It writes them to
`.claude/commands/`, `.cursor/commands/` and `.opencode/command/` and lists them in
`.git/info/exclude`, so they stay out of `git status`. To share them with your team, commit them
(`git add -f`).

For any other agent, `diffdeck init` prints a short snippet to paste into `AGENTS.md`.

### 2. Break down a change

Give the agent a pull request, a branch or a commit:

```
/diffdeck-breakdown https://github.com/your-org/your-repo/pull/42
/diffdeck-breakdown 42
/diffdeck-breakdown feature/login
/diffdeck-breakdown a1b2c3d
```

diffdeck works out which kind you gave it:

- **Pull request** (link or number): the PR's diff, exactly as GitHub shows it. Needs `gh`.
- **Branch**: the branch compared with `main` (or `master`) from where it forked, like a PR.
  - It does not need to be checked out.
  - If it exists only on the remote, it is fetched.
  - If it is your current branch, uncommitted edits are included.
- **Commit**: that commit compared with the one before it, to show what this commit changed.
  - For a merge commit, it is compared with its first parent.
  - The very first commit of a repository is compared with an empty tree.

If you give nothing, the agent asks what to break down before doing anything.

The agent then:

1. collects the diff with `diffdeck prepare`
2. reads the diff and the surrounding code
3. writes the breakdown: system diagram, change cards, logic flowcharts and design decisions
4. checks its work with `diffdeck validate`
5. opens the review with `diffdeck serve`

It finishes with the review's address and its main findings:

```
The review is open at http://127.0.0.1:4777/your-repo/ (all reviews: http://127.0.0.1:4777/).
```

### 3. Review in the browser

- **Flow diagram** (home screen): hover a node to trace its connections; click it to open that change
- **Walk through**: steps through the changes in the suggested reading order
- **Logic flow**: click a step marked `<>` to jump to its code; a step tied to a design decision
  also opens the decision beside the code. A step that points at code the change does not touch
  opens the whole file with those lines highlighted. Steps drawn with a dotted border have no
  code linked
- **Code diff**: click a line number to leave a note on that line, either **Request a change**
  or **Ask a question**. The agent answers questions without changing code, and its answers
  appear under your question
- **Prefer this approach**: asks for a different design alternative
- **Approve** or **Request changes** on each card
- **Cards** view: the same changes as a list

Everything is saved as you go, to `.diffdeck/feedback.md`.

### 4. Finish the review

Use one of the two buttons at the top right of the page.

**Hand off to agent.** Then, in your agent:

```
/diffdeck-apply
```

The agent:

1. implements every requested change and leaves approved cards untouched
2. answers your questions (they appear under each question in the page)
3. runs `diffdeck refresh`, so the page shows the new code as the next review round

**Post on GitHub.** Your notes become a review on the pull request:

- line notes become inline comments
- design decisions and card notes form the summary
- you choose **Comment**, **Request changes** or **Approve**
- you see a preview and confirm before anything is posted

The same from the terminal:

```sh
diffdeck login                                # once, if gh is not logged in
diffdeck post                                 # preview; nothing is sent
diffdeck post --yes                           # post it
diffdeck post --yes --event request-changes   # choose the review type
```

### Explain the design

The review deck explains a change card by card. **Explain** steps back to the level of the
design: how the system worked before, what it does now, the ideas involved, and realistic
examples of both. Ask your agent:

```
/diffdeck-explain https://github.com/your-org/your-repo/pull/42
```

If the change is already prepared (for example after `/diffdeck-breakdown`), `/diffdeck-explain`
on its own explains that one. The agent reads the surrounding code, not just the diff, writes
`.diffdeck/explain.json`, and opens the page on the **Explain** tab. It contains:

| Part | What you get |
|---|---|
| TL;DR | The problem, the idea of the solution and its main consequence, in a few sentences |
| Architecture | Diagrams of the system **before** and **after**, and a **What changed** view that shows both in one picture. diffdeck works out what was added, removed and rewired. Click a part to see its role in each version |
| Concepts | The abstractions you need (a new type, a protocol, an invariant), each with an analogy and a before/after example |
| Scenarios | Concrete situations with real values ("the API returns 503, 503, then 200") as sequence diagrams you play step by step, in the old and the new version |
| How it works | One section per mechanism, with a before/after contrast and a flowchart whose steps open the code |
| Trade-offs, impact, FAQ | Benefits, costs and risks; compatibility, performance, operations and testing; the questions a reviewer will ask |

Every code reference opens the code in place, as it is after the change or as it was before.
It can point at any file git tracks, not only files in the diff. When a card in the review
implements a concept or section, a link takes you to that card.

When the code changes in a later round, the explanation is kept and marked out of date until
the agent updates it. Run `diffdeck demo` to see a finished example.

### Design a feature

Review and Explain look at a change that exists. **Design** plans one that does not exist yet.
Ask your agent:

```
/diffdeck-design resumable migrations
```

1. The agent asks **which feature or workflow** you are planning, unless you said it already.
2. It asks whether you **have a workflow in mind**. Describe it step by step, or say no and it
   proposes one.
3. It reads the code the feature touches, writes `.diffdeck/design.json`, and opens the
   **Design** tab. No pull request or branch is needed: `diffdeck design` prepares the workspace.

The Design tab shows:

| Part | What you get |
|---|---|
| Feature, TL;DR | The feature restated, so you can check the agent understood, and the design in a few lines |
| Workflow | The steps from the user's point of view, marked as yours or proposed by the agent |
| Today and with the design | The architecture today and with the design, and a view of what changes, as in Explain |
| Decisions | One card per decision: the question, why it matters, the case of the workflow it affects, and 2-4 options with pros, cons and effort. Each option has its own diagram of that case, so switching options shows how the flow changes |
| Plan, open questions | Implementation steps for the recommended options, and what only you can answer |

On each card, **choose** an option (or leave the recommendation) and add a note for the agent. Your
choices go into `feedback.md`; **Hand off to agent** and `/diffdeck-apply` build the design as
chosen.

### Work from the page: queries and one-click hand-off

Connect your agent once, and you never have to switch to the terminal to say "apply".

**Set up, once**

```sh
diffdeck init                     # prints the exact command for your install, e.g.
claude mcp add --scope user diffdeck -- diffdeck mcp
```

Then, in your agent, run `/diffdeck-listen`. It waits for you, and **Esc** in the agent stops it.

**Two kinds of note, everywhere**

- **Comment**: an implementation note. Collected and sent with **Hand off**.
- **Query**: a question. The agent answers in a small chat thread right there; follow up with
  **Enter**. Ask about a line (choose **Query** in the comment box), a card, a design decision,
  or the whole review (in the **Agent** panel).

**Hand off with one click**

- **Hand off to agent** sends your comments and choices straight to the listening agent.
- The **Agent** panel (top right) shows whether an agent is connected, the hand-off's progress
  (picked up, working, done or failed, with the agent's summary) and every query thread.
- Without a connected agent, **Hand off** still shows the terminal instructions, as before.

**How it works**

- `diffdeck mcp` is a small MCP server built into diffdeck: JSON-RPC over stdio, no SDK and no
  dependencies. Its tools are `diffdeck_wait` (wait for the next query or hand-off; interruptible,
  returns after a timeout), `diffdeck_reply` and `diffdeck_status`.
- The page and the agent meet in the local diffdeck server, which is the only writer of
  `threads.json` and `inbox.json`. A waiting agent holds one open request and is woken the moment
  you click, with no polling.

### Review rounds

After the code changes, collect the same PR, branch or commit again:

```sh
diffdeck refresh
```

- The previous round is archived in `.diffdeck/rounds/<n>/` (diff, breakdown, feedback and answers).
- Cards whose code is byte-for-byte the same are kept, with their approvals, and marked
  *Unchanged since round n* in the page.
- Cards whose code changed are marked *Changed since round n*. Your agent only rewrites those,
  following `.diffdeck/refresh.md`.
- A pull request only changes once the new commits are pushed. A commit never changes; review
  the new commit instead.

`/diffdeck-apply` runs `diffdeck refresh` for you at the end.

### Reviewing several repositories

One background server hosts all your reviews, each at its own address:

```
http://127.0.0.1:4777/                  all reviews, with their progress
http://127.0.0.1:4777/agentic-cloud/    one repository's review
http://127.0.0.1:4777/diffdeck/         another repository's review
```

- Running `diffdeck` in another repository adds it next to the others. Nothing is stopped or replaced.
- If two different repositories share a folder name, the second gets `-2` (for example `/api/` and `/api-2/`).
- Each repository has one review at a time. Breaking down something else in the same repository replaces it.

```sh
diffdeck list                 # every review and its address
diffdeck stop                 # remove this repository's review
diffdeck stop --all           # stop the server and every review
```

---

## Commands

Run `diffdeck --help` for the same list in your terminal.

### Review

| Command | What it does |
|---|---|
| `diffdeck` | Open this repository's review. Reuses whatever was prepared (PR, branch or commit); if nothing was, reviews the current branch against `main` |
| `diffdeck review <target>` | Review a PR link or number, a branch or a commit. The kind is detected automatically |
| `diffdeck review --pr <number or link>` | Review a pull request |
| `diffdeck review --branch <name>` | Review a branch against `main` |
| `diffdeck review --branch <name> --base <branch>` | Review a branch against another base branch |
| `diffdeck review --commit <id>` | Review one commit against its parent |
| `diffdeck review --base <branch>` | Review the current branch against another base branch |
| `diffdeck review --staged` | Review staged changes only |
| `diffdeck review --worktree` | Review uncommitted changes against `HEAD` |
| `diffdeck demo` | Open a finished sample review |

Examples:

```sh
diffdeck review https://github.com/your-org/your-repo/pull/42
diffdeck review feature/login
diffdeck review feature/login --base develop
diffdeck review a1b2c3d
```

### Server

| Command | What it does |
|---|---|
| `diffdeck serve` | Open this repository's review without collecting the diff again. Starts the server if needed |
| `diffdeck serve --explain` | The same, opening the design explanation |
| `diffdeck serve --design` | The same, opening the feature design |
| `diffdeck serve --foreground` | Run the server in this terminal (Ctrl+C stops it); useful for debugging |
| `diffdeck list` | Show every review on the server and its address |
| `diffdeck stop` | Remove this repository's review; the server stops when none are left |
| `diffdeck stop --all` | Stop the server and every review on it |

### GitHub

| Command | What it does |
|---|---|
| `diffdeck login` | Log in to GitHub through `gh` (opens a browser login) |
| `diffdeck post` | Preview the GitHub review; nothing is sent |
| `diffdeck post --yes` | Post the review |
| `diffdeck post --yes --event <type>` | Choose `comment`, `request-changes` or `approve` |
| `diffdeck post --yes --force` | Post again even if the same review was already posted |

### Agents

| Command | What it does |
|---|---|
| `diffdeck init` | Add `/diffdeck-breakdown`, `/diffdeck-explain`, `/diffdeck-design` and `/diffdeck-apply` for Claude Code, Cursor and OpenCode, in your home folder |
| `diffdeck init <agent>` | Only for `claude`, `cursor` or `opencode` |
| `diffdeck init --repo` | Put the commands in this repository instead (ignored by git locally) |
| `diffdeck init --uninstall` | Remove the command files that `init` wrote, from your home folder and this repository |
| `diffdeck prepare <target>` | Collect the diff only (this is what agents run) |
| `diffdeck refresh` | Collect the same PR, branch or commit again after changes; keeps unchanged cards and their approvals |
| `diffdeck design` | Prepare `.diffdeck/` for designing a feature; no pull request or branch needed |
| `diffdeck mcp` | MCP server for your agent: queries and hand-offs from the page (see [Work from the page](#work-from-the-page-queries-and-one-click-hand-off)) |
| `diffdeck validate` | Check the agent's `breakdown.json`, `explain.json` and `design.json` and list any errors |
| `diffdeck feedback` | Print your feedback (`.diffdeck/feedback.md`) |

### Maintenance

| Command | What it does |
|---|---|
| `diffdeck upgrade` | Update to the latest version |
| `diffdeck upgrade --force` | Reinstall the current version |
| `diffdeck changes` | What is new in each release |
| `diffdeck doctor` | Check Node, whether agents can find `diffdeck`, the GitHub login, a stale base branch and the slash commands |
| `diffdeck --version` | Print the installed version |
| `diffdeck --help` | List every command |

### Options

| Option | Meaning |
|---|---|
| `--port <n>` | Port for the server (default `4777`, or the next free port) |
| `--no-open` | Do not open the browser |
| `--version` | Print the version |
| `--help` | Print help |

### Environment variables

| Variable | Meaning |
|---|---|
| `DIFFDECK_PORT` | Default port for the server |
| `DIFFDECK_HOME` | Where the list of reviews is kept (default `~/.diffdeck`) |
| `DIFFDECK_NO_OPEN=1` | Never open a browser (useful in scripts) |
| `NO_COLOR=1` | Plain terminal output, without colors |

---

## Features

### System flow diagram

The home screen shows the parts of your system the change touches (callers, modules,
services, caches, config) and how they connect.

- Green: **added**. Blue: **changed**. Red and dashed: **removed**. White: unchanged context.
- Hover a node to trace its connections; click it to open that change.
- **Walk through** moves from one change to the next in reading order.
- Drag to pan. Pinch or Cmd/Ctrl-scroll to zoom. The **fit** button fits the diagram to the screen.

<img src="docs/walkthrough.png" alt="Guided walkthrough highlighting one change at a time" width="100%">

### Logic flowchart for every change

Each change opens on a flowchart of what the code does after the change: steps,
decision diamonds with yes/no branches, and input/output steps.

- Click a step to see its exact lines highlighted in the code diff.
- Click a decision diamond to compare the design alternatives, with pros and cons.
- Choose **Prefer this approach**, and the diagram labels the diamond with your choice.

<img src="docs/logic.png" alt="Logic flowchart with a decision's alternatives, pros and cons" width="100%">

### Code diff

- Syntax highlighting and word-level change marks
- Line numbers for both the old and the new version
- Toggle between *this change only* and *whole files*
- Click a line number to leave a note

<img src="docs/code.png" alt="Code diff with the lines for the selected step highlighted" width="100%">

### Two ways to finish

<img src="docs/handoff.png" alt="Hand off to agent panel, with the Post on GitHub option beside it" width="100%">

**Hand off to agent** saves everything to `.diffdeck/feedback.md`:

- approvals and requested changes per card
- preferred alternatives, with their trade-offs written out
- line notes with `file:line` references
- an overall comment

<details>
<summary>Example <code>feedback.md</code></summary>

```markdown
## Requested changes (1 card)

### Retry 5xx and network errors with exponential backoff  `retry-loop`
Files: `src/client.js`

- **Change design decision:** Which failures should be retried?
  - Current: **5xx and network errors** - Retry server errors and anything thrown by fetch.
  - Switch to: **Idempotent methods only** - Retry only GET/HEAD/PUT/DELETE.
  - Expected benefits: No duplicated writes; Matches HTTP semantics
  - Accepted trade-offs: POST callers get no resilience
  - Reviewer note: POSTs must not be retried.
- **`src/client.js:21`** (line in the new version):
  `await sleep(config.backoffMs * 2 ** attempt);`
  Skip the sleep after the last attempt.

## Approved - do not change
- Move timeout, retries, backoff and TTL into config.json `config-knobs`
```
</details>

**Post on GitHub** guides you through every step and guards against mistakes:

- **`gh` not installed**: shows the install command for your system.
- **Not logged in**: **Log in with GitHub** shows a one-time code; **Copy code & open GitHub** finishes the login in your browser. diffdeck never sees your password or token.
- **No remote or no pull request**: explains why and gives the command to fix it.
- **The PR changed since you reviewed it**: every line note is re-checked against the PR's current diff; notes that no longer match go into the summary instead of landing on the wrong line.
- **Your own PR**: only *Comment* is offered, because GitHub does not let you approve your own PR.
- **Closed PR or nothing to post**: posting is disabled, with the reason.
- **Already posted**: shows a link to the earlier review and posts again only if you confirm.
- **Every post**: needs you to confirm that it is public.

---

## How it works

```
  PR, branch or commit
          |
          v
  diffdeck prepare   -->  .diffdeck/diff.patch, hunks.md, AGENT_TASK.md
          |
          v
  your agent         -->  .diffdeck/breakdown.json   (diagrams, cards, decisions)
          |
          v
  browser review     -->  .diffdeck/feedback.md      (saved as you review)
          |
          v
  your agent         -->  code changes
  or Post on GitHub  -->  a pull request review
```

All files live in `.diffdeck/` at the repository root. diffdeck adds that folder to
`.git/info/exclude`, so it never appears in `git status` and your `.gitignore` is not changed.

| File | Written by | Purpose |
|---|---|---|
| `diff.patch`, `diff.json`, `hunks.md` | `prepare` | The diff, parsed, with an index of its hunks |
| `AGENT_TASK.md`, `breakdown.schema.json` | `prepare` | Instructions and output format for the agent |
| `breakdown.json` | agent | Diagrams, change cards, flowcharts and design decisions |
| `EXPLAIN_TASK.md`, `explain.schema.json` | `prepare` | Instructions and output format for the design explanation |
| `explain.json` | agent | The design explanation shown under **Explain** |
| `DESIGN_TASK.md`, `design.schema.json` | `prepare`, `design` | Instructions and output format for a feature design |
| `design.json` | agent | The feature design shown under **Design**; kept when a new change is prepared |
| `threads.json`, `inbox.json` | the server | Query threads, and the queue of queries and hand-offs for a connected agent |
| `feedback.json` | browser | Your review state, restored when you reopen it |
| `feedback.md` | browser | The hand-off for the agent |
| `replies.json` | agent | Answers to your questions, shown under each one |
| `refresh.md` | `refresh` | Which cards the agent has to update in a new round |
| `rounds/<n>/` | `prepare`, `refresh` | Earlier rounds: diff, breakdown, feedback and answers |

When the diff changes, the previous round moves to `rounds/<n>/`. For the same PR, branch or
commit, the cards that still match are carried into the new round; for a different one the
review starts from scratch.

**Which base is used.** A branch is compared with the default branch (`origin/HEAD`, usually
`main`). diffdeck uses `origin/main` when your local `main` is behind it, so a `main` you never
pulled does not add unrelated files. `prepare` prints the base and head commits it used, and
warns when the base you passed is behind origin.

<details>
<summary><b>The breakdown format</b></summary>

The full format is in [`schema/breakdown.schema.json`](schema/breakdown.schema.json).

```jsonc
{
  "title": "Retry transient HTTP failures and cache responses with a TTL",
  "summary": "...",
  "reviewOrder": "Start with the retry loop ...",
  "flow": {                                   // system diagram (home screen)
    "direction": "LR",
    "nodes": [
      { "id": "fetch", "label": "fetchJson()", "sub": "src/client.js",
        "type": "component", "change": "modified", "card": "retry-loop" },
      { "id": "api", "label": "Upstream API", "type": "service" }
    ],
    "edges": [{ "from": "fetch", "to": "api", "label": "HTTP GET", "change": "added" }]
  },
  "cards": [{
    "id": "retry-loop", "title": "Retry 5xx and network errors", "kind": "feature", "risk": "high",
    "summary": "...", "why": "...",
    "refs": [{ "file": "src/client.js", "hunks": [0] }],   // the diff hunks this card covers
    "decisions": [{
      "question": "Which failures should be retried?",
      "chosen":       { "label": "5xx and network errors", "description": "...", "pros": ["..."], "cons": ["..."] },
      "alternatives": [{ "label": "Idempotent methods only", "description": "...", "pros": ["..."], "cons": ["..."], "effort": "small" }]
    }],
    "flow": {                                 // logic flowchart for this card
      "nodes": [
        { "id": "retryable", "label": "5xx or network error?", "shape": "decision",
          "change": "added", "decision": 0, "ref": { "file": "src/client.js", "lines": [14, 14] } }
      ],
      "edges": [{ "from": "retryable", "to": "left", "label": "yes" }]
    }
  }]
}
```

- Node `type`: `actor`, `component`, `service`, `data`, `external`
- Flowchart `shape`: `start`, `end`, `step`, `decision`, `io`
- `change`: `added`, `modified`, `removed`, `unchanged`
- `stale` and `carried` on a card are set by diffdeck between rounds; the agent deletes
  `stale` once it has updated the card
</details>

---

## Help

### Built-in help

```sh
diffdeck --help               # every command and option
diffdeck --version            # the installed version
diffdeck doctor               # check the setup and print fixes
diffdeck list                 # where your reviews are
diffdeck validate             # what is wrong with a breakdown
```

### Troubleshooting

**`diffdeck: command not found`**

The global npm folder is not on your `PATH`, or the install failed. Reinstall and check:

```sh
npm install -g github:AmeyaKasture/diffdeck
npm prefix -g                 # its bin/ folder must be on your PATH
```

**`EACCES` permission error during install or upgrade**

Your global npm folder needs administrator rights. Install into your home folder instead of
using `sudo`, and make sure `~/.local/bin` is on your `PATH`:

```sh
npm config set prefix ~/.local
npm install -g github:AmeyaKasture/diffdeck
```

**`diffdeck needs Node 18 or newer`**

Install a current Node with nvm (see [Installation](#installation)), then install diffdeck again.

**The agent says `diffdeck: command not found`, but it works in your terminal**

The agent's shell does not load your shell setup (for example nvm). Check, then run `init`
again: the slash commands then include the full path to diffdeck as a fallback.

```sh
diffdeck doctor
diffdeck init
```

**The diff has hundreds of files that are not part of the change**

The base branch is out of date. diffdeck already prefers `origin/main` over a local `main`
that is behind, but `origin/main` itself is only as fresh as your last fetch:

```sh
git fetch
diffdeck prepare <branch> --base origin/main
```

**Clicking a step in a flowchart does nothing**

That step has no code linked (it has a dotted border). `diffdeck validate` lists such steps;
ask the agent to add a `ref` to them.

**The agent says `diffdeck prepare` does not accept a PR link, a branch or a commit**

You are on an old version. Upgrade, then refresh the slash commands:

```sh
diffdeck upgrade
diffdeck init
```

**The page says "No breakdown yet"**

The agent has not finished, or it never ran. Run `/diffdeck-breakdown` in your agent; the
page updates by itself when the breakdown is written. If the agent finished but the page
still shows this, check the breakdown:

```sh
diffdeck validate
```

**The review address does not open**

The server may have stopped (for example after a restart). Run `diffdeck` in the repository
to start it again; the address stays the same.

**A pull request cannot be found, or posting fails**

Check that `gh` is installed and logged in, and that you run diffdeck inside the PR's repository:

```sh
gh auth status
diffdeck login
gh pr view <number>
```

**"... is already merged into main"**

A merged branch has nothing left to compare. Review its merge commit or its pull request instead.

**"Could not find a pull request, branch or commit called ..."**

Check the spelling, or fetch first with `git fetch`. To say exactly what you mean, use
`--pr`, `--branch` or `--commit`.

**Port 4777 is already in use**

diffdeck picks the next free port automatically and prints the address. To choose the port
yourself, restart the server on it:

```sh
diffdeck stop --all
diffdeck serve --port 4800
```

**Start from scratch**

```sh
diffdeck stop --all
rm -rf .diffdeck              # in the repository
diffdeck
```

### Report a problem

Open an issue at [github.com/AmeyaKasture/diffdeck/issues](https://github.com/AmeyaKasture/diffdeck/issues) with:

- the output of `diffdeck --version`
- the command you ran and the full message it printed
- your operating system and `node --version`

---

## FAQ

**Does my code leave my machine?**

No. The server listens only on `127.0.0.1` and rejects requests from other sites. GitHub is
contacted only through `gh`, and only when you fetch a PR or post a review you have confirmed.
`diffdeck upgrade` downloads the new version from GitHub when you run it.

**Can I use it without an AI agent?**

Yes. Without a breakdown, the diagram shows the changed files grouped by folder, and each file
opens as its own card with the full diff, line notes and approvals.

**Which agent works best?**

Any capable model. `AGENT_TASK.md` gives detailed instructions, and `diffdeck validate` catches
mistakes such as references to lines that do not exist.

**How does it handle large pull requests?**

The agent groups the change into 3 to 15 cards by intent. The diagrams lay themselves out
automatically, and you can pan, zoom and fit them to the screen.

**Does it work on Windows and Linux?**

Yes. It needs only Node 18+ and git.

**What does a posted review look like?**

Line notes appear as inline comments on the exact lines. The summary lists the cards that need
changes, the alternatives you preferred, and the cards that look good. diffdeck adds no
signature or branding.

---

## Development

```sh
git clone https://github.com/AmeyaKasture/diffdeck.git
cd diffdeck
npm link                      # use this clone as your diffdeck command
npm test
node bin/diffdeck.js demo
```

- `bin/` is the command-line interface
- `lib/` holds diff parsing, validation, the server, GitHub posting and the agent instructions
- `ui/` is plain HTML, CSS and JavaScript, with no build step; `ui/graph.js` is the diagram layout engine
- `ui/agent.js` is the query threads and the Agent panel; `lib/mcp.js` and `lib/agentlink.js` are the agent side
- `ui/explain.js` is the Explain and Design views (architecture comparison, scenario player, decision cards, code peek)
- `schema/` holds the breakdown, explanation and design formats
- `test/browser/run.js` checks the Explain and Design tabs in headless Chrome (`node --experimental-websocket test/browser/run.js` on Node 20); it is not part of `npm test`
