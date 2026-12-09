const { execFileSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");
const { reviewer, tasks } = require("../tests/reviewer-harness.cjs");

// Synthetic loader/layout work only: no real git, syntax highlighting, or native frames.
async function measure(source) {
  const files = Array.from({ length: 221 }, (_, i) => ({ path: `file-${String(i).padStart(3, "0")}.js`, add: 1500, del: 0, status: "A" }));
  const lines = ["@@ -0,0 +1,1500 @@", ...Array(1500).fill("+const value = 42;")].join("\n");
  const diff = (file) => `diff --git a/${file.path} b/${file.path}\n${lines}\n`;
  const { cx, drain } = tasks();
  const { view } = reviewer({ exec: async (_cmd, args) => {
    const path = args[args.indexOf("--") + 1];
    return { code: 0, stdout: path ? diff(files.find((file) => file.path === path)) : files.map(diff).join("") };
  } }, source);
  view.files = files; view.open = files.at(-1).path; view.rebuild();
  const start = performance.now();
  await view.loadAll("test", cx);
  await drain();
  // Older loaders stop at 150 files, leaving the selected file to a separate read.
  if (!view.docs.has(view.open)) { view.ensure(view.open, cx); await drain(); }
  return { ms: Math.round(performance.now() - start), docs: view.docs.size };
}

(async () => {
  if (process.argv[2]) {
    const source = execFileSync("git", ["show", `${process.argv[2]}:mods/reviewer/main.js`], { encoding: "utf8", cwd: `${__dirname}/..` });
    console.log("Baseline:", await measure(source));
  }
  console.log("Current: ", await measure());
})().catch((error) => { console.error(error); process.exitCode = 1; });
