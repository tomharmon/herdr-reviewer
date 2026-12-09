const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function reviewer(globals = {}, source = readFileSync(`${__dirname}/../mods/reviewer/main.js`, "utf8")) {
  const lists = [], state = new Map();
  const element = () => new Proxy({}, {
    get: (_target, name) => (...args) => {
      if (name === "when" && args[0]) args[1](element());
      return element();
    },
  });
  const context = vm.createContext({
    View: class {}, div: element, svg: element, v_flex: element, h_flex: element,
    settings: () => ({}), props: () => ({}), shared: (key) => state.get(key),
    setShared: (key, value) => state.set(key, value), theme: () => ({}), palette: () => ({}),
    Scrollbar: { vertical: element },
    v_virtual_list: (id, count, sizes, key, render) => {
      assert.ok(!Array.isArray(sizes) || sizes.length <= 10_000,
        `Item sizes may contain at most 10,000 entries (got ${sizes.length})`);
      if (Array.isArray(sizes)) assert.equal(sizes.length, count);
      lists.push({ count, sizes, key, render });
      return element();
    },
    tokenize: (text) => ({ spans: [{ text, cls: "" }], state: null }),
    languageOf: () => "text",
    ...globals,
  });
  vm.runInContext(source.replace(/^import .*;\n/gm, "")
    .replace("export default class Changes", "globalThis.Changes = class Changes"), context);
  const view = new context.Changes();
  Object.assign(view, {
    files: [], docs: new Map(), viewed: {}, expanded: new Set(), folded: new Set(),
    items: [], sizes: [], listItems: [], listSizes: [], listStride: 1,
    openDirs: new Set(), collapsed: new Set(), fullFiles: new Set(), closedComments: new Set(),
    comments: [], composer: null, fontSize: 13, row: 23, gutter: 30,
    scope: "work", size: { width: 1200 }, handle: { is_focused: () => false },
    scroll: { offset: () => ({ y: 0 }), viewport_size: () => ({ height: 600 }), scroll_to_item() {} },
    key: () => "test", context: "test", here: () => null, syncTab() {},
    fileList: element, scopePicker: element,
    root: "/repo", range: ["HEAD"], hasHead: true, filePlan: null,
  });
  return { view, lists, state };
}

function tasks() {
  const pending = [], timers = [];
  const cx = { notify() {}, spawn(fn) { pending.push(Promise.resolve().then(() => fn(cx))); },
    timer: { after(_ms, fn) { timers.push(() => fn(cx)); } } };
  return { cx, timers, async drain() { while (pending.length) await Promise.all(pending.splice(0)); } };
}

module.exports = { reviewer, tasks };
