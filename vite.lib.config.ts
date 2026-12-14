import { defineConfig, type Plugin } from "vite";
import { resolve, dirname, relative } from "path";
import { mkdir, writeFile } from "fs/promises";
import { fileURLToPath } from "node:url";

const configDir = dirname(fileURLToPath(import.meta.url));

// Maps each library entry key to its source module path (relative to dist/lib).
// With `preserveModules`, modules that are ALSO entry points are only emitted
// under their entry key name (e.g. `signals.js`), not under their module path
// (e.g. `elur/reactivity.js`). The tsc declarations import internal modules by
// their source path, so arethetypeswrong requires a runtime file at each
// declaration path. Instead of duplicating entire minified bundles (which also
// breaks relative imports inside the copies), this plugin emits thin, valid
// re-export stubs pointing to the canonical root entry file.
const ENTRY_TO_MODULE_PATH: Record<string, string> = {
    "elur": "index",
    "signals": "elur/reactivity",
    "router": "elur/router",
    "form": "elur/form",
    "store": "elur/store",
    "plugins": "elur/plugins",
    "async": "elur/async",
    "template": "elur/template/index",
    "server": "elur/server/index",
    "hydrate": "elur/hydrate/index",
    "component": "elur/component",
    "context": "elur/context",
    "lifecycle": "elur/lifecycle",
    "devtools": "elur/devtools",
};

function preserveModuleStubs(outDir: string): Plugin {
    return {
        name: "elur-preserve-module-stubs",
        async closeBundle() {
            for (const [entry, modulePath] of Object.entries(ENTRY_TO_MODULE_PATH)) {
                for (const ext of ["js", "cjs"]) {
                    const target = resolve(outDir, `${entry}.${ext}`);
                    const dest = resolve(outDir, `${modulePath}.${ext}`);
                    await mkdir(dirname(dest), { recursive: true });
                    let rel = relative(dirname(dest), target).replace(/\\/g, "/");
                    if (!rel.startsWith(".")) rel = `./${rel}`;
                    const stub = ext === "js"
                        ? `export * from "${rel}";\n`
                        : `"use strict";\nmodule.exports = require("${rel}");\n`;
                    await writeFile(dest, stub, "utf8");
                }
            }
        },
    };
}

// ── Library build configuration ───────────────────────────────────────────────
//
//   bun run build:lib
//
// Produces:
//   dist/lib/elur.js      — ES module  (primary)
//   dist/lib/elur.cjs     — CommonJS   (legacy Node.js / bundlers)
//   dist/lib/*.d.ts         — Type declarations (generated separately by tsc)

export default defineConfig({
    // Do not copy the public/ folder into the library output
    publicDir: false,

    plugins: [preserveModuleStubs(resolve(configDir, "dist/lib"))],

    build: {
        outDir: "dist/lib",
        // vite clears the dir before building JS — tsc adds .d.ts files after
        emptyOutDir: true,
        sourcemap: true,
        // Minify with Oxc (Rolldown-native). The previous esbuild mangling
        // collided import bindings with callback parameters in shared chunks,
        // which broke SSR array rendering. Oxc does not reproduce the bug (the
        // artifact is verified by `bun run test:artifact`). Vite 8 deprecated
        // `minify: "esbuild"` in favour of Oxc.
        minify: "oxc",

        lib: {
            entry: {
                "elur": resolve("src/index.ts"),
                "signals": resolve("src/elur/reactivity.ts"),
                "router": resolve("src/elur/router.ts"),
                "form": resolve("src/elur/form.ts"),
                "store": resolve("src/elur/store.ts"),
                "plugins": resolve("src/elur/plugins.ts"),
                "async": resolve("src/elur/async.ts"),
                "template": resolve("src/elur/template/index.ts"),
                "server": resolve("src/elur/server/index.ts"),
                "hydrate": resolve("src/elur/hydrate/index.ts"),
                "component": resolve("src/elur/component.ts"),
                "context": resolve("src/elur/context.ts"),
                "lifecycle": resolve("src/elur/lifecycle.ts"),
                "devtools": resolve("src/elur/devtools.ts"),
            },
            name: "Elur",
            formats: ["es", "cjs"],
        },

        rollupOptions: {
            // Elur has zero runtime dependencies — nothing to mark external.
            external: ["node:async_hooks"],
            output: [
                {
                    // ESM output. preserveModules keeps one file per module so
                    // the runtime layout matches the tsc-emitted declarations
                    // (arethetypeswrong requires types to resolve to real
                    // runtime files) and enables per-module tree-shaking.
                    format: "es",
                    entryFileNames: "[name].js",
                    chunkFileNames: "[name].js",
                    preserveModules: true,
                },
                {
                    // CJS output
                    format: "cjs",
                    entryFileNames: "[name].cjs",
                    chunkFileNames: "[name].cjs",
                    exports: "named",
                    preserveModules: true,
                },
            ],
        },
    },
});
