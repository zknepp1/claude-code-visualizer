# Claude Thinking Visualizer

**Stop reading scrolling text. Watch a hexagon with opinions do your coding instead.**

This VS Code extension turns a Claude Code session into a little animated show. Claude is a hexagon with eyes. It thinks, types, reads files, sends helpers off on errands, and every few seconds it tells you what it is up to, in the voice of whichever character you picked. All thirteen of them judge your code. Some are nicer about it than others.

![The thirteen personalities: a wizard, a cheerleader, a grumpy old man, a teenager, a yoga teacher, a private eye, a pirate, an android, a grandma, an anxious mom, a Victorian ghost, an evil mastermind and a holy man, each drawn as a hexagon](media/readme/cast.png)

> **Sassy 16-year-old:** Ugh, fine, I fixed panel.js. That function was a mess. You're welcome.
>
> **Sweet grandma who keeps feeding you:** The tests pass, dear. It's lovely, but it wants a few more. Have a cookie.
>
> **Monologuing evil mastermind:** Excellent. panel.js is finally worthy of my plan. Phase two begins!

## Install it (about a minute)

You need three things first:

- **VS Code** 1.85 or newer
- **Node.js** with npm (any recent version)
- **Claude Code**, since that is whose sessions you will be watching

Then:

```bash
git clone https://github.com/zknepp1/claude-code-visualizer.git
cd claude-code-visualizer
npm run deploy
```

You should see something like this:

```text
Installed the Claude SDK into the deployed copy.
Deployed claude-thinking-visualizer 0.1.0 -> ~/.vscode/extensions/local-dev.claude-thinking-visualizer-0.1.0
Now run "Developer: Reload Window" in VS Code.
```

Last step: in VS Code, open the command palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on a Mac) and run **Developer: Reload Window**. A hexagon with eyes appears in the Activity Bar. Click it.

`npm run deploy` copies the extension into `~/.vscode/extensions`, which is where the regular VS Code looks. It is not on the Marketplace.

### Update it

```bash
git pull
npm run deploy
```

Then **Developer: Reload Window** again.

### Run it from this folder instead (for tinkering)

```bash
npm install
```

Open the folder in VS Code and press `F5`. A second VS Code window opens with the extension loaded from your working copy. Skip `npm install` and everything still works except the voice, and the picker tells you so.

### Remove it

Delete the folder `npm run deploy` printed, then reload the window:

```bash
rm -rf ~/.vscode/extensions/local-dev.claude-thinking-visualizer-0.1.0
```

```powershell
Remove-Item -Recurse -Force "$HOME\.vscode\extensions\local-dev.claude-thinking-visualizer-0.1.0"
```

## Give it a voice

The animation works out of the box. The talking needs a Claude API key, because each report is written by Claude. Pick whichever of these is easiest:

**From VS Code** (stored in VS Code's secret storage): open the command palette and run

```text
Claude Visualizer: Set the API Key for the Voice…
```

**From your environment** (restart VS Code afterwards):

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
```

```powershell
setx ANTHROPIC_API_KEY "sk-ant-..."
```

**Already signed in with `ant auth login`?** Then there is nothing to do.

No key? The picker says "The voice needs a Claude API key" and shows an **Add key…** button. Everything else keeps working. What the voice costs and what it sends is spelled out [below](#the-voice-needs-the-claude-api).

## Your first five minutes

1. Click the **hexagon with eyes** in the Activity Bar. Drag the view into the secondary side bar if you want it next to the Claude Code chat.
2. Ask Claude Code to do something in this workspace. The view follows the newest session by itself (**LIVE**).
3. Click the bar under the header and **pick a personality**. It says hello. The whole panel changes color.
4. Press **Replay** to watch the session again from the start. Pause it, run it at 1× to 10×, or scrub. Hover a timeline step and press ⤺ to restart from there.
5. **Sessions…** lists sessions from any project, to replay or follow live.
6. **Clear** wipes the picture (chat, stage and timeline) and keeps following. The transcript is untouched, **Replay** still plays the whole session, and reloading the window brings it all back.

![The panel with the Sassy 16-year-old picked: the personality picker, a speech bubble over the hexagon, its five stats, a terminal window and the timeline](media/readme/panel.png)

The picker shows three rows of choices at a time and scrolls for the rest. Click the bar again to fold it away and give the room back to the stage. **Mute** keeps the look and silences the reports.

Everything in the command palette:

| Command | What it does |
| --- | --- |
| `Claude Visualizer: Open in Editor Tab` | A bigger view, in an editor tab |
| `Claude Visualizer: Pick a Personality…` | Change who is judging your code |
| `Claude Visualizer: Replay or Follow a Session…` | The session list |
| `Claude Visualizer: Follow Newest Session` | Back to live |
| `Claude Visualizer: Clear the View` | What the Clear button does |
| `Claude Visualizer: Set the API Key for the Voice…` | Store a key for the reports |

## Meet the cast

Each personality is a stereotype, named for exactly what it is. Each one has its own colors, backdrop, face, stats and way of passing judgment. The verdict is always on the code, never on you.

The last column is the sort of thing each one says. Real reports are written live about your actual session, so yours will differ.

| | Who | How it judges your code | The sort of thing it says |
| --- | --- | --- | --- |
| ◈ | **Wise old wizard** | Weighs every line like a spell | "I have read panel.js. The spell holds, though whoever cast that loop was in a hurry." |
| ★ | **Over-caffeinated cheerleader** | Scores your code a ten, loudly | "TESTS PASS! panel.js gets a TEN! Best function I have seen all day!" |
| ◑ | **Grumpy old man who doesn't buy it** | Will believe it when the tests pass | "Tests pass. Fine. I still don't trust that regex, and nobody has checked the edge cases." |
| ✸ | **Sassy 16-year-old** | Rolls their eyes at your code | "Ugh, fine, I fixed panel.js. That function was a mess. You're welcome." |
| ◯ | **Laid-back yoga teacher** | Feels how your code flows | "The tests pass. The code breathes easier now." |
| ◉ | **Hard-boiled 1940s private eye** | Treats your code as a suspect | "The test's alibi checked out. That left panel.js, and panel.js looked nervous." |
| ☠ | **Gruff pirate captain** | Checks your code for leaks | "I've patched the leak in panel.js, a sorry bit of planking, and I'm running the tests now." |
| ⊡ | **Monotone, literal-minded android** | Measures your code, to the decimal | "I edited 1 file. 27 tests passed in 4.1 seconds. Assessment: acceptable." |
| ✿ | **Sweet grandma who keeps feeding you** | Loves your code, wants more tests | "The tests pass, dear. It's lovely, but it wants a few more. Have a cookie." |
| ☂ | **Overprotective, anxious mom** | Frets over every edge case | "It passed! Oh, thank goodness. But did anyone try it with an empty file?" |
| ☾ | **Dramatic Victorian ghost** | Swoons over your tangled code | "Alas! A forgotten to-do in panel.js, abandoned these many years. I have laid it to rest." |
| ♛ | **Monologuing evil mastermind** | Is your code worthy of the plan? | "Excellent. panel.js is finally worthy of my plan. Phase two begins!" |
| ✠ | **Solemn holy man who blesses everything** | Forgives your code its bugs | "The tests have passed; let us quietly rejoice. I forgive panel.js its stray semicolon." |

### The stats are not decoration

Every personality has five stats from 0 to 100, shown as bars beside the hexagon. They decide how it actually behaves.

| | Who | Setting | Debugging | Patience | Chaos | Wisdom | Snark | Reports about every | Looks like |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ◈ | Wise old wizard | `sage` | 70 | 90 | 10 | 95 | 15 | 15s | Violet. A pointed hat with a gold star, half-moon glasses, a long white beard |
| ★ | Over-caffeinated cheerleader | `hype` | 40 | 35 | 60 | 30 | 5 | 6s | Pink, a warm glow. Wide eyes, a smile, a bow, pom-poms, sparkles |
| ◑ | Grumpy old man who doesn't buy it | `skeptic` | 95 | 55 | 15 | 65 | 90 | 10s | Steel blue on graph paper. Heavy eyelids, bushy white eyebrows, a frown |
| ✸ | Sassy 16-year-old | `gremlin` | 55 | 5 | 100 | 15 | 60 | 4s | Lime on diagonal stripes. Headphones, one raised eyebrow, a bubble of gum |
| ◯ | Laid-back yoga teacher | `zen` | 35 | 100 | 0 | 80 | 0 | 16s | Sand, a low sun. Half-closed eyes, a headband with a lotus |
| ◉ | Hard-boiled 1940s private eye | `detective` | 90 | 60 | 20 | 70 | 45 | 11s | Amber lamplight through window blinds. A fedora pulled low |
| ☠ | Gruff pirate captain | `captain` | 50 | 30 | 70 | 40 | 50 | 6s | Teal over waves. A bandana, an eyepatch, a crooked grin |
| ⊡ | Monotone, literal-minded android | `robot` | 85 | 70 | 0 | 40 | 10 | 12s | Cyan on a board of dots. An antenna with a blinking light, a visor |
| ✿ | Sweet grandma who keeps feeding you | `nana` | 30 | 85 | 15 | 75 | 5 | 14s | Peach on a checked tablecloth. A hair bun, round gold glasses, a cookie |
| ☂ | Overprotective, anxious mom | `worrier` | 80 | 20 | 45 | 30 | 0 | 5s | Pale yellow under storm clouds. Bobbed hair, worried eyebrows, a drop of sweat |
| ☾ | Dramatic Victorian ghost | `ghost` | 60 | 75 | 30 | 70 | 35 | 12s | Ice white in fog. A tilted top hat, a sheet with a scalloped hem, hollow eyes |
| ♛ | Monologuing evil mastermind | `villain` | 65 | 40 | 55 | 50 | 80 | 7s | Magenta on black, lit from below. A monocle, a curled mustache, a high collar |
| ✠ | Solemn holy man who blesses everything | `pope` | 45 | 95 | 5 | 90 | 0 | 15s | White and gold, light from above. A tall mitre |

- **Patience** and **Chaos** set the time between reports while Claude works: 4s + 0.12s per point of Patience − 0.03s per point of Chaos, kept between 4s and 18s. Each report covers everything since the one before, so a patient personality says more at once, less often. Chaos also makes the timing irregular (each gap is stretched or squeezed by up to half, by chance).
- **Debugging** of 70 or more means it reports a failure the moment it happens. The others get to it when their next report is due.
- All five are given to Claude with the personality's character, so the tone of a report matches the numbers on screen: **Wisdom** steps back to say what a step is for, **Snark** teases the code (never you), **Chaos** wanders.
- Whatever the stats, it tells you when a turn ends (your move) and when Claude asks you a question.

The **Setting** column is the value to use in `settings.json`. The values kept their short names so nobody has to type "Solemn holy man who blesses everything" into a config file.

## What you are looking at

- **The hexagon** is Claude. Its eyes look at whatever it is waiting on, and its glow grows the longer it has been thinking. When windows and cards come and go, everything glides to its new place instead of jumping.
- **Its size is the model.** A bigger model is a bigger hexagon with a wider, brighter aura that slowly breathes, and its name is written underneath: Haiku is small and faint, Sonnet is soft, Opus is larger and strong, and Fable is the largest, with an aura that drifts between colors. Change model with `/model` and the hexagon grows or shrinks on the spot. Sub-agents stay small but carry their own model's aura.
- **Its pulse is the effort level.** The level shows beside the name ("Opus 5.5 · high"). While Claude thinks, the wave going out from its outline is slow and faint at low, and quicker, bolder and further-reaching with each level up to max. A turn boosted for one turn (by "ultrathink", say) reads "max (this turn)" and pulses white. Effort comes from each reply, so a change shows on Claude's next reply.
- **Thought bubbles** show Claude's latest thinking. When Claude writes to you, the bubble switches to that, and when you send a prompt it shows yours. With the voice on, the personality's report takes the bubble's place.
- **Thinking tokens**: each Thought in the timeline shows how long it took and how much Claude really thought ("2.5s · 1.4k tokens"), since a high setting doesn't mean every thought is long.
- **The terminal**: every shell command goes into one terminal window under Claude. It types the *goal* of the command in plain English ("Install the project's packages", not `npm ci --prefer-offline`), eyes on the keys, and the outcome appears underneath ("✓ done · 14 lines of output · 6.0s"). The window goes back into Claude when the turn ends, or after 25 seconds without a command.
- **Documents**: each file or page Claude reads pops out as a sheet whose lines light up while Claude's eyes sweep along them. Documents, code, spreadsheets, web pages and images each have their own look. A sheet stays up at least 1.6 seconds, so even an instant read is visible, then flies back in.
- **Tool cards**: every other tool call pops out as a card, glows green (worked) or red (failed), and flies home.
- **Small colored hexagons** are sub-agents. Each shows what it is doing right now and flies home when it finishes.
- **The timeline** lists every step with how long it took. Click one to see its input and output.

## Settings

| Setting | What it does |
| --- | --- |
| `claudeViz.personality` | Who is judging your code: one of the Setting values [above](#the-stats-are-not-decoration). Default `sage` |
| `claudeViz.voice` | Let the hexagon report what Claude is thinking and doing, in character (default on). Off keeps the look and the stats, shows Claude's thoughts as written, and sends nothing anywhere |
| `claudeViz.voiceModel` | The Claude model that writes the reports: `claude-haiku-5-5` (default), `claude-sonnet-5-5`, `claude-opus-5-5` or `claude-fable-5-2` |
| `claudeViz.followAllProjects` | Follow the newest session from any project, not just the folders open in this window |

For example, to be judged by a teenager, cheaply:

```json
{
  "claudeViz.personality": "gremlin",
  "claudeViz.voice": true,
  "claudeViz.voiceModel": "claude-haiku-5-5"
}
```

## How the voice works

The hexagon is Claude, and the personality is how it talks. Every few seconds while Claude works, its thoughts and steps since the last report (files opened, commands run, what passed and what failed) are retold in the first person, in character, with a verdict on the code. The verdict is drawn from the same log as the rest of the report, so a personality is told not to invent a flaw the log doesn't show.

A report shows as a bubble over the hexagon, under the personality's name and in its color, and as a step in the timeline. While one is being written the chat shows thinking dots, and each thought as Claude wrote it is still its own **Thought** step in the timeline (click it to read it).

The reports are a retelling by a second, small model, so they can drop or soften a detail; the timeline is the record. If a report can't be written (an API error, or the model has nothing to add), the thoughts it would have covered are in the timeline only. With the voice muted, without a key, or paused after an error, thoughts show in the chat as Claude wrote them. Picking a personality makes it say hello (a fixed line, not an API call). Reports are made for the live session only: a replay plays the transcript, which has none, so it shows the thoughts themselves.

### The voice needs the Claude API

Everything else in the visualizer runs on your machine. The reports are the exception: each one is written by Claude through the Claude API, so the voice needs credentials, costs a little, and sends something off your machine.

- **Credentials**: it uses what the Claude SDK finds by itself (`ANTHROPIC_API_KEY`, or an `ant auth login` sign-in), or a key you store with `Claude Visualizer: Set the API Key for the Voice…` (kept in VS Code's secret storage; a stored key wins over the environment). If the key in `ANTHROPIC_API_KEY` is refused, it uses your `ant auth login` sign-in instead (the SDK alone would stop at the refused key).
- **What is sent** with each report: the personality's character and stats, the workspace folder's name and the session's title, what it already said, and up to 24 lines of a plain-English log (what is new since the last report, and a few lines before that): excerpts of your prompt (up to 400 characters), of Claude's thoughts (up to 600 characters each) and of its replies (up to 320), file names, each command's plain-English goal, and short outcomes ("That failed (Bash): ran into a problem"). **Not sent**: raw commands, command output, tool inputs, file contents. Claude's thoughts can themselves mention what is in a file, and such a mention is sent as part of the excerpt.
- **Cost**: one small request per report (a prompt of one to two thousand tokens, an answer of a sentence or two, low effort), every 4 to 18 seconds while Claude works. That is why the default model is Haiku 5.5 ($0.10 per million tokens in, $0.50 out). Estimated from the list prices, not measured: well under a tenth of a cent per report on Haiku 5.5, so some tens of cents for an hour of non-stop work; Opus 5.5 ($4 / $20) costs 40 times as much, about a cent per report. It reports only while Claude is working or a turn has just ended, and only while a visualizer view is on screen.
- **Off switch**: **Mute** in the picker, or the `claudeViz.voice` setting.

## Under the hood

It reads only the transcripts Claude Code already writes to `~/.claude/projects/<project>/<session>.jsonl`. Sub-agents come from `<session>/subagents/agent-*.jsonl`, and the matching `.meta.json` file links each one to the `Agent` call that started it. There are no hooks and no changes to Claude Code's settings. Nothing leaves your machine except what the voice sends to the Claude API ([above](#the-voice-needs-the-claude-api)); with the voice muted, nothing does.

| File | Role |
| --- | --- |
| `src/transcript.js` | Parses transcript records into events: `prompt`, `thinking`, `text`, `tool`, `result`, `agentStart`, `agentEnd`, `turnEnd`, `interrupt`, `model`, `effort` |
| `src/model.js` | A model id as a name and a tier (`claude-opus-5-5` → "Opus 5.5", tier 3), and effort levels in order (`EFFORT`: low 1 … max 5). To change the ranking, or add a model family, edit `TIERS` here; the size per tier is `MODEL_LOOK` in `media/tv-kit.js`, and the aura per tier is `.tv-hex[data-tier="…"]` in `media/tv-kit.css` |
| `src/plain.js` | Plain English for tool calls: what kind of window a call gets (`terminal`, `doc`, `code`, `sheet`, `image`, `web`), and each shell command's goal |
| `src/personas.js` | The thirteen personalities: name (the stereotype it plays), stats, character (as told to Claude, with how it judges the code), greeting, and how stats set the pace |
| `src/voice.js` | Decides when the personality reports, keeps the plain-English log, builds the prompt, marks the thoughts a report will retell (`told`), and turns Claude's reply into a `say` event |
| `src/claude.js` | The one place that calls the Claude API (through `@anthropic-ai/sdk`, loaded only when the voice first speaks) |
| `extension.js` | Follows the files as they grow (polling every 350ms), hosts the webviews, runs the session and personality pickers, and adds the voice's `say` events to the live session |
| `media/panel.js` | Turns events into scenes using the kit, runs replay, and draws the personality: its picker, its stats beside the hexagon, its reports |
| `media/tv-kit.*` | The Thinking Visualizer kit, with additions: Claude Code tool personas, the terminal and document-sheet pieces (`TV.terminal`, `TV.termLine`, `TV.docSheet`), the hexagon's reading/typing eyes (`TV.setActivity`), `TV.setQuiet()` so replay can skip ahead without playing animations, and the personalities' looks (`TV.setLook`, `TV.LOOKS`) |
| `scripts/deploy.js` | What `npm run deploy` runs: copies the extension into `~/.vscode/extensions` and installs the Claude SDK there |

The Claude SDK is the extension's only package. `npm run deploy` installs it into the installed copy, not into this folder, so this folder stays small.

### Add your own personality

Four places, and a test that fails if they disagree:

1. `PERSONAS` in `src/personas.js`: its id, name, glyph, tagline, stats, character and greeting.
2. `body[data-look="<id>"]` in `media/tv-kit.css`: its colors and backdrop.
3. `LOOKS` in `media/tv-kit.js`: its face, as SVG drawn in the hexagon's own units (48 across, centered on 0,0; the eyes sit at x ±7.5, y −1).
4. The `claudeViz.personality` lists in `package.json`.

Then `npm test`, `npm run deploy`, and reload the window.

## Tests

```bash
npm test
```

On Windows without Node on your PATH, `test\run.cmd` uses the Node that ships inside VS Code.

| File | Checks |
| --- | --- |
| `test/plain.test.js` | Plain-English goals for shell commands, what each tool call is drawn as, and that secrets in commands never show |
| `test/model.test.js` | Model ids → names and tiers |
| `test/personas.test.js` | The personalities and their stats; that the settings, the looks and the faces list the same ones; how stats set the pace |
| `test/voice.test.js` | When the personality reports and when it stays quiet, which thoughts it marks as retold, what Claude is told (and that tool inputs and results are not in it), the API request, and what happens with no key or an API error. Claude is a stand-in: no test calls the API |
| `test/transcript.test.js` | Finding sessions, titles, records → events, sub-agents, model changes, following files as they grow |
| `test/extension.test.js` | `extension.js` against a stand-in `vscode` API: the webview page and its CSP, following and pinning sessions, replay, the session picker, changing personality, the voice's reports joining the live session, Mute, and storing an API key |
| `test/real-sessions.test.js` | Every transcript in `~/.claude/projects`, read-only: well-formed events in time order, and no raw command reaching the panel. Set `CLAUDE_VIZ_SKIP_REAL=1` to skip |
| `test/webview.test.js` | The real panel in headless Chrome (or Edge): live streaming, replay, interrupts, busy turns at 300px and 900px wide, reduced motion, every personality's look, stats and reports, and every real session. Checks for page errors, leftovers, and pieces that overlap or leave the panel. Screenshots go to `%TEMP%\claude-viz-test-shots`, outside the project because some show real sessions |

## Good to know

### Commands are shown in plain English

Raw commands never reach the panel, not even in the timeline's details. For each shell command:

1. If Claude wrote a description for it (most commands have one, such as "Check npm install progress"), that is the goal.
2. Otherwise `src/plain.js` translates the command on your machine. It splits it into steps (`cd x; cat README.md; ls` becomes "Read README.md, then list the files in x"), skips housekeeping like `cd` and `echo`, and knows the common tools (git, npm, pip, python, node, docker, curl, PowerShell cmdlets, and so on). Anything it doesn't know becomes "Use the “tool” program".

The outcome is also given in plain words ("done · 14 lines of output", "ran into a problem", "now running in the background"), never the raw output.

### Sometimes there is no thinking text

Claude Code stores thinking according to its display mode. In `summarized` mode the transcript holds real thinking summaries. In `updates` mode it holds occasional one-line progress notes. In `omitted` mode it holds no text at all. When there's no text, the bubble shows `thinking… 12s` with the particle flow.

## License

MIT. See [LICENSE](LICENSE).
