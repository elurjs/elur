# Elur

[![npm version](https://img.shields.io/npm/v/@elurjs/core.svg)](https://www.npmjs.com/package/@elurjs/core)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Tests](https://img.shields.io/badge/tests-946%20passing-brightgreen.svg)]()
[![Coverage](https://img.shields.io/badge/coverage-93.8%25-brightgreen.svg)]()
[![Bundle size](https://img.shields.io/badge/min%2Bgzip-~21%20KB-orange.svg)]()
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)]()
[![Website](https://img.shields.io/badge/website-elur-indigo.svg)](https://elur.dev/)

A lightweight, fully reactive framework for building modern web UIs — no virtual DOM, no required build step. Just signals, tagged templates, and pure TypeScript. Optional compiler + SSR/SSG via `@elurjs/kit`.

**[→ Documentation & Live Demo](https://elur.dev/)**

```
~63 KB minified · ~21 KB gzipped · zero dependencies · TypeScript-first · ES2022
```

## What's new in v4

Elur 4 runs a redesigned reactive engine — push-pull, versioned, glitch-free:

- **No glitches, ever** — diamond dependencies propagate version-consistent values; effects never observe torn state (the classic diamond produces inconsistent runs on 3.x, single consistent runs on 4.x).
- **Lazy computeds** — `computed()` re-evaluates on read only when a source actually changed; cold computeds cost nothing.
- **Ownership** — `createRoot`, `getOwner`, `runWithOwner`, `onCleanup`: deterministic disposal of whole reactive subtrees.
- **Scheduler** — render writes flush before user effects; long effect queues yield only when input is pending (`scheduler.yield`, Chromium).
- **Live lists** — `repeatLive` (per-item signals — DOM survives same-key data refresh), `liveList` (delta list mutations), shallow-equal entry preservation, keyed diffing with O(1) owner cleanup.
- **Functional components** — `defineComponent(setup)` with live props (in-place updates for same definition + `key`), lexical `slot()`s, `ctx.onMount/onUnmount/onError/onServerRender`, and `mountComponent()` handles — same `ComponentInstance` kernel as `ElurComponent` classes.
- **Expressive templates** — `svg\`\`` for SVG-namespaced subtemplates, `.prop=` for direct DOM/Web Component property binding, and `props=` object spread (state-machine prop getters like zag.js) with URL and XSS sanitization across client & SSR.
- **Compiled bindings** — `@elurjs/vite-plugin-elur` emits direct signal→DOM writes (no generic effect per binding) and compiled hydration.

Same API surface — `signal`, `computed`, `effect`, `watch`, `html`, `repeat`, `ElurComponent`, `createRouter` all unchanged.

## Installation

```bash
npm install @elurjs/core
```

## Subpath Imports (Tree-Shaking)

When you only need one module, import from subpaths:

```typescript
import { signal, constSignal, effect } from "@elurjs/core/signals";
import { createRouter, RouterView, Link } from "@elurjs/core/router";
import { createStore } from "@elurjs/core/store";
import { persistPlugin } from "@elurjs/core/plugins";
import { createForm } from "@elurjs/core/form";
import { suspend, lazy, invalidateSuspenseCache } from "@elurjs/core/async";
import { html, svg, repeat, repeatLive, liveList, transition } from "@elurjs/core/template";
import { mount, defineComponent, slot, mountComponent } from "@elurjs/core/component";
import { ElurComponent } from "@elurjs/core/lifecycle";
import { provide, inject, createInjectionKey } from "@elurjs/core/context";
import { enableDevTools } from "@elurjs/core/devtools";
import { renderToString, renderToChunks } from "@elurjs/core/server";
import { hydrate } from "@elurjs/core/hydrate";
```

This is optional: `import { ... } from "@elurjs/core"` remains fully supported.

## Quick Start

```typescript
import { signal, html, ElurTemplate, ElurComponent, defineComponent, mount, createRouter, RouterView, Link, elurRouter } from "@elurjs/core";

// --- Pages as function components (ElurTemplate) ---
// Plain functions returning html`` are recommended for pages and
// display-only components — no class needed, signals just work.

function HomePage(): ElurTemplate {
  const count = signal(0);
  return html`
    <h1>Home</h1>
    <p>Count: ${() => count.value}</p>
    <button @click=${() => count.value++}>+1</button>
  `;
}

function UserPage(): ElurTemplate {
  const router = elurRouter();
  return html`<h1>User: ${() => router.params.value.id}</h1>`;
}

// --- Stateful component: defineComponent (recommended) or ElurComponent ---
// Both share the same ComponentInstance kernel. defineComponent gives you
// setup() + ctx.onMount/onUnmount/onError + live props; the class gives you
// onInit / onMount / onUnmount / onError overrides.

const Counter = defineComponent<{ initial?: number }>((props, ctx) => {
  const count = signal(props?.initial ?? 0);
  ctx.onMount(() => () => console.log("unmount")); // post-commit, may return cleanup
  return html`<button @click=${() => count.value++}>${() => count.value}</button>`;
});

class Clock extends ElurComponent {
  private time = signal(new Date().toLocaleTimeString());
  private _id = 0;

  onMount() {
    this._id = setInterval(() => {
      this.time.value = new Date().toLocaleTimeString();
    }, 1000);
    return () => clearInterval(this._id); // auto-cleanup on unmount
  }

  render() {
    return html`<p>Clock: ${() => this.time.value}</p>`;
  }
}

// --- Router ---

const router = createRouter([
  { path: "/",         component: () => HomePage() },
  { path: "/user/:id", component: () => UserPage() },
]);

// --- App shell (function component) ---

function App(): ElurTemplate {
  return html`
    <nav>${new Link("/", "Home")} ${new Link("/user/42", "User 42")}</nav>
    ${new Clock()}
    ${new RouterView()}
  `;
}

mount(App(), "#app", { router });
```

## What's Included

Everything ships in a single zero-dependency package:

| Category | APIs |
|---|---|
| **Reactivity** | `signal`, `constSignal`, `computed`, `effect`, `batch`, `watch`, `untrack`, `nextTick`, `createRoot`, `getOwner`, `runWithOwner`, `onCleanup`, `ReactiveCycleError` |
| **Templates** | `` html` ` ``, `` svg` ` ``, `.prop=`, `props=`, `repeat`, `repeatLive`, `liveList`, `raw`, `ref`, `portal` (`createPortalOutlet`/`portalOutlet`/`provideOutlet`/`injectOutlet`), `transition`, `showWhen` |
| **Components** | `defineComponent` + `slot` + `mountComponent` (functional, live props), `ElurComponent` (`ComponentController`), `ElurTemplate` (plain functions), `mount`, children & named slots |
| **Router** | `createRouter` (`history`/`hash`/`memory` modes + `dispose()`), `RouterView` (layout preservation), `Link` (`LinkOptions`), `elurRouter`, `RouterKey`, inherited nested guards & `meta`, named routes |
| **Forms** | `elurField`, `createForm` (`onSubmitError`), `elurFieldArray`, built-in validators, programmatic value setting, Zod/Valibot interop |
| **State** | `createStore`, `persistPlugin`, `loggerPlugin`, `guardPlugin`, `bridgePlugin`, `provide`, `inject`, `createInjectionKey` |
| **Async** | `suspend` (`AbortSignal`, `invalidate`, SSR support, `invalidateSuspenseCache`, `configureSuspenseCache`), `lazy` (class & functional components) |
| **Error handling** | `createErrorBoundary` |

## Templates, Routing & Async Highlights

```typescript
import { signal, html, svg, createRouter, Link, suspend, invalidateSuspenseCache } from "@elurjs/core";

// Direct DOM / Web Component property binding (`.prop=`) and SVG subtemplates (`svg\`\``)
const indeterminate = signal(true);
const radius = signal(10);
const view = html`
  <input type="checkbox" .indeterminate=${() => indeterminate.value} />
  <svg viewBox="0 0 24 24">
    ${svg`<circle cx="12" cy="12" r=${() => String(radius.value)}></circle>`}
  </svg>
`;

// Memory router for SSR/tests + LinkOptions + deterministic cleanup
const router = createRouter(
  [{ path: "/about", name: "about", component: () => html`<h1>About</h1>` }],
  { mode: "memory", initialPath: "/" },
);
const navLink = new Link({ name: "about" }, "About", {
  router,
  class: "nav-link",
  activeClass: "is-active",
});
router.dispose();

// Race-safe suspend() with AbortSignal, SSR awaiting, and cache invalidation
const userView = suspend(
  async (ctx) => {
    const res = await fetch("/api/user", { signal: ctx?.signal });
    return res.json();
  },
  (user) => html`<p>${user.name}</p>`,
  { cacheKey: "user", staleTime: 30_000 },
);
invalidateSuspenseCache("user");
```

## Server-side rendering & hydration

```bash
npm install @elurjs/core
```

```typescript
import { renderToString, renderToChunks, createServerRenderScope } from "@elurjs/core/server";
import { hydrate } from "@elurjs/core/hydrate";
import { raw } from "@elurjs/core";
```

- DOM-free SSR (`renderToString`), incremental streaming (`renderToChunks`) and
  isolated render scopes (`createServerRenderScope`).
- Real hydration over existing SSR DOM: preserves nodes, focus, input state and
  scroll; keyed `repeat()` lists are adopted without recreating nodes.
- Render protocols (`renderServer` / `mountDom` / `hydrateDom`) and `raw()` for
  explicit trusted HTML.
- Minified with Oxc; validated by `bun run test:artifact`.

## Documentation

## Query Package

`createQuery` and query cache utilities now live in `@elurjs/query`.

```bash
npm install @elurjs/query
```

Full API reference, guides, and examples:

**→ [github.com/elurjs/elur](https://github.com/elurjs/elur)**

## License

MIT
