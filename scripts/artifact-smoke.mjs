// Artifact smoke test — validates the MINIFIED published bundle (`dist/lib/*`).
// This guards the SSR array/hydration/keyed regressions that historically
// appeared only in minified output (esbuild name mangling with shared chunks).
//
// Run after `bun run build:lib`:
//   bun run test:artifact
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { Window } from "happy-dom";

const here = dirname(fileURLToPath(import.meta.url));
const libDir = resolve(here, "../dist/lib");
// Dynamic import() needs a file:// URL on Windows (an absolute "D:\..." path
// is parsed as the unsupported "d:" scheme). createRequire handles native
// absolute paths, so only the ESM imports go through this helper.
const importLib = (name) => import(pathToFileURL(resolve(libDir, name)).href);

const ALL_ENTRIES = [
    "elur",
    "signals",
    "router",
    "form",
    "store",
    "plugins",
    "async",
    "template",
    "server",
    "hydrate",
    "component",
    "context",
    "lifecycle",
    "devtools",
];

const MODULE_STUBS = [
    "index",
    "elur/reactivity",
    "elur/router",
    "elur/form",
    "elur/store",
    "elur/plugins",
    "elur/async",
    "elur/template/index",
    "elur/server/index",
    "elur/hydrate/index",
    "elur/component",
    "elur/context",
    "elur/lifecycle",
    "elur/devtools",
];

const libFiles = readdirSync(libDir);
const missing = ALL_ENTRIES.flatMap((n) => [`${n}.js`, `${n}.cjs`]).filter(
    (name) => !libFiles.includes(name),
);
if (missing.length > 0) {
    console.error(`[elur] Artifact smoke failed: missing entries ${missing.join(", ")}. Run "bun run build:lib" first.`);
    process.exit(1);
}

const failures = [];
const check = (label, condition, detail = "") => {
    if (!condition) failures.push(`${label} ${detail}`);
    else console.log(`  ok  ${label}`);
};

const require = createRequire(import.meta.url);

// 0. All 14 public subpaths + module stubs load cleanly in BOTH ESM and CJS
for (const entry of ALL_ENTRIES) {
    try {
        const esmMod = await importLib(`${entry}.js`);
        check(`ESM subpath ${entry}.js loads`, Object.keys(esmMod).length > 0);
    } catch (err) {
        check(`ESM subpath ${entry}.js loads`, false, `-> ${err.message}`);
    }
    try {
        const cjsMod = require(`${libDir}/${entry}.cjs`);
        check(`CJS subpath ${entry}.cjs loads`, Object.keys(cjsMod).length > 0);
    } catch (err) {
        check(`CJS subpath ${entry}.cjs loads`, false, `-> ${err.message}`);
    }
}

for (const stub of MODULE_STUBS) {
    try {
        const esmStub = await importLib(`${stub}.js`);
        const cjsStub = require(`${libDir}/${stub}.cjs`);
        check(`module stub ${stub} loads (ESM+CJS)`, Object.keys(esmStub).length > 0 && Object.keys(cjsStub).length > 0);
    } catch (err) {
        check(`module stub ${stub} loads (ESM+CJS)`, false, `-> ${err.message}`);
    }
}

const { html, svg, repeat, liveList, signal, constSignal, computed, ReactiveCycleError } = await importLib("elur.js");
const { renderToString, renderToChunks } = await importLib("server.js");
const { hydrate } = await importLib("hydrate.js");

check("new public exports present (svg, liveList, constSignal, ReactiveCycleError)",
    typeof svg === "function" &&
    typeof liveList === "function" &&
    typeof constSignal === "function" &&
    typeof ReactiveCycleError === "function",
);

// 1. SSR array of templates (the original minification bug)
const nested = html`<span>${"nested"}</span>`;
const arrayTemplate = html`<div>${[nested, "text", null, false, 3]}</div>`;
const arrayOut = await renderToString(arrayTemplate, { markers: "hydration" });
check("SSR arrays render without [object Object]", !arrayOut.includes("[object Object]"), `-> ${arrayOut}`);
check("SSR arrays render text content", arrayOut.includes("nested") && arrayOut.includes("text") && arrayOut.includes("3<!--elur-aiend-->"), `-> ${arrayOut}`);

// 2. SSR keyed list + cold Computed T1 + props XSS guard
const count = signal(2);
const doubled = computed(() => count.value * 2);
const xssOut = await renderToString(
    html`<iframe props=${{ SRCDOC: "<script>alert(1)</script>", onclick: "alert(1)", title: "ok" }}></iframe><span>${doubled}</span>`,
);
check("SSR props blocks SRCDOC and string onclick", !xssOut.includes("srcdoc") && !xssOut.includes("SRCDOC") && !xssOut.includes("onclick") && xssOut.includes('title="ok"'), `-> ${xssOut}`);
check("SSR cold Computed renders evaluated value", xssOut.includes("<span>4</span>"), `-> ${xssOut}`);

const keyed = repeat([{ id: "a", n: 1 }, { id: "b", n: 2 }], (item) => item.id, (item) => html`<li>${item.n}</li>`);
const keyedTemplate = html`<ul>${() => keyed}</ul>`;
const keyedOut = await renderToString(keyedTemplate, { markers: "hydration" });
check("SSR keyed emits markers", keyedOut.includes("<!--elur-ki:") && keyedOut.includes("<!--elur-ke-->"), `-> ${keyedOut}`);
check("SSR keyed renders items", keyedOut.includes("<li>") && !keyedOut.includes("[object Object]"));

// 3. Real DOM hydration round-trip on the minified bundle (via happy-dom Window)
const win = new Window();
globalThis.window = win;
globalThis.document = win.document;
globalThis.Node = win.Node;
globalThis.NodeFilter = win.NodeFilter;
globalThis.Element = win.Element;
globalThis.HTMLElement = win.HTMLElement;
globalThis.SVGElement = win.SVGElement;
globalThis.Comment = win.Comment;
globalThis.Text = win.Text;
globalThis.DocumentFragment = win.DocumentFragment;
globalThis.Event = win.Event;
globalThis.MouseEvent = win.MouseEvent;
try {
    const container = document.createElement("div");
    container.innerHTML = keyedOut;
    const handle = hydrate(keyedTemplate, container);
    check("hydrate adopts keyed DOM (happy-dom)", container.querySelectorAll("li").length === 2);
    handle.unmount();

    const clicks = signal(0);
    const interactive = html`<button @click=${() => clicks.update((n) => n + 1)}>${() => clicks.value}</button>`;
    const ssrBtn = await renderToString(interactive, { markers: "hydration" });
    const btnHost = document.createElement("div");
    btnHost.innerHTML = ssrBtn;
    const btnHandle = hydrate(interactive, btnHost);
    const btn = btnHost.querySelector("button");
    btn.click();
    await Promise.resolve();
    check("hydrate interactive event updates DOM", btn.textContent === "1", `-> "${btn.textContent}"`);
    btnHandle.unmount();
} finally {
    await win.happyDOM.close();
}

// 4. renderToChunks parity with renderToString
let chunked = "";
for await (const chunk of renderToChunks(arrayTemplate, { markers: "hydration" })) {
    if (chunk.type === "markup" || chunk.type === "boundary-start" || chunk.type === "boundary-end") {
        chunked += chunk.value;
    }
}
check("renderToChunks parity", chunked === arrayOut);

// 5. CJS artifact smoke
try {
    const cjs = require(`${libDir}/server.cjs`);
    const cjsMain = require(`${libDir}/elur.cjs`);
    const cjsTemplate = cjsMain.html`<div>${["a", "b"]}</div>`;
    const cjsOut = await cjs.renderToString(cjsTemplate, { markers: "hydration" });
    check("CJS SSR renders", cjsOut.includes("a") && cjsOut.includes("b") && !cjsOut.includes("[object Object]"));
} catch (error) {
    check("CJS artifact load", false, `-> ${error.message}`);
}

// 6. Tree-shaking guard: mount() must not pull the router into consumer bundles.
//    component.js may only reference the tiny router-registry module, never
//    the full router module.
for (const ext of ["js", "cjs"]) {
    const componentSrc = readFileSync(`${libDir}/component.${ext}`, "utf8");
    check(
        `component.${ext} does not import the router module`,
        !/["']\.\/(elur\/)?router\.[jt]s["']|require\(["']\.\/(elur\/)?router\.(js|cjs)["']\)/.test(componentSrc),
    );
}

if (failures.length > 0) {
    console.error(`\n[elur] Artifact smoke FAILED (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
}
console.log("\n[elur] Minified artifact smoke passed.");
