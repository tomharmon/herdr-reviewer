# reviewer

A [Herdr](https://herdr.dev) mod for reviewing what your coding agent
changed, the way you would review a pull request. Read the diff, leave
comments on lines, and send them all to the agent in the space as one
message.

![Reviewer](preview.png)

## Features

**Every changed file in one scrolling list.** Each file has a header that
sticks to the top while you read it. Click the eye to mark a file
reviewed: the eye fills in and the file folds away. A reviewed mark drops
by itself when that file's diff changes. The reset arrow beside the reviewed
count marks every file in the current review scope as not reviewed, without
removing draft comments. The copy icon after a path copies it.

**Diffs that are easy to read.** Syntax colors (One Dark Pro by default),
old and new line numbers side by side, and clear red and green rows.
Unchanged lines between changes fold into one row: the arrows in its gutter
show 15 more lines up or down, and the row names the function the next
change is in. *Full file* in the toolbar opens every fold in the file you
are reading.

**Unified or split view.** The toggle in the toolbar puts old lines on the
left and new lines on the right, removed and added lines paired up.

![Split view](screenshots/split-view.png)

**Comments on any line or range.** Click a line, or drag across several,
and the comment box opens right under them. Enter starts a new line,
Cmd-Enter saves, Esc cancels.

![Comment box](screenshots/comment-box.png)

Saved comments are cards under their lines. Each has a fold toggle, a
pencil to edit, and a red trash can you hold to delete. Files with draft
comments show a count in the file tree; click it to jump to the first one.
Drafts survive restarts and stay with you across every diff view: comments
made on individual commits stay anchored (or appear under *Comments from
other views* when their file or lines aren't in the shown diff) when you
switch commits or switch back to *vs main* or *Uncommitted*.

**Choose what to review.** *Uncommitted* (working tree against `HEAD`),
*Last commit*, *vs main* (everything since the branch left its base), or
any combination of commits from the list. Tick whichever commits you want
to review together — they don't have to be consecutive.

![Scope picker](screenshots/scope-picker.png)

**Send the review to the agent.** *Submit review* opens a dialog where you
pick the agent, add an optional note, and send with Cmd-Enter. Press Y (or
click Copy) to copy the review instead.

![Submit review](screenshots/send-dialog.png)

The agent gets plain text in the format of
[herdr-reviewr](https://github.com/persiyanov/herdr-reviewr), one block per
comment:

```
Worktree: /path/to/repo
Reviewing: all changes on branch my-feature since it left origin/main …

src/app.js:40-42
+  const user = await load(id);
+  if (!user) return null;
+  return render(user);
Return a 404 here instead of null?
```

**Ask about lines without a review.** Right-click a line, or drag with the
right button across several, to ask the agent about just those lines. With
no agent running, Send starts your most-used one in a new tab.

## Install

1. Run `scripts/install.sh`. It copies `mods/reviewer/` and
   `mods/tabs-reviewer/` into `~/.config/herdr-app/mods/` (or
   `$HERDR_APP_HOME/mods/`) and runs `herdr-app check` on both. Don't
   symlink them: Herdr loads a linked folder but never reloads it.
2. With Herdr open, the script also swaps your layout's tab bar for
   `tabs-reviewer`, Herdr's tab bar with a Changes button that opens
   Reviewer. Herdr's own layouts are read-only, so on one of those (such as
   `main`) it clones the layout as `<name>-reviewer` and switches to it.
   Pass `--no-layout` to skip this step.
3. Run the script again after each update.

To swap the tab bar by hand: in your own layout (clone a shipped one with
`herdr-app do layout.clone '{"name":"main","as":"main-reviewer"}'`),
replace the `tabs` block's mod with `tabs-reviewer`.

Reviewer runs `git`, plus Herdr's `hc` to send messages, and reads files in
the repo it shows. It needs nothing else installed.

## Where it opens

- **Changes** in the tab bar opens Reviewer to the right of the focused
  pane, and lights up while the tab has a review. Click it again to close
  the review.
- **Own tab** in Reviewer's toolbar moves the review into a full-width tab
  of its own. There the button reads **Back to ‹tab›** and puts it back.
  The move keeps your drafts, reviewed marks and scope.
- A Reviewer pane reviews the repo of its own tab.

Reviewer also works as a layout block or a dialog. To open it as a dialog,
bind a key in `keys.json`, such as `"cmd-r": "mod.open:reviewer"`.

## Commands and props

None are bound by default; bind the ones you want in `keys.json`.

| Command | Does |
|---|---|
| `reviewer.submit` | Submit the repo's draft comments |
| `reviewer.ask` | Ask the agent about the whole open diff |
| `reviewer.clear` | Discard the repo's drafts |
| `reviewer.scope` | Cycle Uncommitted, Last commit and vs main |
| `reviewer.full` | Show or fold the unchanged lines of the file in view |
| `reviewer.split` | Switch between the unified and the split view |
| `reviewer.wrap` | Turn wrapping of long lines off or on |
| `reviewer.side` | Put the file tree on the left or the right |
| `reviewer.tab` | Move the review into its own tab, or back |

Block props: `palette` (`one-dark-pro`, `dark-plus` or `theme` for your
terminal colors), `font_size`, `tree_side` (`left` or `right`), and `base`
(the branch *vs main* compares against; by default `origin/HEAD`, else
`main`, else `master`, using `origin/<base>` when it exists).

## Open a file from another mod

Set a one-shot request with Herdr's `setShared`, then show Reviewer:

```js
setShared("reviewer.open", {
  id: `${Date.now()}-${Math.random()}`,
  at: Date.now(),
  path: "/absolute/path/to/repo/src/file.js", // or the repo folder itself
  on: null,        // a remote machine's ID; null for this one
  ref: "abc1234",  // optional: review this commit on its own
});
```

Reviewer selects the file once it has refreshed. A request for another repo
waits up to 30 seconds for Reviewer to show that repo, then is dropped. A
`ref` that isn't in the repo leaves the scope as it was and shows a message.

## Versions

The version is the `version` field in `mods/reviewer/mod.json`; each release
is tagged `v<version>`. Quote that field when reporting a problem. Version
0.15.0 was tested with `herdr-app` 0.1.21 and herdr-core (`hc`) 0.1.23
(`herdr` is not installed on the test machine).

Regression tests: `node --test tests/*.test.cjs` (Node.js 18 or newer).
Synthetic loader/layout benchmark: `node scripts/benchmark.cjs [baseline-revision]`.
It excludes real Git/file I/O, syntax highlighting, and native UI latency.

`RECIPE.md` is the full brief this mod was built from: an agent with an
empty folder can rebuild it from there.

## License

MIT, see [LICENSE](LICENSE). Reviewer started as a clone of Herdr's shipped
`changes` and `tabs` mods (Apache-2.0) and uses Lucide icons (ISC); see
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).
