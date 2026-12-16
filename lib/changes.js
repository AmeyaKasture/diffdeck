'use strict';

// Release notes, newest first. After an upgrade the first diffdeck command
// prints the notes of every version newer than the one used before, once.
// Keep each note to what a user can now do, or must do, differently.
module.exports = [
  {
    version: '0.8.0',
    notes: [
      'New: work from the page, without the terminal. Connect diffdeck\'s MCP server once (diffdeck init prints the command), run /diffdeck-listen in your agent, and Hand off sends your feedback straight to it.',
      'Everything you write has two kinds: Comment (an implementation note, sent with Hand off) or Query (the agent answers in a chat thread in the page). Ask about a line, a card, a design decision or the whole review.',
      'The Agent panel (top right) shows whether an agent is listening, the hand-off\'s progress, and every query thread.',
    ],
  },
  {
    version: '0.7.0',
    notes: [
      'New: /diffdeck-design designs a feature before it is built. The agent asks which feature or workflow you are planning and whether you have a workflow in mind (it proposes one if not), then shows the workflow today and with the design, and a card per decision: options with pros, cons and effort, each with a diagram of the case it affects.',
      'Choose options and add notes on the Design tab; Hand off to agent and /diffdeck-apply build the design as chosen.',
      'diffdeck design prepares a workspace with no pull request or branch; diffdeck serve --design opens the Design tab.',
    ],
  },
  {
    version: '0.6.0',
    notes: [
      'New: /diffdeck-explain explains the design behind a change, before and after: architecture diagrams that show what changed, the concepts involved, realistic scenarios you play step by step, and code you can open from every reference. In your agent: /diffdeck-explain <PR link, branch or commit>. In the page: the new Explain tab.',
      'diffdeck serve --explain opens the explanation directly.',
      'diffdeck validate also checks .diffdeck/explain.json, and warns about long paragraphs so explanations stay easy to scan.',
      'Open review pages reload by themselves when diffdeck is upgraded.',
    ],
  },
  {
    version: '0.5.1',
    notes: [
      'diffdeck init puts the slash commands in your home folder (~/.claude, ~/.cursor, ~/.config/opencode), so repositories get no files. Run diffdeck init once in a repository that has old copies to remove them.',
    ],
  },
  {
    version: '0.5.0',
    notes: [
      'Review rounds: diffdeck refresh collects the change again and keeps the cards whose code did not change, with their approvals.',
      'Line comments can be questions; the agent answers them in the page.',
      'diffdeck doctor checks Node, PATH, the GitHub login and the base branch.',
    ],
  },
];
