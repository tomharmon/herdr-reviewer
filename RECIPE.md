# reviewer

The shipped Changes panel, made for code review: every diff row is syntax
colored (One Dark Pro by default), and the diff is reviewed like a pull
request. Click a line to leave a comment on it, comments sit inline under
their lines across any number of files, and "Submit review" sends them all,
each with the lines it is about, to the agent running in the space as one
message. It replaces `changes` in a layout; the shipped panel's file list and
diff stay, its commit box does not (this is for reviewing, not committing).

![reviewer](preview.png)

## What you see

A card the height of its block: 10px corners, 1px `border`, `background`
fill, `foreground` text at 13px. Top to bottom:

- **Header, 42px**, 14px side padding, 1px `border` line below: "Changes"
  in semibold, then every control in the row 24px tall with 12px text and
  6px corners: an "N files" chip (1px `border`, `muted` text, 8px side
  padding), then the **scope picker**: a select-looking box (`raised`,
  1px `border`, `accent` while open) reading "Uncommitted", "Last commit",
  "vs main" or "Commit <short hash>" with an 11px chevron; it is a `Popover` whose list
  (300–420px wide, long details cut with an ellipsis, `popover` fill,
  6px padding, 8px corners, shadow) has three rows 2px
  apart, each 10px side and 7px top/bottom padding holding a 12px label
  and nothing else ("Uncommitted"; "Last commit" followed by the commit's
  short hash, 11px `dim` code font, on the same line; "vs main"), with a
  12px `accent` check on the current one; rows the repo can't offer are at
  half opacity and inert, with an 11px `dim` second line saying why ("HEAD
  has no parent", "on main itself", "no main or master branch"). Under
  them, past a 1px `border` line with 4px above and below and no caption,
  the branch's own commits (`git log --first-parent -n100 <merge
  base>..HEAD`) when it has left its base, else the last 100 (`git log
  --first-parent -n100`); first-parent, so
  commits merged in show as their merge. Read each time the list opens,
  "Loading commits…" until then, in a list at most 280px tall that
  scrolls: each row 5px top/bottom padding, a 14px checkbox (3px corners,
  1px `border`, `accent` border, 20% fill and ✓ when ticked), an 11px
  `dim` short hash in the code font, the subject (12px, cut with an
  ellipsis) and the 10px `muted` relative date; its tooltip holds the hash,
  author, date and subject. A click on the row reviews that commit alone
  and closes the list. A click on the checkbox (`toggleCommit`) keeps the
  list open and toggles that commit independently — any arbitrary
  (contiguous or non-contiguous) set of commits can be checked; unticking
  the last checked commit goes back to the default scope. Selected commits
  are stored oldest-first as comma-separated full SHAs in the commit scope
  (`commit:<sha1,sha2,...>`, while legacy `<oldest>..<newest>` remembered
  scopes are expanded on load). Consecutive first-parent commits collapse
  into contiguous runs (`parent..tip`); when a selection spans multiple
  non-contiguous runs, each file is diffed cleanly without unselected
  commits (`planMultiRuns`): a file touched by one run diffs that run, a
  file touched by multiple runs with no unselected edit in between (verified
  via `git diff --raw --no-abbrev` blob hashes) diffs cleanly across the
  combined range (and cancels out if net unchanged), and a file also edited
  by an unselected commit in between shows each selected run's hunks under
  a commit divider row. The scope box reads "N commits" and the agent is
  told either "commits a..b (N commits) together, against the parent of the
  first" (contiguous) or "N selected commits (a, b, …)" (non-contiguous). Hidden for a repo
  without a commit. Then on the right `+added` in `ansi2` and `−deleted`
  in `ansi1` at 11px. With draft comments: a `dim` "Discard" link and a **Submit review
  · N** button (24px tall, 10px side padding, 6px corners, 12px medium,
  `solid` background with `solid_foreground` text). With none, nothing:
  there is no "Ask about diff" button (`reviewer.ask` does it). A narrow
  panel has no room for all of it: under 720px the tab toggle is its icon
  alone (its tooltip says what it does) and the button reads "Submit · N";
  under 600px the `+added −deleted` totals go too (the file list has them).
- **File list**, 28px rows, 6px padding, at most 200px tall then it
  scrolls: a status letter (A `ansi2`, D and U `ansi1`, M `blocked`), the
  folder in `dim` then the name, `+n` and `−n` on the right. A file with
  draft comments has a badge before the counts: the count at 10px beside a
  10px `comment.svg` on `accent` at 20% alpha (33% on hover), tooltip "2
  draft comments · click to go to the first"; a click scrolls the diff to
  that file's first comment (to the middle), opening the file if it was
  folded. A file without drafts shows no icon. The open file has the `selected`
  background; hover is `hover`.
- **Diff**, in the terminal's font (`font` in settings, JetBrains Mono
  when unset) one size under the terminal's (`font_size` minus one, 13px
  when unset; `props.font_size` overrides), rows 1.8× the size (23px at
  13px), scrolling both ways:
  - Hunk headers (`@@ -1,13 +1,16 @@`) on the `raised` background in `dim`,
    only when the file's unchanged lines could not be filled in (else a fold
    row stands for each, see Unchanged lines).
  - Two right-aligned line-number columns in `dim`, each sized to the
    largest line number with 6px on the right: the old file's number (blank
    on an added line), then the new file's (blank on a removed line), then a
    16px sign column.
  - Added rows tinted with the palette's `added` color (`#98c379` in One
    Dark Pro) at 48/255 alpha, removed rows with `removed` (`#e06c75`) at 48;
    the gutter of those rows carries the same color at 38 alpha, the sign
    column shows a bold `+` or `−` in it, and the number reads at 80%
    `foreground`. No hover styling (see Watch out).
  - Tokens in the One Dark Pro palette by default: keywords `#c678dd`,
    strings `#98c379`, comments `#7f848e`, numbers and booleans `#d19a66`,
    function calls `#61afef`, types `#e5c07b`, `this`/`self` `#e06c75`;
    operators, punctuation, local names and properties stay `foreground`.
    `props.palette` can pick `theme` (ansi colors) or `dark-plus`.
  - The lines the comment box is about carry a 2px `accent` left border,
    their tint rises to 92 alpha (context rows get `selected`), and their
    number turns `foreground`. Lines that already have a comment carry the
    border at 40% alpha.
  - **Inline comments**: under the last line they cover, a card inset 14px
    from each side, 6px above and below: 6px corners, 1px `border`,
    `surface` fill. Its 32px header strip (`raised`, 10px sides, 8px gaps,
    12px; `cardHead()`) holds the fold toggle (14px `dim` Lucide
    `fold-vertical`, arrows pointing in at a line, while open;
    `unfold-vertical` while folded; chevrons were tried and read as × at
    this size), a 14px `comment.svg` in `accent`, and "lines 5–7" in `muted`
    (no author, badge or path: it is a local review of an agent's work, and
    the file header names the file). Open, a 1px `border` line under the
    header and then the text in the code font at the diff's size with a
    1.5× line height, 12px sides, 8px above and 10px below. The text is
    wrapped in JS (`wrapText`: at spaces, a word longer than a line cut,
    every newline and blank line kept, CJK two columns) to the card's width
    (the diff column, also when unwrapped rows make the diff wider, less the
    insets, border and sides) and drawn one nowrap line per 1.5× row, so the card's height
    (`commentHeight`) is exactly what is drawn and never runs into the code
    under it. Folded, the
    header alone, followed by the text's first line in `muted`, truncated.
    Comments start open; a click on the toggle folds or opens one, kept in
    `closedComments` for the session. At the header's right, open or folded,
    two 24px buttons (5px corners): a 14px Lucide `pencil` in `dim`
    (`hover` fill) that edits the comment, and a 14px `trash-2` in `ansi1`
    (`ansi1` at 0x22 on hover) that deletes it when held for `HOLD_MS`
    (700 ms): while held the card's border turns `ansi1` and the button
    fills from the bottom with `ansi1` at 0x55, redrawn every 40 ms; let
    go early and nothing happens, and a short press shows "Hold to delete"
    (11px `ansi1`) before the buttons for 1.6 s. The rest of the card does
    nothing on a click. A row holds no handlers, so the diff's mouse down
    works out which button was pressed from where (`cardButton`: the
    press's place within the item and the diff's width from the event's
    `bounds`); the hold runs from the press, the edit and the toggle from
    the row's click.
- **Comment box**, the same card (accent border instead of `border`),
  opened in the diff under the lines it is about (a whole-file comment, or
  one whose lines are gone, at the top of its file), the rows below moving
  down for it. Its header strip has no toggle: the comment icon and "lines
  5–7" (a single line reads "line 14", a whole file "whole file (added,
  binary)", lines gone from the diff "those lines are no longer in the
  diff"), then on the right an 18px circled "?" whose tooltip holds the
  how-to (a click shows the same text at 11px `dim` above the textarea and
  turns the "?" `accent`; a second click hides it) ("Drag across lines to
  comment on a range." — whole file: "Click a line to comment on lines
  instead." — and "Enter starts a new line, cmd-enter saves, Esc
  cancels.") and, when editing, the card's red trash (hold to delete,
  tooltip "Hold to delete"; its own mouse down and up drive the hold, the
  border turning `ansi1` as on the card). No ×: Cancel closes. Under a 1px line, 10px
  padding and 8px gaps: the textarea (4 rows growing to 14, 6px corners,
  1px `input` border, `background` fill, placeholder "Leave a comment on
  these lines…"), then a row with "Cancel" in `dim` (tooltip "Esc") and
  **Add comment** / **Save** (26px, `solid`, tooltip "⌘Enter") at the right;
  no Copy and no Delete link (the trash deletes). Enter is the
  textarea's own newline; cmd/ctrl-enter, which the textarea reports as a
  `secondary` submit, saves (a plain submit, from Enter, is ignored); Esc,
  caught by the panel's key handler, closes the box without saving. The comment being edited gives up
  its place in the diff to the box. A box that would open below the view
  scrolls it to the middle.
- **No commit bar**: the clone's commit input and button are removed.
  When something fails, an error line in `ansi1` (11px, 1px `border`
  above) sits at the bottom.

## How it behaves

- Follows the focused pane's folder and machine, like the shipped panel:
  changing panes, spaces or tabs reloads; "Not a git repository" shows in
  the list otherwise. Refreshes every 10 s and on any change under the repo
  (local folders only).
- **Scope.** What is reviewed is the working tree against one of three
  refs: `HEAD` (Uncommitted), `HEAD~1` (Last commit: that commit plus
  whatever is uncommitted), or the merge base of the branch with its base
  branch (vs main: everything since the branch left it, committed or not,
  the pull-request view); or a commit picked from the list, on its own:
  `git diff <commit>~1 <commit>` (the empty tree for a root commit), with
  no untracked files or conflicts, since the working tree isn't part of it. The base branch is `props.base`, else
  `origin/HEAD`'s branch, else `main`, else `master`; the merge base is
  taken against `origin/<base>` when it exists (as a pull request does), else the local branch; the picker names the ref used ("vs origin/main").
  A repo opens in "vs main" when the branch has left the base, else
  "Uncommitted"; the choice is remembered per repo and machine in shared
  `reviewer.scope` (a picked commit as `commit:<full hash>`; one that no
  longer exists falls back to Uncommitted). The file list is `git diff <ref> --name-status`
  plus untracked files and conflicts from `git status`, sorted by path;
  counts come from `git diff <ref> --numstat`; a file's diff is `git diff
  <ref> -- path`. These automatic reads run with the flags Herdr's own
  Changes panel uses (`--no-optional-locks -c core.fsmonitor=false -c
  diff.autoRefreshIndex=false`), so focusing a repo never takes
  `index.lock` from an agent's commit, starts its fsmonitor, or rewrites
  its index; a `--name-status` entry with no `--numstat` line is a file
  whose stat changed but whose content did not, and is skipped. Clicked
  actions such as commit run without them. Switching scope closes the
  comment box and reloads.
  **Draft comments are repo-wide across every diff view**: switching scopes
  (between individual commits, non-contiguous commit sets, vs main, Last
  commit, or Uncommitted) never hides or loses comments. Comments whose
  lines exist in the current diff anchor inline (`anchorComment`, matching
  exact kind/line/text first, then same line with changed diff kind, then
  shifted lines); comments on a file in the current diff whose lines aren't
  present in this view appear as detached cards (with their origin scope
  tag and saved code snippet preview) at the top of that file; comments on
  files outside the current diff appear in a "Comments from other views"
  section at the bottom of the diff and file list so every comment stays
  visible, foldable, editable, deletable, and included in Submit review.
  Reviewed marks (`reviewer.viewed`) stay per scope.
  `reviewer.scope` cycles Uncommitted, Last commit and vs main (those the
  repo offers); from a picked commit it goes to Uncommitted.
- The first changed file's diff opens by itself; clicking a file opens it,
  clicking it again closes it. Untracked files show as one `+` hunk of the
  whole file.
- **Unchanged lines.** Around and between git's hunks the file's other
  lines are filled in from its new side (the working tree, or `git show
  <commit>:<path>` for a picked commit) as plain context rows that belong
  to no hunk. The diff's context and `+` lines must match the file at
  their numbers, else (the file changed since the diff was read) nothing
  is filled; also not for a deleted file, a diff cut at 1,500 lines, or a
  file over 30,000 lines or 2 MB. Each run of them is folded (a run of 1–2
  lines is just shown), like GitLab: a fold keeps how many lines show from
  its top and from its bottom, and its hidden middle is one row, a row plus
  8px tall, `accent` at 0x12 alpha with 1px `accent`/0x26 lines above and
  below. Its gutter (`accent`/0x1a) holds the buttons side by side, each a
  14px `accent` Lucide icon on an equal share of the gutter: `arrow-up`
  shows the 15 lines over the code below, `arrow-down` the 15 under the code
  above (only up at the file's start, only down at its end), and with 15 or
  fewer hidden lines a lone `unfold-vertical` shows them all. The rest of the
  row reads "N hidden lines" in `dim`, then the next hunk's function context
  (the text after its second `@@`) in `muted`, truncated 10px short of the
  right edge; a click there shows the whole
  fold, a right-click asks about that hunk. A row can't hold handlers, so the
  fold is one item (`z:<gap>:<path>`) and the diff's own mouse-down records
  where the press landed (`local_position.x` over the zoom) to pick the
  button. With the file filled in, the `@@` header rows are left out: the
  fold row stands for them, and an open fold runs on into the hunk. What is
  opened lasts until the view is rebuilt for another file set or Full file is
  toggled. A **Full file** toggle in the
  header, left of the counts, opens all of one file's folds: the file
  that fills most of the visible diff (`mainFile()`: its header and rows
  overlapping the view, measured from the scroll offset), so the button
  acts on what is being read, never on every file at once. A 24px square
  icon button (1px `border`, 6px corners, 13px Lucide icon in `dim`; shown
  while any file has folds, and at 45% opacity and inert, tooltip "Nothing
  folded in <name>", when the file most in view has none, such as an added
  file) showing what a click does for it,
  `unfold-vertical` (tooltip "Show the whole of <name>") while folded and
  `fold-vertical` ("Fold the unchanged lines of <name>") on, with an
  `accent` border, icon and tint while on. The state is per file, for the
  session (`fullFiles`). Toggling keeps the place: the first code row (or
  header) at the top of the view before the rebuild is scrolled back to the
  top after it, so the lines opening above don't push the view to another
  file. Folds holding a commented line or the comment box's
  lines stay open. `reviewer.ask` sends the hunks only. Highlighting
  keeps one tokenizer state for the new side and another for removed lines.
- **Unified or split view**: left of Full file, a 24px control of two
  26px icon buttons (1px `border`, 6px corners), Lucide `rows-2` (tooltip
  "Unified view") and `columns-2` ("Split view: old on the left, new on
  the right"), the shown one `accent` on `accent` at 0x22; shared
  `reviewer.split` (true: split), so every copy follows, and
  `reviewer.split` toggles it. In the split view each item is a pair of
  rows (`pairRows`): a run of removed lines and the run of added lines
  after it pair up line by line, as GitHub's split diff does, the shorter
  side padded with blanks (`raised` at 0x66); unchanged, filled-in and
  header rows sit on both sides, except a note row ("Binary file changed",
  "\ No newline at end of file"), which belongs to neither side and is drawn
  once, full width, as in the unified view. Each side has one number column (the old
  number on the left, the new on the right), the sign column and the code,
  wrapped to half the diff (`halfCols()`), a 1px `border` line between
  them; the pair is as tall as its taller side. Folds, comments, the
  comment box and file headers stay full width; a comment goes under the
  pair holding its last line. A press, drag or right-press picks the row of
  the side under the pointer (`sideRow`: left of the middle the old line,
  right of it the new, the other when that side is blank).
- Between one file and the next a 22px empty gap, with a 1px `border` line
  closing the file above, so a scroll shows where a file ends.
- **Pick lines by pressing on them**: press and release on a row to open
  the comment box on that line; press and **drag** across rows to pick a
  range, which is highlighted (the 2px `accent` border and stronger tint)
  as the pointer moves, and release to open the box on it. A press on a
  hunk header picks its hunk. The list's rows can't hold handlers, so the
  diff's own mouse down, move and up (`pressDiff`, `dragDiff`,
  `releaseDiff`) find the row under the pointer (`itemAt`: the local y over
  the zoom plus the scroll offset, searched in `tops`), and the row's own
  `on_item_click` does nothing for lines. A release outside the diff ends
  the pick at the next move. Text already typed in an open box moves with
  it to the newly picked lines. **Esc**, the ×, or Cancel closes it. The keyboard
  goes to the textarea when the box opens (and again 300 ms later). The
  list does not scroll: what was clicked is on screen, and a scroll made
  the rows jump, unless the box would open below the view.
- **No new whole-file comments**: the tree's comment icon only goes to a
  file's comments. A whole-file comment kept from an older version still
  shows first in its file's diff, labelled "whole file", and can be edited
  or deleted; clicking a diff line while editing it turns it into a line
  comment.
- **Add comment** (the button, or cmd/ctrl-enter in the textarea) saves
  it: the box appears inline under the last line, the file list shows the
  count, the header shows "Submit review · N". Comments can be added on
  several files; switching files keeps them. Persist the new draft list
  before layout work. Replace the editor's gap with the measured saved
  card and adjust subsequent pixel offsets and native batches, rather
  than rebuilding every file twice. Invalidate that file's layout cache.
  Ignore queued list clicks until the next mouse-down so saving cannot
  reopen the card. Delayed textarea focus checks the composer's identity
  before focusing, so it cannot focus a closed or replaced editor.
- **The pencil on an inline comment** edits it: the box opens with its text
  and lines, Save (or cmd/ctrl-enter) replaces it, Esc or Cancel leaves it as
  it was, and holding the trash removes it.
- Drafts survive a reload of the mod and a restart: they are kept in
  shared state `reviewer.drafts` per repo and machine (key
  `<machine>:<root>`, shared across all scopes; any legacy per-scope
  `<machine>:<root>:<scope>` buckets are automatically migrated and merged
  on load), anchored to their lines by `anchorComment` (kind/number/text
  with fallback for changed diff kind or shifted line numbers). Each
  comment records its `lines`, `span`, `scopeId`, and `scopeLabel`; when
  its lines or file are absent from the current view it renders as a
  detached card (showing its saved snippet and origin scope) and stays in
  the review for Submit.
- **Submit review · N** builds one message and hands it to the send
  dialog headed "Submit review", titled "N comments". The format follows herdr-reviewr
  (github.com/persiyanov/herdr-reviewr): no headings or markdown. It
  starts `Worktree: <repo>` (with ` (on <machine>)` when remote) and
  `Reviewing: <scope in words>` ("uncommitted changes" /
  "the last commit (e29daef, "<subject>") plus the uncommitted changes" /
  "all changes on branch <b> since it left main (merge base abc1234),
  committed or not" / "commit abc1234 ("<subject>") on its own, against
  its parent"), then a blank line and one block per comment, sorted by
  file and line, blocks apart by one blank line. A block is the location
  line `path:3` or `path:3-7` (new-file numbers; when every picked line is
  a removed one, old numbers and ` (removed)`), then the picked lines only,
  each as its sign (`+`, `-` or a space) and its text with no number and no
  `@@` header (`snippet()`), then the comment's text with `\r` dropped,
  each line's trailing space trimmed and blank lines removed, so a blank
  line only ever starts the next block. A whole-file comment's block is
  `path (whole file, added, binary)` and the text. A comment whose lines
  have left the diff sends the lines saved with it (`lines`, in the same
  form). Send in the dialog (or the direct fallback) sends
  it; the dialog then sets shared `reviewer.sent`, and the panel
  clears the drafts. Cancelling the dialog keeps them. **Discard** drops
  them without sending.
- **`reviewer.ask`** (no drafts) sends the whole open diff the same way,
  titled `path:1-16`. **Right-press on a row** and release to ask about
  that line, or **drag with the right button** across rows (highlighted as
  for a comment) and release to ask about all of them; the diff's own right
  mouse down, move and up drive it like the left (`pressDiff(e, cx,
  "right")`, `releaseDiff` calling `askAbout` with the picked rows). A
  right press on a hunk header or a fold row asks about the hunk at once.
- **The send dialog** (`dialog.js`) is this mod opened as an overlay of
  itself (680×560 with context, 560×250 without), the window dimmed
  behind it: a heading, "Submit review" for a review (the caller's
  `heading`) else "Ask the agent", with the caller's title in `dim` ("2
  comments" for a review, the file and lines for an ask) and
  "Esc" at the right; a **To** row with a select-looking box naming the
  focused agent (else an idle one, else the first in the space) with its
  status dot and word, and, with several agents, a chevron that opens a
  `Popover` list with a check on the target; a note textarea (2 rows
  growing to 4 with context; placeholder "Your note to the agent…" for an
  ask, where Send with an empty note shows "Type a note first" and puts the
  keyboard back in it, and "Your note to the agent (optional)…" for a
  review, the caller passing `optionalNote`); the context, read-only, with no caption: above
  it on the right, "Press Y to copy" in 11px `dim` and a Copy link (copy
  icon, "Copied" with a check for 1.5 s once used), scrolling both ways; a
  bottom row with the hint "cmd-enter sends", Cancel and **Send**. Y (no
  modifiers) copies the context while the note doesn't have the keyboard:
  the textarea's focus and blur events track that, and a press anywhere in
  the dialog outside the note (whose wrapper stops the press) gives the
  keyboard to the dialog itself. Enter is a newline in the note: the textarea fires a
  plain submit on it too, which is ignored; only a `secondary` submit
  (cmd/ctrl-enter) sends. The textarea types a newline (and the line's
  indent) at the cursor for cmd-enter as well, so on that submit
  `dropEnterNewline` takes it back out (the comment box does the same):
  cmd-enter only acts, and a note left empty stays empty. Send pastes note and context as one message with
  `hc send` (asking "Send anyway" first when the agent is working or
  blocked, then `--force`), closes, toasts "Sent to …", sets the `sent`
  shared key and focuses the agent's pane. With no agent in the space,
  Send asks `knownAgents({ on: space.machine })` for the most-used installed
  agent and starts its `run` argv in a new tab with the text. While checking,
  disable Send; Esc or Cancel still close the dialog and then nothing is
  started. If discovery fails or no agent is installed, keep the dialog and
  its text open and show the error, naming the space's machine. Should the overlay fail
  to open, the text goes straight to the space's agent (`hc send`) with a
  toast; with no agent, a warning toast says so.
- Agent status does not change this panel; the dialog shows it.
- A comment keeps the lines it was made on (`quote`, at most 60 lines),
  so a comment whose lines have since left the diff is still submitted
  with what the reviewer saw, not just its first and last line.
- The dialog warns in `blocked` color above 8 KB of context: "This is N
  KB of text pasted into the agent's terminal; some agents are slow or cut
  it short at this size. Consider sending fewer comments at a time."
- Key commands: `reviewer.submit`, `reviewer.ask`,
  `reviewer.clear` (discard drafts), `reviewer.scope` (next
  scope), `reviewer.full` (Full file on or off for the file most in view). They reach shown copies only.
- Another mod opens a file's diff by setting shared `reviewer.open` to
  `{ id, at: Date.now(), path, on, ref? }` (an absolute path on machine `on`,
  null for local; the repo folder itself selects no file). With `ref`
  (resolved with `git rev-parse --verify <ref>^{commit}`, one starting with
  `-` refused) the refresh first switches to that commit's scope and
  remembers it, as a pick from the list would; an unknown one keeps the
  scope and shows "Requested commit <ref> isn't in this repo.". `render` starts a refresh when the request is for the
  shown repo and machine and its id was not tried yet; the refresh selects
  the file (or shows "Requested file has no diff in this scope" and keeps
  the scope and drafts) and clears the key when it still holds that id. A
  request for another repo waits until the panel shows it; one older than
  30 seconds, or without `at`, is cleared unread.

## Built from

- A clone of the shipped `changes` mod (`mod.clone`, 0.1.8), so `mod.json`
  is `{ "place": "none", "cloned_from": { "name": "changes", "version": "0.1.8" } }`
  plus `version`. Keep `"none"`: Herdr won't dock a new mod into a shipped
  layout, and in a personal one `"right"` docks it at the window's edge,
  not in the Changes panel's spot. Since 0.11.0 it opens as a pane from
  the tab bar's Changes button (`mods/tabs-reviewer`, see the end of this
  file); the repo's `scripts/install.sh` copies both mods and swaps the
  shown layout's `tabs` block for `tabs-reviewer` (cloning a shipped layout
  as `<name>-reviewer` first).
  `main.js` keeps the clone's structure: `location()` keyed on the focused
  pane's `cwd` and machine, `refresh` (git `rev-parse`, `status
  --porcelain=v1 -z`, `diff --numstat`), `load` (git `diff HEAD -- path`,
  or `readTextFile` for untracked files), the `v_virtual_list` diff (the commit box is
  dropped).
- `highlight.js`: `languageOf(path)` maps an extension to a tokenizer
  language (js/ts/jsx/tsx/mjs/cjs → `js`; rs; py; go; c/h/cpp/cc/hpp/m →
  `c`; java/kt/scala/cs → `java`; rb; php; sh/bash/zsh/fish, Dockerfile,
  Makefile → `sh`; sql; css/scss/less; html/xml/svg/vue/svelte → `html`;
  yml/yaml/toml → `yaml`; json; swift) or null for no colors.
  `tokenize(text, lang, state)` scans one line and returns
  `{ spans: [{ text, cls }], state }` with classes keyword, string (escapes
  folded in), comment, number, function (a word before `(`), type (a
  capitalized word, not in sh/sql/css/yaml/json/html), boolean (true,
  false, null-likes, ALL_CAPS) and variable (`this`/`self`/`cls`, `$vars`,
  yaml keys). Operators and punctuation are left plain on purpose, and a
  row has at most 24 spans (the rest merges into plain), so one row is a
  handful of elements. Only the first 600 characters of a line are
  tokenized. `state` carries an open block comment or triple string to the
  next row.
- `palette.js`: `ONE_DARK_PRO`, `DARK_PLUS`, and `palette(name, theme)`
  (`theme` maps to ansi colors).
- `diffRows(lines, lang)` numbers and tokenizes every row once when a diff
  loads (`setLines`), which also builds `index` (row descriptor → index)
  for anchoring. `rebuild()` makes the list's `items`: one per row plus one
  per anchored comment after its last row, with `sizes` (rows 1.8× the
  font size, `65 + round(1.5 × font size) × wrapped lines` for open comments, see
  Inline comments). Widths come from the panel width reported by
  `on_size_change`, divided by `settings().zoom`, less the file list when it
  is a column beside the diff (`diffView()`).
  Long code rows wrap by default, the way a text box does (`wrapStarts`,
  shared with the comment cards): after the last space that fits, a word
  longer than a line cut at the edge, CJK and emoji counted two columns
  wide (`WIDE_CHAR`) and free to start a line except closing marks and small
  kana (`NO_START`). The break offsets are kept on the row per width
  (`rowStarts`) and the spans cut there (`wrapSpans`) into visual lines (row
  height = lines × row), the number and sign on the first (the gutter cells
  run the row's full height with their tint, the number and sign in a
  row-high box at their top). `reviewer.wrap` turns it off and on (shared
  `reviewer.wrap`; off, the diff scrolls sideways, as wide as its widest
  line counted the same way; the comment cards and the contents of the file
  headers stay as wide as the diff column, so their buttons and labels
  stay in view, as the comment box's do).
- Comments: `{ id, path, from, to, text }` where `from`/`to` are row
  descriptors `{ kind, number, text }`. The composer is
  `{ path, from, to, editing }` with the same descriptors; `target()`
  resolves it against the open diff. `clickRow`, `editComment`,
  `addComment`, `deleteComment`, `closeComposer`, `setComments` (persists
  to shared `reviewer.drafts` under `${machine}:${root}`), `submit`
  (builds the message, calls `ask` with `sent: "reviewer.sent"`,
  clears on "sent", or when `render` sees the shared key move past the
  submit time).
- `v_virtual_list("changes-diff", items.length, sizes, key, render)` with
  `on_item_click` (keys `r:<row>` and `c:<comment id>`) and
  the diff's own right mouse down and up (ask about the picked lines). A `TextareaState` for the
  comment, created in `init`, with `submit` → `addComment`.
  Herdr limits explicit item sizes to 10,000 entries. Above that, keep the
  complete logical `items`, `sizes` and pixel offsets for hit testing and
  sticky headers, but give the native list batches of adjacent items whose
  heights sum their members. Render each batch as a fixed-height vertical
  stack without dropping any rows. Reserve two batch slots to isolate a
  requested scroll target, so navigation and comment centering stay exact.
  On mouse-down remember both the logical item key and the batch key; a
  batch click dispatches to the pressed logical item only if its batch key
  matches. Small diffs retain one native item per logical item.
- `ask.js`: `pickAgent()`, `ask({ title, context, sent })` → opens this
  mod as a dialog overlay with props `{ dialog: true, title, context,
  sent }`, or sends with `hc send` and sets the `sent` key itself;
  resolves "dialog", "sent" or "none". `dialog.js` exports `Dialog`
  (`init`, `render`, `send`, `start`, `close`); `main.js` hands a copy
  over to it when `props().dialog` is set, so the dialog copy never runs
  git.
- `herdr` calls: `spaces`, `panes`, `focused`, `exec`, `readTextFile`,
  `watchFolder`, `theme`, `settings`, `nextCommand`, `props`, `shared`,
  `setShared`, `agents`, `hc`, `notify`, `openOverlay`, `appHome`.
  Programs run: `git`, `hc`.
- Art: `changes.svg` from the clone (unused by the panel itself).

## Watch out

- The virtual list's row renderer runs twice per frame inside layout, and a
  per-row hover style forces a frame on every mouse move. The first build
  colored operators and punctuation too and gave rows a hover tint; moving
  the mouse over the diff lagged. Hence: no hover on rows, few span classes,
  the 24-span cap. Keep it that way.
- A handler registered inside the row renderer throws at run time, and a
  row may hold no retained state (no textarea). Rows have no buttons; every
  click comes through the list's `on_item_click` with the row's key. The
  comment box is therefore not a row: the list holds an empty `editor`
  item (`e:<path>`) where it goes, as tall as the box last measured
  (`boxH`, from the box's `on_size_change`, 160 until then), and the box
  is drawn absolute over the diff column at that item's top minus the
  scroll offset (`tops`, prefix sums of the item heights), redrawn like
  the sticky header (every wheel event, a 100 ms poll). Every press inside
  the box stops propagating (mouse down, mouse up and click), or a press
  on Add would also reach the row under the box and reopen it the moment
  it closed. Earlier builds floated it as a card over the top-right of
  the diff because the offset couldn't be read then; a strip docked at the
  bottom and a box mirroring an invisible textarea were also tried and
  dropped (the textarea never reports its cursor, so the drawn caret lied).
- Comment and code wrapping count characters at 0.62 em, a little wider
  than JetBrains Mono's 0.6, and CJK and emoji at two (their fallback font
  draws them about 1 em), so a line never runs past its edge but CJK lines
  end a little short; with a much wider code font a line can still be cut
  at the right.
- Block-comment state runs through removed and added rows alike; a comment
  opened on a removed line and closed on an added one colors the rows
  between as comment. Rare and harmless.
- `===` and `||` draw as ligatures in JetBrains Mono, like in the terminal.
- A mod command (`reviewer.submit`) is refused with "need the mod
  loaded" while no copy is shown and for a second or two after any file in
  the mod folder changes (hot reload).
- `hc send` wraps what it pastes in `<hc from="…">` tags; agents see the
  review inside them.
- Remote spaces: every `exec`/`readTextFile` passes `{ on }`; the message
  says "(on machine)" after the path so the agent knows where the file is.
- Limits from the clone: 1,000 files, 1,500 diff lines, 4,000 characters
  per line; 400 rows per `reviewer.ask`. Unchanged lines are filled in
  for files up to 30,000 lines and 2 MB.

## Done when

- On a feature branch the header reads "vs main" and the list holds every
  file the branch changed; on `main` with a clean tree, "Last commit"
  shows that commit's files and "Uncommitted" shows none. Picking an
  older commit from the scope list shows only that commit's files, reads
  "Commit <hash>" in the header, and survives a reload.
- A space whose folder has uncommitted changes to a `.js`, `.rs` or `.py`
  file shows that file's diff with keywords, strings, comments and numbers
  in four different colors on green and red rows, line numbers on the left,
  hunk headers on the raised background. Moving the mouse over the diff
  doesn't lag.
- Clicking a row opens the comment box under that line, naming it;
  clicking a row two lines down widens it to "lines a–b" and the box moves
  under the new last line; clicking one of those highlighted rows clears
  it; so does Esc. Typing shows up in the box as you type.
- Typing a comment and pressing Add comment puts a box with that text
  under the last line, a "1" speech-bubble badge on the file, and "Submit review · 1"
  in the header. Clicking the box reopens it for editing; Delete removes it.
- After switching to another changed file and adding a comment there, the
  header reads "Submit review · 2" and each file shows its own badge.
- Submit review opens the send dialog headed "Submit review", "2 comments"
  whose context lists both comments as `path:line` blocks with their
  lines; after Send, the drafts are gone and the agent's
  terminal (`hc read <t>`) shows the message.
- Cancelling the dialog keeps the drafts; Discard removes them.
- Right-clicking a row opens the dialog for that one line; a right drag over
  three rows opens it for those three.
- The mod needs nothing else installed: the dialog is its own overlay.

## Later additions (0.6.1-0.7.0)

- `mod.json` has `"title": "Reviewer"` and `"overlay": { "kind": "dialog", "width": 0.75, "height": 0.9 }`
  so `mod.open:reviewer` pops it up; as an overlay (`props().overlay` set)
  Esc closes it, and it closes after a send.
- Each send carries a unique id: the dialog sets shared `reviewer.sent` to
  `{ id, at }`; the panel that started it drops exactly the drafts under the
  draft key it captured, then closes if it is an overlay.
- Untracked files are counted with one `grep -cHI '' -- <paths>` per
  refresh (skipped on Windows; counted on open there).
- Shared `reviewer.last` (`machine:root` -> path) reopens the last file
  picked; `repoKey()` / `remember()` serve it and `reviewer.scope`.
- The file list is a folder tree (`treeRows()`, single-child chains merged,
  folders collapse); at 900px or wider it is a 280px column right of the diff.
- `mod.json` has `"focusable": true`: `nextCommand()` yields `"focus"` when `pane.go` lands on the panel (focus the box if open, else the root handle); a click on the root outside the inputs focuses it too.

## Continuous scroll and viewed (0.10.0)

- After metadata refresh, `loadAll` reads the selected file first, not a
  repository-wide patch or the first 150 files in tree order. Subsequent
  100 ms viewport polls enqueue files within one viewport above and below
  the visible area. Track each generation's pending reads, checked files,
  and failures; clicks and refreshes share existing reads. At most two
  reads run at once, including obsolete reads finishing after a refresh.
  Explicit selection promotes queued nearby work. A refresh invalidates
  old completions, resolves abandoned queue entries and revalidates the
  selected and nearby cached files. Failed reads display an error rather
  than an endless loading placeholder; a click or refresh retries them,
  but viewport polling does not retry them in a loop.
- A tracked read is `git --literal-pathspecs diff <range> --no-renames -- <path>`
  (plus the usual no-external-diff, no-textconv and no-color flags).
  Multi-commit single/combined plans retain their ranges; disjoint parts
  read just that path once per part. Untracked/unborn added files are read
  directly. A file whose diff text hash is unchanged is left alone in
  `this.docs` (path -> `{ lines, rows, gaps, index, raw, fp, unfolded,
  maxNumber, widest, layout }`). Measure line numbers and widest text once
  per document, not by rescanning all loaded code on each arrival. Cache
  per-file item layouts by font, widths, wrapping, split mode, full-file and
  unfold state, scope and comment identities/fold states. Only the active
  composer/drag file bypasses that cache. `rebuild()`
  makes one list: per file a header item (`h:<path>`), whole-file comments, the
  rows (`r:<i>:<path>`), folds (`z:<gap>:<path>`) and comments (`c:<id>`), with
  a 22px gap item (`s:<path>`) before every header but the first. Files
  scroll in tree order (`ordered()`). A list row can hold one click only (a
  handler inside the renderer throws), so the header's reviewed eye (15px
  Lucide `eye` in `dim`, outlined, after the chevron; once the file is
  marked, `eye-filled.svg` in `accent`: the same eye filled, its pupil cut
  out with `fill-rule="evenodd"`) is told from the rest of the header by
  where the press landed (`pressX` within `HEAD_BOX`): the eye marks the
  file reviewed (the stored mark is still called viewed), the rest folds it.
  The same eye sits before each tree row's status letter (tooltip "Mark as
  reviewed" / "Reviewed · click to unmark"). A reviewed header reads
  "Reviewed" (or "Reviewed · click to show" when folded) in `accent`, and
  the toolbar's count "N files · M reviewed". When M is nonzero, a 24px
  icon button immediately after that count shows Lucide `rotate-ccw.svg`
  at 14px, with tooltip "Mark all files as not reviewed". It clears and
  persists only the current repo/scope's reviewed marks, removes file folds
  for those marked paths, and rebuilds the list. Drafts, the open composer,
  other scopes/repos and unrelated manual file/directory folds remain.
  Right after the path (which
  no longer stretches; a spacer after the button does), an 18px button
  with a 12px `copy.svg` in `dim` (`hover` fill) copies the repo-relative
  path with `cx.write_to_clipboard` and shows `check.svg` in `accent` for
  1.5 s. Its place is worked out from the path's length (`HEAD_PATH_X` +
  length × 0.6 em at 12px + 8px, ±5px), the font being monospaced. A long
  path is cut short (folder and name each truncate) to the room the header
  leaves it (`headPathMax`: the diff column less `HEAD_PATH_X`, the button
  and the labels at the right from `headRight`), and the button's place is
  worked out from that width instead.
- Sticky header (no separate file bar): `sticky()` finds the last header item
  above the scroll offset; while that header has scrolled off, a copy of it
  (the same `item()` element, `shadow_md`) is drawn absolute over the top of
  the diff column (which clips), at `min(0, end - offset - HEAD_H)`, `end`
  being the top of the next file's gap item, so the next file pushes it up.
  It redraws on every wheel event over the diff and from a 100 ms poll when
  the offset moved (a scrollbar drag). Presses on it stop there (down, up and
  click); a click acts like the header's and then scrolls the file's own
  header to the top. `topFile()` (the tree highlight, `reviewer.ask`) is
  polled with it. Use binary search over pixel offsets for the current row
  and indexed file-header boundaries for sticky headers and the main file;
  rendering and scroll polling must not walk every code row. Cache the
  commented-line set when layout/comments change, rather than each frame.
- Viewed: shared `reviewer.viewed` (`machine:root:scope` -> { path: fp }), fp =
  hash of the file's diff text. `isViewed` is true while the diff still hashes to
  the mark; `setDoc` drops a stale one. A viewed file is folded unless opened
  (`expanded`); `folded` holds hand-folded ones. In the tree a folder whose files
  are all viewed is closed unless `openDirs` has it.
- The tree is a column on `side()`: shared `reviewer.side`, else `props.tree_side`,
  else left (`reviewer.side` toggles). Narrow views keep it above the diff.
- `reviewer.ask` asks about the file at the top.

## A pane of its tab (0.11.0)

- `mods/tabs-reviewer` is Herdr's `tabs` mod (0.1.18) with one change: the
  window-wide Changes panel button is dropped from `workspace.panels` and a
  Changes button takes its place. With `tab = focused().tab`: a reviewer pane
  alone in the tab → set shared `reviewer.back` `{ id, at, tab }`; a reviewer
  pane among others → `pane.close` it; a tab named for this one in shared
  `reviewer.homes` that still holds a reviewer → `tab.select` it; else
  `pane.split` `{ direction: "right", pane: focused pane, mod: "reviewer",
  props: { as: "pane", beside: focused pane } }`. Lit in the first three cases.
- A mod pane is not told its id (`props()` is only what the opener passed).
  `here()` claims one: the focused reviewer pane no copy holds (module-level
  `claimed` set; `pane.split` and `tab.new` focus the pane they make), else
  the focused tab's only unclaimed one. When the shown layout has a reviewer
  block (`content.mod === "reviewer"` anywhere in `layout()`), only copies
  with `props.as === "pane"` claim. On a claim, an unnamed pane is renamed
  "Changes" (`pane.rename`), which Herdr's pane header shows.
- In a pane the root drops its rounded border and focus ring (the pane draws
  them), the toolbar loses its "Changes" title (38px high, 10px sides).
- `location()` in a pane: the cwd of the focused pane if it is in the
  reviewer's tab, else the last one used (`lastPane`), else `props.beside`,
  else `props.home.beside`, else any pane of the tab with a cwd; the machine is
  the shown space's. Outside a pane, the focused pane's as before. `key()` is
  `JSON.stringify(this.location())`.
- The toolbar's tab toggle (`tabToggle`, also `reviewer.tab`): beside other
  panes it reads "Own tab" and runs `tab.new { name: "Review", mod:
  "reviewer", props: { ...props, as: "pane", home: { tab, beside } } }` then
  `pane.close` on its pane (`beside` is `props.beside` if still in the tab,
  else another pane there). Alone with a live `props.home` it reads "Back to
  ‹tab name›" ("Back to tab N" for unnamed, "Back" when long): `tab.select`
  home, `pane.split right` of `home.beside` (else the focused or first pane
  there) with `props.beside`, then `tab.close` its own tab. If the home tab
  already has a reviewer it only selects it; if home is gone the button is
  hidden and a `reviewer.back` request just closes the tab.
- Before either move `keepPlace()` stores the top file as the repo's
  `reviewer.last`, so the new copy opens there; `scrollToFile` scrolls the
  file's header to the top (`scrollToTop`). The list's `"top"` means the
  near edge, so an item below the view would land at its bottom:
  `scrollToTop` first scrolls to the item that puts the target at or above
  the top, then on the next frame asks for the target again (now the near
  edge is the top). Store the destination by file path and stable item key,
  not an index: re-resolve it when a document arrival inserts earlier rows.
  Keep centered comment/editor jumps anchored too. Nearby work pauses
  during navigation until native offsets settle (with a bounded wait for
  clamped targets); a wheel event cancels the pending jump. Full file keeps
  its anchor row the same way.
- Each render, a copy alone in its tab with a home writes
  `reviewer.homes[tab] = home` (dropping tabs that are gone), and answers a
  `reviewer.back` naming its tab (newer than `OPEN_TTL`) with `goBack()` once.
