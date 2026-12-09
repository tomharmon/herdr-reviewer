// Modified from Herdr's shipped "changes" mod (0.1.8), Apache License 2.0.
// Changes by Vytas Gavelis, MIT License. See LICENSE and THIRD-PARTY-NOTICES.
//
// Changes, for code review: the diff rows are syntax colored (highlight.js,
// palette.js), and the diff is reviewed like a pull request: click a line
// (or drag across lines for a range, a @@ header for its hunk) to open the comment
// box, add the comment, and it sits inline under those lines; comments can be
// added on several files; the comment icon on a file row comments on the
// file as a whole (an image, a deleted file). "Submit
// review" sends every comment with its
// lines to the space's agent as one message (ask.js); right-click a line to
// ask about it at once instead. Esc closes the comment box.
// The comment box opens inline under the lines it is about: a list row may
// hold no input, so the list keeps a gap of its height there and the box is
// drawn over the gap, following the scroll.
// The unchanged lines between hunks (and before the first, after the
// last) are read from the file and folded into one row each, like
// GitLab's: in its gutter ↑ shows 15 more over the code below and ↓ 15
// more under the code above, or ↕ alone the last few; a click on the rest
// of the row shows them all, and "Full file" in the header opens all of
// them in the file that fills most of the view (for the session).
// Keys: "reviewer.submit", "reviewer.ask" (about the whole
// diff), "reviewer.clear" (drops the draft comments), "reviewer.full"
// (folds or unfolds the unchanged lines); in the send
// dialog (dialog.js) "reviewer.send" and "reviewer.close".
// Another mod opens a file's diff by setting shared "reviewer.open" to
// { id, at: Date.now(), path (absolute), on (machine or null), ref? }: the panel
// picks it up on its next refresh, selects the file (or notes that it has no
// diff in the shown scope) and clears the key. `path` may be the repo folder
// itself, to select no file; `ref` (a commit-ish) switches to reviewing that
// commit on its own first. A request older than OPEN_TTL
// is dropped unread, so a stale one never fires when the repo gets focus later.
// The header's scope picker chooses what is reviewed: the uncommitted
// changes, the last commit plus them, everything on the branch since it
// left its base (the pull-request view), or any commit(s) from the log
// (including non-contiguous selections); "reviewer.scope" cycles the first three.
// Props: { palette: "one-dark-pro" | "theme" | "dark-plus" (default: one-dark-pro),
//          font_size: px (default: the terminal's font size minus one),
//          base: the branch reviews are against (default: origin/HEAD, else main, else master) }.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar, v_virtual_list, VirtualListScrollHandle, Popover } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, nextCommand, props, shared, setShared, closeOverlay, run, layout } from "herdr";
import { tokenize, languageOf } from "./highlight.js";
import { ask } from "./ask.js";
import { palette } from "./palette.js";
import { Dialog, dropEnterNewline } from "./dialog.js";

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
// Reviewer panes some copy has taken as its own (see here()).
const claimed = new Set();
// Whether a layout tree has a block showing this mod (the side panel).
const hasBlock = (node) => node?.content?.mod === "reviewer" || (node?.children ?? []).some(hasBlock);
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const NONE = "#00000000", SENT = "reviewer.sent", DRAFTS = "reviewer.drafts", SCOPE = "reviewer.scope", LAST = "reviewer.last", VIEWED = "reviewer.viewed", SIDE = "reviewer.side";
// The review scopes, in picker order; "commit" (any picked commit or set of
// commits vs their parents) is chosen from the log, not cycled. A scope's id is
// its name, or "commit:<sha[,sha...]>" for picked commit(s): the id keys the
// remembered scope and viewed marks; drafts are shared repo-wide across scopes.
const SCOPES = ["work", "last", "branch"];
const LOG_SIZE = 100;
// From this width the file list is a column beside the diff, not a strip above it.
const WIDE = 900, LIST_WIDTH = 280, HEAD_H = 34;
// The space between one file's last line and the next file's header.
const FILE_GAP = 22;
// Where a file header's reviewed eye is, across the header (layout px), with some slack for the click.
const HEAD_BOX = [22, 52];
// Where a file header's path starts (after the chevron, the eye and the status letter), and its copy button's size.
const HEAD_PATH_X = 74, COPY_SIZE = 18;
// A comment card's header strip, and how far its fold toggle reaches past the card's left edge (it sits at commentInset()).
const CARD_HEAD = 32, CARD_TOGGLE = 32;
// How long the trash button is held to delete a comment, in ms.
const HOLD_MS = 700;
const OPEN = "reviewer.open", OPEN_TTL = 30_000, WRAP = "reviewer.wrap", SPLIT = "reviewer.split", HOMES = "reviewer.homes", BACK = "reviewer.back";
// Diff lines shown at most; with the unchanged lines filled in, file lines at
// most (a bigger file shows its hunks only). A fold this short is just shown.
const DIFF_LINES = 1500, FILE_LINES = 30000, FILE_BYTES = 2_000_000, SHORT_GAP = 2;
const MAX_LIST_ITEMS = 10_000, LOAD_CONCURRENCY = 2;
// Lines an arrow on a fold shows per click.
const STEP = 15;
// Flags for the automatic git reads (the same ones Herdr's Changes panel
// uses): never take index.lock, which an agent's commit may need at the same
// moment; never start a repo's fsmonitor just because it got focus; never
// rewrite the index from git diff.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
// The code font: the terminal's (`font` in settings, JetBrains Mono when
// unset), one size smaller than the terminal (`font_size`, 14 when unset);
// `props.font_size` overrides. Rows and widths scale with it.
const codeFont = () => (typeof settings().font === "string" && settings().font) || "JetBrains Mono";
const codeSize = () => Number(props()?.font_size) || Math.max(9, (Number(settings().font_size) || 14) - 1);
const rowOf = (size) => Math.round(size * 1.8);
const charOf = (size) => size * 0.62;

// A row's identity across reloads: its kind, number, old number and text.
const desc = (r) => ({ kind: r.kind, number: r.number ?? null, old: r.old ?? null, text: r.text });
const descKey = (d) => `${d.kind}|${d.number}|${d.text}`;
const ZERO_OID = /^0+$/;

// Numbers each diff line once and tokenizes it, so a frame only draws the rows on screen.
// A line starting with "=" is an unchanged line outside the hunks (filled
// in by fillGaps): a context row with `gap` set to its run's number and no hunk.
// A line starting with "\x1f" is a commit separator row when showing non-contiguous commits
// that both touched the same file across an unselected commit.
// `number` is the line's number on its own side (the old one for a removed
// line), `old` its old-side number (none for an added line); the gutter shows
// both, old then new. The new side (context, added, unchanged) and the removed lines each keep
// their own tokenizer state, so a comment opened in one isn't carried into the other.
function diffRows(lines, lang) {
  let old = 1, next = 1, state = null, oldState = null, hunk = -1, gap = -1, inGap = false;
  return lines.map((line, i) => {
    if (line[0] === "\x1f") { oldState = null; state = null; hunk = -1; inGap = false; const text = line.slice(1); return { kind: "", sep: true, text, hunk: -1, spans: [{ text, cls: "" }], len: text.length }; }
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; oldState = null; hunk = i; inGap = false; return { kind: "@", text: line, hunk: i, spans: [{ text: line, cls: "" }] }; }
    const kind = line[0];
    let row;
    if (kind === "=") { if (!inGap) { gap++; inGap = true; } row = { kind: " ", old: old++, number: next++, text: line.slice(1) || " ", gap }; }
    else if (kind === "-") row = { kind, old, number: old++, text: line.slice(1) || " " };
    else if (kind === "+") row = { kind, number: next++, text: line.slice(1) || " " };
    else if (kind === " ") row = { kind, old: old++, number: next++, text: line.slice(1) || " " };
    else row = { kind: "", text: line };
    if (kind !== "=") inGap = false;
    row.hunk = kind === "=" ? -1 : hunk;
    row.code = row.kind ? line.slice(1) : "";
    const removed = kind === "-", t = tokenize(row.text.replace(/\t/g, "    "), lang, removed ? oldState : state);
    row.spans = t.spans; row.len = t.spans.reduce((n, sp) => n + sp.text.length, 0);
    // Wide (CJK, emoji) characters take two columns: such a row is measured when it wraps (rowStarts).
    row.wide = /[^\u0000-\u10ff]/.test(row.text) && WIDE_CHAR.test(row.text);
    if (removed) oldState = t.state; else if (row.kind) state = t.state;
    return row;
  });
}

// The rows side by side, for the split view: { l, r } row indexes (null: nothing on that
// side). A run of removed lines and the run of added lines after it pair up line by line,
// as GitHub's split diff does; other rows (unchanged, filled-in, headers) are on both sides.
function pairRows(rows) {
  const out = [];
  for (let i = 0; i < rows.length;) {
    if (rows[i].kind === "-" || rows[i].kind === "+") {
      const gone = [], added = [];
      while (i < rows.length && rows[i].kind === "-") gone.push(i++);
      while (i < rows.length && rows[i].kind === "+") added.push(i++);
      for (let k = 0; k < Math.max(gone.length, added.length); k++) out.push({ l: gone[k] ?? null, r: added[k] ?? null });
    } else { out.push({ l: i, r: i }); i++; }
  }
  return out;
}

// The diff's lines with the file's unchanged lines around and between the
// hunks added as "=" lines. `text` is the new side of the file. Returns the
// diff as it was when the file doesn't match it (changed since the diff
// was read) or is too big.
function fillGaps(lines, text) {
  if (text.length > FILE_BYTES || text.includes("\0")) return lines;
  const file = text === "" ? [] : text.replace(/\n$/, "").split("\n");
  if (file.length > FILE_LINES) return lines;
  const out = [];
  let next = 1;
  for (const line of lines) {
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))?/.exec(line);
    if (match) {
      // An empty new side ("+12,0") starts after line 12, not at it.
      const start = match[2] === "0" ? +match[1] + 1 : +match[1];
      if (start < next) return lines;
      for (; next < start; next++) out.push(`=${file[next - 1]}`);
    } else if (line[0] === "+" || line[0] === " ") {
      if (file[next - 1] !== line.slice(1)) return lines;
      next++;
    }
    out.push(line);
  }
  for (; next <= file.length; next++) out.push(`=${file[next - 1]}`);
  return out;
}

// Characters drawn about two columns wide in a monospace font: CJK, full-width forms, emoji.
const WIDE_CHAR = /[\p{Emoji_Presentation}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿！-｠￠-￦]/u;
// Wide characters a line may not start with (closing marks and small kana stay with the character before them).
const NO_START = /[、。，．！？：；）」』】〕〉》ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ\uFF09\uFF3D\uFF5D]/u;
// The columns a string takes.
function widthOf(text) {
  let w = 0;
  for (const ch of text) w += ch.charCodeAt(0) < 0x1100 ? 1 : WIDE_CHAR.test(ch) ? 2 : 1;
  return w;
}
// Where a line of text wraps to fit `cols` columns: the offset each visual line
// starts at (the first is 0). It breaks after the last space that fits, or where
// the edge cuts a word longer than a line; spaces may run past the edge, as in a
// text box. A wide (CJK) character may start a line anywhere, as text with no
// spaces between words would never break otherwise. A line's leading indent is never a line of its own.
function wrapStarts(text, cols) {
  const starts = [0];
  let col = 0, brk = -1, brkCol = 0, word = false;
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i)), w = ch.charCodeAt(0) < 0x1100 ? 1 : WIDE_CHAR.test(ch) ? 2 : 1, space = ch === " " || ch === "\t";
    if (w === 2 && word && !NO_START.test(ch)) { brk = i; brkCol = col; }
    if (!space && col > 0 && col + w > cols) {
      if (brk > starts[starts.length - 1]) { starts.push(brk); col -= brkCol; }
      else { starts.push(i); col = 0; }
      brk = -1;
      if (col > 0 && col + w > cols) { starts.push(i); col = 0; }
    }
    col += w; i += ch.length;
    if (space) { if (word) { brk = i; brkCol = col; } } else word = true;
  }
  return starts;
}
// Text cut into the lines a text box `cols` columns wide shows (wrapStarts),
// every "\n" a line of its own (a blank line too).
function wrapText(text, cols) {
  const out = [];
  for (const para of text.replace(/\r/g, "").replace(/\t/g, "    ").split("\n")) {
    const starts = wrapStarts(para, cols);
    starts.forEach((s, k) => out.push(para.slice(s, starts[k + 1] ?? para.length).trimEnd()));
  }
  return out;
}

// A short fingerprint of a string; a viewed mark is kept with the one of the file's diff, so a changed file loses it.
const hash = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return `${(h >>> 0).toString(36)}:${str.length}`; };
export default class Changes extends View {
  init(_props, cx) {
    // Opened as the send dialog (ask.js): this copy is the dialog, nothing else.
    if (props()?.dialog) { this.dialog = Object.create(Dialog.prototype); this.dialog.init(_props, cx); return; }
    // Opened with mod.open as a dialog: closes itself once something is sent.
    this.overlay = props()?.overlay ?? null;
    this.files = []; this.docs = new Map(); this.viewed = {}; this.expanded = new Set(); this.folded = new Set(); this.openDirs = new Set(); this.headAt = new Map(); this.items = []; this.sizes = []; this.listItems = []; this.listSizes = []; this.listStride = 1; this.diffWidth = 0; this.gutter = 30;
    this.comments = []; this.composer = null; this.drag = null; this.closedComments = new Set(); this.fullFiles = new Set(); this.handle = cx.focus_handle(); this.scroll = VirtualListScrollHandle.new();
    this.fontSize = codeSize(); this.row = rowOf(this.fontSize); this.unfolded = new Set(); this.collapsed = new Set();
    this.scope = "work"; this.sha = null; this.scopeInfo = null; this.choosingScope = false; this.range = ["HEAD"]; this.filePlan = null; this.log = null; this.refreshPending = false;
    this.note = TextareaState.new({ placeholder: "Leave a comment on these lines…", rows: 4 });
    this.note.set_auto_grow(4, 14);
    // Enter is the textarea's own newline; cmd/ctrl-enter (a `secondary` submit) saves. Esc cancels (on_key_down).
    this.note.on("submit", (e, cx) => { if (e?.secondary) { dropEnterNewline(this.note); this.noteText = this.note.value(); this.addComment(cx); } });
    this.note.on("change", (_e, cx) => { this.noteText = this.note.value(); cx.notify(); });
    this.noteText = "";
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    // Losing the keyboard to another pane draws nothing by itself: redraw when the focus ring changes.
    cx.timer.every(100, (cx) => {
      // The file at the top of the scrolled list (for the tree's highlight and
      // reviewer.ask), and the sticky header, which follows the scroll: a
      // wheel redraws at once, a scrollbar drag is caught here.
      const top = this.topFile();
      if (this.handle.is_focused() !== this.ring || top !== this.topShown || this.scrollY() !== this.drawnY) { this.topShown = top; cx.notify(); }
      this.loadNearby(cx);
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "ask") this.askAbout(this.current(), null, cx);
        else if (c === "submit") this.submit(cx);
        else if (c === "clear") this.setComments([], cx);
        else if (c === "scope") this.cycleScope(cx);
        else if (c === "full") this.toggleFull(cx);
        else if (c === "wrap") this.toggleWrap(cx);
        else if (c === "split") this.setSplit(!this.splitOn(), cx);
        else if (c === "side") { setShared(SIDE, this.side() === "left" ? "right" : "left"); }
        else if (c === "tab") this.toggleTab();
        // pane.go (cmd-alt-arrows) gave this panel the keyboard.
        else if (c === "focus") { if (this.composer) this.note.focus(); else this.handle.focus(); }
        cx.notify();
      }
    });
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  refresh(cx) {
    if (this.loading) { this.refreshPending = true; return; }
    const { cwd, on } = this.location(), context = this.key(), request = shared(OPEN);
    // The request this refresh answers; render never starts another refresh
    // for the same id, so a repo whose git keeps failing is read once, not in a loop.
    this.tried = request?.id ?? this.tried;
    if (context !== this.context) {
      this.context = context; this.root = null; this.log = null; this.files = []; this.open = null; this.comments = []; this.composer = null;
      this.filePlan = null; this.clearDocs(); this.error = null; this.note_ = null; this.watched = null; this.limited = false;
    }
    if (!cwd) return;
    this.loading = true; this.refreshPending = false;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on });
        if (this.key() !== context || this.refreshPending) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.filePlan = null; this.clearDocs(); this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        const status = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
        if (status.code !== 0) throw new Error(status.stderr);
        const head = await git(["rev-parse", "--verify", "HEAD"]);
        const hasHead = head.code === 0;
        // The scope in use (remembered per repo), and what this repo offers.
        // A request for a commit (`ref`) picks that commit's scope, as a click in the list would.
        const scopeKey = this.repoKey(root, on), requested = this.requestedFile(request, root, on);
        let wanted = null, refNote = null;
        if (requested !== null && typeof request.ref === "string" && request.ref) {
          const r = hasHead && !request.ref.startsWith("-") ? await git(["rev-parse", "--verify", "-q", `${request.ref}^{commit}`]) : null;
          if (r?.code === 0) { wanted = r.stdout.trim(); this.remember(SCOPE, `commit:${wanted}`, root, on); }
          else refNote = `Requested commit ${request.ref} isn't in this repo.`;
        }
        const remembered = (shared(SCOPE) ?? {})[scopeKey];
        let [scope, sha] = wanted ? ["commit", wanted] : root === this.root ? [this.scope, this.sha] : remembered?.startsWith("commit:") ? ["commit", remembered.slice(7)] : [remembered ?? null, null];
        const info = hasHead ? await this.scopes(git, scope === "commit" ? sha : null) : { branch: null, base: null, last: null, merge: null, commit: null };
        if (!scope) scope = info.merge ? "branch" : "work";
        if (scope === "branch" && !info.merge) scope = "work";
        if (scope === "last" && !info.last) scope = "work";
        if (scope === "commit" && !info.commit) { scope = "work"; sha = null; }
        if (scope === "commit" && info.commit) {
          // Normalize legacy "a..b" or pruned shas to canonical comma-separated full shas.
          if (sha !== info.commit.sha) { sha = info.commit.sha; this.remember(SCOPE, `commit:${sha}`, root, on); }
        }
        if (scope !== "commit") sha = null;
        // What is diffed: the working tree against one ref, one contiguous commit run, or multiple non-contiguous runs.
        const multiRuns = scope === "commit" && info.commit.runs.length > 1 ? info.commit.runs : null;
        const range = scope === "commit"
          ? (multiRuns ? multiRuns.flatMap((r) => [r.parent, r.tip]) : [info.commit.runs[0].parent, info.commit.runs[0].tip])
          : [scope === "branch" ? info.merge : scope === "last" ? `${info.last}~1` : "HEAD"];
        // Files: what differs in the range(s), plus (for the working tree) untracked files and conflicts from the status.
        const stats = {}, changed = new Map();
        let filePlan = null;
        if (multiRuns) {
          filePlan = await this.planMultiRuns(git, multiRuns, stats, changed);
        } else {
          const results = hasHead ? [await git(["diff", ...range, "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
          for (const result of results) {
            if (result.code !== 0) throw new Error(result.stderr);
            this.parseNumstat(result.stdout, stats);
          }
          if (hasHead) {
            const names = await git(["diff", ...range, "--name-status", "-z", "--no-renames"]);
            if (names.code !== 0) throw new Error(names.stderr);
            const parts = names.stdout.split("\0");
            // With diff.autoRefreshIndex off, a file whose stat changed but whose
            // content did not (touched, rewritten unchanged) is listed as M here
            // with no numstat line, until something else refreshes the index.
            for (let i = 0; i + 1 < parts.length && parts[i]; i += 2) { if (parts[i][0] !== "M" || stats[parts[i + 1]]) changed.set(parts[i + 1], parts[i][0]); }
          }
        }
        // Picked commits are history: the working tree's state is not part of them.
        const entries = scope === "commit" ? [] : status.stdout.split("\0").filter(Boolean);
        for (const entry of entries) {
          const xy = entry.slice(0, 2), path = entry.slice(3);
          if (xy === "??") changed.set(path, "?");
          else if (xy.includes("U") || xy === "AA" || xy === "DD") changed.set(path, "U");
          else if (!hasHead) changed.set(path, xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M");
        }
        const files = [];
        for (const [path, s0] of [...changed.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 1000)) {
          const fresh = s0 === "?", s = fresh ? "A" : s0 === "D" || s0 === "A" || s0 === "U" ? s0 : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        await this.countUntracked(files, root, on);
        if (this.key() !== context || this.refreshPending) return;
        if (root !== this.root || scope !== this.scope || sha !== this.sha || range.join(" ") !== this.range.join(" ")) { this.clearDocs(); }
        const changedRepo = root !== this.root || on !== this.on;
        const changedSet = changedRepo || scope !== this.scope || sha !== this.sha;
        this.root = root; this.on = on; this.hasHead = hasHead; this.scope = scope; this.sha = sha; this.scopeInfo = info; this.range = range; this.filePlan = filePlan;
        // Draft comments are shared across every view of the repo so switching views never loses them.
        this.comments = this.loadDrafts(root, on);
        if (changedSet) { this.loadViewed(); this.composer = null; }
        this.resetLoads();
        this.files = files; this.limited = changed.size > 1000; this.error = null;
        this.watch(root, cx);
        if (requested !== null) {
          // "": the repo itself, no file to select.
          if (requested !== "") {
            const found = files.some((f) => f.path === requested);
            if (found) { this.open = requested; this.remember(LAST, requested, root, on); this.expanded.add(requested); this.folded.delete(requested); this.pendingScroll = requested; }
            this.composer = null; this.note_ = found ? null : "Requested file has no diff in this scope (or is outside the first 1,000 files).";
          } else this.note_ = null;
          if (refNote) this.note_ = refNote;
          if (shared(OPEN)?.id === request.id) setShared(OPEN, null);
        }
        if (this.open && !files.some((f) => f.path === this.open)) this.open = null;
        // The file picked last in this repo is the current one again, else the first.
        if (!this.open && files.length) { const last = (shared(LAST) ?? {})[scopeKey]; this.open = files.some((f) => f.path === last) ? last : files[0].path; if (this.open !== files[0].path) this.pendingScroll = this.open; }
        for (const path of [...this.docs.keys()]) if (!files.some((f) => f.path === path)) this.docs.delete(path);
        this.rebuild(); cx.notify();
        await this.loadAll(context, cx);
        if (this.key() === context && this.pendingScroll) { this.scrollToFile(this.pendingScroll); this.pendingScroll = null; }
      } catch (e) { if (this.key() === context) this.error = String(e); }
      finally {
        this.loading = false;
        if (this.refreshPending) { this.refreshPending = false; this.refresh(cx); }
        cx.notify();
      }
    });
  }

  // Parse `git diff --numstat -z` output into `stats[path]`.
  parseNumstat(stdout, stats) {
    for (const entry of stdout.split("\0")) {
      const [a, d, ...parts] = entry.split("\t");
      if (!parts.length) continue;
      const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0, binary: false };
      stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: old.binary || a === "-" };
    }
  }

  // Plan how to diff each file across multiple non-contiguous commit runs:
  // - "single": touched by only one run -> diff that run directly.
  // - "combined": touched by multiple runs with no unselected commit editing the file in between
  //   (verified by comparing newBlob of each run to oldBlob of the next) -> one clean combined diff.
  // - "parts": touched by multiple runs AND an unselected commit also modified the file in between ->
  //   show each selected run's hunks with a commit separator so unselected changes are never mixed in.
  async planMultiRuns(git, runs, stats, changed) {
    const perRun = await Promise.all(runs.map(async (run) => {
      const [rawRes, numRes] = await Promise.all([
        git(["diff", run.parent, run.tip, "--raw", "--no-abbrev", "-z", "--no-renames"]),
        git(["diff", run.parent, run.tip, "--numstat", "-z", "--no-renames"]),
      ]);
      if (rawRes.code !== 0) throw new Error(rawRes.stderr);
      if (numRes.code !== 0) throw new Error(numRes.stderr);
      const runStats = {};
      this.parseNumstat(numRes.stdout, runStats);
      const entries = [];
      const parts = rawRes.stdout.split("\0");
      for (let i = 0; i + 1 < parts.length && parts[i]; i += 2) {
        const meta = parts[i].slice(1).split(" "), path = parts[i + 1];
        if (meta.length < 5) continue;
        const [, , oldBlob, newBlob, st] = meta;
        entries.push({ path, oldBlob, newBlob, status: st[0], stat: runStats[path] ?? { add: 0, del: 0, binary: false } });
      }
      return entries;
    }));
    const touches = new Map();
    perRun.forEach((entries, ri) => {
      for (const e of entries) (touches.get(e.path) ?? touches.set(e.path, []).get(e.path)).push({ ...e, ri, run: runs[ri] });
    });
    const plan = new Map(), combinedByRange = new Map();
    for (const [path, list] of touches) {
      if (list.length === 1) {
        const t = list[0];
        plan.set(path, { mode: "single", range: [t.run.parent, t.run.tip], runIdx: t.ri });
        changed.set(path, t.status);
        stats[path] = t.stat;
        continue;
      }
      const chainClean = list.every((t, idx) => idx === 0 || list[idx - 1].newBlob === t.oldBlob);
      const first = list[0], last = list[list.length - 1];
      if (chainClean) {
        // Added then deleted (or changed and reverted back to the exact same blob) across selected runs: no net diff.
        if (first.oldBlob === last.newBlob) continue;
        const range = [first.run.parent, last.run.tip];
        const status = ZERO_OID.test(first.oldBlob) ? "A" : ZERO_OID.test(last.newBlob) ? "D" : "M";
        plan.set(path, { mode: "combined", range });
        changed.set(path, status);
        const rk = `${range[0]}:${range[1]}`;
        (combinedByRange.get(rk) ?? combinedByRange.set(rk, { range, paths: [] }).get(rk)).paths.push(path);
      } else {
        const status = ZERO_OID.test(first.oldBlob) && !ZERO_OID.test(last.newBlob) ? "A" : ZERO_OID.test(last.newBlob) ? "D" : "M";
        plan.set(path, { mode: "parts", parts: list.map((t) => ({ runIdx: t.ri, run: t.run, status: t.status, binary: t.stat.binary })) });
        changed.set(path, status);
        stats[path] = {
          add: list.reduce((n, t) => n + t.stat.add, 0),
          del: list.reduce((n, t) => n + t.stat.del, 0),
          binary: list.some((t) => t.stat.binary),
        };
      }
    }
    // Exact numstat for combined files so line totals reflect the net diff rather than a raw sum.
    await Promise.all([...combinedByRange.values()].map(async ({ range, paths }) => {
      for (let i = 0; i < paths.length; i += 200) {
        const r = await git(["diff", ...range, "--numstat", "-z", "--no-renames", "--", ...paths.slice(i, i + 200)]);
        if (r.code === 0) this.parseNumstat(r.stdout, stats);
      }
    }));
    return plan;
  }

  // Untracked files have no numstat line: count their lines with one
  // `grep -c` per refresh (a last line without a newline counts, binary files
  // are skipped). Exit 1 (only empty files) and 2 (a file deleted since the
  // status) still print usable counts. Without grep (Windows) the lines are
  // counted when the file is opened.
  async countUntracked(files, root, on) {
    const fresh = files.filter((f) => f.fresh);
    if (!fresh.length || (!on && /^[A-Za-z]:[\\/]/.test(root))) return;
    for (let i = 0; i < fresh.length; i += 200) {
      const chunk = fresh.slice(i, i + 200), byPath = new Map(chunk.map((f) => [f.path, f]));
      const r = await exec("grep", ["-cHI", "", "--", ...chunk.map((f) => f.path)], { cwd: root, on }).catch(() => null);
      if (!r || r.code > 2) continue;
      for (const line of r.stdout.split("\n")) {
        const at = line.lastIndexOf(":"), f = byPath.get(line.slice(0, at));
        if (f && at > 0) f.add = Number(line.slice(at + 1)) || 0;
      }
    }
  }

  // The pane this copy is shown in, or null in a dialog or a layout block (the
  // side panel). A mod pane is not told its id, but pane.split and tab.new
  // focus the pane they make, so a copy takes the focused reviewer pane nobody
  // has taken, else (after a restart) the shown tab's only one. While the shown
  // layout has a reviewer block of its own, only copies opened with props
  // `as: "pane"` (the Changes button and the moves below) look for a pane.
  here() {
    if (this.overlay) return null;
    const all = panes();
    if (this.pane) { const p = all.find((p) => p.pane === this.pane); if (p) return p; claimed.delete(this.pane); this.pane = null; }
    if (props()?.as !== "pane" && hasBlock(layout())) return null;
    const f = focused(), free = all.filter((p) => p.mod === "reviewer" && !claimed.has(p.pane));
    const tabs = free.filter((p) => p.tab === f?.tab), p = free.find((p) => p.pane === f?.pane) ?? (tabs.length === 1 ? tabs[0] : null);
    if (!p) return null;
    this.pane = p.pane; claimed.add(p.pane);
    // Herdr's pane header shows the pane's name, else the mod's ("reviewer").
    if (!p.name) run("pane.rename", { pane: p.pane, name: "Changes" });
    return p;
  }
  // What is reviewed. In a pane, the repo of its own tab: the focused pane
  // there, else the last one that was, else the pane it was opened beside (or
  // left for a tab of its own), else any terminal in the tab. A mod pane has no
  // folder, so following the focus as the side panel does would land on the
  // space's folder whenever the review itself has the keyboard.
  location() {
    const here = this.here();
    if (!here) return location();
    const all = panes(), f = focused(), find = (id) => id ? all.find((p) => p.pane === id && p.cwd) : null;
    const tab = all.filter((p) => p.tab === here.tab && p.cwd);
    const p = tab.find((p) => p.pane === f?.pane) ?? find(this.lastPane) ?? find(props()?.beside) ?? find(props()?.home?.beside) ?? tab[0];
    if (!p) return location();
    this.lastPane = p.pane;
    return { cwd: p.cwd, on: spaces().find((s) => s.active)?.machine ?? null };
  }
  key() { return JSON.stringify(this.location()); }
  // Where a review in a tab of its own came from ({ tab, beside }), while that tab is still open.
  home(here) {
    const h = props()?.home;
    return here && h?.tab && h.tab !== here.tab && panes().some((p) => p.tab === h.tab) ? h : null;
  }
  // The props a moved copy starts with: the block props (palette, font size...) and where it is.
  passOn(extra) { const { home: _h, beside: _b, overlay: _o, dialog: _d, ...rest } = props() ?? {}; return { ...rest, as: "pane", ...extra }; }
  // The new copy opens on the file at the top of this one (it opens on the repo's last picked file).
  keepPlace() { const top = this.topFile(); if (top && this.root) this.remember(LAST, top); }
  // Own tab: the review moves into a new tab, remembering the pane it sat beside.
  ownTab() {
    const here = this.here();
    if (!here) return;
    const others = panes().filter((p) => p.tab === here.tab && p.pane !== here.pane);
    if (!others.length) return;
    const beside = others.find((p) => p.pane === props()?.beside) ?? others[0];
    this.keepPlace();
    run("tab.new", { name: "Review", mod: "reviewer", props: this.passOn({ home: { tab: here.tab, beside: beside.pane } }) });
    run("pane.close", { pane: here.pane });
  }
  // The tab button and `reviewer.tab`: Own tab beside other panes, else Back.
  toggleTab() {
    const here = this.here();
    if (!here) return;
    if (panes().some((p) => p.tab === here.tab && p.pane !== here.pane)) this.ownTab(); else if (this.home(here)) this.goBack();
  }
  // Back: the review is split in again beside the pane it left, that tab is
  // shown and this one closed, so the tab looks as it did. With its tab gone
  // (or holding a review again) it just closes, or shows that tab.
  goBack() {
    const here = this.here();
    if (!here) return;
    const home = this.home(here), there = home ? panes().filter((p) => p.tab === home.tab) : [];
    this.keepPlace();
    if (there.length && !there.some((p) => p.mod === "reviewer")) {
      const beside = there.find((p) => p.pane === home.beside) ?? there.find((p) => p.focused) ?? there[0];
      run("tab.select", { id: home.tab });
      run("pane.split", { direction: "right", pane: beside.pane, mod: "reviewer", props: this.passOn({ beside: beside.pane }) });
    } else if (there.length) run("tab.select", { id: home.tab });
    run("tab.close", { id: here.tab });
  }
  // A review in a tab of its own records where it came from in shared HOMES,
  // so the tab bar's Changes button can light up and show it from there; the
  // button asks it to go back with a one-shot BACK request naming its tab.
  syncTab(here, cx) {
    const homes = shared(HOMES) ?? {}, home = this.home(here), alone = here && panes().filter((p) => p.tab === here.tab).length === 1;
    if (here && alone && home && (homes[here.tab]?.tab !== home.tab || homes[here.tab]?.beside !== home.beside)) {
      const live = new Set(panes().map((p) => p.tab)), next = {};
      for (const [id, h] of Object.entries(homes)) if (live.has(id)) next[id] = h;
      setShared(HOMES, { ...next, [here.tab]: home });
    }
    const back = shared(BACK);
    if (here && back?.tab === here.tab && back.id !== this.backDone) {
      this.backDone = back.id; setShared(BACK, null);
      if (Date.now() - (back.at ?? 0) < OPEN_TTL) cx.timer.after(1, () => this.goBack());
    }
  }

  // A request's path relative to the repo `root` on machine `on` ("" for the
  // repo folder itself), or null when it is not for that repo and machine (or
  // is stale). Windows paths compare case-insensitively.
  requestedFile(request, root0 = this.root, on = this.on) {
    if (!root0 || this.stale(request) || typeof request.path !== "string" || (request.on ?? null) !== (on ?? null)) return null;
    const windows = !on && /^[A-Za-z]:[\\/]/.test(root0);
    const root = (windows ? root0.replaceAll("\\", "/") : root0).replace(/\/$/, ""), path = (windows ? request.path.replaceAll("\\", "/") : request.path).replace(/\/$/, "");
    const fold = (s) => windows ? s.toLowerCase() : s;
    if (fold(path) === fold(root)) return "";
    return fold(path).startsWith(fold(root) + "/") ? path.slice(root.length + 1) : null;
  }
  // Malformed, or older than OPEN_TTL: dropped, whichever repo it was for.
  stale(request) {
    return typeof request?.id !== "string" || !request.id || typeof request.at !== "number" || Date.now() - request.at > OPEN_TTL;
  }

  // The per-repo shared maps (scope, last file) are keyed by machine and repo root.
  repoKey(root = this.root, on = this.on) { return `${on ?? ""}:${root}`; }
  remember(name, value, root = this.root, on = this.on) { setShared(name, { ...(shared(name) ?? {}), [this.repoKey(root, on)]: value }); }

  // The shown scope's id: its name, or "commit:<sha[,sha...]>" for picked commit(s).
  scopeId(scope = this.scope, sha = this.sha) { return scope === "commit" ? `commit:${sha}` : scope; }
  // Draft comments are kept per repo (and machine), shared across every view/scope so comments
  // made on individual commits or any diff view are never lost when switching views.
  draftKey(root = this.root, on = this.on) { return `${on ?? ""}:${root}`; }
  legacyScopeLabel(scopeId) {
    if (scopeId === "work") return "Uncommitted";
    if (scopeId === "last") return "Last commit";
    if (scopeId === "branch") return "vs base";
    if (scopeId?.startsWith("commit:")) {
      const rest = scopeId.slice(7);
      if (rest.includes(",")) return `${rest.split(",").filter(Boolean).length} commits`;
      if (rest.includes("..")) { const [a, b] = rest.split(".."); return `Commits ${a.slice(0, 7)}..${b.slice(0, 7)}`; }
      return `Commit ${rest.slice(0, 7)}`;
    }
    return null;
  }
  loadDrafts(root = this.root, on = this.on) {
    if (!root) return [];
    const drafts = { ...(shared(DRAFTS) ?? {}) }, base = this.draftKey(root, on), prefix = `${base}:`;
    const merged = Array.isArray(drafts[base]) ? [...drafts[base]] : [];
    const seen = new Set(merged.map((c) => c?.id));
    let migrated = false;
    // Migrate any legacy per-scope draft buckets (<on>:<root>:work|last|branch|commit:...) into the repo bucket.
    for (const k of Object.keys(drafts)) {
      if (k.startsWith(prefix) && /^(work|last|branch|commit:)/.test(k.slice(prefix.length))) {
        const legacyScope = k.slice(prefix.length);
        for (const c of drafts[k] ?? []) {
          if (!c || seen.has(c.id)) continue;
          seen.add(c.id);
          merged.push(c.scopeId ? c : { ...c, scopeId: legacyScope, scopeLabel: this.legacyScopeLabel(legacyScope) });
        }
        delete drafts[k];
        migrated = true;
      }
    }
    if (migrated) {
      if (merged.length) drafts[base] = merged; else delete drafts[base];
      setShared(DRAFTS, drafts);
    }
    return merged;
  }

  // What this repo can be reviewed against: its branch, the base branch
  // (props.base, else origin/HEAD, else main, else master), the merge
  // base with it (null when on the base itself), HEAD's short hash
  // when it has a parent, and the picked commit(s) `sha` (null when gone).
  async scopes(git, sha) {
    const out = async (args) => { const r = await git(args); return r.code === 0 ? r.stdout.trim() : null; };
    const branch = await out(["rev-parse", "--abbrev-ref", "HEAD"]);
    let base = typeof props()?.base === "string" ? props().base : null;
    if (!base) { const h = await out(["symbolic-ref", "-q", "refs/remotes/origin/HEAD"]); if (h) base = h.replace(/^refs\/remotes\/origin\//, ""); }
    const has = async (ref) => (await out(["rev-parse", "--verify", "-q", ref])) !== null;
    if (!base) for (const b of ["main", "master"]) { if (await has(`refs/remotes/origin/${b}`) || await has(`refs/heads/${b}`)) { base = b; break; } }
    // Compared the way a pull request is: against origin/<base> when it exists
    // (a local base that is never pulled falls behind), else the local branch.
    let merge = null, baseRef = base;
    if (base && branch !== base) {
      baseRef = await has(`refs/remotes/origin/${base}`) ? `origin/${base}` : base;
      merge = await out(["merge-base", baseRef, "HEAD"]);
      if (merge && (await out(["rev-parse", "HEAD"])) === merge) merge = null;
    }
    const last = (await out(["rev-parse", "--verify", "-q", "HEAD~1"])) !== null ? await out(["rev-parse", "--short", "HEAD"]) : null;
    const subject = last ? await out(["log", "-1", "--format=%s"]) : null;
    let commit = null;
    if (sha) {
      // One commit, a comma-separated list of arbitrary commits (oldest first), or a legacy "oldest..newest" range.
      let rawShas;
      if (sha.includes("..")) {
        const [first, lastSha] = sha.split("..");
        const firstFull = await out(["rev-parse", "--verify", "-q", `${first}^{commit}`]);
        const lastFull = await out(["rev-parse", "--verify", "-q", `${lastSha}^{commit}`]);
        if (firstFull && lastFull) {
          const firstParent = await out(["rev-parse", "--verify", "-q", `${firstFull}~1`]);
          const revList = await out(["rev-list", "--first-parent", "--reverse", firstParent ? `${firstParent}..${lastFull}` : lastFull]);
          rawShas = revList ? revList.split("\n").filter(Boolean) : [firstFull, lastFull];
          if (!firstParent && rawShas.includes(firstFull)) rawShas = rawShas.slice(rawShas.indexOf(firstFull));
        } else rawShas = [];
      } else {
        rawShas = [...new Set(sha.split(",").filter(Boolean))];
      }
      const resolved = await Promise.all(rawShas.map(async (ref) => {
        const f = await out(["log", "-1", "--format=%H%x1f%h%x1f%P%x1f%s", `${ref}^{commit}`, "--"]);
        if (!f) return null;
        const [full, short, parents, subj] = f.split("\x1f");
        return { sha: full, short, firstParent: parents ? parents.split(" ")[0] : null, subject: subj };
      }));
      let emptyHash = null;
      const commits = [];
      for (const item of resolved) {
        if (!item || commits.some((c) => c.sha === item.sha)) continue;
        // A root commit is diffed against the empty tree.
        const parent = item.firstParent || (emptyHash ??= await out(["hash-object", "-t", "tree", "/dev/null"]));
        if (parent) commits.push({ sha: item.sha, short: item.short, parent, subject: item.subject });
      }
      if (commits.length) {
        // Group consecutive first-parent commits into maximal contiguous runs; non-adjacent commits become separate runs.
        const runs = [];
        for (const c of commits) {
          const prev = runs[runs.length - 1];
          if (prev && c.parent === prev.tip) {
            prev.tip = c.sha;
            prev.commits.push(c);
            prev.short = `${prev.commits[0].short}..${c.short}`;
          } else {
            runs.push({ parent: c.parent, tip: c.sha, commits: [c], short: c.short });
          }
        }
        const count = commits.length, single = count === 1, contiguous = runs.length === 1;
        commit = {
          sha: commits.map((c) => c.sha).join(","),
          commits,
          runs,
          count,
          contiguous,
          short: single ? commits[0].short : contiguous ? runs[0].short : commits.map((c) => c.short).join(", "),
          subject: single ? commits[0].subject : null,
          parent: runs[0].parent,
          tip: runs[runs.length - 1].tip,
        };
      }
    }
    return { branch, base, baseRef, merge, last, subject, commit };
  }

  // The selected commit SHAs (oldest first) when in commit scope.
  selectedShas() {
    if (this.scope !== "commit" || !this.sha) return [];
    if (this.sha.includes("..")) {
      if (this.scopeInfo?.commit?.commits?.length) return this.scopeInfo.commit.commits.map((c) => c.sha);
      if (this.log) {
        const [first, last] = this.sha.split("..");
        const at = (s) => this.log.findIndex((c) => c.sha === s || c.sha.startsWith(s));
        const lo = at(last), hi = at(first);
        if (lo >= 0 && hi >= 0) {
          const out = [];
          for (let i = Math.max(lo, hi); i >= Math.min(lo, hi); i--) out.push(this.log[i].sha);
          return out;
        }
      }
      return [];
    }
    return this.sha.split(",").filter(Boolean);
  }
  // The scope's name for the header and the submit message.
  scopeLabel(scope = this.scope) {
    const i = this.scopeInfo ?? {};
    if (scope === "branch") return `vs ${i.baseRef ?? i.base}`;
    if (scope === "last") return "Last commit";
    if (scope === "commit") {
      if (i.commit && i.commit.sha === this.sha) return i.commit.count > 1 ? `${i.commit.count} commits` : `Commit ${i.commit.short ?? ""}`;
      const list = this.selectedShas();
      if (list.length > 1) return `${list.length} commits`;
      if (list.length === 1) return `Commit ${list[0].slice(0, 7)}`;
      return i.commit?.count > 1 ? `${i.commit.count} commits` : `Commit ${i.commit?.short ?? ""}`;
    }
    return "Uncommitted";
  }
  scopeWords() {
    const i = this.scopeInfo ?? {};
    return this.scope === "branch" ? `all changes on branch ${i.branch} since it left ${i.baseRef ?? i.base} (merge base ${(i.merge ?? "").slice(0, 7)}), committed or not`
      : this.scope === "last" ? `the last commit (${i.last}${i.subject ? `, "${i.subject}"` : ""}) plus the uncommitted changes`
      : this.scope === "commit" && i.commit?.count > 1 && i.commit?.contiguous ? `commits ${i.commit.short} (${i.commit.count} commits) together, against the parent of the first`
      : this.scope === "commit" && i.commit?.count > 1 ? `${i.commit.count} selected commits (${i.commit.short})`
      : this.scope === "commit" ? `commit ${i.commit?.short}${i.commit?.subject ? ` ("${i.commit.subject}")` : ""} on its own, against its parent`
      : "uncommitted changes";
  }
  // `sha`: a commit hash, or comma-separated commit hashes (oldest first), for the "commit" scope.
  // `keepOpen`: leave the picker open (a commit's checkbox was ticked).
  setScope(scope, cx, sha = null, keepOpen = false) {
    const id = this.scopeId(scope, sha);
    if (!this.root || id === this.scopeId()) { if (!keepOpen) this.choosingScope = false; cx.notify(); return; }
    this.remember(SCOPE, id);
    this.scope = scope; this.sha = sha; this.choosingScope = keepOpen; this.composer = null; this.filePlan = null; this.clearDocs();
    this.comments = this.loadDrafts(); this.loadViewed(); this.rebuild();
    this.refresh(cx); cx.notify();
  }
  // Whether commit `sha` is currently checked in the picker.
  isCommitChecked(sha, selected = this.selectedShas()) {
    return selected.some((s) => sha === s || sha.startsWith(s));
  }
  // A commit's checkbox: toggle that commit independently (arbitrary non-contiguous sets allowed).
  // Unchecking the last selected commit goes back to the default scope.
  toggleCommit(sha, cx) {
    const cur = this.selectedShas();
    const matched = cur.filter((s) => sha === s || sha.startsWith(s));
    let next;
    if (matched.length) {
      next = cur.filter((s) => !(sha === s || sha.startsWith(s)));
      if (!next.length) { this.setScope(this.scopeInfo?.merge ? "branch" : "work", cx, null, true); return; }
    } else {
      next = [...cur, sha];
    }
    // Keep commits ordered oldest-to-newest (matching log order reversed; any commit outside the log stays first).
    if (this.log) {
      const logShas = new Set(this.log.map((c) => c.sha));
      const outside = next.filter((s) => !this.log.some((c) => c.sha === s || c.sha.startsWith(s)));
      const inside = [];
      for (let i = this.log.length - 1; i >= 0; i--) {
        if (this.isCommitChecked(this.log[i].sha, next)) inside.push(this.log[i].sha);
      }
      next = [...outside, ...inside.filter((s) => logShas.has(s))];
    }
    this.setScope("commit", cx, next.join(","), true);
  }
  // From a picked commit, the next scope is Uncommitted.
  cycleScope(cx) {
    const ok = SCOPES.filter((s) => s === "work" || (s === "last" ? this.scopeInfo?.last : this.scopeInfo?.merge));
    this.setScope(ok[(ok.indexOf(this.scope) + 1) % ok.length], cx);
  }
  // The commits for the picker, read when it opens: on a branch that has left
  // its base, the branch's own (first-parent, since the merge base); else the
  // last LOG_SIZE on HEAD. First-parent: commits merged in show as their merge.
  loadLog(cx) {
    const root = this.root, on = this.on, context = this.context, merge = this.scopeInfo?.merge;
    if (!root || !this.hasHead) return;
    cx.spawn(async (cx) => {
      const r = await exec("git", [...READ, "log", "--first-parent", `-n${LOG_SIZE}`, "--format=%H%x1f%h%x1f%s%x1f%ar%x1f%an", ...(merge ? [`${merge}..HEAD`] : []), "--"], { cwd: root, on });
      if (this.key() !== context || root !== this.root) return;
      this.log = r.code !== 0 ? [] : r.stdout.split("\n").filter(Boolean).map((l) => { const [sha, short, subject, when, author] = l.split("\x1f"); return { sha, short, subject, when, author }; });
      cx.notify();
    });
  }

  // Load the selected file after metadata refresh; viewport polling handles the rest.
  async loadAll(context, cx) {
    if (this.key() !== context) return;
    // Metadata is cheap; the selected file must not wait for an entire repo diff.
    const path = this.open ?? this.files[0]?.path;
    if (path) await this.ensure(path, cx, true);
  }
  // Read only this path; unchanged content keeps its tokenized rows and layout.
  async loadDoc(file, context, loads = this.loads) {
    const path = file.path, root = this.root, on = this.on, plan = this.filePlan, curRange = this.range;
    const p = plan?.get(path);
    let lines, raw;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) throw new Error("Cannot read file");
      if (text.includes("\0")) { lines = ["Binary file · no text diff"]; raw = "binary"; }
      else {
        file.add = countLines(text); raw = `new:${hash(text)}`;
        if (this.docs.get(path)?.raw === raw) return;
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else if (p?.mode === "parts") {
      lines = [];
      const rawParts = [];
      for (const part of p.parts) {
        const r = await exec("git", [...READ, "--literal-pathspecs", "diff", part.run.parent, part.run.tip, "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--", path], { cwd: root, on });
        if (r.code !== 0) throw new Error(r.stderr);
        const all = r.stdout.replace(/\n$/, "").split("\n");
        rawParts.push(all.join("\n"));
        const label = part.run.commits.length === 1
          ? `Commit ${part.run.short}${part.run.commits[0].subject ? ` · ${part.run.commits[0].subject}` : ""}`
          : `Commits ${part.run.short} (${part.run.commits.length} commits)`;
        lines.push(`\x1f${label}`);
        const first = all.findIndex((l) => l.startsWith("@@"));
        lines.push(...(first < 0 ? [part.binary ? "Binary file changed" : "No text diff available"] : all.slice(first)));
      }
      raw = hash(rawParts.join("\n\x1f\n"));
      if (this.docs.get(path)?.raw === raw) return;
    } else {
      const range = p ? p.range : (this.hasHead ? curRange : []);
      const r = await exec("git", [...READ, "--literal-pathspecs", "diff", ...range, "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n");
      raw = hash(all.join("\n"));
      if (this.docs.get(path)?.raw === raw) return;
      const first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
      // The unchanged lines around the hunks, from the new side of the file:
      // the picked commit's blob, else the working tree. A cut diff or a deleted file has none.
      if (first >= 0 && lines.length <= DIFF_LINES && file.status !== "D") {
        const commit = this.scope === "commit" && range.length === 2 ? range[1] : null;
        const text = commit ? await exec("git", [...READ, "show", `${commit}:${path}`], { cwd: root, on }).then((s) => s.code === 0 ? s.stdout : null).catch(() => null)
          : await readTextFile(`${root}/${path}`, { on }).catch(() => null);
        if (typeof text === "string") lines = fillGaps(lines, text);
      }
    }
    if (lines.length > (lines.some((l) => l[0] === "=") ? FILE_LINES + DIFF_LINES : DIFF_LINES)) lines = lines.slice(0, DIFF_LINES);
    if (this.loads === loads && this.key() === context && root === this.root && this.filePlan === plan && this.range === curRange) this.setDoc(path, lines.map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line), raw);
  }
  resetLoads() {
    // Resolve abandoned queued requests too: a refresh may be awaiting one.
    for (const read of this.loads?.queue ?? []) read.done();
    this.loads = { reads: new Map(), queue: [], active: 0, checked: new Set(), errors: new Set() };
  }

  ensure(path, cx, force = false, nearby = false) {
    const file = this.files.find((f) => f.path === path);
    if (!file) return Promise.resolve();
    if (!this.loads) this.resetLoads();
    const loads = this.loads, existing = loads.reads.get(path);
    if (existing) {
      if (!nearby) {
        existing.nearby = false;
        const i = loads.queue.indexOf(existing);
        if (i >= 0) loads.queue.unshift(...loads.queue.splice(i, 1));
        this.pumpLoads(cx);
      }
      return existing.promise;
    }
    if (!force && this.docs.has(path) && !loads.errors.has(path) && (!nearby || loads.checked.has(path))) return Promise.resolve();
    if (nearby && loads.errors.has(path)) return Promise.resolve();
    let done;
    const promise = new Promise((resolve) => { done = resolve; });
    const read = { file, promise, done, context: this.context, nearby };
    loads.reads.set(path, read);
    if (nearby) loads.queue.push(read); else loads.queue.unshift(read);
    this.pumpLoads(cx);
    return promise;
  }

  pumpLoads(cx) {
    const loads = this.loads;
    while ((this.reading ?? 0) < LOAD_CONCURRENCY && loads.queue.length) {
      if (loads.queue[0].nearby && (this.jump || this.topAfter)) break;
      const read = loads.queue.shift(), path = read.file.path;
      loads.active++; this.reading = (this.reading ?? 0) + 1;
      cx.spawn(async (cx) => {
        try {
          await this.loadDoc(read.file, read.context, loads);
          if (this.loads === loads) { loads.checked.add(path); loads.errors.delete(path); }
        } catch {
          if (this.loads === loads && this.key() === read.context) {
            loads.errors.add(path);
            this.setDoc(path, ["Cannot preview this diff (too large or unreadable). Click the file to retry."], "error");
          }
        } finally {
          loads.reads.delete(path); loads.active--; this.reading--; read.done();
          // Old-generation reads still occupy a slot until their I/O finishes.
          this.pumpLoads(cx);
          if (this.loads === loads) cx.notify();
        }
      });
    }
  }

  loadNearby(cx) {
    if (this.loading || this.topAfter || this.jump || !this.items.length) return;
    let height = 600; try { height = this.scroll.viewport_size().height || height; } catch {}
    const y = this.scrollY(), start = Math.max(0, this.indexAt(Math.max(0, y - height))), paths = new Set();
    for (let i = start; i < this.items.length && this.tops[i] < y + height * 2; i++) {
      const path = this.items[i].path;
      if (path && (!this.collapsedFile(path) || this.isViewed(path))) paths.add(path);
    }
    for (const path of paths) this.ensure(path, cx, false, true);
    if (this.loads) this.pumpLoads(cx);
  }

  clearDocs() {
    this.resetLoads(); this.jump = null; this.topAfter = null;
    this.docs = new Map(); this.expanded = new Set(); this.folded = new Set(); this.openDirs = new Set(); this.measure();
  }
  // The rows, folds and anchors of one file's diff. `raw` fingerprints it (a viewed mark holds only while it is the same).
  setDoc(path, lines, raw) {
    const visible = this.itemAt(this.scrollY()), anchor = this.jump ?? (visible ? { key: visible.key, path: visible.path } : null);
    const oldTop = visible ? this.tops[this.indexAt(this.scrollY())] : null;
    const prev = this.docs.get(path), rows = diffRows(lines, languageOf(path)), gaps = [], index = new Map();
    rows.forEach((r, i) => { if (r.gap !== undefined) (gaps[r.gap] ??= []).push(i); });
    rows.forEach((r, i) => { const k = descKey(desc(r)); if (!index.has(k)) index.set(k, i); });
    let maxNumber = 0, widest = 0;
    for (const r of rows) maxNumber = Math.max(maxNumber, r.number ?? 0, r.old ?? 0);
    for (const line of lines) widest = Math.max(widest, widthOf(line));
    this.docs.set(path, { lines, rows, gaps, index, raw, fp: raw, maxNumber, widest, unfolded: prev?.unfolded ?? new Map() });
    if (this.viewed[path] === "?") { this.viewed[path] = raw; this.saveViewed(); }
    else if (this.viewed[path] && this.viewed[path] !== raw) { delete this.viewed[path]; this.saveViewed(); }
    this.measure();
    if (anchor) {
      let at = this.items.findIndex((it) => it.key === anchor.key);
      if (at < 0) at = this.headAt.get(anchor.path) ?? -1;
      if (at >= 0 && (this.jump || this.tops[at] !== oldTop)) {
        if (anchor.strategy === "center") this.scrollItem(at, "center"); else this.scrollToTop(at);
      }
    }
  }

  // Viewed marks of the shown repo and scope: { path: fingerprint of the diff when it was marked }.
  viewedKey() { return `${this.repoKey()}:${this.scopeId()}`; }
  loadViewed() { this.viewed = { ...((shared(VIEWED) ?? {})[this.viewedKey()] ?? {}) }; }
  saveViewed() {
    const all = { ...(shared(VIEWED) ?? {}) };
    if (Object.keys(this.viewed).length) all[this.viewedKey()] = this.viewed; else delete all[this.viewedKey()];
    setShared(VIEWED, all);
  }
  // Marked, and the file is as it was then (or not read yet).
  isViewed(path) {
    const fp = this.viewed[path];
    if (!fp) return false;
    const d = this.docs.get(path);
    return !d || fp === "?" || d.fp === fp;
  }
  toggleViewed(path, cx) {
    if (this.isViewed(path)) { delete this.viewed[path]; this.folded.delete(path); }
    else { this.viewed[path] = this.docs.get(path)?.fp ?? "?"; this.expanded.delete(path); this.folded.delete(path); this.ensure(path, cx); }
    this.saveViewed(); this.rebuild(); cx.notify();
  }
  unmarkAllViewed(cx) {
    for (const path of Object.keys(this.viewed)) this.folded.delete(path);
    this.viewed = {};
    this.saveViewed(); this.rebuild(); cx.notify();
  }
  // A viewed file's diff is folded to its header unless opened; any file can also be folded by hand.
  collapsedFile(path) { return this.folded.has(path) || (this.isViewed(path) && !this.expanded.has(path)); }
  toggleFold(path, cx) {
    if (this.collapsedFile(path)) { this.expanded.add(path); this.folded.delete(path); this.ensure(path, cx); }
    else { this.folded.add(path); this.expanded.delete(path); }
    this.rebuild(); cx.notify();
  }
  // The changed files in the order they are listed, which is the order they scroll in.
  ordered() { return this.treeRows(true).filter((r) => !r.dir).map((r) => r.f); }
  // The file whose header or lines are at the top of the scrolled list, else null.
  // How far the diff is scrolled down, in layout px.
  scrollY() { try { return Math.abs(this.scroll.offset().y); } catch { return 0; } }
  // The sticky header: the file whose own header has scrolled off the top,
  // pinned there until the gap before the next file pushes it up (`top` <= 0).
  sticky() {
    const y = this.scrollY(), heads = this.headRows ?? [];
    let lo = 0, hi = heads.length - 1;
    if (hi < 0 || this.tops[heads[0].at] >= y) return null;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.tops[heads[mid].at] <= y) lo = mid; else hi = mid - 1; }
    const { at, end: endAt } = heads[lo], top = this.tops[at];
    if (top >= y) return null;
    const end = endAt < this.items.length ? this.tops[endAt] : this.tops.at(-1) + this.sizes.at(-1);
    const shift = Math.min(0, end - y - HEAD_H);
    return shift <= -HEAD_H ? null : { it: this.items[at], top: shift };
  }
  // A press on a file header: its eye (`pressX` across it) marks the file
  // reviewed, the button after the path copies the path, anywhere else folds
  // or opens it. `pinned`: the sticky copy,
  // after which the file's own header is brought to the top.
  headPress(path, x, pinned, cx) {
    // The copy button sits 8px after the path, whose width the code font gives from its length
    // (0.6 em a character, measured on the header; a few px of slack either side), or the
    // room the header leaves it when it is cut short (headPathMax).
    const it = this.items[this.headAt.get(path)];
    const end = HEAD_PATH_X + Math.min(path.length * 12 * 0.6, it ? this.headPathMax(it) : Infinity) + 8;
    if (x != null && x >= end - 5 && x <= end + COPY_SIZE + 5) { this.copyPath(path, cx); return; }
    if (x != null && x >= HEAD_BOX[0] && x <= HEAD_BOX[1]) this.toggleViewed(path, cx); else this.toggleFold(path, cx);
    if (pinned) this.scrollToFile(path);
  }
  // A file header's labels at the right, as [text, font size]: reviewed, comments, +added, −removed.
  headRight(it) {
    const f = it.f, k = this.perFile?.[f.path];
    return [it.viewed && [it.collapsed ? "Reviewed · click to show" : "Reviewed", 10], k && [`${k} comment${k > 1 ? "s" : ""}`, 10], f.add > 0 && [`+${f.add}`, 11], f.del > 0 && [`−${f.del}`, 11]].filter(Boolean);
  }
  // The most room a file header's path has: the header's diff column, less what is left of
  // the path (HEAD_PATH_X), the copy button and the labels at the right, each 8px apart, and 10px padding.
  headPathMax(it) {
    const right = this.headRight(it).reduce((n, [text, size]) => n + 8 + text.length * size * 0.6, 0);
    return Math.max(40, this.diffView() - HEAD_PATH_X - 8 - COPY_SIZE - 8 - right - 10 - 4);
  }
  // Copy a file's path (relative to the repo, as its header shows it) to the clipboard.
  copyPath(path, cx) {
    try { cx.write_to_clipboard(path); } catch (e) { this.note_ = `Copy failed: ${e}`; cx.notify(); return; }
    const token = this.copiedPath = path;
    cx.timer.after(1500, (cx) => { if (this.copiedPath === token) { this.copiedPath = null; cx.notify(); } });
    cx.notify();
  }
  topFile() {
    const i = this.indexAt(this.scrollY());
    return (i < 0 ? this.items.at(-1) : this.items[i])?.path ?? null;
  }
  current() { return this.topShown ?? this.open; }
  scrollToFile(path) { const i = this.headAt.get(path); if (i !== undefined) this.scrollToTop(i); }
  // Brings item `i` to the top of the view. The list's "top" means the near edge, so an
  // item below the view would land at the bottom: the view is first moved just past it
  // (its top at or above the view's), and the next frame asks again, the top now being near.
  scrollToTop(i) {
    if (!this.items[i]) return;
    const it = this.items[i];
    this.jump = { path: it.path, key: it.key, strategy: "top" };
    let view = 0; try { view = this.scroll.viewport_size().height; } catch {}
    if (!view || this.tops[i] <= this.scrollY()) { this.scrollItem(i, "top", true); this.topAfter = this.jump; return; }
    let j = i;
    while (j < this.items.length - 1 && this.tops[j] + this.sizes[j] < this.tops[i] + view) j++;
    this.scrollItem(j, "top", true);
    this.topAfter = this.jump;
  }
  scrollItem(i, strategy, transient = false) {
    const it = this.items[i];
    if (!it) return;
    if (!transient) { this.jump = { path: it.path, key: it.key, strategy }; this.topAfter = this.jump; }
    // Keep the requested row separate so top/center targets remain exact in a batch.
    if (this.listStride > 1) this.batchItems(i);
    this.scroll.scroll_to_item(this.listIndex(i), strategy);
  }

  settleJump(jump, cx) {
    cx.timer.after(30, (cx) => {
      if (this.jump !== jump) return;
      const y = this.scrollY();
      jump.stable = y === jump.lastY ? (jump.stable ?? 0) + 1 : 0;
      jump.lastY = y; jump.polls = (jump.polls ?? 0) + 1;
      // A bottom-clamped target may never be at the very top. Wait for native
      // layout to stop moving, not for an impossible exact pixel offset.
      if (jump.stable >= 2 || jump.polls >= 10) { this.jump = null; cx.notify(); }
      else this.settleJump(jump, cx);
    });
  }
  listIndex(i) {
    let lo = 0, hi = this.listItems.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.listItems[mid].start <= i) lo = mid; else hi = mid - 1; }
    return lo;
  }
  side() { const v = shared(SIDE) ?? props()?.tree_side; return v === "right" ? "right" : "left"; }

  // Sizes that depend on the font: a number column (wide enough for the
  // largest line number; the gutter is two of them, old and new, and the sign
  // column), the diff's width, and the rows.
  measure() {
    const ch = charOf(this.fontSize);
    let top = 0, widest = 0;
    for (const d of this.docs.values()) { top = Math.max(top, d.maxNumber ?? 0); widest = Math.max(widest, d.widest ?? 0); }
    this.gutter = Math.max(30, Math.ceil(String(top).length * ch + 10));
    this.diffWidth = this.wrapOn() ? 0 : this.splitOn() ? Math.max(600, 2 * (Math.ceil(widest * ch) + this.gutter + 16 + 20)) : Math.max(300, Math.ceil(widest * ch) + this.gutterWidth() + 20);
    this.rebuild();
  }

  // Where a row descriptor is in the current diff, or -1.
  at(doc, d) { return d && doc ? (doc.index.get(descKey(d)) ?? -1) : -1; }
  // Find where comment `c` anchors in diff doc `d`: { from, to } row indexes, or null if those
  // lines aren't present in this view. Tries exact (kind|number|text), then same line number with
  // a different diff kind (e.g. '+' in one commit vs ' ' context in another), then shifted lines.
  anchorComment(d, c) {
    if (!d || !c || c.whole || !c.from || !c.to) return null;
    const exactFrom = this.at(d, c.from), exactTo = this.at(d, c.to);
    if (exactFrom >= 0 && exactTo >= exactFrom) return { from: exactFrom, to: exactTo };
    const seq = c.lines
      ? c.lines.split("\n").map((l) => ({ kind: l[0], text: l.slice(1) }))
      : descKey(c.from) === descKey(c.to)
        ? [{ kind: c.from.kind, text: c.from.text }]
        : [{ kind: c.from.kind, text: c.from.text }, { kind: c.to.kind, text: c.to.text }];
    if (!seq.length) return null;
    const rows = d.rows;
    const isCode = (r) => Boolean(r && r.kind && r.kind !== "@");
    const sameLineNum = (r, ref) => {
      if (ref.number == null) return false;
      if (ref.kind === "-") return r.old === ref.number || (r.kind === "-" && r.number === ref.number);
      return r.number === ref.number && r.kind !== "-";
    };
    const matches = [];
    for (let i = 0; i < rows.length; i++) {
      if (!isCode(rows[i]) || rows[i].text !== seq[0].text) continue;
      let j = i, k = 0, kindHits = 0;
      while (j < rows.length && k < seq.length) {
        if (!isCode(rows[j])) { j++; continue; }
        if (rows[j].text !== seq[k].text) break;
        if (rows[j].kind === seq[k].kind) kindHits++;
        k++; j++;
      }
      if (k === seq.length) {
        const end = j - 1;
        const numMatch = sameLineNum(rows[i], c.from) ? 1 : 0;
        const dist = c.from.number != null && rows[i].number != null ? Math.abs(rows[i].number - c.from.number) : 1e9;
        matches.push({ from: i, to: end, numMatch, kindHits, dist });
      }
    }
    if (!matches.length) return null;
    matches.sort((a, b) => (b.numMatch - a.numMatch) || (b.kindHits - a.kindHits) || (a.dist - b.dist));
    const best = matches[0];
    if (best.numMatch) return { from: best.from, to: best.to };
    if (seq.length >= 2) {
      const meaningful = seq.some((s) => s.text.trim().length >= 4);
      if (meaningful || matches.length === 1) return { from: best.from, to: best.to };
      return null;
    }
    if (seq[0].text.trim().length >= 8) {
      if (matches.length === 1) return { from: best.from, to: best.to };
      const sameKind = matches.filter((m) => m.kindHits === 1);
      if (sameKind.length === 1) return { from: sameKind[0].from, to: sameKind[0].to };
    }
    return null;
  }

  // How much of a fold shows: `top` lines from its start, `bottom` from its
  // end, `hidden` between them. All of it with "Full file", when what is left
  // is too short to fold, or when a comment or the comment box is on its lines.
  reveal(d, g, keep, whole) {
    const n = d.gaps[g]?.length ?? 0, o = d.unfolded.get(g) ?? { top: 0, bottom: 0 };
    if (whole || keep.has(g) || n - o.top - o.bottom <= SHORT_GAP) return { top: n, bottom: 0, hidden: 0 };
    return { top: o.top, bottom: o.bottom, hidden: n - o.top - o.bottom };
  }
  // "Full file" is per file (`fullFiles`, for the session): the header's button works on the file
  // that fills most of the view, so it opens what is being read, not every file at once.
  full(path) { return this.fullFiles.has(path); }
  // The file taking up the most of the visible diff (header and rows both count), else the open one.
  mainFile() {
    const y = this.scrollY(); let view = 0;
    try { view = this.scroll.viewport_size().height; } catch {}
    const end = y + (view || 600), n = this.items.length, bottom = n ? this.tops[n - 1] + this.sizes[n - 1] : 0;
    let best = null, most = -1, cur = null, start = 0;
    const close = (stop) => { if (!cur) return; const seen = Math.min(stop, end) - Math.max(start, y); if (seen > most) { most = seen; best = cur; } };
    for (const head of this.headRows ?? []) { close(this.tops[head.at]); cur = this.items[head.at].path; start = this.tops[head.at]; }
    close(bottom);
    return best ?? this.open;
  }
  // Wrapping long diff lines is on unless turned off (shared, so every copy follows).
  wrapOn() { return shared(WRAP) !== false; }
  toggleWrap(cx) { setShared(WRAP, !this.wrapOn()); this.rebuild(); cx.notify(); }
  // Split view: old lines on the left, new on the right (shared, so every copy follows; off: unified).
  splitOn() { return shared(SPLIT) === true; }
  setSplit(on, cx) { if (on === this.splitOn()) return; setShared(SPLIT, on); this.measure(); cx.notify(); }
  // Characters on a wrapped line of one side in the split view: half the diff, less its gutter and sign.
  halfCols() { return Math.max(12, Math.floor((this.diffView() / 2 - this.gutter - 16 - 12) / charOf(this.fontSize))); }
  // The width in layout pixels: the size event reports screen pixels, which zoom scales.
  layoutWidth() { return (this.size?.width ?? 368) / (Number(settings().zoom) || 1); }
  // The diff column's width: the panel, less the file list when it is a column beside the diff (and its 1px border).
  diffView() { return this.layoutWidth() - (this.wideList() ? LIST_WIDTH + 1 : 0); }
  // Characters that fit on a wrapped line, after the gutter, the sign column and the margins.
  cols() { return Math.max(20, Math.floor((this.diffView() - this.gutterWidth() - 24) / charOf(this.fontSize))); }
  // The old and new number columns and the sign column.
  gutterWidth() { return this.gutter * 2 + 16; }
  // How many visual lines a row takes: one unless wrapping is on and it is a code row too long for `cols`.
  rowLines(r, cols) { return this.wrapOn() && r.kind && r.kind !== "@" ? this.rowStarts(r, cols).length : 1; }
  // Where a row's code wraps at `cols` columns (wrapStarts: at spaces, CJK two wide), kept on the row per width.
  rowStarts(r, cols) {
    if (r.len <= (r.wide ? cols / 2 : cols)) return [0];
    if (r.wrapAt?.cols !== cols) r.wrapAt = { cols, starts: wrapStarts(r.spans.map((sp) => sp.text).join(""), cols) };
    return r.wrapAt.starts;
  }
  // Full file on the file most in view. What was at the top of the view stays there: the first
  // code row on screen (a fold row there goes away) is brought back to the top after the rebuild.
  toggleFull(cx) {
    const path = this.mainFile(), d = this.docs.get(path);
    if (!path || !d) return;
    let anchor = null;
    for (let i = Math.max(0, this.indexAt(this.scrollY())); i < this.items.length; i++) if (this.items[i].kind === "row" || this.items[i].kind === "head") { anchor = this.items[i].key; break; }
    if (this.fullFiles.has(path)) this.fullFiles.delete(path); else this.fullFiles.add(path);
    d.unfolded = new Map();
    this.rebuild();
    const at = anchor ? this.items.findIndex((it) => it.key === anchor) : -1;
    if (at >= 0) this.scrollToTop(at);
    cx.notify();
  }
  // An arrow on a fold: "down" shows the next STEP lines under the code above
  // it, "up" the STEP lines over the code below it, "all" the rest.
  unfold(path, g, dir, cx) {
    const d = this.docs.get(path);
    if (!d) return;
    const o = { ...(d.unfolded.get(g) ?? { top: 0, bottom: 0 }) };
    if (dir === "down") o.top += STEP; else if (dir === "up") o.bottom += STEP; else o.top = d.gaps[g]?.length ?? 0;
    d.unfolded.set(g, o); this.rebuild(); cx.notify();
  }

  // The list's items: diff rows, with each comment under its last line;
  // whole-file and detached comments come first in their file. Comments on files
  // outside the current diff view are shown in a section at the bottom so no
  // comment is ever hidden or lost when switching views.
  rebuild() {
    this.builtWrap = this.wrapOn(); this.builtCols = this.cols(); this.builtSplit = this.splitOn(); this.builtHalf = this.halfCols();
    const target = this.target(), editing = this.composer?.editing ?? null, items = [];
    this.headAt = new Map();
    const mk = (...args) => this.commentItem(...args);
    const dimensions = [this.fontSize, this.row, this.builtWrap, this.builtCols, this.builtSplit, this.builtHalf, this.diffView(), this.scopeId()].join("|");
    // The comment box sits in the list as a gap of its height (`boxH`, measured
    // once drawn) where the comment goes; the box itself is drawn over that gap
    // (a row can't hold a textarea). The comment being edited gives up its place to it.
    const ed = this.composer, editor = (path) => { this.editorAt = items.length; items.push({ key: `e:${path}`, kind: "editor", path, height: this.boxH ?? 160 }); };
    this.editorAt = -1;
    const inDiff = new Set();
    for (const f of this.ordered()) {
      const path = f.path, d = this.docs.get(path), collapsed = this.collapsedFile(path);
      inDiff.add(path);
      // A gap closes the file above (a line under its last row) and sets the next one apart.
      if (items.length) items.push({ key: `s:${path}`, kind: "gap", path, height: FILE_GAP });
      this.headAt.set(path, items.length);
      items.push({ key: `h:${path}`, kind: "head", path, f, collapsed, viewed: this.isViewed(path), height: HEAD_H });
      if (collapsed) continue;
      const mine = this.comments.filter((c) => c.path === path);
      const start = items.length, cacheKey = `${dimensions}|${this.full(path)}|${JSON.stringify([...(d?.unfolded ?? [])])}|${mine.map((c) => this.closedComments.has(c.id)).join()}`;
      const cached = d?.layout, cacheable = ed?.path !== path && target?.path !== path;
      if (cacheable && cached?.key === cacheKey && cached.comments.length === mine.length && mine.every((c, i) => cached.comments[i] === c)) {
        for (const it of cached.items) items.push(it);
        continue;
      }
      for (const c of mine) if (c.whole && c.id !== editing) items.push(mk(c, path, false));
      const under = new Map(), keep = new Set();
      const reach = (from, to) => { for (let j = Math.max(0, from); j <= to; j++) { const g = d.rows[j]?.gap; if (g !== undefined) keep.add(g); } };
      if (d) {
        for (const c of mine) {
          if (c.whole) continue;
          const anchor = this.anchorComment(d, c);
          if (anchor) {
            reach(anchor.from, anchor.to);
            if (c.id !== editing) (under.get(anchor.to) ?? under.set(anchor.to, []).get(anchor.to)).push(mk(c, path, false, d.rows, anchor.from, anchor.to));
          } else if (c.id !== editing) {
            // Commented lines aren't present in this diff view: show the card at the top of the file so it's never lost.
            items.push(mk(c, path, true));
          }
        }
        if (target?.path === path) reach(target.from, target.to);
      }
      // A whole-file comment (or one whose lines aren't in this view) is edited at the top of its file.
      if (ed?.path === path && (ed.whole || !target)) editor(path);
      if (!d) { items.push({ key: `l:${path}`, kind: "note", path, text: "Loading diff…", height: this.row }); continue; }
      const whole = this.full(path), seen = d.gaps.map((_run, g) => this.reveal(d, g, keep, whole));
      // Unified: one item a row. Split: one item a pair (see pairRows), its height the taller side's.
      const split = this.builtSplit, seq = split ? pairRows(d.rows) : d.rows.map((_r, i) => ({ l: i, r: i }));
      seq.forEach((e) => {
        const i = e.l ?? e.r, r = d.rows[i];
        if (r.gap !== undefined) {
          const run = d.gaps[r.gap], v = seen[r.gap], at = i - run[0];
          if (at === v.top && v.hidden) {
            // One row per fold, its buttons in the gutter: ↕ alone when one
            // step shows the rest, else ↑ and ↓ (only ↑ at the file's start,
            // only ↓ at its end). The hunk after it lends its @@ context.
            const last = run[run.length - 1], next = d.rows[last + 1];
            const buttons = v.hidden <= STEP ? ["all"] : [...(last < d.rows.length - 1 ? ["up"] : []), ...(run[0] > 0 ? ["down"] : [])];
            const context = next?.kind === "@" ? next.text.replace(/^@@[^@]*@@\s*/, "") : "";
            items.push({ key: `z:${r.gap}:${path}`, kind: "fold", path, gap: r.gap, hidden: v.hidden, buttons, context, hunk: next?.kind === "@" ? last + 1 : -1, height: this.row + 8 });
          }
          if (at >= v.top && at < v.top + v.hidden) return;
        }
        // With the file filled in, a fold row stands where a hunk's @@ header
        // was, and with the fold open the code runs on: the header is left out.
        if (r.kind === "@" && d.gaps.length) return;
        if (!split) items.push({ key: `r:${i}:${path}`, kind: "row", path, i, height: this.row * this.rowLines(r, this.builtCols) });
        else {
          const tall = (x) => x === null ? 1 : this.rowLines(d.rows[x], this.builtHalf);
          items.push({ key: `r:${e.l}|${e.r}:${path}`, kind: "row", path, i: e.r ?? e.l, l: e.l, r: e.r, split: true, height: this.row * Math.max(tall(e.l), tall(e.r)) });
        }
        for (const x of e.l === e.r ? [i] : [e.l, e.r]) { if (x === null) continue; for (const c of under.get(x) ?? []) items.push(c); }
        if (target?.path === path && (target.to === e.l || target.to === e.r)) editor(path);
      });
      if (cacheable) d.layout = { key: cacheKey, comments: mine, items: items.slice(start) };
    }
    // Comments on files that are not part of the currently selected diff view.
    const otherPaths = [...new Set([
      ...this.comments.filter((c) => !inDiff.has(c.path)).map((c) => c.path),
      ...(ed && !inDiff.has(ed.path) ? [ed.path] : []),
    ])].sort((a, b) => a.localeCompare(b));
    if (otherPaths.length) {
      if (items.length) items.push({ key: "s:__other__", kind: "gap", path: null, height: FILE_GAP });
      const otherCount = this.comments.filter((c) => !inDiff.has(c.path)).length;
      items.push({ key: "x:__other__", kind: "section", path: null, text: `Comments from other views · ${otherCount}`, height: 30 });
      for (const path of otherPaths) {
        if (path !== otherPaths[0]) items.push({ key: `s:o:${path}`, kind: "gap", path, height: 12 });
        this.headAt.set(path, items.length);
        const mine = this.comments.filter((c) => c.path === path);
        items.push({ key: `o:${path}`, kind: "other-head", path, count: mine.length, height: HEAD_H });
        for (const c of mine) {
          if (c.id === editing) { editor(path); continue; }
          items.push(mk(c, path, true));
        }
        if (ed?.path === path && !editing) editor(path);
      }
    }
    this.items = items; this.sizes = items.map((it) => it.height);
    this.tops = []; let acc = 0;
    for (const h of this.sizes) { this.tops.push(acc); acc += h; }
    this.headRows = [];
    let head = null;
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === "gap" && head) { head.end = i; head = null; }
      if (items[i].kind === "head") { head = { at: i, end: items.length }; this.headRows.push(head); }
    }
    this.commentMarks();
    this.batchItems();
  }

  // Herdr accepts at most 10,000 explicit sizes. Batch adjacent logical items
  // rather than truncating the diff; hit testing still uses the original rows.
  batchItems(anchor = -1) {
    const n = this.items.length, endY = n ? this.tops[n - 1] + this.sizes[n - 1] : 0;
    // Leave two spare slots for splitting a batch around a scroll target.
    this.listStride = n <= MAX_LIST_ITEMS ? 1 : Math.ceil(n / (MAX_LIST_ITEMS - 2));
    const batches = [], add = (start, end) => {
      if (start >= end) return;
      batches.push({ start, end, key: end === start + 1 ? this.items[start].key : `b:${this.items[start].key}`,
        height: (end < n ? this.tops[end] : endY) - this.tops[start] });
    };
    for (let start = 0; start < n; start += this.listStride) {
      const end = Math.min(n, start + this.listStride);
      if (anchor >= start && anchor < end) { add(start, anchor); add(anchor, anchor + 1); add(anchor + 1, end); }
      else add(start, end);
    }
    this.listItems = batches;
    this.listSizes = batches.map((batch) => batch.height);
  }

  // A comment is a card inset under the code: 14px in from each side, 6px
  // above and below. A list row's height is set before it is drawn, so the
  // card's text is wrapped here (wrapText) and drawn a line per row of a set
  // height: the height worked out is the height drawn, however it wraps.
  commentInset() { return 14; }
  commentItem(c, path, detached = false, rows = null, from = -1, to = -1) {
    const closed = this.closedComments.has(c.id), wrapped = this.commentLines(c.text);
    const snippetLines = detached ? this.commentSnippetLines(c) : [];
    const origin = c.scopeLabel && (detached || (c.scopeId && c.scopeId !== this.scopeId())) ? c.scopeLabel : null;
    return { key: `c:${c.id}`, kind: "comment", id: c.id, path, text: c.text, wrapped, closed,
      whole: Boolean(c.whole), detached, spanText: this.commentSpanText(c, rows, from, to), origin, snippetLines, from, to,
      height: this.commentHeight(wrapped.length, closed, snippetLines.length) };
  }
  commentMarks() {
    this.commented = new Set();
    for (const c of this.comments) {
      const anchor = !c.whole && this.anchorComment(this.docs.get(c.path), c);
      if (anchor) for (let i = anchor.from; i <= anchor.to; i++) this.commented.add(`${c.path}|${i}`);
    }
  }
  commentLine() { return Math.round(this.fontSize * 1.5); }
  snippetLine() { return Math.round(this.fontSize * 1.4); }
  commentSpanText(c, rows = null, from = -1, to = -1) {
    if (c?.whole) return "whole file";
    if (rows && from >= 0 && to >= from && rows[from] && rows[to]) {
      return from === to ? `line ${rows[from].number ?? ""}` : `lines ${rows[from].number}–${rows[to].number}`;
    }
    if (c?.span) {
      const { a, z, removed } = c.span;
      return `${a === z ? `line ${a}` : `lines ${a}–${z}`}${removed ? " (removed)" : ""}`;
    }
    if (c?.from && c?.to) {
      const a = c.from.number, z = c.to.number, removed = c.from.kind === "-" && c.to.kind === "-";
      if (a != null && z != null) return `${a === z ? `line ${a}` : `lines ${Math.min(a, z)}–${Math.max(a, z)}`}${removed ? " (removed)" : ""}`;
    }
    return "comment";
  }
  commentSnippetLines(c) {
    if (!c || c.whole || !c.lines) return [];
    const all = c.lines.split("\n");
    return all.length > 6 ? [...all.slice(0, 5), `… +${all.length - 5} more lines`] : all;
  }
  // The card's text as the lines it is drawn in. The card is as wide as the
  // diff column, also when unwrapped lines make the diff wider and it scrolls
  // sideways (so its buttons and text stay in view, as the comment box's do),
  // less the insets, its 1px border and the text's 12px sides.
  cardWidth() { return this.wrapOn() ? null : this.diffView(); }
  commentLines(text) {
    const w = this.diffView() - 2 * this.commentInset() - 2 - 24;
    return wrapText(text || "(empty)", Math.max(20, Math.floor(w / charOf(this.fontSize))));
  }
  // Card: 1px border, the header strip, optional detached code snippet, and when open `lines` of text with 8px above and 10px below.
  commentHeight(lines, closed, snippetCount = 0) {
    if (closed) return 12 + 2 + CARD_HEAD;
    const snip = snippetCount ? 13 + snippetCount * this.snippetLine() : 0;
    return 12 + 2 + CARD_HEAD + 1 + snip + 18 + lines * this.commentLine();
  }
  // The composer's target rows in the current diff, or null (also for a whole-file comment).
  target() {
    // While lines are being dragged over, they are the target.
    if (this.drag) return { path: this.drag.path, from: Math.min(this.drag.a, this.drag.b), to: Math.max(this.drag.a, this.drag.b) };
    const c = this.composer;
    if (!c || c.whole) return null;
    const d = this.docs.get(c.path);
    if (!d) return null;
    const anchor = this.anchorComment(d, c);
    return anchor ? { path: c.path, from: anchor.from, to: anchor.to } : null;
  }

  // The diff row a press at `x` (layout px across a diff `w` wide) is on: in the split view the
  // side under the pointer (left: the old line, right: the new; the other when that side is blank).
  sideRow(it, x, w) {
    if (!it.split) return it.i;
    return x != null && w && x < w / 2 ? (it.l ?? it.r) : (it.r ?? it.l);
  }
  // The list item at a height down the whole list (layout px), or null.
  itemAt(y) { const i = this.indexAt(y); return i < 0 ? null : this.items[i]; }
  indexAt(y) {
    let lo = 0, hi = this.items.length - 1;
    if (hi < 0 || y < 0) return -1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.tops[mid] <= y) lo = mid; else hi = mid - 1; }
    return y < this.tops[lo] + this.sizes[lo] ? lo : -1;
  }
  // Which button of a comment card's header a press at (x, y within the item) is on, in a diff `w` wide:
  // "toggle" at the left, "trash" and "edit" at the right, else null. The buttons are drawn by the card
  // (item) at these places; a row can hold no handlers, so the place is what tells them apart.
  cardButton(x, y, w) {
    if (x == null || y == null || y < 6 || y > 6 + 1 + CARD_HEAD) return null;
    const left = this.commentInset(), right = w - this.commentInset() - 1 - 10;
    if (x >= left - 4 && x <= left + CARD_TOGGLE) return "toggle";
    if (w && x >= right - 26 && x <= right + 4) return "trash";
    if (w && x >= right - 26 - 4 - 26 && x < right - 26) return "edit";
    return null;
  }
  // Picking lines to comment on: press on a line and release to comment on
  // it, or drag across lines and release to comment on them all (a hunk
  // header picks its hunk). A row can't hold handlers, so the diff's own
  // mouse events find the row under the pointer from the scroll offset.
  // The right button picks lines the same way, and its release asks the agent about them.
  pressDiff(e, cx, button = "left") {
    this.ignoreClick = false;
    const z = Number(settings().zoom) || 1;
    if (button === "left") this.pressX = e.local_position ? e.local_position.x / z : null;
    this.drag = null; this.pressCard = null; this.pressItemKey = null; this.pressListKey = null;
    if (!e.local_position) return;
    const y = e.local_position.y / z + this.scrollY(), at = this.indexAt(y), it = at < 0 ? null : this.items[at];
    if (button === "left" && it) { this.pressItemKey = it.key; this.pressListKey = this.listItems[this.listIndex(at)].key; }
    // A right press on a fold asks about the hunk after it, at once.
    if (button === "right" && it?.kind === "fold") { if (it.hunk >= 0) this.itemAsk(`r:${it.hunk}:${it.path}`, cx); return; }
    // A comment card: note which header button the press is on; the trash starts a hold.
    if (button === "left" && it?.kind === "comment") {
      this.pressCard = this.cardButton(this.pressX, y - this.tops[at], this.cardWidth() ?? (e.bounds ? e.bounds.width / z : 0));
      if (this.pressCard === "trash") { this.holding = { id: it.id, start: Date.now() }; this.tickHold(cx); cx.notify(); }
      return;
    }
    const d = it?.kind === "row" ? this.docs.get(it.path) : null, i = d ? this.sideRow(it, this.pressX, e.bounds ? e.bounds.width / z : 0) : -1, r = d?.rows[i];
    if (!r || r.kind === "") return;
    if (r.kind === "@") {
      const members = d.rows.map((_r, j) => j).filter((j) => j !== i && d.rows[j].hunk === i && d.rows[j].kind !== "");
      if (members.length) this.drag = { path: it.path, a: members[0], b: members[members.length - 1], hunk: true, button };
    } else this.drag = { path: it.path, a: i, b: i, button };
    cx.notify();
  }
  dragDiff(e, cx) {
    if (this.holding && e.pressed_button !== "left") { this.releaseDiff(cx); return; }
    if (!this.drag) return;
    // Released outside the diff: the move after it ends the pick.
    if (e.pressed_button !== this.drag.button) { this.releaseDiff(cx); return; }
    if (this.drag.hunk) return;
    const z = Number(settings().zoom) || 1, it = this.itemAt(e.local_position.y / z + this.scrollY());
    const i = it?.kind === "row" ? this.sideRow(it, e.local_position.x / z, e.bounds ? e.bounds.width / z : 0) : -1;
    if (it?.kind === "row" && it.path === this.drag.path && i !== this.drag.b && this.docs.get(it.path)?.rows[i]?.kind !== "") { this.drag.b = i; cx.notify(); }
  }
  releaseDiff(cx) {
    // Let go of the trash before the hold ran out: nothing is deleted, and a short press says how.
    if (this.holding) {
      const h = this.holding; this.holding = null;
      if (Date.now() - h.start < HOLD_MS / 2) { const token = this.holdHint = { id: h.id }; cx.timer.after(1600, (cx) => { if (this.holdHint === token) { this.holdHint = null; cx.notify(); } }); }
      cx.notify();
      return;
    }
    const g = this.drag;
    if (!g) return;
    this.drag = null;
    const d = this.docs.get(g.path), from = Math.min(g.a, g.b), to = Math.max(g.a, g.b);
    if (!d?.rows[from] || !d.rows[to]) { cx.notify(); return; }
    // Picked with the right button: ask the agent about those lines.
    if (g.button === "right") { const picked = []; for (let j = from; j <= to; j++) if (d.rows[j].kind) picked.push(j); this.askAbout(g.path, picked, cx); cx.notify(); return; }
    // Text already typed in an open box moves with it to the new lines (an edited comment keeps its identity in the same file).
    const editing = this.composer?.editing && !this.composer.whole && this.composer.path === g.path ? this.composer.editing : null;
    this.open = g.path;
    this.composer = { path: g.path, from: desc(d.rows[from]), to: desc(d.rows[to]), editing };
    this.openBox(cx);
  }

  // Opening the box: rebuild and give the textarea the keyboard (again
  // once the frame is drawn). The list is not scrolled: what was clicked
  // is on screen already, and a scroll would make the rows jump.
  // `scrollTo`: an item index to bring on screen anyway (a whole-file
  // comment, whose card is at the top of the diff).
  openBox(cx, scrollTo = -1) {
    this.rebuild();
    this.note.focus();
    // The box opens under the clicked lines; one that would start below the view is brought into it.
    let view = 0; try { view = this.scroll.viewport_size().height; } catch {}
    if (scrollTo < 0 && this.editorAt >= 0 && view && this.tops[this.editorAt] + 40 > this.scrollY() + view) scrollTo = this.editorAt;
    if (scrollTo >= 0) this.scrollItem(scrollTo, "center");
    const composer = this.composer;
    cx.timer.after(300, () => { if (this.composer === composer) this.note.focus(); });
    cx.notify();
  }

  // The tree's comment badge: scroll to the file's first comment (opening the file if it is folded).
  firstComment(path, cx) {
    this.open = path;
    if (this.collapsedFile(path)) { this.expanded.add(path); this.folded.delete(path); this.rebuild(); }
    const i = this.items.findIndex((it) => it.kind === "comment" && it.path === path);
    if (i >= 0) this.scrollItem(i, "center");
    cx.notify();
  }

  editComment(id, cx) {
    const c = this.comments.find((c) => c.id === id);
    if (!c) return;
    this.composer = c.whole
      ? { path: c.path, whole: true, editing: id, scopeId: c.scopeId, scopeLabel: c.scopeLabel }
      : { path: c.path, from: c.from, to: c.to, lines: c.lines, span: c.span, scopeId: c.scopeId, scopeLabel: c.scopeLabel, editing: id };
    this.note.set_value(c.text); this.noteText = c.text;
    this.openBox(cx);
  }

  closeComposer(cx) {
    this.composer = null; this.note.set_value(""); this.noteText = ""; this.rebuild(); this.handle.focus(); cx.notify();
  }

  persistComments(list) {
    const drafts = { ...(shared(DRAFTS) ?? {}) }, k = this.draftKey();
    if (list.length) drafts[k] = list; else delete drafts[k];
    setShared(DRAFTS, drafts);
    this.comments = list;
  }

  setComments(list, cx) {
    this.persistComments(list); this.rebuild();
    cx?.notify();
  }

  addComment(cx) {
    const text = this.note.value().trim(), c = this.composer;
    if (!c || !text) return;
    const old = c.editing ? this.comments.find((x) => x.id === c.editing) : null;
    const id = c.editing ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const comment = c.whole ? { id, path: c.path, whole: true, text } : { id, path: c.path, from: c.from, to: c.to, text };
    const t = this.target();
    const d = this.docs.get(c.path);
    if (t && d && !c.whole) {
      const slice = d.rows.slice(t.from, Math.min(t.to, t.from + 60) + 1);
      const codeRows = slice.filter((r) => r.kind && r.kind !== "@");
      comment.from = desc(d.rows[t.from]);
      comment.to = desc(d.rows[t.to]);
      comment.lines = this.snippet(slice);
      const removed = codeRows.length > 0 && codeRows.every((r) => r.kind === "-");
      const nums = codeRows.filter((r) => removed || r.kind !== "-").map((r) => r.number).filter((n) => n != null);
      if (nums.length) comment.span = { a: Math.min(...nums), z: Math.max(...nums), removed };
      if (old && old.from && old.to && descKey(old.from) === descKey(comment.from) && descKey(old.to) === descKey(comment.to)) {
        comment.scopeId = old.scopeId ?? this.scopeId();
        comment.scopeLabel = old.scopeLabel ?? this.scopeLabel();
      } else {
        comment.scopeId = this.scopeId();
        comment.scopeLabel = this.scopeLabel();
      }
    } else if (old) {
      if (old.lines) comment.lines = old.lines;
      if (old.span) comment.span = old.span;
      comment.scopeId = old.scopeId ?? this.scopeId();
      comment.scopeLabel = old.scopeLabel ?? this.scopeLabel();
    } else {
      comment.scopeId = this.scopeId();
      comment.scopeLabel = this.scopeLabel();
    }
    const list = old ? this.comments.map((x) => x.id === c.editing ? comment : x) : [...this.comments, comment];
    // Persist before touching layout, then replace only the editor's measured gap.
    this.persistComments(list);
    const at = this.editorAt, gap = this.items[at];
    this.composer = null; this.drag = null; this.note.set_value(""); this.noteText = "";
    this.ignoreClick = true;
    if (d) delete d.layout;
    if (gap?.kind === "editor" && gap.path === c.path) {
      const detached = !c.whole && !t;
      const item = this.commentItem(comment, c.path, detached, t ? d.rows : null, t?.from ?? -1, t?.to ?? -1);
      const delta = item.height - gap.height;
      this.items[at] = item; this.sizes[at] = item.height;
      for (let i = at + 1; i < this.tops.length; i++) this.tops[i] += delta;
      this.editorAt = -1; this.commentMarks(); this.batchItems();
    } else this.rebuild();
    this.handle.focus(); cx.notify();
  }


  // Holding the trash: redraw its fill every 40 ms, and delete the comment once HOLD_MS has passed.
  tickHold(cx) {
    cx.timer.after(40, (cx) => {
      const h = this.holding;
      if (!h) return;
      if (Date.now() - h.start < HOLD_MS) { cx.notify(); this.tickHold(cx); return; }
      this.holding = null;
      if (this.composer?.editing === h.id) this.closeComposer(cx);
      this.setComments(this.comments.filter((c) => c.id !== h.id), cx);
    });
  }

  // The text the agent gets for a set of rows (indexes; null: every row of the open diff).
  // The review's form of some diff rows (after herdr-reviewr): each line behind its
  // sign (+, - or a space), no numbers (the location line has them), no @@ headers.
  snippet(rows) {
    return rows.filter((r) => r.kind && r.kind !== "@").map((r) => `${r.kind}${r.text}`).join("\n");
  }
  quote(rows) {
    return rows.map((r) => r.kind === "@" ? r.text : `${r.number === undefined ? "" : String(r.number).padStart(5)} ${r.kind || " "} ${r.text}`).join("\n");
  }
  span(rows) {
    const nums = rows.filter((r) => r.number !== undefined && r.kind !== "-").map((r) => r.number), olds = rows.filter((r) => r.kind === "-").map((r) => r.number);
    const range = (a) => a.length > 1 ? `lines ${Math.min(...a)}-${Math.max(...a)}` : `line ${a[0]}`;
    return nums.length ? range(nums) : olds.length ? `removed ${range(olds)}` : "";
  }
  where(path) { return `${this.root}/${path}${this.on ? ` (on ${this.on})` : ""}`; }
  // A file's change in words, for a whole-file comment: "added, binary".
  describe(path) {
    const f = this.files.find((f) => f.path === path);
    if (!f) return "no longer changed";
    const what = f.status === "A" ? "added" : f.status === "D" ? "deleted" : f.status === "U" ? "conflict" : "modified";
    return f.binary ? `${what}, binary` : f.add || f.del ? `${what}, +${f.add} −${f.del}` : what;
  }

  // Ask the agent about file `path`: the whole diff, or the rows `indexes`.
  askAbout(path, indexes, cx) {
    const d = path ? this.docs.get(path) : null;
    if (!d || !d.rows.length) return;
    // The whole diff: its hunks, not the unchanged lines filled in around them.
    const rows = (indexes ? indexes.sort((a, b) => a - b).map((i) => d.rows[i]) : d.rows.filter((r) => r.gap === undefined)).filter(Boolean).slice(0, 400);
    const span = this.span(rows), title = `${path}${span ? `:${span.replace(/^(removed )?lines? /, "")}` : ""}`;
    const head = indexes ? `In ${this.where(path)}, ${span || "these lines"} of the diff (${this.scopeWords()}; new-file line numbers; - lines are removed):` : `The diff of ${this.where(path)} (${this.scopeWords()}):`;
    const pending = this.expect(null);
    cx.spawn(async (cx) => {
      try { const r = await ask({ title, context: `${head}\n${this.quote(rows)}`, sent: SENT, id: pending.id }); if (r === "sent") this.sentDone(pending, cx); else if (r === "none") this.pending = null; }
      catch (e) { this.note_ = `Ask failed: ${e}`; this.pending = null; }
      cx.notify();
    });
  }

  // Every comment, with its lines, as one review message.
  submit(cx) {
    if (!this.comments.length || !this.root) return;
    const numOf = (c) => c.span?.a ?? c.from?.number ?? -1;
    const list = [...this.comments].sort((a, b) => a.path.localeCompare(b.path) || numOf(a) - numOf(b));
    // The message, after herdr-reviewr: where and what is reviewed, then one block per comment,
    // blocks apart by a blank line. A block is its location ("path:3-7"; old numbers and
    // "(removed)" when every line is a removed one; plus the origin scope if commented in another
    // view and not anchored in the current one), the lines with their signs, and the text.
    // The text's blank lines are dropped, so a blank line only ever starts the next block.
    const text = (t) => t.replace(/\r/g, "").split("\n").map((l) => l.trimEnd()).filter(Boolean).join("\n");
    const curScopeId = this.scopeId();
    const parts = list.map((c) => {
      if (c.whole) {
        const descText = this.files.some((f) => f.path === c.path) ? this.describe(c.path) : (c.scopeLabel && c.scopeId !== curScopeId ? c.scopeLabel : this.describe(c.path));
        return `${c.path} (whole file, ${descText})\n${text(c.text)}`;
      }
      const d = this.docs.get(c.path), anchor = d ? this.anchorComment(d, c) : null;
      const rows = anchor ? d.rows.slice(anchor.from, anchor.to + 1).filter((r) => r.kind && r.kind !== "@") : null;
      const lines = rows ? this.snippet(rows) : c.lines ?? `${c.from.kind || " "}${c.from.text}${c.to.text !== c.from.text ? `\n${c.to.kind || " "}${c.to.text}` : ""}`;
      const removed = rows ? rows.every((r) => r.kind === "-") : (c.span?.removed ?? (c.from.kind === "-" && c.to.kind === "-"));
      const nums = rows ? rows.filter((r) => removed || r.kind !== "-").map((r) => r.number) : c.span ? [c.span.a, c.span.z] : [c.from.number, c.to.number];
      const a = Math.min(...nums), z = Math.max(...nums);
      const tags = [];
      if (removed) tags.push("removed");
      if (!rows && c.scopeLabel && c.scopeId !== curScopeId) tags.push(c.scopeLabel);
      const suffix = tags.length ? ` (${tags.join(", ")})` : "";
      return `${c.path}:${a === z ? a : `${a}-${z}`}${suffix}\n${lines}\n${text(c.text)}`;
    });
    const n = list.length, title = `${n} comment${n > 1 ? "s" : ""}`;
    const context = `Worktree: ${this.root}${this.on ? ` (on ${this.on})` : ""}\nReviewing: ${this.scopeWords()}\n\n${parts.join("\n\n")}`;
    const pending = this.expect(this.draftKey());
    cx.spawn(async (cx) => {
      try { const r = await ask({ heading: "Submit review", title, context, sent: SENT, id: pending.id, optionalNote: true }); if (r === "sent") this.sentDone(pending, cx); else if (r === "none") this.pending = null; }
      catch (e) { this.note_ = `Submit failed: ${e}`; this.pending = null; }
      cx.notify();
    });
  }

  // A send this panel started and is waiting on: each carries a unique id the
  // dialog writes back into shared SENT, so only this send's drafts are dropped
  // (`drafts`: their draft key, null for a question).
  expect(drafts) { return this.pending = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, drafts }; }
  // It went out: drop the drafts it carried, close the dialog this panel is.
  sentDone(p, cx) {
    if (this.pending !== p) return;
    this.pending = null;
    if (p.drafts) {
      const drafts = { ...(shared(DRAFTS) ?? {}) }; delete drafts[p.drafts]; setShared(DRAFTS, drafts);
      if (p.drafts === this.draftKey()) { this.comments = []; this.composer = null; this.rebuild(); }
    }
    cx.notify();
    if (this.overlay) closeOverlay(this.overlay);
  }

  // The scope picker: a small select-looking box with the scope's name; a
  // Popover lists the scopes the repo offers, with a check on the current one.
  scopePicker(t) {
    const i = this.scopeInfo ?? {};
    const options = [
      // One line each; "Last commit" names its hash. A second line only says why an option can't be picked.
      { scope: "work", label: "Uncommitted", ok: true },
      { scope: "last", label: "Last commit", hash: i.last, why: "HEAD has no parent", ok: Boolean(i.last) },
      { scope: "branch", label: i.base ? `vs ${i.baseRef ?? i.base}` : "vs base branch", why: i.base ? `on ${i.base} itself` : "no main or master branch", ok: Boolean(i.merge) },
    ];
    const boxTip = this.scope === "commit" && i.commit?.count > 1
      ? `Reviewing ${i.commit.count} commits: ${i.commit.short}`
      : "What is reviewed: the uncommitted changes, the last commit, the whole branch, or any commits";
    const box = h_flex().id("scope-box").h(24).px(8).gap(6).items_center().rounded(6).border_1().border_color(this.choosingScope ? t.accent : t.border).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip(boxTip).child(div().text_size(12).child(this.scopeLabel())).child(svg("mods/reviewer/chevron-down.svg").size(11).text_color(t.dim));
    const check = (on) => on ? svg("mods/reviewer/check.svg").size(12).text_color(t.accent) : div().w(12);
    // The recent commits, newest first: a click reviews that commit on its own.
    // Each commit has a checkbox: tick any combination of commits to review them together (the picker stays
    // open); a click on the rest of the row reviews that one commit alone.
    const selected = this.selectedShas(), ticked = (c) => this.isCommitChecked(c.sha, selected);
    const commits = (this.log ?? []).map((c) =>
      h_flex().id(`scope-commit-${c.sha}`).px(10).py(5).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.setScope("commit", cx, c.sha)).tooltip(`${c.short} · ${c.author} · ${c.when}\n${c.subject}`)
        .child(div().id(`scope-tick-${c.sha}`).size(14).flex_none().flex().items_center().justify_center().rounded(3).border_1().border_color(ticked(c) ? t.accent : t.border).bg(ticked(c) ? t.accent + "33" : NONE).text_size(10).text_color(t.accent)
          .hover((s) => s.border_color(t.accent)).on_click((_e, cx) => { cx.stop_propagation(); this.toggleCommit(c.sha, cx); }).child(ticked(c) ? "✓" : ""))
        .child(div().flex_none().text_size(11).font_family(codeFont()).text_color(t.dim).child(c.short))
        .child(div().flex_1().min_w(0).text_size(12).truncate().child(c.subject))
        .child(div().flex_none().text_size(10).text_color(t.muted).child(c.when)));
    return Popover.new("scope").open(this.choosingScope).on_open_change((open, cx) => { this.choosingScope = open; if (open) this.loadLog(cx); cx.notify(); })
      .trigger(box)
      .content(v_flex().mt(4).min_w(300).max_w(420).p(6).gap(2).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_md().children(options.map((o) =>
        h_flex().id(`scope-${o.scope}`).px(10).py(7).gap(10).items_center().rounded(6).when(o.ok, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.setScope(o.scope, cx))).when(!o.ok, (e) => e.opacity(0.5))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(h_flex().gap(8).items_baseline().child(div().text_size(12).child(o.label)).when(Boolean(o.hash), (e) => e.child(div().text_size(11).font_family(codeFont()).text_color(t.dim).child(o.hash))))
            .when(!o.ok, (e) => e.child(div().text_size(11).text_color(t.dim).truncate().child(o.why))))
          .child(check(o.scope === this.scope))))
        // Then the commits, one to review on its own, under a divider.
        .child(div().my(4).mx(4).border_t(1).border_color(t.border))
        .child(v_flex().id("scope-commits").max_h(280).overflow_y_scrollbar().gap(1)
          .when(this.log === null, (e) => e.child(div().px(10).py(5).text_size(11).text_color(t.dim).child("Loading commits…")))
          .when(this.log !== null && !commits.length, (e) => e.child(div().px(10).py(5).text_size(11).text_color(t.dim).child("No commits")))
          .children(commits)));
  }

  wideList() { return this.layoutWidth() >= WIDE; }

  // The changed files as a folder tree, flattened to the rows shown: folders
  // (a chain of single-child folders is one row, "a/b/c") and the files in
  // them, indented by depth. A collapsed folder hides what is under it.
  treeRows(all = false) {
    const root = { dirs: new Map(), files: [] };
    for (const f of this.files) {
      const parts = f.path.split("/"); let node = root;
      for (const d of parts.slice(0, -1)) { if (!node.dirs.has(d)) node.dirs.set(d, { dirs: new Map(), files: [] }); node = node.dirs.get(d); }
      node.files.push({ f, name: parts[parts.length - 1] });
    }
    const out = [];
    const stats = (n) => { let count = n.files.length, viewed = n.files.filter((x) => this.isViewed(x.f.path)).length; for (const d of n.dirs.values()) { const s = stats(d); count += s.count; viewed += s.viewed; } return { count, viewed }; };
    const walk = (node, prefix, depth) => {
      for (const [name, dir0] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        let dir = dir0, label = name, path = prefix + name;
        while (dir.files.length === 0 && dir.dirs.size === 1) { const [n, d] = [...dir.dirs][0]; label += "/" + n; path += "/" + n; dir = d; }
        // A folder whose files are all viewed starts folded.
        const s = stats(dir), done = s.count > 0 && s.viewed === s.count, closed = !all && (this.collapsed.has(path) || (done && !this.openDirs.has(path)));
        out.push({ dir: true, path, label, depth, closed, done, count: s.count, viewed: s.viewed });
        if (!closed) walk(dir, path + "/", depth + 1);
      }
      for (const x of node.files.sort((a, b) => a.name.localeCompare(b.name))) out.push({ dir: false, f: x.f, name: x.name, depth });
    };
    walk(root, "", 0);
    return out;
  }
  toggleDir(r, cx) {
    if (r.closed) { this.collapsed.delete(r.path); if (r.done) this.openDirs.add(r.path); }
    else { this.collapsed.add(r.path); this.openDirs.delete(r.path); }
    cx.notify();
  }

  // A panel under 600px has no room for a column beside the diff.

  // The comment box: title, the lines it is about, the textarea, Add / Cancel / Delete.
  // The comment box, inline under the lines it is about, styled like a file
  // header: a strip naming the file and lines, then the textarea and buttons
  // under the code column. Drawn over its gap in the list (see rebuild).
  box(t, target) {
    const c = this.composer, editing = Boolean(c.editing), held = editing && this.holding?.id === c.editing ? Math.min(1, (Date.now() - this.holding.start) / HOLD_MS) : 0;
    const rows = this.docs.get(c.path)?.rows ?? [];
    const where = c.whole
      ? `whole file (${this.files.some((f) => f.path === c.path) ? this.describe(c.path) : (c.scopeLabel || this.describe(c.path))})`
      : target
        ? (target.from === target.to ? `line ${rows[target.from].number ?? ""}` : `lines ${rows[target.from].number}–${rows[target.to].number}`)
        : `${this.commentSpanText(c)}${c.scopeLabel ? ` · ${c.scopeLabel}` : " (not in this view)"}`;
    const hint = [c.whole ? "Click a line to comment on lines instead." : "Drag across lines to comment on a range.", "Enter starts a new line, cmd-enter saves, Esc cancels."].join("\n");
    // Every press inside the box stops here: the box is drawn over the list, and a click that
    // fell through to the row underneath would reopen the box the moment Add closed it.
    const stop = (action) => (e, cx) => { cx.stop_propagation(); action(e, cx); };
    const button = (id, label, primary, action, tip) => div().id(id).h(26).px(10).flex().items_center().rounded(6).bg(primary ? t.solid : t.surface).border_1().border_color(primary ? t.solid : t.border).text_color(primary ? t.solid_foreground : t.foreground).text_size(11).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(stop(action)).tooltip(tip).child(label);
    const link = (id, label, color, action, tip) => div().id(id).h(26).px(7).flex().items_center().rounded(6).text_size(11).text_color(color).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(stop(action)).tooltip(tip).child(label);
    return div().id("comment-box").w_full().flex_none().pl(this.commentInset()).pr(14).py(6)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_up("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation())
      .child(v_flex().w_full().rounded(6).border_1().border_color(held ? t.ansi1 : t.accent).bg(t.surface).overflow_hidden().text_size(12)
        .child(this.cardHead(t, where, null).border_b(1).border_color(t.border)
          .child(div().flex_1())
          // The how-to lives on this "?": a tooltip on hover, and a click shows it in the box.
          .child(div().id("comment-help").size(18).flex_none().flex().items_center().justify_center().rounded(9).border_1().border_color(this.help ? t.accent : t.border).text_size(10).text_color(this.help ? t.accent : t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground).border_color(t.foreground)).tooltip(hint)
            .on_click(stop((_e, cx) => { this.help = !this.help; cx.notify(); })).child("?"))
          // Editing: the red trash, held to delete, as on the card (no ×: Cancel closes).
          .when(editing, (e) => e.child(div().id("comment-trash").size(24).flex_none().relative().flex().items_center().justify_center().rounded(5).overflow_hidden().cursor_pointer().text_color(t.ansi1).hover((s) => s.bg(t.ansi1 + "22")).tooltip("Hold to delete")
            .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.holding = { id: c.editing, start: Date.now() }; this.tickHold(cx); cx.notify(); })
            .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); this.releaseDiff(cx); })
            .when(held > 0, (e) => e.child(div().absolute().left(0).bottom(0).w_full().h(Math.round(24 * held)).bg(t.ansi1 + "55")))
            .child(svg("mods/reviewer/trash.svg").size(14)))))
        .child(v_flex().p(10).gap(8)
          .when(Boolean(this.help), (e) => e.child(v_flex().gap(2).text_size(11).text_color(t.dim).children(hint.split("\n").map((l) => div().whitespace_normal().child(l)))))
          .child(div().w_full().child(Textarea.new(this.note).w_full().px(10).py(7).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)))
          // Cancel and the main button on the right.
          .child(h_flex().items_center().gap(6)
            .child(div().flex_1())
            .child(link("comment-cancel", "Cancel", t.dim, (_e, cx) => this.closeComposer(cx), "Esc"))
            .child(button("comment-add", editing ? "Save" : "Add comment", true, (_e, cx) => this.addComment(cx), "⌘Enter")))));
  }

  // A comment card's header strip (a saved comment's, or the comment box's):
  // the fold toggle (`toggle`: its icon, none for the box), the comment icon,
  // and the lines. The caller adds what follows.
  cardHead(t, where, toggle) {
    return h_flex().h(CARD_HEAD).flex_none().px(10).gap(8).items_center().bg(t.raised).text_size(12)
      .when(Boolean(toggle), (e) => e.child(svg(`mods/reviewer/${toggle}.svg`).size(14).flex_none().text_color(t.dim)))
      .child(svg("mods/reviewer/comment.svg").size(14).flex_none().text_color(t.accent))
      .child(div().flex_none().text_color(t.muted).child(where));
  }

  item(it, t, colors, target, commented) {
    const rows = this.docs.get(it.path)?.rows ?? [];
    if (it.kind === "head") {
      const f = it.f, parts = f.path.split("/"), name = parts.pop();
      // The strip runs the diff's whole width; what is on it is laid out across the diff column, so with
      // unwrapped lines scrolling sideways its labels at the right stay in view (the composer and cards do too).
      return div().w_full().h(HEAD_H).flex_none().cursor_pointer().bg(t.raised).border_b(1).border_color(t.border).border_t(1).text_size(12).child(h_flex().when(this.wrapOn(), (e) => e.w_full()).when(!this.wrapOn(), (e) => e.w(this.diffView())).h_full().px(10).gap(8).items_center()
        .child(div().w(10).flex_none().text_size(10).text_color(t.dim).child(it.collapsed ? "▸" : "▾"))
        // The reviewed eye, outlined until the file is marked reviewed, then filled (at HEAD_BOX: a list
        // row has one click, so headPress tells it from the rest by where it was pressed).
        .child(div().w(16).flex_none().flex().items_center().justify_center().text_color(it.viewed ? t.accent : t.dim).child(svg(it.viewed ? "mods/reviewer/eye-filled.svg" : "mods/reviewer/eye.svg").size(15)))
        .child(div().w(14).flex_none().text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" || f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
        .child(h_flex().min_w(0).max_w(this.headPathMax(it)).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().font_medium().child(name)))
        // Right after the path, a button that copies it (a check for a moment once copied); headPress finds it from the path's length.
        .child(div().size(COPY_SIZE).flex_none().flex().items_center().justify_center().rounded(4).text_color(this.copiedPath === f.path ? t.accent : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .child(svg(this.copiedPath === f.path ? "mods/reviewer/check.svg" : "mods/reviewer/copy.svg").size(12)))
        .child(div().flex_1())
        .children(this.headRight(it).map(([text, size]) => div().flex_none().text_size(size).text_color(text[0] === "+" ? t.ansi2 : text[0] === "−" ? t.ansi1 : t.accent).child(text))));
    }
    // The comment box's place: empty, the box is drawn over it.
    if (it.kind === "editor") return div().w_full().h(it.height).flex_none();
    if (it.kind === "gap") return div().w_full().h(it.height).flex_none().border_t(1).border_color(t.border);
    if (it.kind === "section") {
      return h_flex().w_full().h(it.height).flex_none().px(14).items_center().text_size(11).font_medium().text_color(t.dim).child(it.text);
    }
    if (it.kind === "other-head") {
      const parts = it.path.split("/"), name = parts.pop();
      return div().w_full().h(HEAD_H).flex_none().bg(t.raised).border_b(1).border_t(1).border_color(t.border).text_size(12)
        .child(h_flex().when(this.wrapOn(), (e) => e.w_full()).when(!this.wrapOn(), (e) => e.w(this.diffView())).h_full().px(12).gap(8).items_center()
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().font_medium().child(name)))
          .child(div().flex_none().text_size(10).text_color(t.dim).child("not in this view"))
          .child(div().flex_none().text_size(10).text_color(t.accent).child(`${it.count} comment${it.count > 1 ? "s" : ""}`)));
    }
    if (it.kind === "note") return div().w_full().h(it.height).flex_none().px(16).flex().items_center().text_color(t.dim).text_size(this.fontSize - 1).child(it.text);
    if (it.kind === "comment") {
      const span = it.spanText ?? (it.whole ? "whole file" : it.from === it.to ? `line ${rows[it.from]?.number ?? ""}` : `lines ${rows[it.from]?.number ?? ""}–${rows[it.to]?.number ?? ""}`);
      // A card: a header strip with the fold toggle (arrows pointing in at a
      // line while open, out from it while folded: not chevrons, which read as × this small), the comment icon and the lines it is on;
      // under it an optional code snippet (when detached from the current diff) and the text. Folded, the header alone, with the text's first line.
      const lh = this.commentLine(), sh = this.snippetLine(), text = it.text || "(empty)";
      // At the top right, a pencil (edit) and a red trash (hold to delete: it fills while held).
      const held = this.holding?.id === it.id ? Math.min(1, (Date.now() - this.holding.start) / HOLD_MS) : 0;
      const icon = (name, color, hover) => div().size(24).flex_none().relative().flex().items_center().justify_center().rounded(5).overflow_hidden().cursor_pointer().text_color(color).hover((s) => s.bg(hover));
      return div().when(this.cardWidth() === null, (e) => e.w_full()).when(this.cardWidth() !== null, (e) => e.w(this.cardWidth())).h(it.height).flex_none().pl(this.commentInset()).pr(this.commentInset()).py(6)
        .child(v_flex().w_full().rounded(6).border_1().border_color(held ? t.ansi1 : t.border).bg(t.surface).overflow_hidden()
          .child(this.cardHead(t, span, it.closed ? "unfold-vertical" : "fold-vertical").when(!it.closed, (e) => e.border_b(1).border_color(t.border))
            .when(Boolean(it.origin), (e) => e.child(div().flex_none().px(5).py(1).rounded(4).bg(t.border + "66").text_size(10).text_color(t.dim).child(it.origin)))
            .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(it.closed ? text.split("\n")[0] : ""))
            .when(this.holdHint?.id === it.id, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi1).child("Hold to delete")))
            .child(icon("edit", t.dim, t.hover).child(svg("mods/reviewer/pencil.svg").size(14)))
            .child(icon("trash", t.ansi1, t.ansi1 + "22")
              .when(held > 0, (e) => e.child(div().absolute().left(0).bottom(0).w_full().h(Math.round(24 * held)).bg(t.ansi1 + "55")))
              .child(svg("mods/reviewer/trash.svg").size(14))))
          .when(!it.closed && it.snippetLines?.length > 0, (e) => e.child(v_flex().px(12).py(6).bg(t.background).border_b(1).border_color(t.border).text_size(this.fontSize - 1)
            .children(it.snippetLines.map((l) => {
              const color = l[0] === "+" ? colors.added : l[0] === "-" ? colors.removed : t.dim;
              return h_flex().h(sh).flex_none().items_center().min_w(0).child(div().min_w(0).truncate().whitespace_nowrap().text_color(color).child(l || " "));
            }))))
          .when(!it.closed, (e) => e.child(v_flex().px(12).pt(8).pb(10).text_size(this.fontSize).text_color(it.text ? t.foreground : t.dim)
            .children(it.wrapped.map((l) => h_flex().h(lh).flex_none().items_center().whitespace_nowrap().child(l || " "))))));
    }
    if (it.kind === "fold") {
      // The gutter holds the buttons side by side (which one a click hit is
      // read from where it was pressed, see foldClick); the rest of the row
      // shows all the hidden lines.
      const icon = { all: "unfold-vertical", up: "arrow-up", down: "arrow-down" }, w = this.gutterWidth() / it.buttons.length;
      return h_flex().w_full().h(it.height).flex_none().items_center().cursor_pointer().bg(t.accent + "12").text_color(t.dim).text_size(this.fontSize - 1)
        .border_t(1).border_b(1).border_color(t.accent + "26")
        .child(h_flex().w(this.gutterWidth()).h_full().flex_none().bg(t.accent + "1a").children(it.buttons.map((b) =>
          div().w(w).h_full().flex_none().flex().items_center().justify_center().text_color(t.accent).hover((s) => s.bg(t.accent + "40").text_color(t.foreground)).child(svg(`mods/reviewer/${icon[b]}.svg`).size(14)))))
        .child(h_flex().flex_1().min_w(0).h_full().pl(10).pr(10).gap(10).items_center().hover((s) => s.bg(t.accent + "1f").text_color(t.foreground))
          .child(div().flex_none().child(`${it.hidden} hidden line${it.hidden > 1 ? "s" : ""}`))
          .when(Boolean(it.context), (e) => e.child(div().min_w(0).truncate().text_color(t.muted).child(it.context))));
    }
    const { kind, number, old, spans, sep } = rows[it.i], i = it.i;
    if (sep) {
      return h_flex().w_full().h(this.row).flex_none().px(12).items_center().bg(t.raised).border_t(1).border_b(1).border_color(t.border).text_size(this.fontSize - 1).text_color(t.muted).child(div().min_w(0).truncate().child(rows[it.i].text));
    }
    const on = target && target.path === it.path && i >= target.from && i <= target.to, mark = commented.has(`${it.path}|${i}`);
    if (kind === "@") {
      return h_flex().w_full().h(this.row).flex_none().items_center().cursor_pointer().bg(t.raised).border_l(2).border_color(on ? t.accent : NONE)
        .child(div().w(this.gutterWidth()).flex_none()).child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(spans[0].text));
    }
    // A note row ("Binary file changed", "\\ No newline at end of file") belongs to neither side: once, full width.
    if (it.split && kind !== "") return this.splitRow(it, t, colors, target, commented);
    // Added and removed rows get a clear tint (stronger when targeted), a
    // colored sign column and a tinted gutter, like a GitHub diff.
    const tint = kind === "+" ? colors.added : kind === "-" ? colors.removed : null;
    // Wrapped, a long line is cut into visual lines of `cols` characters; the number and sign sit on the first.
    const lines = this.rowLines(rows[i], this.builtCols), visual = lines > 1 ? this.wrapSpans(spans, this.rowStarts(rows[i], this.builtCols)) : [spans];
    const code = (list) => h_flex().whitespace_nowrap().children(list.map((s) => s.cls ? div().text_color(colors[s.cls] ?? t.foreground).child(s.text) : div().child(s.text)));
    // The gutter cells run the row's full height (their tint with them); the number and sign sit
    // on the first visual line, each visual line centered in a row's height as a single row is.
    return h_flex().w_full().h(it.height).flex_none().items_start().cursor_pointer().border_l(2).border_color(on ? t.accent : mark ? t.accent + "66" : NONE)
      .when(Boolean(tint), (e) => e.bg(tint + (on ? "5c" : "30")))
      .when(!tint && on, (e) => e.bg(t.selected))
      .children([kind === "+" ? undefined : old, kind === "-" ? undefined : number].map((n) => this.gutterCell(n, tint, on, t)))
      .child(this.signCell(kind, tint))
      .child(v_flex().flex_1().min_w(0).children(visual.map((l) => h_flex().h(this.row).flex_none().items_center().child(code(l)))));
  }

  // A row of the split view: the old side on the left (its old line number), the new on the
  // right (its new number), a 1px line between; a side with nothing is a dim blank.
  splitRow(it, t, colors, target, commented) {
    const rows = this.docs.get(it.path)?.rows ?? [], cols = this.builtHalf;
    const span = (s) => s.cls ? div().text_color(colors[s.cls] ?? t.foreground).child(s.text) : div().child(s.text);
    const half = (i, side) => {
      if (i === null) return div().flex_1().min_w(0).h_full().bg(t.raised + "66");
      const r = rows[i], kind = r.kind, tint = kind === "+" ? colors.added : kind === "-" ? colors.removed : null;
      const on = target && target.path === it.path && i >= target.from && i <= target.to, mark = commented.has(`${it.path}|${i}`);
      const n = side === "l" ? (kind === "+" ? undefined : r.old) : (kind === "-" ? undefined : r.number);
      const lines = this.rowLines(r, cols), visual = lines > 1 ? this.wrapSpans(r.spans, this.rowStarts(r, cols)) : [r.spans];
      return h_flex().flex_1().min_w(0).h_full().items_start().overflow_hidden().border_l(2).border_color(on ? t.accent : mark ? t.accent + "66" : NONE)
        .when(Boolean(tint), (e) => e.bg(tint + (on ? "5c" : "30"))).when(!tint && on, (e) => e.bg(t.selected))
        .child(this.gutterCell(n, tint, on, t))
        .child(this.signCell(kind, tint))
        .child(v_flex().flex_1().min_w(0).children(visual.map((l) => h_flex().h(this.row).flex_none().items_center().whitespace_nowrap().children(l.map(span)))));
    };
    return h_flex().w_full().h(it.height).flex_none().cursor_pointer().child(half(it.l, "l")).child(div().w(1).h_full().flex_none().bg(t.border)).child(half(it.r, "r"));
  }

  // A line-number cell of a diff row: as tall as the row (its tint too), the number right-aligned on the first visual line.
  gutterCell(n, tint, on, t) {
    return div().w(this.gutter).h_full().flex_none().when(Boolean(tint), (e) => e.bg(tint + "26"))
      .child(h_flex().h(this.row).justify_end().items_center().pr(6).text_color(on ? t.foreground : tint ? t.foreground + "cc" : t.dim).child(n === undefined ? "" : String(n)));
  }
  // The sign column: a bold + or − on the first visual line.
  signCell(kind, tint) {
    return div().w(16).h_full().flex_none()
      .child(h_flex().h(this.row).justify_center().items_center().font_bold().text_color(tint ?? NONE).child(kind === "+" ? "+" : kind === "-" ? "−" : " "));
  }

  // Spans cut into visual lines at the offsets `starts` (rowStarts), splitting a span where a line ends inside it.
  wrapSpans(spans, starts) {
    const lines = starts.map(() => []);
    let at = 0, k = 0;
    for (const sp of spans) {
      let text = sp.text;
      while (text.length) {
        while (k + 1 < starts.length && starts[k + 1] <= at) k++;
        const part = k + 1 < starts.length ? text.slice(0, starts[k + 1] - at) : text;
        lines[k].push({ text: part, cls: sp.cls }); at += part.length; text = text.slice(part.length);
      }
    }
    return lines;
  }


  render(cx) {
    if (this.dialog) return this.dialog.render(cx);
    const request = shared(OPEN);
    if (request != null && this.stale(request)) cx.timer.after(1, () => setShared(OPEN, null));
    else if (this.key() !== this.context || (request?.id !== this.tried && this.requestedFile(request) !== null)) this.refresh(cx);
    const size = codeSize();
    if (size !== this.fontSize) { this.fontSize = size; this.row = rowOf(size); this.measure(); }
    // Wrapping or the split view may have been switched in another copy of the panel.
    else if (this.wrapOn() !== this.builtWrap || this.splitOn() !== this.builtSplit) this.measure();
    // The dialog reports a sent review through a shared key; the draft goes.
    const sent = shared(SENT), p = this.pending;
    if (p && sent?.id === p.id) cx.timer.after(1, (cx) => this.sentDone(p, cx));
    const focus = this.handle.is_focused(); this.ring = focus;
    const t = theme(), colors = palette(props()?.palette, t), add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const target = this.target(), n = this.comments.length;
    const commented = this.commented ?? new Set();
    const wide = this.wideList(), perFile = {};
    for (const c of this.comments) perFile[c.path] = (perFile[c.path] ?? 0) + 1;
    this.perFile = perFile;
    const viewedCount = this.files.filter((f) => this.isViewed(f.path)).length, pinned = this.sticky(), fullPath = this.mainFile() ?? "", fullDoc = this.docs.get(fullPath), fullOn = this.full(fullPath), fullCan = Boolean(fullDoc?.gaps.length);
    this.drawnY = this.scrollY();
    // The second half of scrollToTop, once the first move has been drawn.
    if (this.topAfter) {
      const jump = this.topAfter; this.topAfter = null;
      cx.timer.after(1, (cx) => {
        if (this.jump !== jump) return;
        const i = this.items.findIndex((it) => it.key === jump.key);
        if (i >= 0) this.scrollItem(i, jump.strategy ?? "top", true);
        this.settleJump(jump, cx);
        cx.notify();
      });
    }
    const button = (id, label, primary, action) => div().id(id).h(24).px(10).flex().items_center().rounded(6).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
    const link = (id, label, action) => div().id(id).h(24).px(8).flex().items_center().rounded(6).text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(label);
    // In a pane Herdr draws the frame (border, focus ring, a header naming it "Changes"); elsewhere the panel draws its own.
    const here = this.here(), framed = !here;
    this.syncTab(here, cx);
    // A narrow panel has no room for the whole toolbar: under 720px the tab button is its icon alone
    // and Submit drops "review"; under 600px the +/− totals go too (the file list has them).
    const compact = this.layoutWidth() < 720, tight = this.layoutWidth() < 600;
    return v_flex().id("changes").size_full().min_h(0).relative().overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .when(framed, (e) => e.rounded(10).border_1().border_color(focus || this.composer ? t.accent : t.border))
      // A click on the panel's own background takes the keyboard, like clicking a pane (never from the comment box).
      .on_mouse_down("left", (_e, cx) => { if (!this.composer) this.handle.focus(); cx.notify(); })
      .on_size_change((size, cx) => { const w = this.size?.width; this.size = size; if (w !== size.width) { this.rebuild(); cx.notify(); } })
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.composer) { this.closeComposer(cx); cx.stop_propagation(); }
        else if (e.key === "escape" && this.overlay) { closeOverlay(this.overlay); cx.stop_propagation(); }
        else if (e.key === "enter" && (e.modifiers?.platform || e.modifiers?.control) && this.composer) { this.addComment(cx); cx.stop_propagation(); }
      })
      .child(h_flex().h(framed ? 42 : 38).flex_none().px(framed ? 14 : 10).gap(8).items_center().border_b(1).border_color(t.border)
        .when(framed, (e) => e.child(div().font_semibold().child("Changes")))
        .child(div().h(24).px(8).flex().items_center().rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.muted).child(`${this.files.length} files${viewedCount ? ` · ${viewedCount} reviewed` : ""}`))
        .when(viewedCount > 0, (e) => e.child(div().id("unmark-all-reviewed").size(24).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Mark all files as not reviewed").on_click((_e, cx) => this.unmarkAllViewed(cx))
          .child(svg("mods/reviewer/rotate-ccw.svg").size(14))))
        .when(!tight, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
        .when(Boolean(this.root) && this.hasHead, (e) => e.child(this.scopePicker(t)))
        .child(div().flex_1())
        .when(Boolean(here), (e) => e.child(this.tabToggle(t, here, compact)))
        // Full file: the icon shows what a click does (unfold when folded, fold when the whole file shows).
        // Unified or split: two icon buttons as one control, the shown view's lit.
        .child(h_flex().id("view-mode").h(24).flex_none().rounded(6).border_1().border_color(t.border).overflow_hidden().children([["unified", "rows-2", "Unified view"], ["split", "columns-2", "Split view: old on the left, new on the right"]].map(([mode, icon, tip]) => {
          const on = (mode === "split") === this.splitOn();
          return div().id(`view-${mode}`).w(26).h_full().flex().items_center().justify_center().bg(on ? t.accent + "22" : NONE).text_color(on ? t.accent : t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(tip)
            .on_click((_e, cx) => this.setSplit(mode === "split", cx)).child(svg(`mods/reviewer/${icon}.svg`).size(13));
        })))
        // Full file, shown while any file has folds; it works on the file most in view, and is dimmed
        // when that one has nothing folded (an added file, say).
        .when([...this.docs.values()].some((d) => d.gaps.length), (e) => e.child(div().id("full-file").size(24).flex().items_center().justify_center().rounded(6).border_1().border_color(fullOn ? t.accent : t.border).bg(fullOn ? t.accent + "22" : NONE).text_color(fullOn ? t.accent : t.dim)
          .when(fullCan, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.toggleFull(cx))).when(!fullCan, (e) => e.opacity(0.45))
          .tooltip(!fullCan ? `Nothing folded in ${fullPath.split("/").pop() || "this file"}` : `${fullOn ? "Fold the unchanged lines of" : "Show the whole of"} ${fullPath.split("/").pop()}`)
          .child(svg(fullOn ? "mods/reviewer/fold-vertical.svg" : "mods/reviewer/unfold-vertical.svg").size(13))))
        .when(n > 0, (e) => e.child(link("review-discard", "Discard", (_e, cx) => this.setComments([], cx))).child(button("review-submit", `${compact ? "Submit" : "Submit review"} · ${n}`, true, (_e, cx) => this.submit(cx)))))
      .when(!wide, (e) => e.child(this.fileList(t, perFile, false)))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(h_flex().flex_1().min_h(0).items_stretch()
        // The file list as a column on the left (the default) or the right of the diff, in a wide view.
        .when(wide && this.side() === "left", (e) => e.child(this.fileList(t, perFile, "left")))
        .child(v_flex().flex_1().min_w(0).min_h(0).relative().overflow_hidden().font_family(codeFont()).text_size(this.fontSize)
        .child(div().id("changes-diff-x").flex_1().min_h(0).w_full().overflow_x_scrollbar()
          // Where a press lands across the diff (layout pixels; the event's are the screen's), for a fold's gutter buttons.
          .child(div().w_full().min_w(this.diffWidth).h_full().on_mouse_down("left", (e, cx) => this.pressDiff(e, cx)).on_mouse_move((e, cx) => this.dragDiff(e, cx)).on_mouse_up("left", (_e, cx) => this.releaseDiff(cx))
            .on_mouse_down("right", (e, cx) => this.pressDiff(e, cx, "right")).on_mouse_up("right", (_e, cx) => this.releaseDiff(cx))
            // The sticky header follows the scroll: redraw on each wheel step (the offset read is the list's, already moved).
            .on_scroll_wheel((_e, cx) => { this.jump = null; this.topAfter = null; cx.notify(); }).child(v_virtual_list("changes-diff", this.listItems.length, this.listSizes.length ? this.listSizes : this.row, (i) => this.listItems[i].key,
            (range) => this.listItems.slice(range.start, range.end).map((batch) => batch.end === batch.start + 1
              ? this.item(this.items[batch.start], t, colors, target, commented)
              : v_flex().w_full().h(batch.height).flex_none().children(this.items.slice(batch.start, batch.end).map((it) => this.item(it, t, colors, target, commented))))).size_full().track_scroll(this.scroll)
            .on_item_click((k, cx) => this.itemClick(k, cx)))))
        // The comment box over its gap in the list, moving with the scroll; its
        // measured height sizes the gap. Drawn under the sticky header.
        .when(Boolean(this.composer) && this.editorAt >= 0, (e) => e.child(div().id("comment-place").absolute().left(0).right(0).top(this.tops[this.editorAt] - this.drawnY)
          .on_size_change((size, cx) => { const h = Math.ceil(size.height / (Number(settings().zoom) || 1)); if (h > 0 && h !== this.boxH) { this.boxH = h; this.rebuild(); cx.notify(); } })
          .child(this.box(t, target))))
        // The sticky header: a copy of the file's own header, drawn over the top
        // of the diff. Every press on it stops here, or it would reach the row under it.
        .when(Boolean(pinned), (e) => e.child(div().id("sticky-head").absolute().left(0).right(0).top(pinned.top).shadow_md()
          .on_mouse_down("left", (ev, cx) => { this.stickyX = ev.local_position ? ev.local_position.x / (Number(settings().zoom) || 1) : null; cx.stop_propagation(); })
          .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.headPress(pinned.it.path, this.stickyX, true, cx); })
          .child(this.item(pinned.it, t, colors, target, commented))))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0()))
        // Wide: the file list is a column beside the diff.
        .when(wide && this.side() === "right", (e) => e.child(this.fileList(t, perFile, "right"))))
      .when(Boolean(this.note_), (e) => e.child(div().flex_none().px(10).py(6).border_t(1).border_color(t.border).text_size(11).text_color(t.ansi1).child(this.note_)));
  }

  // One button moves the review between its tab and a tab of its own: "Own tab"
  // beside other panes, "Back to <tab>" alone in a tab it was moved into.
  tabToggle(t, here, compact) {
    const others = panes().some((p) => p.tab === here.tab && p.pane !== here.pane), home = others ? null : this.home(here);
    if (!others && !home) return div();
    const name = home ? spaces().flatMap((s) => s.tabs ?? []).find((tb) => tb.id === home.tab)?.name ?? "" : "";
    const label = others ? "Own tab" : /^\d+$/.test(name) ? `Back to tab ${name}` : name.length > 18 ? "Back" : `Back to ${name}`;
    return h_flex().id("tab-toggle").h(24).px(8).gap(5).items_center().rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(others ? "Move the review into a tab of its own" : `Put the review back beside the pane it left${name ? ` in “${name}”` : ""}`)
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleTab(); })
      .child(svg(others ? "mods/reviewer/own-tab.svg" : "mods/reviewer/back.svg").size(13)).when(!compact, (e) => e.child(label));
  }

  // A press on a list row: its key says what it is (`h:<path>` header, `r:<i>:<path>` line, `z:<gap>:<path>` a fold, `c:<id>` comment).
  itemClick(k, cx) {
    if (this.ignoreClick) return;
    if (k.startsWith("b:")) {
      if (k !== this.pressListKey || !this.pressItemKey) return;
      k = this.pressItemKey;
    }
    const kind = k[0], rest = k.slice(2), j = rest.indexOf(":");
    if (kind === "h") this.headPress(rest, this.pressX, false, cx);
    // A comment: the header's fold toggle folds or opens it, the pencil edits it (the trash works by holding, in pressDiff).
    else if (kind === "c") {
      if (this.pressCard === "edit") { if (rest !== this.composer?.editing) this.editComment(rest, cx); }
      else if (this.pressCard === "toggle") { if (this.closedComments.has(rest)) this.closedComments.delete(rest); else this.closedComments.add(rest); this.rebuild(); cx.notify(); }
      else if (rest !== this.composer?.editing) this.editComment(rest, cx);
    }
    else if (kind === "z") this.foldClick(k, rest.slice(j + 1), Number(rest.slice(0, j)), cx);
  }
  // A click on a fold: the gutter button under the press (`pressX`, from the
  // diff's own mouse-down, since a list row can't hold handlers), else all of it.
  foldClick(k, path, g, cx) {
    const it = this.items.find((x) => x.key === k), w = this.gutterWidth();
    if (!it) return;
    const x = this.pressX;
    this.unfold(path, g, x != null && x >= 0 && x < w ? it.buttons[Math.min(it.buttons.length - 1, Math.floor(x / (w / it.buttons.length)))] : "all", cx);
  }
  // Right-click on a line (or a hunk header, or the fold that stands for one): ask the agent about it.
  itemAsk(k, cx) {
    if (k[0] === "z") { const it = this.items.find((x) => x.key === k); if (it?.hunk >= 0) k = `r:${it.hunk}:${it.path}`; else return; }
    if (k[0] !== "r") return;
    const rest = k.slice(2), j = rest.indexOf(":"), i = Number(rest.slice(0, j)), path = rest.slice(j + 1), d = this.docs.get(path), r = d?.rows[i];
    if (!r || r.kind === "") return;
    this.askAbout(path, r.kind === "@" ? d.rows.map((_r, x) => x).filter((x) => d.rows[x].hunk === i && d.rows[x].kind !== "") : [i], cx);
  }

  // The changed files, as a folder tree. `column`: the strip beside the diff in a wide view, else the one above it.
  fileList(t, perFile, column) {
    const rows = this.treeRows();
    const inDiff = new Set(this.files.map((f) => f.path));
    const otherFiles = [...new Set(this.comments.filter((c) => !inDiff.has(c.path)).map((c) => c.path))].sort((a, b) => a.localeCompare(b));
    const shown = rows.length + (otherFiles.length ? otherFiles.length + 1 : 0);
    return v_flex().id("changes-list").flex_none().when(Boolean(column), (e) => e.w(LIST_WIDTH).h_full()).when(column === "right", (e) => e.border_l(1)).when(column === "left", (e) => e.border_r(1)).when(!column, (e) => e.h(Math.min(200, Math.max(44, shown * 28 + 12))).border_b(1))
      .overflow_y_scrollbar().p(6).border_color(t.border).children(rows.map((r) => {
        const indent = 8 + r.depth * 12;
        if (r.dir) {
          return h_flex().id(`dir-${r.path}`).h(28).flex_none().pr(8).pl(indent).gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.toggleDir(r, cx))
            .child(div().w(10).flex_none().text_size(10).text_color(t.dim).child(r.closed ? "▸" : "▾"))
            .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(r.label))
            .child(div().text_size(10).text_color(r.done ? t.accent : t.muted).child(r.viewed ? `${r.viewed}/${r.count}` : String(r.count)));
        }
        const f = r.f, k = perFile[f.path];
        return h_flex().id(`change-${f.path}`).h(28).flex_none().pr(8).pl(indent).gap(8).items_center().rounded(7).cursor_pointer().when(this.current() === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          // The reviewed eye (filled once reviewed): a reviewed file folds in the diff, and a folder of reviewed files folds here.
          .child(div().id(`viewed-${f.path}`).w(16).h(16).flex_none().flex().items_center().justify_center().rounded(3).cursor_pointer().text_color(this.isViewed(f.path) ? t.accent : t.dim).hover((s) => s.text_color(t.foreground))
            .tooltip(this.isViewed(f.path) ? "Reviewed · click to unmark" : "Mark as reviewed").on_click((_e, cx) => { cx.stop_propagation(); this.toggleViewed(f.path, cx); })
            .child(svg(this.isViewed(f.path) ? "mods/reviewer/eye-filled.svg" : "mods/reviewer/eye.svg").size(15)))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().min_w(0).truncate().child(r.name)))
          // A file with draft comments gets a badge with their count; a click goes to the first one.
          .when(Boolean(k), (e) => e.child(h_flex().id(`comment-file-${f.path}`).h(18).px(5).gap(3).items_center().justify_center().rounded(4).cursor_pointer()
            .bg(t.accent + "33").text_size(10).text_color(t.foreground).hover((s) => s.bg(t.accent + "55"))
            .tooltip(`${k} draft comment${k > 1 ? "s" : ""} · click to go to the first`)
            .on_click((_e, cx) => { cx.stop_propagation(); this.firstComment(f.path, cx); })
            .child(String(k)).child(svg("mods/reviewer/comment.svg").size(10))))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : !this.root ? "No folder" : this.scope === "work" ? "No uncommitted changes" : "No changes in this scope"))))
      .when(otherFiles.length > 0, (e) => e
        .child(div().my(6).mx(4).border_t(1).border_color(t.border))
        .child(div().px(8).py(3).text_size(10.5).text_color(t.dim).child("Comments from other views"))
        .children(otherFiles.map((path) => {
          const parts = path.split("/"), name = parts.pop(), k = perFile[path] ?? 0;
          return h_flex().id(`other-comment-file-${path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.firstComment(path, cx))
            .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().text_color(t.muted).child(name)))
            .child(h_flex().h(18).px(5).gap(3).items_center().justify_center().rounded(4).bg(t.accent + "33").text_size(10).text_color(t.foreground)
              .child(String(k)).child(svg("mods/reviewer/comment.svg").size(10)));
        })));
  }

  pick(path, cx) {
    this.open = path; this.note_ = null; this.remember(LAST, path);
    if (this.collapsedFile(path)) { this.expanded.add(path); this.folded.delete(path); this.rebuild(); }
    this.ensure(path, cx);
    this.scrollToFile(path);
    cx.notify();
  }
}
