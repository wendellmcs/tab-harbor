// Roda tests/specs.js sob Node com um stub mínimo de DOM — mesma suíte do index.html, sem duplicação.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
for (const file of ["url.js", "format.js", "tabs-logic.js", "sessions-logic.js", "settings.js", "live-detect.js", "video-core.js", "dnr-rules.js"]) {
  require(join(here, "..", "lib", file));
}

function makeElement() {
  return {
    className: "",
    textContent: "",
    children: [],
    append(...items) { this.children.push(...items); },
  };
}
const resultsEl = makeElement();
const summaryEl = makeElement();
globalThis.document = {
  querySelector: (selector) => (selector === "#results" ? resultsEl : summaryEl),
  createElement: () => makeElement(),
};

const source = readFileSync(join(here, "specs.js"), "utf8");
new Function(source)();

const deadline = Date.now() + 5000;
(function wait() {
  if (summaryEl.textContent) {
    console.log(summaryEl.textContent);
    for (const item of resultsEl.children) {
      if (item.className === "fail") console.log(item.textContent);
    }
    process.exit(summaryEl.textContent.includes("0 falharam") ? 0 : 1);
  }
  if (Date.now() > deadline) {
    console.error("specs.js não concluiu em 5s");
    process.exit(1);
  }
  setTimeout(wait, 20);
})();
