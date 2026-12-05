# Developing Handoff Board

Orca loads the TypeScript as written; there is no build step and nothing to install. You need
Orca 1.4.274 or newer, Node 22.18 or newer on `PATH`, and Chrome for the browser tests.

## Load a checkout into Orca

```sh
git clone https://github.com/rickyking/orca-tasks.git
cd orca-tasks
orca plugin dev load .
```

**A development copy uses your real task list.** Its worker reads and writes `~/.orca-tasks`,
migrates the file to its own schema when it starts, and installs its CLI at
`~/.orca-tasks/bin/orca-tasks`, like the installed plugin. Copy `~/.orca-tasks` somewhere first
if you are trying out unreleased changes.

The first load stops with `approval_required`: the plugin runs a worker (`trusted-worker`), so
Orca lists what it would be granted and prints a fingerprint. Read it, then approve:

```sh
orca plugin dev load . --approve <fingerprint>
orca plugin open local.agent-tasks    # show the panel in the right sidebar
```

The folder loads as `local.agent-tasks`, beside (not instead of) an installed
`rickyking.agent-tasks`; disable one of them while you use the other, or both act on the same
files. Orca reloads it when files change. To take it out again: `orca plugin dev unload .`, or
Settings → Plugins → **Development folders…**. `orca plugin dev watch .` loads the folder and
streams its logs and reloads until Ctrl-C.

## Tests

```sh
npm test                    # store, CLI, merge, project send, send form, send menu and drag helper tests,
                            # plain Node (CI runs it); cli-install.test.ts installs the CLI as the
                            # plugin does and runs it from there; compat.test.ts runs the last v0.9
                            # tag's own code on what 1.0.0 writes (skipped without the tags, so CI
                            # fetches them)
npm run test:browser        # the sidebar and the board in headless Chrome, dragged with real
                            # mouse input over the DevTools protocol (CI runs it; skipped without
                            # Chrome; AGENT_TASKS_SHOTS=<dir> saves screenshots)
orca plugin test .          # all tests, including the worker over Orca's mock host (worker.test.ts
                            # needs it; CI has no Orca, so run it before a release)
orca plugin types . && npx -p typescript tsc -p .   # type-check against Orca's typings
orca plugin validate .
ORCA_TASKS_HOME=$(mktemp -d) orca plugin check .    # check the board's page
```

`orca plugin check` and `orca plugin test` start the worker; give `ORCA_TASKS_HOME` a temporary
folder so they leave `~/.orca-tasks` alone (the tests already do). Keep `.orca/` (generated
typings) out of commits; it is in `.gitignore`.

## Layout

```
assets/icon.png         the plugin icon, rendered from icon.svg by docs/listing/render.sh
assets/sidebar-icon.svg the sidebar icon, the path in the manifest's panel icon
bin/orca-tasks          the CLI, run from a checkout
docs/                   this file, the reference, the screenshots, and the plugin page's images (listing/)
src/
├── core/               shared by everything: types, days and times, the Simple Todo line
│                       format, pure task operations, statuses, checklists, sections, the
│                       orders (order.ts: manual, smart...), reminders (reminders.ts), bots
│                       (Orca's CLI), sending to a project (branches.ts reads a checkout's branches
│                       with git for a branch in place; send-prefs.ts keeps the send choices), merging, Triage with AI (ai-triage.ts), what the send forms
│                       send (send-input.ts), and the locked file store with its migration
├── cli.ts, cli-bin.ts  the CLI
├── worker.ts           requests from the sidebar and the board, file watching, inbox, status bar,
│                       reminders, bot chats, CLI install
├── board/              the sidebar panel (sidebar.html) and the board tab (board.html, a custom
│                       editor): one page, board.ts, in an isolated frame; drag.ts drags with
│                       pointer events; layout.ts has the board's layout rules by width;
│                       triage.ts the triage menu's one-click days and keys;
│                       review-keys.ts the Triage with AI review's keys; test/
│                       has the stand-in worker the browser test uses and
│                       the demo data for the screenshots
├── protocol.ts         the sidebar/board <-> worker requests
└── *.test.ts
```

## Screenshots

The README's screenshots and the plugin page's cover and screenshots (`docs/screenshots/`) come
from made-up tasks (`src/board/test/demo-data.ts`) shown by the stand-in worker in headless
Chrome, never from a real task list:

```sh
AGENT_TASKS_README_SHOTS=docs/screenshots npm run test:browser
```

The README's demo (`docs/screenshots/demo.gif`) is recorded from the same made-up tasks: a bot
adds three, one goes to Claude Code in a new worktree, and Triage with AI merges a duplicate. It
needs ffmpeg:

```sh
AGENT_TASKS_DEMO_GIF=docs/screenshots/demo.gif npm run test:browser
```

The plugin page's cover (`docs/screenshots/cover.png`) and its first four screenshots
(`docs/screenshots/listing-*.png`) are pages of `docs/listing/listing.html`: one self-contained
page at 1600 × 1000 that frames those screenshots with a headline and callouts, with the plugin
icon. It takes the plugin's name from `orca-plugin.json`. After changing it, the screenshots or
the icon, render them and `assets/icon.png` again in headless Chrome:

```sh
docs/listing/render.sh
```

## Releasing

1. Bump `version` in `orca-plugin.json` and `package.json`, and `VERSION` in `src/cli.ts` and
   `src/worker.ts` (`npm test` checks they agree and that `CHANGELOG.md` has the version).
2. Add the changes to `CHANGELOG.md`.
3. `npm run test:orca` passes (CI has no Orca, so it runs only here), `orca plugin validate .`
   passes, and `orca plugin inspect . --json` shows the access you expect. An update that adds
   a capability, command, panel, status bar item or event, points a status bar item at another
   command, or raises the execution profile, asks every user to approve it again.
4. Merge to `main`, then tag that commit and push the tag:
   `git tag -a v0.6.3 -m v0.6.3 && git push origin v0.6.3`. `orca plugin install
   rickyking/orca-tasks` installs the highest `vX.Y.Z` tag.
5. The repository needs the `orca-plugin` topic once
   (`gh repo edit rickyking/orca-tasks --add-topic orca-plugin`); the listing is at
   <https://orca.dev/plugins/rickyking/orca-tasks>.

The id is `agent-tasks` (ids starting `orca-` are reserved for Orca's own plugins), so it installs
as `rickyking.agent-tasks`. The manifest leaves out `publisher`: Orca takes it from the
repository owner.
