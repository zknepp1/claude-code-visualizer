# Claude Thinking Visualizer

Watch Claude Code work as an animation instead of scrolling text, narrated by a personality you choose.

- **Hexagon**: Claude. Its eyes look at whatever it is waiting on, and its glow grows the longer it has been thinking. When tool windows and cards come and go below it, Claude and everything around it (chat, lines, cards) glide to their new places instead of jumping.
- **Which model**: the hexagon shows the model Claude is running on. A bigger model is a bigger hexagon wearing more rings, and its name is written underneath instead of "Claude": Haiku is small with no ring, Sonnet has one ring, Opus is larger with two, Fable is the largest with three and a spark running round the outer one. When you change model with `/model`, the hexagon grows or shrinks into the new one right then, and the timeline notes the switch. Sub-agents stay small but wear their own model's rings and name it in their label.
- **Effort level**: how hard Claude is set to think shows beside its name ("Opus 5.5 · high"), and while it thinks, dots orbit the hexagon: one for low, up to five for max. A turn raised above the setting for one turn (for example by "ultrathink") reads "max (this turn)" and its dots burn white. Changing the level adds a timeline step ("Effort high → xhigh"). Effort comes from each reply, so a change shows on Claude's next reply. Sub-agents name their level in their label.
- **Thinking tokens**: each Thought in the timeline shows how long it took and how much Claude really thought ("2.5s · 1.4k tokens"), since a high setting doesn't mean every thought is long. The hexagon's glow grows with these real token counts over the turn.
- **Thought bubble**: Claude's latest thinking. When Claude writes to you, the bubble switches to that text, and when you send a prompt it shows yours.
- **Terminal**: every shell command (Bash, PowerShell) goes into one terminal window under Claude. Claude types the *goal* of the command in plain English ("Install the project's packages", not `npm ci --prefer-offline`), with its eyes on the keys, and the outcome appears underneath ("✓ done · 14 lines of output · 6.0s"). The window stays open while commands keep coming, and goes back into Claude when the turn ends or after 25 seconds without a command.
- **Documents**: each file or page Claude reads pops out as a sheet. Its lines light up one at a time while Claude's eyes sweep along them. Documents, code, spreadsheets, web pages (and Google Docs/Drive/Sheets, Claude Docs) each have their own look, and images get a picture that Claude looks around. A sheet stays up for at least 1.6 seconds, so even an instant read is visible, then flies back into Claude.
- **Tool cards**: every other tool call pops out of the hexagon as a card. When the call finishes, the card glows green (success) or red (error) and flies back into the hexagon.
- **Colored small hexagons**: sub-agents. Each one shows what it is doing right now, and it flies home when it finishes.
- **Timeline**: every step, with how long it took. Click a step to see its input and output.
- **Personality**: the visualizer is a character, and you choose which of thirteen. The choice changes the colors and backdrop of the whole panel, the face the hexagon wears, its five stats, and how it talks to you. See [Personalities](#personalities).

## Use it

1. Open the **Claude Visualizer** icon (the hexagon with eyes) in the Activity Bar. You can drag the view into the secondary side bar so it sits next to the Claude Code chat.
2. Chat with Claude Code in this workspace. The view follows the newest session automatically (**LIVE**).
3. **Replay** plays the current session from the start. **Sessions…** lists sessions from any project and lets you replay one or follow it live.
4. In replay mode you can pause, change speed (1×–10×), and scrub. Hover a timeline step and press ⤺ to restart the replay from that step.
5. **Clear** empties the chat, the stage and the timeline. The session is still followed, so whatever happens next appears in the cleared view, and the hexagon keeps its model. Only the picture is cleared: the transcript is untouched, **Replay** still plays the whole session, and reloading the window brings the full session back.

6. The bar under the header names the current **personality**. Click it to open the picker: choose one of the thirteen, or **Mute** its remarks. In a narrow panel the choices take three rows; click the bar again to fold the picker away and give the room back to the stage. Its stats are always on screen, to the left of the hexagon.

Command palette: `Claude Visualizer: Open in Editor Tab` opens a larger view in an editor tab, `Claude Visualizer: Clear the View` does what the Clear button does, `Claude Visualizer: Pick a Personality…` changes the personality, and `Claude Visualizer: Set the API Key for the Voice…` stores a key for its remarks.

Settings:

| Setting | What it does |
| --- | --- |
| `claudeViz.followAllProjects` | Follow the newest session from any project, not just the folders open in this window |
| `claudeViz.personality` | `sage` (default), `hype`, `skeptic`, `gremlin`, `zen`, `detective`, `captain`, `robot`, `nana`, `worrier`, `ghost`, `villain` or `pope` |
| `claudeViz.voice` | Let the personality make remarks (default on). Off keeps the look and the stats, and nothing is sent anywhere |
| `claudeViz.voiceModel` | The Claude model that writes the remarks: `claude-opus-5-5` (default), `claude-sonnet-5-5`, `claude-haiku-5-5` or `claude-fable-5-2` |

## Personalities

| | Personality | Debugging | Patience | Chaos | Wisdom | Snark | Looks like | Speaks about every |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ◈ | **Sage**: wise, patient mentor | 70 | 90 | 10 | 95 | 15 | Violet. Half-moon glasses | 73s |
| ★ | **Hype**: cheerleader for every small win | 40 | 35 | 60 | 30 | 5 | Pink, a warm glow. Wide eyes, a smile, sparkles | 32s |
| ◑ | **Skeptic**: dry, unimpressed reviewer | 95 | 55 | 15 | 65 | 90 | Steel blue on graph paper. Heavy eyelids, one raised eyebrow | 51s |
| ✸ | **Gremlin**: chaotic and easily excited | 55 | 5 | 100 | 15 | 60 | Lime on hazard stripes. Horns, a zigzag grin, mismatched eyes | 20s |
| ◯ | **Zen**: calm, and says very little | 35 | 100 | 0 | 80 | 0 | Sand, a low sun. Half-closed eyes, a halo | 80s |
| ◉ | **Detective**: treats every bug as a case | 90 | 60 | 20 | 70 | 45 | Amber lamplight through window blinds. A fedora pulled low | 53s |
| ☠ | **Captain**: pirate captain of this ship | 50 | 30 | 70 | 40 | 50 | Teal over waves. A bandana, an eyepatch, a crooked grin | 28s |
| ⊡ | **Robot**: literal, exact, reports the numbers | 85 | 70 | 0 | 40 | 10 | Cyan on a board of dots. An antenna with a blinking light, a visor | 62s |
| ✿ | **Nana**: doting grandmother, proud of it all | 30 | 85 | 15 | 75 | 5 | Peach on a checked tablecloth. A hair bun, round gold glasses | 69s |
| ☂ | **Worrier**: sure that everything will break | 80 | 20 | 45 | 30 | 0 | Pale yellow under storm clouds. Worried eyebrows, a drop of sweat | 25s |
| ☾ | **Ghost**: haunts the old code, wistfully | 60 | 75 | 30 | 70 | 35 | Ice white in fog. A sheet with a scalloped hem, hollow eyes | 61s |
| ♛ | **Villain**: it is all part of the master plan | 65 | 40 | 55 | 50 | 80 | Magenta on black, lit from below. A monocle, a curled mustache, a high collar | 36s |
| ✠ | **Pope**: blesses the work, forgives the bugs | 45 | 95 | 5 | 90 | 0 | White and gold, light from above. A tall mitre | 76s |

The stats are not decoration. They decide how it behaves:

- **Patience** and **Chaos** set the quiet time between remarks while Claude works: 20s + 0.6s per point of Patience − 0.15s per point of Chaos, kept between 20s and 90s. Chaos also makes the timing irregular (each gap is stretched or squeezed by up to half, by chance).
- **Debugging** of 70 or more means it speaks the moment something fails. The others mention a failure when their turn to speak comes.
- All five are given to Claude with the personality's character, so the tone of a remark matches the numbers on screen: **Wisdom** steps back to say what a step is for, **Snark** teases the code (never you), **Chaos** wanders.
- Whatever the stats, it speaks to you when a turn ends (it's your move), and when Claude asks you a question.

A remark shows as its own bubble on the left of the chat, under the personality's name and in its color, and as a step in the timeline. It is never drawn like Claude's thoughts or replies, because it isn't one: it is the visualizer's commentary. Picking a personality makes it say hello (a fixed line, not an API call). Remarks are made for the live session only: a replay plays the transcript, which has none.

### The voice needs the Claude API

Everything else in the visualizer runs on your machine. The remarks are the exception: each one is written by Claude through the Claude API, so the voice needs credentials, costs a little, and sends something off your machine.

- **Credentials**: it uses what the Claude SDK finds by itself (`ANTHROPIC_API_KEY`, or an `ant auth login` sign-in), or a key you store with `Claude Visualizer: Set the API Key for the Voice…` (kept in VS Code's secret storage; a stored key wins over the environment). If the key in `ANTHROPIC_API_KEY` is refused, it uses your `ant auth login` sign-in instead (the SDK alone would stop at the refused key). With none, or one the API rejects, the picker says "The voice needs a Claude API key" and shows an **Add key…** button; the rest keeps working.
- **What is sent** with each remark: the personality's character and stats, the workspace folder's name and the session's title, and the last 18 lines of a plain-English log: short excerpts of your prompt and of Claude's thoughts and replies, file names, each command's plain-English goal, and short outcomes ("That failed (Bash): ran into a problem"). **Not sent**: raw commands, command output, tool inputs, file contents.
- **Cost**: one small request per remark (a prompt of roughly a thousand tokens, a one-line answer, low effort). Estimated from the list prices, not measured: about a cent per remark on Opus 5.5, and a small fraction of that on Haiku 5.5. It speaks only while Claude is working or a turn has just ended, and only while a visualizer view is on screen.
- **Off switch**: **Mute** in the picker, or the `claudeViz.voice` setting.

## How it works

It reads only the transcripts Claude Code already writes to `~/.claude/projects/<project>/<session>.jsonl`. Sub-agents come from `<session>/subagents/agent-*.jsonl`, and the matching `.meta.json` file links each one to the `Agent` call that started it. There are no hooks and no changes to Claude Code's settings. Nothing leaves your machine except what the personality's voice sends to the Claude API ([above](#the-voice-needs-the-claude-api)); with the voice muted, nothing does.

| File | Role |
| --- | --- |
| `src/transcript.js` | Parses transcript records into events: `prompt`, `thinking`, `text`, `tool`, `result`, `agentStart`, `agentEnd`, `turnEnd`, `interrupt`, `model`, `effort` |
| `src/model.js` | A model id as a name and a tier (`claude-opus-5-5` → "Opus 5.5", tier 3), and effort levels in order (`EFFORT`: low 1 … max 5). To change the ranking, or add a model family, edit `TIERS` here; sizes and ring counts per tier are `MODEL_LOOK` in `media/tv-kit.js` |
| `src/plain.js` | Plain English for tool calls: what kind of window a call gets (`terminal`, `doc`, `code`, `sheet`, `image`, `web`), and each shell command's goal |
| `src/personas.js` | The thirteen personalities: stats, character (as told to Claude), greeting, and how stats set the pace. To add or change one, edit `PERSONAS` here, its colors in `media/tv-kit.css` (`body[data-look="…"]`), its face in `media/tv-kit.js` (`LOOKS`), and the `claudeViz.personality` list in `package.json` |
| `src/voice.js` | Decides when the personality speaks, keeps the plain-English log, builds the prompt, and turns Claude's reply into a `say` event |
| `src/claude.js` | The one place that calls the Claude API (through `@anthropic-ai/sdk`, loaded only when the voice first speaks) |
| `extension.js` | Follows the files as they grow (polling every 350ms), hosts the webviews, runs the session and personality pickers, and adds the voice's `say` events to the live session |
| `media/panel.js` | Turns events into scenes using the kit, runs replay, and draws the personality: its picker, its stats beside the hexagon, its remarks |
| `media/tv-kit.*` | The Thinking Visualizer kit, with additions: Claude Code tool personas, the terminal and document-sheet pieces (`TV.terminal`, `TV.termLine`, `TV.docSheet`), the hexagon's reading/typing eyes (`TV.setActivity`), `TV.setQuiet()` so replay can skip ahead without playing animations, and the personalities' looks (`TV.setLook`, `TV.LOOKS`) |

The Claude SDK is the extension's only package. `npm run deploy` installs it into the installed copy (`~/.vscode/extensions/…`), not into this folder. To run the extension from this folder instead (F5), run `npm install` here first; without it everything works except the voice, and the picker says so.

## Tests

Run `test\run.cmd` (or `npm test`). It uses Node if it's installed, otherwise the Node that ships inside VS Code.

| File | Checks |
| --- | --- |
| `test/plain.test.js` | Plain-English goals for shell commands, what each tool call is drawn as, and that secrets in commands never show |
| `test/model.test.js` | Model ids → names and tiers |
| `test/personas.test.js` | The personalities and their stats; that the settings, the looks and the faces list the same ones; how stats set the pace |
| `test/voice.test.js` | When the personality speaks and when it stays quiet, what Claude is told (and that tool inputs and results are not in it), the API request, and what happens with no key or an API error. Claude is a stand-in: no test calls the API |
| `test/transcript.test.js` | Finding sessions, titles, records → events, sub-agents, model changes, following files as they grow |
| `test/extension.test.js` | `extension.js` against a stand-in `vscode` API: the webview page and its CSP, following and pinning sessions, replay, the session picker, changing personality, the voice's remarks joining the live session, Mute, and storing an API key |
| `test/real-sessions.test.js` | Every transcript in `~/.claude/projects`, read-only: well-formed events in time order, and no raw command reaching the panel. Set `CLAUDE_VIZ_SKIP_REAL=1` to skip |
| `test/webview.test.js` | The real panel in headless Chrome (or Edge): live streaming, replay, interrupts, busy turns at 300px and 900px wide, reduced motion, every personality's look, stats and remarks, and every real session. Checks for page errors, leftovers, and pieces that overlap or leave the panel. Screenshots go to `%TEMP%\claude-viz-test-shots`, outside the project because some show real sessions |

## About the plain-English commands

Raw commands never reach the panel, not even in the timeline's details. For each shell command:

1. If Claude wrote a description for it (most commands have one, such as "Check npm install progress"), that is the goal.
2. Otherwise `src/plain.js` translates the command on your machine. It splits it into steps (`cd x; cat README.md; ls` becomes "Read README.md, then list the files in x"), skips housekeeping like `cd` and `echo`, and knows the common tools (git, npm, pip, python, node, docker, curl, PowerShell cmdlets, and so on). Anything it doesn't know becomes "Use the “tool” program".

The outcome is also given in plain words ("done · 14 lines of output", "ran into a problem", "now running in the background"), never the raw output.

## About thinking text

Claude Code stores thinking according to its display mode. In `summarized` mode the transcript holds real thinking summaries. In `updates` mode it holds occasional one-line progress notes. In `omitted` mode it holds no text at all. When there's no text, the bubble shows `thinking… 12s` with the particle flow.
