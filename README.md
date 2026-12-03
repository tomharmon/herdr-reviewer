# reviewer

A [Herdr](https://herdr.dev) mod that turns the shipped Changes panel into
a pull-request style review of your working tree. Diffs are syntax colored,
you click lines to leave comments, and "Submit review" sends every comment,
with the lines it is about, to the agent running in the space as one
message.

![reviewer](preview.png)

## What it does

- **Syntax-colored diffs** in One Dark Pro (or `dark-plus`, or your
  terminal theme's ansi colors), with old and new line numbers side by
  side and clearly tinted added and removed rows. A toggle in the header
  switches between the unified view and a split view, old on the left and
  new on the right (remembered).
- **The whole file, not just the hunks.** The unchanged lines between the
  changes are folded into one row each, like GitLab's: **↑** in its gutter
  shows the 15 lines over the code below, **↓** the 15 under the code
  above, and with 15 or fewer left a single **↕** shows them all (as does a
  click anywhere else on the row). The row names the function the next
  change is in, in place of git's `@@` header. Or turn on
  *Full file* in the header to scroll the whole file like an editor's diff
  view. It works on the file that fills most of the view and keeps your
  place.
- **Four review scopes**: *Uncommitted* (working tree vs `HEAD`),
  *Last commit* (that commit plus whatever is uncommitted), *vs main*
  (everything since the branch left its base, committed or not), or
  commits from the same list: the branch's own commits when it has left
  its base, else the last 100. Click a commit to review it on its own, or
  tick the checkboxes of several to review them together; ticking two
  ticks the ones between them too, like a pull request's commit range. A branch
  that has left its base opens in *vs main*; the choice is remembered per
  repo.

  ![Scope picker](screenshots/scope-picker.png)

- **Comments on lines, ranges and hunks.** Click a line to comment on it,
  or drag across lines and let go to comment on all of them. The box opens
  inline under them with just Add comment and Cancel. Saved comments sit
  under their lines as cards. The toggle at a card's left folds it to one
  line, the pencil at its right edits it, and holding the red trash deletes
  it. In the file tree,
  a file with draft comments shows their count; click it to jump to the
  first one.

  ![Comment box](screenshots/comment-box.png)

- **Inline draft comments** sit under their lines across any number of
  files, each file shows a badge with its count, and the header reads
  "Submit review · N". Drafts survive
  reloads and restarts, and each scope keeps its own set.

  ![Inline comments](screenshots/inline-comments.png)

- **Submit review** builds one message in the plain format of
  [herdr-reviewr](https://github.com/persiyanov/herdr-reviewr): a
  `Worktree:` line and what is reviewed, then per comment, sorted by file
  and line, a `path:3-7` line, the picked lines with their `+`/`-` signs,
  and the comment, a blank line between comments. It
  hands it to a send dialog where you pick the agent, add a note and send.

  ![Send dialog](screenshots/send-dialog.png)

- **Ask the agent about anything in the diff**, no review needed.
  Right-click a line to ask about it, or right-drag across lines and let
  go to ask about all of them, or run
  `reviewer.ask` to send the whole open file's diff. The same dialog
  opens with the lines attached, you type your question, and it lands in
  the agent's terminal as one message. With no agent in the space it
  starts the most-used installed agent on that space’s machine in a new tab
  with the text. If no agent is installed or discovery fails, the dialog
  keeps your text and shows an error.

  The agent gets the whole review as one message, each comment with the
  lines it is about, and the drafts are cleared.

  ![The review in the agent's terminal](screenshots/review-in-agent.png)

The file list and diff of the shipped panel stay; its commit box is gone,
since Reviewer is for reviewing, not committing.

## Install

1. Run `scripts/install.sh`. It copies `mods/reviewer/` and
   `mods/tabs-reviewer/` into `~/.config/herdr-app/mods/` (or
   `$HERDR_APP_HOME/mods/`) and runs `herdr-app check` on each copy. Without
   the script: copy both folders by hand and run `herdr-app check` on them.
   Don't symlink them; Herdr loads a linked folder but never reloads it.
2. With Herdr open, the script then swaps the shown layout's tab bar (the
   `tabs` block) for `tabs-reviewer`: Herdr's tab bar with one change, its
   Changes button opens Reviewer as a pane. Herdr's own layouts are
   read-only, so if you are on one (such as the default `main`) the script
   clones it as `<name>-reviewer` and switches to it; the clone keeps your
   sizes and look. A layout you cloned yourself is edited in place. Pass
   `--no-layout` to skip this step.
3. Run the script again after each update or checkout; Herdr reloads the
   mods in place.

Without the script, or with Herdr closed, do step 2 by hand: in your own
layout (`herdr-app do layout.clone '{"name":"main","as":"main-reviewer"}'`
if you are on a shipped one), replace the `tabs` block's mod with
`tabs-reviewer`. Herdr never overwrites either mod, since they are clones of
its shipped `changes` and `tabs` mods rather than the shipped mods.

## Where it opens

The review belongs to a tab, like any pane:

- **Changes** (in the tab bar) splits Reviewer in to the right of the pane
  you have focused, and lights up while the shown tab has a review. Click it
  again to close the review.
- **Own tab** (in Reviewer's toolbar) moves the review into a tab of its
  own, called Review, for a full-width look. There the button reads **Back
  to ‹tab›**: it puts the review back beside the pane it left, closes the
  Review tab and shows the old tab, laid out as before. While the review is
  away, Changes stays lit in the old tab and takes you to it; in the Review
  tab it goes back. The move keeps your drafts, reviewed marks and scope, and
  reopens on the file you were at. `reviewer.tab` does the same as the
  button.
- A Reviewer pane reviews the repo of its own tab: the terminal you last
  focused there, else the one it opened beside.

In a pane, Herdr draws the frame: the header names it *Changes* and holds the
split, zoom and close buttons (zoom shows only the review in its tab, and
back). Reviewer still works as a layout block (the side panel) or a dialog,
where it draws its own frame. To pop it up as a dialog, bind a key in
`keys.json`: `"cmd-r": "mod.open:reviewer"`. The same key and Esc close it,
and it closes itself once a review or question is
sent. From a script, `herdr-app do pane.split '{"direction":"right","mod":"reviewer","props":{"as":"pane"}}'`
opens it as the Changes button does.

All changed files scroll in one list, like a GitHub or GitLab review: each
file has a header (click it to fold the file; the copy icon after the path
copies the path) that sticks to the top while
you scroll through that file and is pushed off by the next one, and the tree
jumps to a file. Click the eye in a file's header or its tree row to mark
it reviewed: the eye fills in, the diff folds to the header, and a folder
whose files are all reviewed folds in the tree. A reviewed mark is kept
with the file's diff and drops by itself when that diff changes. Marks are
per repo and scope.

The changed files show as a folder tree (single-child folder chains are one
row); in a view 900px wide or more the list is a column beside the diff.
Reviewer is focusable: `cmd-alt-arrows` (`pane.go`) move the keyboard
in and out of it like a terminal pane, and clicking it takes focus; the border
turns to the accent color while it holds the keyboard.
Long diff lines wrap (`reviewer.wrap` toggles). Untracked files show their
line count on every refresh, the diff opens on the file you picked last in
the repo. *vs
main* compares against `origin/<base>` when it exists, like a pull request.

Or ask the agent in your Herdr window to add
`herdr.dev/mods/vytasgavelis/reviewer`; the steps are in Herdr's
`AGENTS.md`. Those steps only copy the folder, so ask it to copy
`tabs-reviewer` too and swap the `tabs` block as above. Both mods have
`"place": "none"`: Herdr can't dock a new mod into a shipped layout, and
in a personal one it would dock at the window's edge.

The mod runs `git` and `hc` (Herdr's terminal core) and reads files under
the repo it shows. It needs nothing else installed: the send dialog is the
mod opened as an overlay of itself.

## Versions

The mod's version is the `version` field in `mods/reviewer/mod.json`, and
each release is tagged `v<version>` in this repo. Installed copies carry no
git history, so quote that field when reporting a problem. Version 0.13.0 was
last tested on Herdr 0.1.18 (`herdr-app` 0.1.18, `herdr` 0.9.5).

## Commands and props

Bind these in `keys.json` if you want keys for them (none are bound by
default):

| Command | Does |
|---|---|
| `reviewer.submit` | Submit the shown scope's draft comments |
| `reviewer.ask` | Ask the agent about the whole open diff |
| `reviewer.clear` | Discard the shown scope's drafts |
| `reviewer.scope` | Cycle Uncommitted, Last commit and vs main |
| `reviewer.full` | Show or fold the unchanged lines of the file most in view (*Full file*) |
| `reviewer.wrap` | Turn the wrapping of long diff lines off or on |
| `reviewer.split` | Switch between the unified and the split view |
| `reviewer.side` | Put the file tree on the left or the right of the diff |
| `reviewer.tab` | Move the review into a tab of its own, or back beside the pane it left |

Block props: `palette` (`one-dark-pro`, `dark-plus` or `theme`),
`font_size` (overrides the diff's size), `tree_side` (`left`, the default, or
`right`: where the file tree sits in a wide view), `base` (the branch *vs main*
compares against; default `origin/HEAD`, else `main`, else `master`; the
ref used is `origin/<base>` when that exists, else the local branch).

## Open a file from another mod

Write a one-shot request with Herdr's `setShared`:

```js
setShared("reviewer.open", {
  id: `${Date.now()}-${Math.random()}`,
  at: Date.now(),
  path: "/absolute/path/to/repo/src/file.js",
  on: null, // Remote machine ID for remote files; null for local files.
  ref: "abc1234", // Optional: review this commit on its own first.
});
```

`path` may also be the repository folder itself, to open Reviewer on the
repo without selecting a file (useful with `ref`). `ref` is anything
`git rev-parse` resolves to a commit (a hash, a tag, `HEAD~2`); it switches
the scope to that commit, as picking it from the scope list would. A `ref`
that isn't in the repo leaves the scope as it was and shows a message.

Then reveal Reviewer's block using `layout.select` and `layout.show`.
Reviewer selects the file and loads its diff after refreshing, including when
a refresh is already running. The request is consumed once; opening
the same file again keeps its diff open. A newer request survives an older
refresh. A request for another repository or machine waits until the
reviewer shows that repository, for up to 30 seconds; after that it is
dropped, as is one without `at`.

The focused pane must already be in the target repository and machine.
Without `ref`, the current review scope stays selected; draft comments are
preserved either way.
If the requested file has no diff in that scope, or falls outside the first
1,000 files, Reviewer shows a message instead of an unrelated diff.

## Recipe

`RECIPE.md` is the brief this mod was built from: an agent with an empty
folder can rebuild it from there.

## License

MIT, see [LICENSE](LICENSE). The mod started as a clone of Herdr's shipped
`changes` mod (Apache-2.0) and uses Lucide icons (ISC); see
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).
