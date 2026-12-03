// Modified from Herdr's shipped "changes" mod (0.1.8), Apache License 2.0.
// Changes by Vytas Gavelis, MIT License. See LICENSE and THIRD-PARTY-NOTICES.
//
// Changes, for code review: the diff rows are syntax colored (highlight.js,
// palette.js), and the diff is reviewed like a pull request: click a line
// (two clicks for a range, a @@ header for its hunk) to open the comment
// box, add the comment, and it sits inline under those lines; comments can be
// added on several files; the comment icon on a file row comments on the
// file as a whole (an image, a deleted file). "Submit
// review" sends every comment with its
// lines to the space's agent as one message (ask.js); right-click a line to
// ask about it at once instead. Esc closes the comment box.
// The comment box is a card floating over the top-right of the diff (a
// strip under it when the panel is narrow), so the rows never move: a
// list row may hold no input, so the box can't sit between the lines.
// The unchanged lines between hunks (and before the first, after the
// last) are read from the file and folded into a "N unchanged lines" row:
// a click opens that fold, and "Full file" in the header opens them all
// (remembered in shared "reviewer.full"), so the whole file scrolls.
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
// left its base (the pull-request view), or any one commit from the log on
// its own; "reviewer.scope" cycles the first three.
// Props: { palette: "one-dark-pro" | "theme" | "dark-plus" (default: one-dark-pro),
//          font_size: px (default: the terminal's font size minus one),
//          base: the branch reviews are against (default: origin/HEAD, else main, else master) }.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Scrollbar, v_virtual_list, VirtualListScrollHandle, Popover } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, nextCommand, props, shared, setShared, closeOverlay, run, layout } from "herdr";
import { tokenize, languageOf } from "./highlight.js";
import { ask } from "./ask.js";
import { palette } from "./palette.js";
import { Dialog } from "./dialog.js";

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
// The review scopes, in picker order; "commit" (one picked commit vs its
// parent) is chosen from the log, not cycled. A scope's id is its name, or
// "commit:<sha>" for a picked commit: the id keys the remembered scope and the drafts.
const SCOPES = ["work", "last", "branch"];
const LOG_SIZE = 100;
// From this width the file list is a column beside the diff, not a strip above it.
const WIDE = 900, LIST_WIDTH = 280, HEAD_H = 34, MAX_DOCS = 150;
const OPEN = "reviewer.open", OPEN_TTL = 30_000, FULL = "reviewer.full", WRAP = "reviewer.wrap", HOMES = "reviewer.homes", BACK = "reviewer.back";
// Diff lines shown at most; with the unchanged lines filled in, file lines at
// most (a bigger file shows its hunks only). A fold this short is just shown.
const DIFF_LINES = 1500, FILE_LINES = 30000, FILE_BYTES = 2_000_000, SHORT_GAP = 2;
// Flags for the automatic git reads (the same ones Herdr's Changes panel
// uses): never take index.lock, which an agent's commit may need at the same
// moment; never start a repo's fsmonitor just because it got focus; never
// rewrite the index from git diff. Clicked actions such as commit run as is.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
// The code font: the terminal's (`font` in settings, JetBrains Mono when
// unset), one size smaller than the terminal (`font_size`, 14 when unset);
// `props.font_size` overrides. Rows and widths scale with it.
const codeFont = () => (typeof settings().font === "string" && settings().font) || "JetBrains Mono";
const codeSize = () => Number(props()?.font_size) || Math.max(9, (Number(settings().font_size) || 14) - 1);
const rowOf = (size) => Math.round(size * 1.8);
const charOf = (size) => size * 0.62;

// A row's identity across reloads: its kind, number and text.
const desc = (r) => ({ kind: r.kind, number: r.number ?? null, text: r.text });
const descKey = (d) => `${d.kind}|${d.number}|${d.text}`;

// Numbers each diff line once and tokenizes it, so a frame only draws the rows on screen.
// A line starting with "=" is an unchanged line outside the hunks (filled
// in by fillGaps): a context row with `gap` set to its run's number and no hunk.
// The new side (context, added, unchanged) and the removed lines each keep
// their own tokenizer state, so a comment opened in one isn't carried into the other.
function diffRows(lines, lang) {
  let old = 1, next = 1, state = null, oldState = null, hunk = -1, gap = -1, inGap = false;
  return lines.map((line, i) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; oldState = null; hunk = i; inGap = false; return { kind: "@", text: line, hunk: i, spans: [{ text: line, cls: "" }] }; }
    const kind = line[0];
    let row;
    if (kind === "=") { if (!inGap) { gap++; inGap = true; } old++; row = { kind: " ", number: next++, text: line.slice(1) || " ", gap }; }
    else if (kind === "-") row = { kind, number: old++, text: line.slice(1) || " " };
    else if (kind === "+") row = { kind, number: next++, text: line.slice(1) || " " };
    else if (kind === " ") { old++; row = { kind, number: next++, text: line.slice(1) || " " }; }
    else row = { kind: "", text: line };
    if (kind !== "=") inGap = false;
    row.hunk = kind === "=" ? -1 : hunk;
    row.code = row.kind ? line.slice(1) : "";
    const removed = kind === "-", t = tokenize(row.text.replace(/\t/g, "    "), lang, removed ? oldState : state);
    row.spans = t.spans; row.len = t.spans.reduce((n, sp) => n + sp.text.length, 0);
    if (removed) oldState = t.state; else if (row.kind) state = t.state;
    return row;
  });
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

// A short fingerprint of a string; a viewed mark is kept with the one of the file's diff, so a changed file loses it.
const hash = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return `${(h >>> 0).toString(36)}:${str.length}`; };
// `git diff` of several files, cut into each file's lines by path (no renames, so "a/<p> b/<p>" splits in the middle).
function splitDiff(text) {
  const out = new Map();
  let path = null, cur = [];
  const flush = () => { if (path !== null) { while (cur.length && cur[cur.length - 1] === "") cur.pop(); out.set(path, cur); } };
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git a/")) {
      flush(); cur = [];
      const rest = line.slice(13), n = (rest.length - 3) / 2;
      path = Number.isInteger(n) && rest.slice(n, n + 3) === " b/" && rest.slice(0, n) === rest.slice(n + 3) ? rest.slice(0, n) : null;
    }
    cur.push(line);
  }
  flush();
  return out;
}

export default class Changes extends View {
  init(_props, cx) {
    // Opened as the send dialog (ask.js): this copy is the dialog, nothing else.
    if (props()?.dialog) { this.dialog = Object.create(Dialog.prototype); this.dialog.init(_props, cx); return; }
    // Opened with mod.open as a dialog: no commit bar, closes itself once something is sent.
    this.overlay = props()?.overlay ?? null;
    this.files = []; this.docs = new Map(); this.viewed = {}; this.expanded = new Set(); this.folded = new Set(); this.openDirs = new Set(); this.headAt = new Map(); this.items = []; this.sizes = []; this.diffWidth = 0; this.gutter = 30; this.message = "";
    this.comments = []; this.composer = null; this.handle = cx.focus_handle(); this.scroll = VirtualListScrollHandle.new();
    this.fontSize = codeSize(); this.row = rowOf(this.fontSize); this.unfolded = new Set(); this.collapsed = new Set();
    this.scope = "work"; this.sha = null; this.scopeInfo = null; this.choosingScope = false; this.range = ["HEAD"]; this.log = null;
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.note = TextareaState.new({ placeholder: "Leave a comment on these lines…", rows: 4 });
    this.note.set_auto_grow(4, 14);
    // Enter adds; shift-enter is the textarea's own newline, so its submit is ignored.
    this.note.on("submit", (e, cx) => { if (!e?.shift) this.addComment(cx); });
    this.note.on("change", (_e, cx) => { this.noteText = this.note.value(); if (this.composer?.editing) this.rebuild(); cx.notify(); });
    this.noteText = "";
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    // Losing the keyboard to another pane draws nothing by itself: redraw when the focus ring changes.
    cx.timer.every(300, (cx) => {
      // The file at the top of the scrolled list (for the Viewed bar and the tree's highlight).
      const top = this.topFile();
      if (this.handle.is_focused() !== this.ring || top !== this.topShown) { this.topShown = top; cx.notify(); }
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
    if (this.loading || this.busy) return;
    const { cwd, on } = this.location(), context = this.key(), request = shared(OPEN);
    // The request this refresh answers; render never starts another refresh
    // for the same id, so a repo whose git keeps failing is read once, not in a loop.
    this.tried = request?.id ?? this.tried;
    if (context !== this.context) {
      this.context = context; this.root = null; this.log = null; this.files = []; this.open = null; this.comments = []; this.composer = null;
      this.clearDocs(); this.message = ""; this.input.set_value(""); this.error = null; this.note_ = null; this.watched = null; this.limited = false;
    }
    if (!cwd) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on });
        if (this.key() !== context) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.clearDocs(); this.open = null; this.error = "Not a git repository"; return; }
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
        if (scope !== "commit") sha = null;
        // What is diffed: the working tree against one ref, or a picked commit against its parent.
        const range = scope === "commit" ? [info.commit.parent, info.commit.sha] : [scope === "branch" ? info.merge : scope === "last" ? `${info.last}~1` : "HEAD"];
        // Files: what differs in the range, plus (for the working tree) untracked files and conflicts from the status.
        const stats = {}, changed = new Map();
        const results = hasHead ? [await git(["diff", ...range, "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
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
        // A picked commit is history: the working tree's state is not part of it.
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
        if (this.key() !== context) return;
        if (root !== this.root || scope !== this.scope || sha !== this.sha || range.join(" ") !== this.range.join(" ")) { this.clearDocs(); }
        const changedSet = root !== this.root || scope !== this.scope || sha !== this.sha;
        this.root = root; this.on = on; this.hasHead = hasHead; this.scope = scope; this.sha = sha; this.scopeInfo = info; this.range = range;
        // Each scope keeps its own comments: switching swaps the set, the others stay saved.
        if (changedSet) { this.root = root; this.on = on; this.scope = scope; this.sha = sha; this.comments = this.loadDrafts(this.scopeId()); this.loadViewed(); this.composer = null; }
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
      finally { this.loading = false; cx.notify(); }
    });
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

  // The shown scope's id: its name, or "commit:<sha>" for a picked commit.
  scopeId(scope = this.scope, sha = this.sha) { return scope === "commit" ? `commit:${sha}` : scope; }
  // The draft comments of one scope (by id) of the shown repo. Drafts saved before
  // scopes existed (keyed by repo alone) were all on the uncommitted changes.
  draftKey(id = this.scopeId()) { return `${this.on ?? ""}:${this.root}:${id}`; }
  loadDrafts(id) {
    const drafts = { ...(shared(DRAFTS) ?? {}) }, old = `${this.on ?? ""}:${this.root}`;
    if (drafts[old]) { drafts[`${old}:work`] = [...(drafts[`${old}:work`] ?? []), ...drafts[old]]; delete drafts[old]; setShared(DRAFTS, drafts); }
    return drafts[this.draftKey(id)] ?? [];
  }

  // What this repo can be reviewed against: its branch, the base branch
  // (props.base, else origin/HEAD, else main, else master), the merge
  // base with it (null when on the base itself), HEAD's short hash
  // when it has a parent, and the picked commit `sha` (null when it is gone).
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
      const found = await out(["log", "-1", "--format=%H%x1f%h%x1f%s", `${sha}^{commit}`, "--"]);
      if (found) {
        const [full, short, title] = found.split("\x1f");
        // A root commit is diffed against the empty tree.
        const parent = (await out(["rev-parse", "--verify", "-q", `${full}~1`])) ?? (await out(["hash-object", "-t", "tree", "/dev/null"]));
        if (parent) commit = { sha: full, short, subject: title, parent };
      }
    }
    return { branch, base, baseRef, merge, last, subject, commit };
  }

  // The scope's name for the header and the submit message.
  scopeLabel(scope = this.scope) {
    const i = this.scopeInfo ?? {};
    return scope === "branch" ? `vs ${i.baseRef ?? i.base}` : scope === "last" ? "Last commit" : scope === "commit" ? `Commit ${i.commit?.short ?? ""}` : "Uncommitted";
  }
  scopeWords() {
    const i = this.scopeInfo ?? {};
    return this.scope === "branch" ? `all changes on branch ${i.branch} since it left ${i.baseRef ?? i.base} (merge base ${(i.merge ?? "").slice(0, 7)}), committed or not`
      : this.scope === "last" ? `the last commit (${i.last}${i.subject ? `, "${i.subject}"` : ""}) plus the uncommitted changes`
      : this.scope === "commit" ? `commit ${i.commit?.short}${i.commit?.subject ? ` ("${i.commit.subject}")` : ""} on its own, against its parent`
      : "uncommitted changes";
  }
  // `sha`: the commit, for the "commit" scope.
  setScope(scope, cx, sha = null) {
    const id = this.scopeId(scope, sha);
    if (!this.root || id === this.scopeId()) { this.choosingScope = false; cx.notify(); return; }
    this.remember(SCOPE, id);
    this.scope = scope; this.sha = sha; this.choosingScope = false; this.composer = null; this.clearDocs();
    this.comments = this.loadDrafts(id); this.loadViewed(); this.rebuild();
    this.refresh(cx); cx.notify();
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

  // Every changed file's diff, in tree order: one `git diff` for the tracked ones, the files read for the rest.
  async loadAll(context, cx) {
    const root = this.root, on = this.on, files = this.ordered().slice(0, MAX_DOCS);
    let chunks = new Map();
    if (this.hasHead && files.length) {
      const r = await exec("git", [...READ, "-c", "core.quotepath=off", "diff", ...this.range, "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--"], { cwd: root, on }).catch(() => null);
      if (r?.code === 0) chunks = splitDiff(r.stdout);
    }
    for (const file of files) {
      if (this.key() !== context || root !== this.root) return;
      try { await this.loadDoc(file, chunks.get(file.path), context); }
      catch { if (this.key() === context) this.setDoc(file.path, ["Cannot preview this diff (too large or unreadable)"], "error"); }
      cx.notify();
    }
  }
  // One file's diff lines (`chunk`: its part of the whole diff, when there is one) into its doc; unchanged since the last read: left alone.
  async loadDoc(file, chunk, context) {
    const path = file.path, root = this.root, on = this.on;
    let lines, raw;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) { lines = ["Cannot preview this file (binary, too large, or unreadable)"]; raw = "unreadable"; }
      else if (text.includes("\0")) { lines = ["Binary file · no text diff"]; raw = "binary"; }
      else {
        file.add = countLines(text); raw = `new:${hash(text)}`;
        if (this.docs.get(path)?.raw === raw) return;
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const range = this.hasHead ? this.range : [];
      let all;
      if (chunk) all = chunk;
      else {
        const r = await exec("git", [...READ, "diff", ...range, "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
        if (r.code !== 0) throw new Error(r.stderr);
        all = r.stdout.replace(/\n$/, "").split("\n");
      }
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
    if (this.key() === context && root === this.root) this.setDoc(path, lines.map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line), raw);
  }
  // A file beyond the loaded ones, opened by a click.
  ensure(path, cx) {
    const file = this.files.find((f) => f.path === path), context = this.context;
    if (!file || this.docs.has(path)) return;
    cx.spawn(async (cx) => { try { await this.loadDoc(file, undefined, context); } catch {} cx.notify(); });
  }

  clearDocs() {
    this.docs = new Map(); this.expanded = new Set(); this.folded = new Set(); this.openDirs = new Set(); this.measure();
  }
  // The rows, folds and anchors of one file's diff. `raw` fingerprints it (a viewed mark holds only while it is the same).
  setDoc(path, lines, raw) {
    const prev = this.docs.get(path), rows = diffRows(lines, languageOf(path)), gaps = [], index = new Map();
    rows.forEach((r, i) => { if (r.gap !== undefined) (gaps[r.gap] ??= []).push(i); });
    rows.forEach((r, i) => { const k = descKey(desc(r)); if (!index.has(k)) index.set(k, i); });
    this.docs.set(path, { lines, rows, gaps, index, raw, fp: raw, unfolded: prev?.unfolded ?? new Set() });
    if (this.viewed[path] === "?") { this.viewed[path] = raw; this.saveViewed(); }
    else if (this.viewed[path] && this.viewed[path] !== raw) { delete this.viewed[path]; this.saveViewed(); }
    this.measure();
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
  topFile() {
    try {
      const y = this.scroll.offset().y; let acc = 0;
      for (let i = 0; i < this.items.length; i++) { acc += this.sizes[i]; if (acc > y) return this.items[i].path ?? null; }
    } catch {}
    return this.items.length ? this.items[this.items.length - 1].path ?? null : null;
  }
  current() { return this.topShown ?? this.open; }
  scrollToFile(path) { const i = this.headAt.get(path); if (i !== undefined) this.scroll.scroll_to_item(i, "top"); }
  side() { const v = shared(SIDE) ?? props()?.tree_side; return v === "right" ? "right" : "left"; }

  // Sizes that depend on the font: the gutter (wide enough for the largest
  // line number), the diff's width, and the rows.
  measure() {
    const ch = charOf(this.fontSize);
    let top = 0, widest = 0;
    for (const d of this.docs.values()) { for (const r of d.rows) if ((r.number ?? 0) > top) top = r.number; for (const l of d.lines) if (l.length > widest) widest = l.length; }
    this.gutter = Math.max(30, Math.ceil(String(top).length * ch + 10));
    this.diffWidth = this.wrapOn() ? 0 : Math.max(300, Math.ceil(widest * ch) + this.gutter + 36);
    this.rebuild();
  }

  // Where a row descriptor is in the current diff, or -1.
  at(doc, d) { return d && doc ? (doc.index.get(descKey(d)) ?? -1) : -1; }

  // Whether a fold shows its lines: "Full file", opened by a click, too short
  // to fold, or holding lines that a comment or the comment box is on.
  shown(d, g, keep) {
    return this.full() || d.unfolded.has(g) || (d.gaps[g]?.length ?? 0) <= SHORT_GAP || keep.has(g);
  }
  full() { return shared(FULL) === true; }
  // Wrapping long diff lines is on unless turned off (shared, so every copy follows).
  wrapOn() { return shared(WRAP) !== false; }
  toggleWrap(cx) { setShared(WRAP, !this.wrapOn()); this.rebuild(); cx.notify(); }
  // The width in layout pixels: the size event reports screen pixels, which zoom scales.
  layoutWidth() { return (this.size?.width ?? 368) / (Number(settings().zoom) || 1); }
  // Characters that fit on a wrapped line, after the gutter, the sign column and the margins.
  cols() { return Math.max(20, Math.floor((this.layoutWidth() - this.gutter - 16 - 24) / charOf(this.fontSize))); }
  // How many visual lines a row takes: one unless wrapping is on and it is a code row too long for `cols`.
  rowLines(r, cols) { return this.wrapOn() && r.kind && r.kind !== "@" ? Math.max(1, Math.ceil(r.len / cols)) : 1; }
  toggleFull(cx) { setShared(FULL, !this.full()); for (const d of this.docs.values()) d.unfolded = new Set(); this.rebuild(); cx.notify(); }
  unfold(path, g, cx) { this.docs.get(path)?.unfolded.add(g); this.rebuild(); cx.notify(); }

  // The list's items: diff rows, with each comment under its last line;
  // comments on the whole file come first. The comment being edited stays
  // in place as a live preview of what is typed in the box. A closed fold
  // is one "N unchanged lines" item in place of its rows.
  rebuild() {
    this.builtFull = this.full(); this.builtWrap = this.wrapOn(); this.builtCols = this.cols();
    const target = this.target(), editing = this.composer?.editing ?? null, items = [];
    this.headAt = new Map();
    const mk = (c, path) => { const live = c.id === editing, text = live ? this.noteText : c.text; return { key: `c:${c.id}`, kind: "comment", id: c.id, path, live, text, height: this.commentHeight(text) }; };
    for (const f of this.ordered()) {
      const path = f.path, d = this.docs.get(path), collapsed = this.collapsedFile(path);
      this.headAt.set(path, items.length);
      items.push({ key: `h:${path}`, kind: "head", path, f, collapsed, viewed: this.isViewed(path), height: HEAD_H });
      if (collapsed) continue;
      const mine = this.comments.filter((c) => c.path === path);
      for (const c of mine) if (c.whole) items.push({ ...mk(c, path), whole: true, from: -1, to: -1 });
      if (!d) { items.push({ key: `l:${path}`, kind: "note", path, text: "Loading diff…", height: this.row }); continue; }
      // Folds a comment or the comment box reaches into stay open.
      const keep = new Set(), reach = (from, to) => { for (let j = Math.max(0, from); j <= to; j++) { const g = d.rows[j]?.gap; if (g !== undefined) keep.add(g); } };
      for (const c of mine) if (!c.whole) reach(this.at(d, c.from), this.at(d, c.to));
      if (target?.path === path) reach(target.from, target.to);
      const under = new Map();
      for (const c of mine) {
        if (c.whole) continue;
        const from = this.at(d, c.from), to = this.at(d, c.to);
        if (from < 0 || to < 0 || to < from) continue;
        (under.get(to) ?? under.set(to, []).get(to)).push({ ...mk(c, path), from, to });
      }
      d.rows.forEach((r, i) => {
        if (r.gap === undefined || this.shown(d, r.gap, keep)) { items.push({ key: `r:${i}:${path}`, kind: "row", path, i, height: this.row * this.rowLines(r, this.builtCols) }); for (const c of under.get(i) ?? []) items.push(c); }
        else if (d.gaps[r.gap][0] === i) items.push({ key: `f:${r.gap}:${path}`, kind: "fold", path, gap: r.gap, count: d.gaps[r.gap].length, height: this.row });
      });
    }
    this.items = items; this.sizes = items.map((it) => it.height);
  }

  commentHeight(text) {
    const cpl = Math.max(24, Math.floor((this.layoutWidth() - 90) / charOf(this.fontSize)));
    const lines = text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / cpl)), 0);
    return 44 + lines * Math.round(this.fontSize * 1.45);
  }
  // The composer's target rows in the current diff, or null (also for a whole-file comment).
  target() {
    const c = this.composer;
    if (!c || c.whole) return null;
    const d = this.docs.get(c.path);
    if (!d) return null;
    const from = this.at(d, c.from), to = this.at(d, c.to);
    return from < 0 || to < 0 ? null : { path: c.path, from: Math.min(from, to), to: Math.max(from, to) };
  }

  // Click on a diff row (row `i` of file `path`): open the comment box there, or widen it to a range.
  clickRow(path, i, cx) {
    const d = this.docs.get(path), row = d?.rows[i];
    if (!row || row.kind === "") return;
    let from = i, to = i;
    if (row.kind === "@") {
      const members = d.rows.map((r, j) => j).filter((j) => j !== i && d.rows[j].hunk === i && d.rows[j].kind !== "");
      if (!members.length) return;
      from = members[0]; to = members[members.length - 1];
    }
    const t = this.target();
    if (t && t.path === path && !this.composer.editing && !this.noteText.trim()) {
      // A click inside the highlighted lines clears them; outside, it widens them.
      if (from >= t.from && to <= t.to) { this.closeComposer(cx); return; }
      from = Math.min(t.from, from); to = Math.max(t.to, to);
    }
    // Editing a line comment keeps its identity when retargeted (in the same file); a whole-file comment stays what it is.
    const editing = this.composer?.editing && !this.composer.whole && this.composer.path === path ? this.composer.editing : null;
    this.open = path;
    this.composer = { path, from: desc(d.rows[from]), to: desc(d.rows[to]), editing };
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
    if (scrollTo >= 0) this.scroll.scroll_to_item(scrollTo);
    cx.timer.after(300, () => this.note.focus());
    cx.notify();
  }

  // Comment on a file as a whole (an image, a deleted file, anything without lines to click).
  commentFile(path, cx) {
    if (this.composer?.whole && this.composer.path === path && !this.composer.editing && !this.noteText.trim()) { this.closeComposer(cx); return; }
    this.open = path; this.expanded.add(path); this.folded.delete(path);
    this.composer = { path, whole: true, editing: null };
    this.rebuild();
    this.openBox(cx, (this.headAt.get(path) ?? -1) + 1);
  }

  editComment(id, cx) {
    const c = this.comments.find((c) => c.id === id);
    if (!c) return;
    this.composer = c.whole ? { path: c.path, whole: true, editing: id } : { path: c.path, from: c.from, to: c.to, editing: id };
    this.note.set_value(c.text); this.noteText = c.text;
    this.openBox(cx);
  }

  closeComposer(cx) {
    this.composer = null; this.note.set_value(""); this.noteText = ""; this.rebuild(); this.handle.focus(); cx.notify();
  }

  setComments(list, cx) {
    this.comments = list; this.rebuild();
    const drafts = { ...(shared(DRAFTS) ?? {}) }, k = this.draftKey();
    if (list.length) drafts[k] = list; else delete drafts[k];
    setShared(DRAFTS, drafts);
    cx?.notify();
  }

  addComment(cx) {
    const text = this.note.value().trim(), c = this.composer;
    if (!c || !text) return;
    const list = this.comments.filter((x) => x.id !== c.editing);
    const id = c.editing ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const comment = c.whole ? { id, path: c.path, whole: true, text } : { id, path: c.path, from: c.from, to: c.to, text };
    const t = this.target();
    const d = this.docs.get(c.path);
    if (t && d) { comment.from = desc(d.rows[t.from]); comment.to = desc(d.rows[t.to]); comment.quote = this.quote(d.rows.slice(t.from, Math.min(t.to, t.from + 60) + 1)); }
    else if (c.editing) { const old = this.comments.find((x) => x.id === c.editing); if (old?.quote) comment.quote = old.quote; }
    list.push(comment);
    this.setComments(list);
    this.closeComposer(cx);
  }

  // The code of the target rows, without hunk headers, numbers or signs, onto the clipboard.
  copyTarget(cx) {
    const t = this.target();
    if (!t) return;
    try { cx.write_to_clipboard((this.docs.get(t.path)?.rows ?? []).slice(t.from, t.to + 1).filter((r) => r.kind && r.kind !== "@").map((r) => r.code).join("\n")); }
    catch (e) { this.note_ = `Copy failed: ${e}`; cx.notify(); return; }
    this.copied = true; cx.notify();
    const token = this.copied = Date.now();
    cx.timer.after(1500, (cx) => { if (this.copied === token) { this.copied = false; cx.notify(); } });
  }

  deleteComment(cx) {
    const id = this.composer?.editing;
    if (id) this.setComments(this.comments.filter((c) => c.id !== id));
    this.closeComposer(cx);
  }

  // The text the agent gets for a set of rows (indexes; null: every row of the open diff).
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
    const list = [...this.comments].sort((a, b) => a.path.localeCompare(b.path) || (a.from?.number ?? -1) - (b.from?.number ?? -1));
    const parts = list.map((c) => {
      if (c.whole) return `### ${c.path}, whole file (${this.describe(c.path)})\n\nComment: ${c.text}`;
      let body;
      const d = this.docs.get(c.path);
      if (d) {
        const from = this.at(d, c.from), to = this.at(d, c.to);
        body = from >= 0 && to >= from ? this.quote(d.rows.slice(from, to + 1)) : null;
      }
      const span = c.from.number === c.to.number ? `line ${c.from.number}` : `lines ${c.from.number}-${c.to.number}`;
      // Lines gone from the diff: the ones captured when the comment was made.
      if (body === undefined || body === null) body = c.quote ?? (c.from.text === c.to.text ? `${String(c.from.number).padStart(5)} ${c.from.kind} ${c.from.text}` : `${String(c.from.number).padStart(5)} ${c.from.kind} ${c.from.text}\n      …\n${String(c.to.number).padStart(5)} ${c.to.kind} ${c.to.text}`);
      return `### ${c.path}, ${span}\n${body}\n\nComment: ${c.text}`;
    });
    const n = list.length, title = `Review · ${n} comment${n > 1 ? "s" : ""}`;
    const context = `Code review of ${this.root}${this.on ? ` (on ${this.on})` : ""}: ${this.scopeWords()}. ${n} comment${n > 1 ? "s" : ""}. Line numbers are new-file numbers; "-" lines are removed.\n\n${parts.join("\n\n")}`;
    const pending = this.expect(this.draftKey());
    cx.spawn(async (cx) => {
      try { const r = await ask({ title, context, sent: SENT, id: pending.id }); if (r === "sent") this.sentDone(pending, cx); else if (r === "none") this.pending = null; }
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

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context !== this.key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note_ = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.key() === context) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.key() === context) this.note_ = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  // The scope picker: a small select-looking box with the scope's name; a
  // Popover lists the scopes the repo offers, with a check on the current one.
  scopePicker(t) {
    const i = this.scopeInfo ?? {};
    const options = [
      { scope: "work", label: "Uncommitted", detail: "working tree vs HEAD", ok: true },
      { scope: "last", label: "Last commit", detail: i.last ? `${i.last}${i.subject ? ` · ${i.subject}` : ""}, plus uncommitted` : "HEAD has no parent", ok: Boolean(i.last) },
      { scope: "branch", label: i.base ? `vs ${i.baseRef ?? i.base}` : "vs base branch", detail: i.merge ? `everything on ${i.branch} since it left ${i.baseRef ?? i.base}` : i.base ? `on ${i.base} itself` : "no main or master branch", ok: Boolean(i.merge) },
    ];
    const box = h_flex().id("scope-box").h(24).px(8).gap(6).items_center().rounded(6).border_1().border_color(this.choosingScope ? t.accent : t.border).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip("What is reviewed: the uncommitted changes, the last commit, the whole branch, or one commit").child(div().text_size(12).child(this.scopeLabel())).child(svg("mods/reviewer/chevron-down.svg").size(11).text_color(t.dim));
    const check = (on) => on ? svg("mods/reviewer/check.svg").size(12).text_color(t.accent) : div().w(12);
    // The recent commits, newest first: a click reviews that commit on its own.
    const commits = (this.log ?? []).map((c) =>
      h_flex().id(`scope-commit-${c.sha}`).px(10).py(5).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.setScope("commit", cx, c.sha)).tooltip(`${c.short} · ${c.author} · ${c.when}\n${c.subject}`)
        .child(div().flex_none().text_size(11).font_family(codeFont()).text_color(t.dim).child(c.short))
        .child(div().flex_1().min_w(0).text_size(12).truncate().child(c.subject))
        .child(div().flex_none().text_size(10).text_color(t.muted).child(c.when))
        .child(check(this.scope === "commit" && this.sha === c.sha)));
    return Popover.new("scope").open(this.choosingScope).on_open_change((open, cx) => { this.choosingScope = open; if (open) this.loadLog(cx); cx.notify(); })
      .trigger(box)
      .content(v_flex().mt(4).min_w(300).max_w(420).p(6).gap(2).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_md().children(options.map((o) =>
        h_flex().id(`scope-${o.scope}`).px(10).py(7).gap(10).items_center().rounded(6).when(o.ok, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.setScope(o.scope, cx))).when(!o.ok, (e) => e.opacity(0.5))
          .child(v_flex().flex_1().min_w(0).gap(2).child(div().text_size(12).child(o.label)).child(div().text_size(11).text_color(t.dim).truncate().child(o.detail)))
          .child(check(o.scope === this.scope))))
        .child(div().mt(4).mx(4).border_t(1).border_color(t.border))
        .child(div().px(10).pt(6).pb(2).text_size(11).text_color(t.dim).truncate().child(i.merge ? `One commit on ${i.branch}, on its own` : "One commit, on its own"))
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
  narrow() { return this.layoutWidth() < 600; }

  // The comment box: title, the lines it is about, the textarea, Add / Cancel / Delete.
  // `docked`: a strip under the diff (narrow panel) instead of a 300px card over its top-right.
  box(t, target, docked) {
    const c = this.composer, editing = Boolean(c.editing);
    const rows = this.docs.get(c.path)?.rows ?? [];
    const where = c.whole ? `whole file (${this.describe(c.path)})` : target ? (target.from === target.to ? `line ${rows[target.from].number ?? ""}` : `lines ${rows[target.from].number}–${rows[target.to].number}`) : "those lines are no longer in the diff";
    const hint = [c.whole ? "Click a line to comment on lines instead." : editing ? "" : "Click a line to widen the range; click a highlighted line to clear it.", "Enter adds, shift-enter starts a new line, Esc cancels."].filter(Boolean).join("\n");
    // Every press inside the box stops here: the box floats over the list, and a click that
    // fell through to the row underneath would reopen the box the moment Add closed it.
    const stop = (action) => (e, cx) => { cx.stop_propagation(); action(e, cx); };
    const button = (id, label, primary, action, tip) => div().id(id).h(26).px(10).flex().items_center().rounded(6).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).text_size(11).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(stop(action)).tooltip(tip).child(label);
    const link = (id, label, color, action, tip) => div().id(id).h(26).px(7).flex().items_center().rounded(6).text_size(11).text_color(color).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(stop(action)).tooltip(tip).child(label);
    return v_flex().id("comment-box").flex_none().gap(8).p(10).text_size(12).when(docked, (e) => e.bg(t.surface))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_up("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation())
      .when(!docked, (e) => e.absolute().top(12).right(this.wideList() && this.side() === "right" ? LIST_WIDTH + 28 : 14).w(300).rounded(10).border_1().border_color(t.border).bg(t.surface + "eb").shadow_lg())
      .when(docked, (e) => e.w_full().border_t(1).border_color(t.border))
      .child(h_flex().items_center().gap(6)
        .child(div().font_semibold().child(editing ? "Edit comment" : "Comment"))
        // The how-to lives on this "?": a tooltip on hover, and a click shows it in the box.
        .child(div().id("comment-help").size(16).flex().items_center().justify_center().rounded(8).border_1().border_color(this.help ? t.accent : t.border).text_size(10).text_color(this.help ? t.accent : t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground).border_color(t.foreground)).tooltip(hint)
          .on_click(stop((_e, cx) => { this.help = !this.help; cx.notify(); })).child("?"))
        .child(div().flex_1())
        .child(div().id("comment-close").size(20).flex().items_center().justify_center().rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(stop((_e, cx) => this.closeComposer(cx))).tooltip("Close (Esc)").child("×")))
      .child(div().text_size(11).text_color(t.dim).whitespace_normal().child(`${c.path.split("/").pop()} · ${where}`))
      .when(Boolean(this.help), (e) => e.child(v_flex().gap(2).px(8).py(6).rounded(6).bg(t.raised).text_size(10.5).text_color(t.dim).children(hint.split("\n").map((l) => div().whitespace_normal().child(l)))))
      .child(div().w_full().child(Textarea.new(this.note).w_full().px(8).py(6).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)))
      .child(h_flex().items_center().gap(6).flex_wrap()
        .child(button("comment-add", editing ? "Save" : "Add comment", true, (_e, cx) => this.addComment(cx), "Enter"))
        .child(link("comment-cancel", "Cancel", t.dim, (_e, cx) => this.closeComposer(cx), "Esc"))
        .when(Boolean(target) && !c.whole, (e) => e.child(link("comment-copy", this.copied ? "Copied" : "Copy", this.copied ? t.accent : t.dim, (_e, cx) => this.copyTarget(cx), "Copy these lines")))
        .when(editing, (e) => e.child(div().flex_1()).child(link("comment-delete", "Delete", t.ansi1, (_e, cx) => this.deleteComment(cx), "Remove this comment from the review"))));
  }

  item(it, t, colors, target, commented) {
    const width = this.layoutWidth() - 60, rows = this.docs.get(it.path)?.rows ?? [];
    if (it.kind === "head") {
      const f = it.f, k = this.perFile?.[f.path], parts = f.path.split("/"), name = parts.pop();
      return h_flex().w_full().h(HEAD_H).flex_none().px(10).gap(8).items_center().cursor_pointer().bg(t.raised).border_b(1).border_color(t.border).border_t(1).text_size(12)
        .child(div().w(10).flex_none().text_size(10).text_color(t.dim).child(it.collapsed ? "▸" : "▾"))
        .child(div().w(14).flex_none().text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" || f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
        .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().min_w(0).truncate().font_medium().child(name)))
        .when(it.viewed, (e) => e.child(div().text_size(10).text_color(t.accent).child(it.collapsed ? "✓ Viewed · click to show" : "✓ Viewed")))
        .when(Boolean(k), (e) => e.child(div().text_size(10).text_color(t.accent).child(`${k} comment${k > 1 ? "s" : ""}`)))
        .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
    }
    if (it.kind === "note") return div().w_full().h(it.height).flex_none().px(16).flex().items_center().text_color(t.dim).text_size(this.fontSize - 1).child(it.text);
    if (it.kind === "comment") {
      const span = it.whole ? "whole file" : it.from === it.to ? `line ${rows[it.from].number}` : `lines ${rows[it.from].number}–${rows[it.to].number}`;
      return div().w_full().h(it.height).flex_none().pl(42).pr(12).py(4).cursor_pointer()
        .child(v_flex().max_w(width).rounded(8).border_1().border_color(it.live ? t.accent : t.accent + "66").bg(t.surface).px(10).py(6).gap(3)
          .child(div().text_size(10).text_color(it.live ? t.accent : t.dim).child(it.live ? `Comment · ${span} · editing` : `Comment · ${span} · click to edit`))
          .child(div().text_size(this.fontSize).whitespace_normal().text_color(it.text ? t.foreground : t.dim).child(it.text || "(empty)")));
    }
    if (it.kind === "fold") {
      return h_flex().w_full().h(this.row).flex_none().items_center().cursor_pointer().bg(t.raised + "80").text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .child(div().w(this.gutter + 16).flex_none().text_center().child("⋯"))
        .child(div().flex_1().min_w(0).truncate().text_size(this.fontSize - 1).child(`${it.count} unchanged line${it.count > 1 ? "s" : ""} · click to show`));
    }
    const { kind, number, spans } = rows[it.i], i = it.i;
    const on = target && target.path === it.path && i >= target.from && i <= target.to, mark = commented.has(`${it.path}|${i}`);
    if (kind === "@") {
      return h_flex().w_full().h(this.row).flex_none().items_center().cursor_pointer().bg(t.raised).border_l(2).border_color(on ? t.accent : NONE)
        .child(div().w(this.gutter + 16).flex_none()).child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(spans[0].text));
    }
    // Added and removed rows get a clear tint (stronger when targeted), a
    // colored sign column and a tinted gutter, like a GitHub diff.
    const tint = kind === "+" ? colors.added : kind === "-" ? colors.removed : null;
    // Wrapped, a long line is cut into visual lines of `cols` characters; the number and sign sit on the first.
    const lines = this.rowLines(rows[i], this.builtCols), visual = lines > 1 ? this.wrapSpans(spans, this.builtCols) : [spans];
    const code = (list) => h_flex().whitespace_nowrap().children(list.map((s) => s.cls ? div().text_color(colors[s.cls] ?? t.foreground).child(s.text) : div().child(s.text)));
    return h_flex().w_full().h(it.height).flex_none().cursor_pointer().border_l(2).border_color(on ? t.accent : mark ? t.accent + "66" : NONE)
      .when(Boolean(tint), (e) => e.bg(tint + (on ? "5c" : "30")))
      .when(!tint && on, (e) => e.bg(t.selected))
      .child(div().w(this.gutter).flex_none().text_right().pr(4).when(Boolean(tint), (e) => e.bg(tint + "26")).text_color(on ? t.foreground : tint ? t.foreground + "cc" : t.dim).child(number === undefined ? "" : String(number)))
      .child(div().w(16).flex_none().text_center().font_bold().text_color(tint ?? NONE).child(kind === "+" ? "+" : kind === "-" ? "−" : " "))
      .child(lines > 1 ? v_flex().flex_1().min_w(0).children(visual.map((l) => div().h(this.row).flex_none().child(code(l)))) : h_flex().flex_1().min_w(0).whitespace_nowrap().children(spans.map((s) => s.cls ? div().text_color(colors[s.cls] ?? t.foreground).child(s.text) : div().child(s.text))));
  }

  // Spans cut into lines of at most `cols` characters, splitting a span where it crosses the edge.
  wrapSpans(spans, cols) {
    const lines = [[]]; let used = 0;
    for (const sp of spans) {
      let text = sp.text;
      while (text.length) {
        if (used === cols) { lines.push([]); used = 0; }
        const part = text.slice(0, cols - used);
        lines[lines.length - 1].push({ text: part, cls: sp.cls }); used += part.length; text = text.slice(part.length);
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
    // "Full file" may have been switched in another copy of the panel.
    else if (this.full() !== this.builtFull || this.wrapOn() !== this.builtWrap) { if (this.wrapOn() !== this.builtWrap) this.measure(); else this.rebuild(); }
    // The dialog reports a sent review through a shared key; the draft goes.
    const sent = shared(SENT), p = this.pending;
    if (p && sent?.id === p.id) cx.timer.after(1, (cx) => this.sentDone(p, cx));
    const focus = this.handle.is_focused(); this.ring = focus;
    const t = theme(), colors = palette(props()?.palette, t), add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const target = this.target(), n = this.comments.length, cur = this.current(), canAsk = Boolean(cur && this.docs.get(cur)?.rows.length);
    const commented = new Set();
    for (const it of this.items) if (it.kind === "comment") for (let j = it.from; j <= it.to; j++) commented.add(`${it.path}|${j}`);
    const wide = this.wideList(), perFile = {};
    for (const c of this.comments) perFile[c.path] = (perFile[c.path] ?? 0) + 1;
    this.perFile = perFile;
    const viewedCount = this.files.filter((f) => this.isViewed(f.path)).length, topPath = this.topShown;
    const button = (id, label, primary, action) => div().id(id).h(24).px(10).flex().items_center().rounded(6).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
    const link = (id, label, action) => div().id(id).h(24).px(8).flex().items_center().rounded(6).text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(label);
    // In a pane Herdr draws the frame (border, focus ring, a header naming it "Changes"); elsewhere the panel draws its own.
    const here = this.here(), framed = !here;
    this.syncTab(here, cx);
    return v_flex().id("changes").size_full().min_h(0).relative().overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .when(framed, (e) => e.rounded(10).border_1().border_color(focus || this.typing || this.composer ? t.accent : t.border))
      // A click on the panel's own background takes the keyboard, like clicking a pane (never from the comment box or the commit input).
      .on_mouse_down("left", (_e, cx) => { if (!this.typing && !this.composer) this.handle.focus(); cx.notify(); })
      .on_size_change((size, cx) => { const w = this.size?.width; this.size = size; if (w !== size.width) { this.rebuild(); cx.notify(); } })
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
        else if (e.key === "escape" && this.composer) { this.closeComposer(cx); cx.stop_propagation(); }
        else if (e.key === "escape" && this.overlay) { closeOverlay(this.overlay); cx.stop_propagation(); }
        else if (e.key === "enter" && (e.modifiers?.platform || e.modifiers?.control) && this.composer) { this.addComment(cx); cx.stop_propagation(); }
      })
      .child(h_flex().h(framed ? 42 : 38).flex_none().px(framed ? 14 : 10).gap(8).items_center().border_b(1).border_color(t.border)
        .when(framed, (e) => e.child(div().font_semibold().child("Changes")))
        .child(div().h(24).px(8).flex().items_center().rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.muted).child(`${this.files.length} files${viewedCount ? ` · ${viewedCount} viewed` : ""}`))
        .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))
        .when(Boolean(this.root) && this.hasHead, (e) => e.child(this.scopePicker(t)))
        .child(div().flex_1())
        .when(Boolean(here), (e) => e.child(this.tabToggle(t, here)))
        // Full file: the icon shows what a click does (unfold when folded, fold when the whole file shows).
        .when([...this.docs.values()].some((d) => d.gaps.length), (e) => e.child(div().id("full-file").size(24).flex().items_center().justify_center().rounded(6).border_1().border_color(this.full() ? t.accent : t.border).bg(this.full() ? t.accent + "22" : NONE).text_color(this.full() ? t.accent : t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(this.full() ? "Fold the unchanged lines" : "Show the whole file").on_click((_e, cx) => this.toggleFull(cx))
          .child(svg(this.full() ? "mods/reviewer/fold-vertical.svg" : "mods/reviewer/unfold-vertical.svg").size(13))))
        .when(n > 0, (e) => e.child(link("review-discard", "Discard", (_e, cx) => this.setComments([], cx))).child(button("review-submit", `Submit review · ${n}`, true, (_e, cx) => this.submit(cx))))
        .when(n === 0 && canAsk, (e) => e.child(button("ask", "Ask about diff", false, (_e, cx) => this.askAbout(cur, null, cx)))))
      .when(!wide, (e) => e.child(this.fileList(t, perFile, false)))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(h_flex().flex_1().min_h(0).items_stretch()
        // The file list as a column on the left (the default) or the right of the diff, in a wide view.
        .when(wide && this.side() === "left", (e) => e.child(this.fileList(t, perFile, "left")))
        .child(v_flex().flex_1().min_w(0).min_h(0).relative().font_family(codeFont()).text_size(this.fontSize)
        // The file at the top of the list, with its Viewed toggle (a row in the list can hold one click only).
        .when(Boolean(topPath), (e) => e.child(h_flex().flex_none().h(30).px(10).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border).text_size(11)
          .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(topPath))
          .child(h_flex().id("top-viewed").h(22).px(8).gap(5).items_center().rounded(5).border_1().border_color(this.isViewed(topPath) ? t.accent : t.border).bg(this.isViewed(topPath) ? t.accent + "22" : NONE).text_color(this.isViewed(topPath) ? t.accent : t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
            .tooltip("Mark as viewed: it folds, and stays folded until it changes").on_click((_e, cx) => this.toggleViewed(topPath, cx)).child(this.isViewed(topPath) ? "✓" : "○").child("Viewed"))))
        .child(div().id("changes-diff-x").flex_1().min_h(0).w_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(this.diffWidth).h_full().child(v_virtual_list("changes-diff", this.items.length, this.sizes.length ? this.sizes : this.row, (i) => this.items[i].key,
            (range) => this.items.slice(range.start, range.end).map((it) => this.item(it, t, colors, target, commented))).size_full().track_scroll(this.scroll)
            .on_item_click((k, cx) => this.itemClick(k, cx))
            .on_item_secondary_click((k, _e, cx) => this.itemAsk(k, cx)))))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(canAsk && !this.composer && n === 0, (e) => e.child(div().absolute().bottom(6).right(14).px(8).py(3).rounded(6).bg(t.raised + "e0").text_size(10).text_color(t.dim).child("Click a line to comment · right-click to ask"))))
        // Wide: the file list is a column beside the diff.
        .when(wide && this.side() === "right", (e) => e.child(this.fileList(t, perFile, "right")))
        // The comment box, a card floating over the top-right of the diff while it is open (a strip below it on a narrow panel).
        .when(Boolean(this.composer) && !this.narrow(), (e) => e.child(this.box(t, target, false))))
      // Narrow panel: the comment box is a strip under the diff instead of a column beside it.
      .when(Boolean(this.composer) && this.narrow(), (e) => e.child(this.box(t, target, true)))
      .when(Boolean(this.note_), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note_)))
      .when(!this.overlay, (e) => e.child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit"))));
  }

  // One button moves the review between its tab and a tab of its own: "Own tab"
  // beside other panes, "Back to <tab>" alone in a tab it was moved into.
  tabToggle(t, here) {
    const others = panes().some((p) => p.tab === here.tab && p.pane !== here.pane), home = others ? null : this.home(here);
    if (!others && !home) return div();
    const name = home ? spaces().flatMap((s) => s.tabs ?? []).find((tb) => tb.id === home.tab)?.name ?? "" : "";
    const label = others ? "Own tab" : /^\d+$/.test(name) ? `Back to tab ${name}` : name.length > 18 ? "Back" : `Back to ${name}`;
    return h_flex().id("tab-toggle").h(24).px(8).gap(5).items_center().rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(others ? "Move the review into a tab of its own" : `Put the review back beside the pane it left${name ? ` in “${name}”` : ""}`)
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleTab(); })
      .child(svg(others ? "mods/reviewer/own-tab.svg" : "mods/reviewer/back.svg").size(13)).child(label);
  }

  // A press on a list row: its key says what it is (`h:<path>` header, `r:<i>:<path>` line, `f:<gap>:<path>` fold, `c:<id>` comment).
  itemClick(k, cx) {
    const kind = k[0], rest = k.slice(2), j = rest.indexOf(":");
    if (kind === "h") this.toggleFold(rest, cx);
    else if (kind === "c") { if (rest !== this.composer?.editing) this.editComment(rest, cx); }
    else if (kind === "f") this.unfold(rest.slice(j + 1), Number(rest.slice(0, j)), cx);
    else if (kind === "r") this.clickRow(rest.slice(j + 1), Number(rest.slice(0, j)), cx);
  }
  // Right-click on a line (or a hunk header): ask the agent about it.
  itemAsk(k, cx) {
    if (k[0] !== "r") return;
    const rest = k.slice(2), j = rest.indexOf(":"), i = Number(rest.slice(0, j)), path = rest.slice(j + 1), d = this.docs.get(path), r = d?.rows[i];
    if (!r || r.kind === "") return;
    this.askAbout(path, r.kind === "@" ? d.rows.map((_r, x) => x).filter((x) => d.rows[x].hunk === i && d.rows[x].kind !== "") : [i], cx);
  }

  // The changed files, as a folder tree. `column`: the strip beside the diff in a wide view, else the one above it.
  fileList(t, perFile, column) {
    const rows = this.treeRows(), shown = rows.length;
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
          // The viewed checkbox: a viewed file folds in the diff, and a folder of viewed files folds here.
          .child(div().id(`viewed-${f.path}`).size(14).flex_none().flex().items_center().justify_center().rounded(3).border_1().border_color(this.isViewed(f.path) ? t.accent : t.border).bg(this.isViewed(f.path) ? t.accent + "33" : NONE).text_size(10).text_color(t.accent).tooltip("Viewed").on_click((_e, cx) => { cx.stop_propagation(); this.toggleViewed(f.path, cx); }).child(this.isViewed(f.path) ? "✓" : ""))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().min_w(0).truncate().child(r.name)))
          // One speech bubble: the draft count when there are drafts, and a click comments on the whole file.
          .child(h_flex().id(`comment-file-${f.path}`).h(18).min_w(18).px(k ? 5 : 0).gap(3).items_center().justify_center().rounded(4).cursor_pointer()
            .when(Boolean(k), (e) => e.bg(t.accent + "33").text_size(10).text_color(t.foreground))
            .when(!k, (e) => e.text_color(t.muted))
            .hover((s) => s.bg(k ? t.accent + "55" : t.hover).text_color(t.foreground))
            .tooltip(k ? `${k} draft comment${k > 1 ? "s" : ""} · click to comment on the whole file` : "Comment on the whole file")
            .on_click((_e, cx) => { cx.stop_propagation(); this.commentFile(f.path, cx); })
            .when(Boolean(k), (e) => e.child(String(k))).child(svg("mods/reviewer/comment.svg").size(k ? 10 : 12)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : !this.root ? "No folder" : this.scope === "work" ? "No uncommitted changes" : "No changes in this scope"))));
  }

  pick(path, cx) {
    this.open = path; this.note_ = null; this.remember(LAST, path);
    if (this.collapsedFile(path)) { this.expanded.add(path); this.folded.delete(path); this.rebuild(); }
    this.ensure(path, cx);
    this.scrollToFile(path);
    cx.notify();
  }
}
