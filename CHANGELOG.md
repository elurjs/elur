<!-- markdownlint-disable-file -->

# Changelog

All notable changes to this project will be documented in this file.

## v4.1.0

### Security

- **`props=` XSS hardening (client & SSR)** — blocked `srcdoc` case-insensitively (`SRCDOC`, `srcDoc`, etc.) and blocked executable `on*` attributes with non-function (string) values in both `applyElementProps` and SSR (`renderToString` / `renderToChunks`). Aligned SSR `props=` serialization with client behavior for boolean `aria-*` / `data-*` attributes (`"true"`/`"false"`) and omitted `null`/`undefined` entries in `style` objects.
- **Form path sanitization** — `setAtPath()` and `flattenValuePaths()` in `createForm()` now ignore `__proto__`, `constructor`, and `prototype` keys to prevent prototype pollution.

### Fixed

- **`Computed.peek()` & `ReadonlySignal` (T1 bindings)** — `Computed.peek()` now refreshes cold/dirty computeds via `untrack()` instead of returning stale `undefined`. `ReadonlySignal` (store getters and `$stateSignal`) now proxies `peek()` and exposes the underlying source to `_bindSignal` / `_bindDerived` so T1/T2 compiled bindings remain reactive.
- **Compiled binding liveness & error recovery** — `SignalBinding.dispose()` and `DerivedBinding.dispose()` now call `drainReleaseQueue()` so upstream `Computed` nodes unsubscribe immediately when `liveCount` reaches 0, and compare values with `Object.is` (fixing `NaN` loops). `TextBindingNode.run()` now resets state in `finally` and routes errors to owner error boundaries.
- **Reactivity edge cases** — `watch(sig, cb, { immediate: true, once: true })` now stops immediately after the initial synchronous invocation; `EffectNode.run()` clears `_cleanup` before invoking `_fn` so a throwing run cannot double-invoke cleanup on disposal; scheduler `yieldControl()` resets `flushing` while yielded so user interactions flush immediately.
- **DOM write cancellation** — `queueDomWrite` / `queueDOMWrite` entries are now cancelable on unmount or binding type switch (text → template in the same tick no longer clobbers the mounted template or re-attaches listeners after `clearApplied()`).
- **Event modifiers** — delegated and direct listeners now evaluate `.self` and keyboard modifiers *before* calling `preventDefault()` / `stopPropagation()`, and `.once` combined with key/`.self` filters only detaches once a matching event fires.
- **Store & plugins** — `store.$reset()` now clones default baselines with `structuredClone` (preserving the single-call contract for custom `serialize`), `$dispose()` disposes getter `Computed`s, and `persistPlugin()` guards SSR environments without `localStorage` and clears pending debounce timers on `$dispose()`.
- **SSR & hydration parity** — `ComponentInstance` SSR now keeps the `provide()` context frame open while rendering children; hydration mismatch recovery (`"remount"` / `"warn-remount"`) clears stale SSR DOM and allocates a fresh `Owner` so subsequent `unmount()` disposes cleanly; post-hydration dynamic `ElurComponent` mounts run full lifecycle + context via `ComponentInstance`; `portal()`, `transition()`, `createErrorBoundary()`, and `suspend()` implement `ELUR_RENDER_PROTOCOL` for SSR/hydration and accept `ComponentInvocation` (`defineComponent`).
- **v4 DevTools** — updated signal subscriber inspection from legacy `_subs` to v4 `liveCount`, switched to additive debug hook registration (`_addSignalDebugHooks` / `_addComponentDebugHooks`), and eliminated duplicate component mount events.
- **Router** — nested routes now inherit parent `beforeEnter` guards and merge parent `meta` (exposed on `resolve(path).meta`); navigation commits are wrapped in `batch()`; async guard errors are caught (with optional `onError` callback); `RouterView` preserves parent layout instances across child route transitions; `Link` accepts `LinkOptions` (`class`, `activeClass`, `exact`, `target`, `rel`, named routes) and preserves native Ctrl/Meta/Middle-click behavior.
- **Async (`suspend` & `lazy`)** — `suspend()` passes an `AbortSignal` (`({ signal }) => ...`), guards against stale promise races and post-unmount updates, `.unref()`s the GC timer for Node/SSR, injects spinner keyframes once in `<head>`, and awaits data during SSR; `lazy()` supports `defineComponent` / functional components and deduplicates concurrent imports.
- **Forms** — `elurField` avoids cross-field `getAllValues()` subscriptions for 1-argument validators (O(N²) → O(1) per keystroke) and shares the form's `values` computed for cross-field validators; `setValue(..., { shouldValidate: true })` now reveals errors under default `validateOn: "blur"`; `handleSubmit()` blocks double submission while `isSubmitting` is true, batches state writes, and supports `options.onSubmitError`; `elurFieldArray` binds dynamic item groups to the enclosing owner and cleans up on owner disposal.
- **`liveList` mounting** — `liveList` resolves its live parent from `zoneEnd.parentNode` instead of caching a staging `DocumentFragment`, and batches index signal updates on `insert` / `remove` / `move`.

### Added

- **`svg\`\`` tagged template** — SVG-namespaced template helper (`http://www.w3.org/2000/svg`) for standalone SVG fragments and subtemplates, exported from `@elurjs/core` and `@elurjs/core/template`.
- **`.prop=` property binding syntax** — direct DOM property binding (e.g. `.indeterminate=${...}`, Web Component properties) in `html\`\`` and `svg\`\``.
- **Router `"memory"` mode & `router.dispose()`** — SSR/test-safe memory routing (`mode: "memory"`, `initialPath`) and deterministic listener cleanup.
- **Suspense cache utilities** — exported `invalidateSuspenseCache(key?)` and `configureSuspenseCache({ cacheTime })` from `@elurjs/core` and `@elurjs/core/async`.
- **Root barrel export parity** — exported `liveList`, `svg`, `constSignal`, `ReactiveCycleError`, and `ComponentController` from `@elurjs/core` (and `liveList`/`svg` from `@elurjs/core/template`).

### Performance & Packaging

- **Reactive graph & bindings** — amortized O(1) dependency `link()` cursor, intrusive doubly-linked `Owner` lists, and slim `OwnedNode` contract for `SignalBinding`/`DerivedBinding`.
- **DOM & hydration hot paths** — O(k) sibling-walk node capture in `ComponentInstance.mount()`, quote-aware `detectContext()`, single-root marker elimination for `html\`\``, and O(N) range traversal in hydration (`TreeWalker` bounded walk without per-node `Range` allocations), plus migration of template/hydration bindings to the B.8 render queue (`_renderEffect`).
- **Clean `dist/lib` stubs & expanded artifact smoke** — `vite.lib.config.ts` now emits lightweight relative re-export stubs instead of duplicating full minified entries; `scripts/artifact-smoke.mjs` verifies all 14 public subpaths (ESM + CJS), all module stubs, XSS guards, and real `happy-dom` hydration; `vite.config.ts` uses `pool: "vmThreads"` to avoid recreating `happy-dom` per test file.

## v4.0.5

### Added

- **Duplicate reactive-engine detection** — each `@elurjs/core` module
  instance now registers itself in the shared reactivity state
  (`Symbol.for("@elurjs/core/reactivity-state")`, `engines` array) and
  logs a `console.warn` when a second engine is detected. In v4 every
  package copy is an independent engine (module-local internals):
  signals created by one copy do NOT retrigger effects/computeds
  created by another — and the failure is silent, since direct `.value`
  reads still work while subscription tracking doesn't (e.g. a template
  bound to `@elurjs/query` signals stays on `"pending"` forever when two
  copies end up in the bundle via nested `node_modules`, `npm link`, or
  bundler pre-bundling). The warning names the cause and the fix
  (`npm dedupe`, `resolve.dedupe: ["@elurjs/core"]`). Same approach as
  Solid's "multiple instances" check.

## v4.0.4

Fix for keyed-list item ownership and a new public export for keyed
lists that update in place.

- **Keyed lists run `renderFn`/`renderItem` inside the item's root
  owner** — `repeat()`, `repeatLive()` and `liveList()` previously
  evaluated the render callback inside the reconciler effect, so any
  owner-bound side effect created there (machines, `effect()`,
  `onCleanup`) was disposed on the next list update — e.g. a per-item
  state machine was `stop()`ed while its DOM stayed mounted. The
  render callback now runs inside the item's `createRoot`, matching
  the documented "each item mounts under its own root owner"
  contract. `liveList.insert` and the internal mount protocol use a
  render thunk — caller-visible signatures are unchanged.
- **`repeatLive` is now a public export** — keyed lists whose items
  update in place via per-item signals (same key + new object →
  bindings re-run, DOM preserved) instead of remounting. Ideal for
  machine-backed items that must survive store republish (toasts).

## v4.0.3

Fixes for `Slot`/`ComponentInvocation`/`props=` parity across the three
render paths (SSR, hydration, client updates) and for `onMount` running
on detached DOM.

- **SSR unwraps `Slot`** — `ctx.slot()` returned the raw marker object and
  `renderValueChunks` fell through to `String(value)`, baking
  `[object Object]` into server HTML. Slots now render under their
  lexical owner (`runWithOwner`), matching the client. `props=${object}`
  also expands into real attributes during SSR.
- **Hydration unwraps `Slot`** — `hydrateNodeValue` returned `undefined`
  for slots: the DOM was adopted but **no bindings activated** (dead
  inputs/buttons inside any slot).
- **Hydration applies `props=`** — `activateAttribute` serialized the
  props object as a literal attribute (`props="[object Object]"`) and
  silently dropped every `on*` listener inside it — all machine-backed
  components (elur-ui) were inert after hydration. The `props=` logic is
  now shared: `applyElementProps(element, value)` is used by both the
  mount and hydration paths.
- **Client updates mount invocations** — `mountNodeValue` and the
  array branches in `node-binding` now handle `Slot`,
  `ComponentInvocation` and `ELUR_RENDER_PROTOCOL.mountDom` items; they
  previously fell through to `String(value)` → `[object Object]` text
  on re-render (e.g. filtered lists of `Card(...)`).
- **`mountDom` defers `onMount` to the outer commit** —
  `DomProtocolContext` gains `deferOnMount`, forwarded into
  `ComponentInstance.mount`. Previously the protocol path mounted with
  no deferral, so `ctx.onMount` fired while the component DOM was still
  inside the detached staging fragment (inert `<template>` document, no
  `<body>`): DOM-measuring code — `getComputedStyle`,
  `getBoundingClientRect`, floating-ui `autoUpdate`, zag machines —
  crashed with `parameter 1 is not of type 'Element'`. Same deferral
  added to keyed-list (`repeat()`) items and error-boundary fallback
  mounts. When no mount scope is active, `onMount` fires immediately —
  behavior on attached DOM is unchanged.

Backward compatible: `deferOnMount` is optional in `DomProtocolContext`;
custom `mountDom` implementations keep working unchanged.

## v4.0.2

New reserved `props=` attribute in templates: applies the objects
returned by state-machine prop getters (zag.js via
`@elurjs/ui-brain`) directly onto the element — ARIA attributes,
ids, classes, styles and handlers with no manual wiring on your side.

```ts
html`<button props=${() => dialog.api.value.getTriggerProps()}>Open</button>`
```

- **`props=${object}`** applies the object's entries onto the element;
  **`props=${() => object}`** re-evaluates reactively, cleaning up
  previous attributes/listeners.
- **`on*` functions → direct `addEventListener`** (native DOM semantics:
  `event.currentTarget` is the element — machine handlers read it;
  document-level delegation broke it). `on*` strings remain an inert
  attribute.
- **`className`→`class`**, `value`/`checked`/`selected` as DOM
  properties, `style` object → `setProperty` (camelCase→kebab),
  everything else → `setAttribute`.
- **SSR**: serializes non-function entries as real attributes (parity
  with the client; handlers are omitted).
- **Security**: `sanitizeUrl` on URL attributes (`href`, `src`,
  `action`, `formaction`, `xlink:href`, `poster`, `data`), `srcdoc`
  blocked, invalid attribute names skipped, `innerHTML`/`outerHTML`
  fall back to an inert attribute, `aria-*`/`data-*` booleans serialize
  as `"true"`/`"false"`.

Backward compatible: a literal `props="x"` stays inert. Known caveat:
a custom element with a genuine `props` attribute collides.

## v4.0.1

Exports the functional component API the kernel already implemented
internally — it was wired into mount/hydrate/SSR/lists but had no
public surface.

- **New public API**: `defineComponent(setup)` — first-class functional
  components with live props (signal-backed, updated without re-running
  setup), `ctx.onMount`/`onUnmount`/`onError`/`onServerRender`,
  `ctx.slot()` lazy with lexical owner, definition+key reconciliation
  (in-place `updateProps`). `slot()` and `mountComponent()` are also
  exported, along with `isElurSlot` / `isComponentInvocation` and the
  types (`ComponentDefinition`, `ComponentInvocation`,
  `ComponentInstance`, `SetupCtx`, `Slot`, `Renderable`,
  `ComponentState`, `ErrorPhase`, `ComponentErrorInfo`,
  `ErrorResolution`).
- **Ownership at the root entry**: `createRoot`, `getOwner`,
  `runWithOwner`, `onCleanup` now also ship from `@elurjs/core`
  (previously only via the `/signals` subpath).
- Internal cleanup: `next/`/`next-2` fork banners removed — the
  implementation has been canonical since 4.0.0; `next2-*` tests
  renamed; `reactivity-notify-buffer.test.ts` removed (internal to the
  classic engine, no longer backed by a real implementation).

## v4.0.0

Promotion to stable of the `3.7.0-beta.x` channel. **Breaking change:**
the default reactive engine is `next-2` (versioned push-pull, lazy
computeds, owners with O(1) cleanup, 3-level scheduler) — the canonical
routes re-export that implementation; the classic engine remains in
git history.

Net changes vs 3.6.2 (details in the beta sections below):

- next-2 engine by default: glitch-free verified (the classic diamond
  produced torn states in 3.6.2, not in 4.x), `createRoot`/`getOwner`/
  `runWithOwner`/`onCleanup`/`constSignal`/`repeatLive`/`liveList`.
- Link pooling (F3), scheduler with yield under pending input (F5),
  `repeat` with shallow-equal preservation (F8), O(1) owner cleanup,
  `moveBefore` with feature-detect, single-root keyed entries.
- Compiled runtime T1/T2 (`_bindSignal`/`_bindDerived`), position-based
  compiled hydration (C.13), post-mount lifecycle queue, matrix G.
- Ecosystem support: `@elurjs/kit@2.6.0`, plugin `2.2.0`,
  compiler `1.1.0`.

## v3.7.0-beta.1

### Fixed

- **Shared reactive state did not exist in next-2** — the classic
  engine eagerly created `globalThis[Symbol.for("@elurjs/core/reactivity-state")]`
  on module load; the next-2 shim lost it, so external writes to that
  object (elur-kit `setSSR`/`isSSR`, `lifecycle.ts` debug hooks before
  the first component) were no-ops. next-2 now creates/merges the
  object on import with the same contract (`ssr: false` by default);
  its engine internals remain module-local.

## v3.7.0-beta.0

Prerelease of the Elur Next beta channel (see
`docs/planes/estrategia-beta-elur-next.md`). **The default reactive
engine IS `next-2`** (versioned push-pull, lazy computeds, owners,
glitch-free): the canonical routes (`./reactivity`, `./component`,
`./hydrate`, `template/{keyed-diff,node-binding,mount-helpers,dom-write}`)
re-export the `elur/next-2/` implementations. The classic
implementation (≤3.6.x) remains in git history.

### Added

- **Compiler descriptor metadata (C.12)** — `TemplateDescriptor` now
  exposes `ssr` (specialized renderer emitted by the plugin), `blocks`
  (recognizable blocks: `each`, `portal`) and `dev.id` (stable template
  identity for tooling/errors). All three are additive: old descriptors
  degrade cleanly.
- **`descriptor.hydrate` (C.13)** — position-based compiled hydration;
  the plugin runtime locates markers and delegates to
  `_hydrateNodeRange` with the same semantics as the global scan.
- **T1/T2 bindings** — `_bindSignal` (direct signal→DOM subscription
  with no effect), `_bindDerived`/`isDerivedBinding` (derived packs
  with dynamic tracking) in mount, hydrate and SSR.
- **`elur-ki:` keyed adoption** — hydration adopts keyed SSR entries by
  marker instead of remounting them.
- **Post-mount lifecycle queue** — `_postMountScope`, `_deferOnMount`,
  `_postMountScopeSub` (internal): `onMount` hooks of components
  mounted inside a render are deferred until the DOM commits. Applies
  to transitions, error boundaries, portals, router and keyed lists —
  children before parent, always post-commit.
- **Experimental `next-2` engine** — now the default engine: push-pull
  reactivity, linked nodes, lazy computeds, owners, `defineComponent`,
  `repeatLive`, `liveList` with deltas (C.16.1/C.16.3). The `./signals`
  subpath also exposes `createRoot`, `getOwner`, `runWithOwner`,
  `onCleanup`, `constSignal`, `Owner`, `Disposable`,
  `ReactiveCycleError`.
- **Link pooling (F3)** — graph `Link` freelist: edges are recycled
  after leaving both intrusive lists (consumer sources + producer
  consumers); less alloc churn on mass create/clear.
- **3-level scheduler (F5)** — `next-2/scheduler.ts`: `inputPending()`
  (`navigator.scheduling.isInputPending`, lazy), `yieldControl()`
  (`scheduler.yield` → MessageChannel → `setTimeout(0)`) and
  `scheduleTask(task, priority)` (`scheduler.postTask` with real
  priorities → microtask/macrotask fallback). `flushEffects` yields the
  thread when >256 user-effects remain and input is pending — render
  writes never yield (visual feedback in the same turn, INP). Without
  `navigator.scheduling` the flush is 100% synchronous.
- **`repeat` preserves unchanged items (F8)** — same key +
  `Object.is`/shallow-equal item → entry kept with no re-work (zero
  cost per stable item); same key + different item → in-place remount.
  Applies to the stable keyed-diff, next-2 non-live and `liveList`
  (skips the `itemSig` write on equal).
- **O(1) owner cleanup** — an owner's children form an intrusive
  linked list (`childrenHead`/`nextOwned`/`prevOwned`/`childCount`):
  disposing a binding is O(1) instead of `indexOf`+`splice` O(n) —
  clearing N rows is no longer quadratic.
- **`moveBefore` with feature-detect** — reorders preserve node state
  (iframe/focus/animations) on Chrome 133+/Firefox 144+; identical
  `insertBefore` fallback elsewhere.
- **Marker-free single-root keyed entries** — a single-node row uses
  the node itself as `start`/`end` (−2 text nodes per row).

### Fixed

- **Pre-commit `onMount` in wrappers** — transition, error-boundary,
  portal and router called `onMount` synchronously while the subtree
  was still in a detached fragment. It is now deferred until the real
  commit.
- **Idempotent `unmount()`** — `mount()` and `Template.mount()` no
  longer fire `onUnmount`/cleanup twice on a double unmount.
- **Hydrate `warn-remount` skipped the lifecycle** — post-mismatch
  remount used raw `render()._render()` (no `onInit`/`onMount`/
  `onUnmount`). It now mounts through the full `_mountComponent`.
- **Error boundary discards orphan hooks** — if content throws during
  mount, its deferred `onMount` hooks are discarded in an isolated
  sub-queue instead of leaking to the parent.
- **Pathological `Range.deleteContents`** — keyed-list reconcile and
  the compiled direct-repeat used `Range` for bulk deletions;
  happy-dom/jsdom run it ~37,000× slower than a sibling walk. Replaced
  by an O(n) sibling walk in stable, `next/` and `next-2/` (neutral in
  browsers; same pattern as Solid). `compiled-list-remove` went from
  7.4 s to 0.03 ms in the benchmark.
- **`__elurCompose`/`__elurAttr` unwrap signals** — a signal in a
  composed attribute produced `[object Object]` on client and SSR.

### Changed

- **Matrix G** — new parameterized `matrix-g.test.ts` suite (2
  component types × ~15 contexts × lifecycle invariants) running under
  all 3 engine lines (stable, `next`, `next-2`).

## v3.6.2

### Fixed

- **`Link` active style normalization** — `router.ts` compared
  `router.current.value === to` using the raw `to` prop, which may be
  relative (e.g. `"about"`). Since `current.value` is always a normalized
  absolute path (e.g. `"/about"`), active styling never applied for relative
  links. The comparison now uses the normalized `appPath`.
- **`passive` event modifier disables delegation** — `bindings.ts` excluded
  `capture` and `once` from delegated events but not `passive`. A delegated
  `@scroll.passive` silently ignored the passive option. Delegation now
  falls back to direct `addEventListener` when `passive` is present, so the
  option is honored.
- **Store guards transform `$reset` target** — `store.ts` invoked guards
  during `$reset` with `(current, current)` and ignored the return value.
  `$reset` now passes `(baseline, current)` and applies the guard's
  transformed result, consistent with `$patch`.
- **SSR `RenderChunk` error type emitted** — `server/index.ts` declared
  `"error"` as a possible `RenderChunk` type but `streamChunks` threw
  without emitting it. The error chunk is now yielded before re-throwing,
  making the type contract accurate.

### Changed

- **E2E tests updated** — fixtures and specs rewritten to use full
  attribute interpolation (`class=${`btn ${"x"}`}`) instead of partial
  interpolation (`class="btn ${"x"}"`), which moved to the Vite plugin in
  v3.4.0. The core no longer throws on partial interpolation at template
  creation time; `errors.spec.ts` now documents this behavior. All 50 E2E
  tests pass.

## v3.6.1

### Added

- **`./plugins` subpath export** — the store plugins (`persistPlugin`,
  `loggerPlugin`, `guardPlugin`, `bridgePlugin`) are now importable as a
  tree-shakeable subpath: `import { persistPlugin } from "@elurjs/core/plugins"`.
  The plugins remain available from the root entry
  (`@elurjs/core`) unchanged. The build artifact was already generated by
  `vite.lib.config.ts`; this release only exposes it in `package.json` `exports`
  and `typesVersions` so consumers can import it.

## v3.6.0

### Added

- **Multi-subscriber debug hooks** — new `_addSignalDebugHooks()` (signals)
  and `_addComponentDebugHooks()` (lifecycle) register a debug hook subscriber
  without replacing existing ones and return an unsubscribe function. The
  existing `_setSignalDebugHooks()` / `_setComponentDebugHooks()` keep their
  replace semantics. This lets multiple devtools-style consumers (the in-page
  overlay, the `@elurjs/devtools-backend` browser-extension backend, tests)
  coexist. Zero cost when no subscribers are registered: the reactive setter
  keeps reading a single `signalDebugHooks` object; a dispatcher is only
  installed when more than one subscriber exists.
- **Component debug hooks now live in the shared global reactivity state**
  (`Symbol.for("@elurjs/core/reactivity-state")`) instead of module-local
  state, so they keep working when the package is duplicated in a bundle.

## v3.5.1

### Changed

- **Internal symbols namespaced under `@elurjs/core/*`** — the global
  `Symbol.for(...)` keys were renamed from `elur/*` to `@elurjs/core/*` to
  match the published package name and avoid collisions with other `elur*`
  packages:
  - `elur/reactivity-state` → `@elurjs/core/reactivity-state`
  - `elur/template-descriptor` → `@elurjs/core/template-descriptor`
  - `elur/render-protocol` → `@elurjs/core/render-protocol`
  Consumers that import the exported constants (`ELUR_TEMPLATE_DESCRIPTOR`,
  `ELUR_RENDER_PROTOCOL`) are unaffected; only code that references the raw
  `Symbol.for("...")` string (e.g. `@elurjs/kit`'s `ssr-flag.ts`) needs to
  use the new key.

## v3.5.0

### Added

- **Compiler runtime facade exports** — internal APIs are now exported with
  underscore-prefixed names so the build-time compiler
  (`@deijose/nix-js-compiler`) and Vite plugin (`@deijose/vite-plugin-nix-js`)
  can generate direct DOM manipulation code without duplicating runtime logic:
  - `_activateBindingsWithNodes` — activates bindings using pre-resolved nodes,
    skipping the TreeWalker phase (used by compiled factories).
  - `_activateNodeBinding` — activates a single node binding directly.
  - `_ensureDelegatedEvent` — registers a global delegated event listener.
  - `_setDelegatedEvent` — sets a delegated event handler on an element.
  - `_activateDelegatedEvent` — alias of `activateDelegatedEvent` for the plugin.
  - `_queueDOMWrite` — queues a DOM write for batched flushing.
  - `_createKeyedMount` — creates a keyed list mount point.
  - `_reconcileKeyedList` — reconciles a keyed list with new items.
  - `_getKeyedSequence` — alias of `getSequence` for the plugin.
  - `_captureContextSnapshot`, `_withContextSnapshot` — capture and restore
    the context stack for compiled component rendering.
  - `KEntry` type now exported from `@deijose/nix-js/template`.
  - `NIX_TEMPLATE_DESCRIPTOR`, `NIX_RENDER_PROTOCOL` already exported.

### Changed

- `activateBindings` now delegates to `_activateBindingsWithNodes` after the
  TreeWalker phase, reducing code duplication.
- `activateDelegatedEvent` refactored to use `_ensureDelegatedEvent` and
  `_setDelegatedEvent` internally.

### Compatibility

- No breaking changes for existing applications.
- These exports are internal (`_`-prefixed) and intended for the compiler
  and plugin only. They may change between minor versions.

## v3.4.0

### Changed

- **Partial attribute interpolation moved to the Vite plugin** — the
  compile-time lexer (`attribute-interpolation.ts`) has been moved from the
  core runtime to `@deijose/vite-plugin-nix-js`. The core `html()` function
  no longer normalizes partial attribute interpolations (`class="btn ${size}"`).
  Use the Vite plugin for partial interpolation support.
  - `attribute-interpolation.ts` removed from the core.
  - `templateFeatures.partialAttributeInterpolation` is now `false`.
  - `analyzeTemplate`, `buildCanonicalValues`, `CompositeAttributePlan`,
    `TemplateNormalizationPlan`, and `ValuePlan` are no longer exported from
    `@deijose/nix-js/template`.
  - Templates with only full bindings (`class=${value}`) are unaffected.
  - Without the plugin, partial interpolations produce corrupt markup —
    this is documented, not a regression. The recommended setup is to always
    use `@deijose/vite-plugin-nix-js`.
  - Bundle size reduced by ~2 KB (the lexer is no longer shipped in the
    runtime).

### Migration

- Install `@deijose/vite-plugin-nix-js` >= 1.1.0 and add it to your Vite config.
- If using `@deijose/nix-js-kit`, the kit's legacy interpolation transform
  remains as a fallback when the Vite plugin is not installed.
- If using Nix.js directly via importmap (no bundler), only full bindings
  are supported. Use `class=${"btn " + size}` instead of `class="btn ${size}"`.

## v3.3.0

### Added

- **Partial attribute interpolation** — static text and interpolations can
  now be mixed inside the same attribute value:
  `html`<div class="btn btn-${() => size.value}">…</div>``. The runtime
  normalizes every partial into a single canonical binding (one `effect`,
  one DOM write per flush) before the existing template pipeline runs, so
  mount, SSR, streaming and hydration all share one code path.
  - Static segments are composed once at template creation; reactive
    segments become a single composed getter.
  - `null`/`undefined`/`false` in partials follow JS interpolation
    semantics (`"null"`, `"undefined"`, `"false"`); full bindings keep
    their existing attribute-removal semantics.
  - URL attributes are sanitized as a composed unit — dangerous schemes
    split across segments are still blocked.
  - Partial interpolation on `@event`, `ref`/`show`/`hide` and HTML boolean
    attributes throws a descriptive error with the suggested form.
  - `templateFeatures.partialAttributeInterpolation` is exposed so tooling
    can detect support without parsing version strings.
  - Templates without partials keep byte-identical behavior (fast path
    returns the original strings/values references).
- **Browser E2E suite** (`npm run test:e2e`) — a Playwright suite over the
  real DOM (Chromium/Firefox/WebKit) covering static partials, reactivity
  (single-write invariants under `batch` and same-tick updates), URL
  sanitization, SVG/custom elements, SSR without markers, SSR with hydration
  markers, streaming chunks, keyed `repeat()` and error diagnostics.

### Fixed

- **Static keyed lists on mount** — `html`<ul>${repeat(...)}</ul>`` (a
  `repeat()` value passed directly, without a getter) previously rendered
  `[object Object]` on client mount; the SSR and hydration paths handled it,
  but the mount path fell through to `String(value)`. It now mounts through
  the same keyed reconciliation used by the reactive path and cleans up on
  unmount. Found by the new browser E2E suite.

## v3.2.0

### Fixed

- **Event delegation in hydration** (Fix #3) — the hydrator now uses
  `activateDelegatedEvent` for delegable events (`click`, `input`,
  `change`, etc. without `capture`/`once` modifiers), matching the
  mount-time behavior. Previously, hydration always used `addEventListener`
  directly, creating an inconsistency where delegated events in SSR-hydrated
  pages didn't use the global `document`-level delegation. If the element is
  not connected to `document`, the hydrator falls back to `addEventListener`
  so events still work in disconnected containers (e.g. tests).
- **`structuredClone` escape hatch in stores** (Fix #5) — `createStore`
  now accepts a `serialize` option. When provided, it replaces
  `structuredClone` for the store baseline (used by `$reset`). This allows
  non-serializable state (Map, Set, class instances, functions) in stores
  without throwing.

### Changed

- **`preserveModuleCopies` plugin** — now checks for `sourceMappingURL`
  before copying `.map` files. Rollup doesn't emit source maps for pure
  re-export entries (like `nix-js.js` and `template.js`), so the plugin
  no longer tries to copy non-existent `.map` files. If a file references
  a `.map` but it's missing, the build fails loudly instead of silently
  skipping.

### Documented

- **Effect re-entrancy guard** (Fix #4) — the `MAX_EFFECT_DEPTH = 100`
  guard is now documented with avoidance patterns: use `computed()` for
  derived state, `watch()` for side effects, `batch()` to group writes,
  and never write to a signal you read in the same effect. See
  `reactivity.ts` and §8.3.1 of the architecture doc.

### Not implemented (documented as roadmap)

- **TreeWalker runtime cost** (Fix #1) — the `TreeWalker` runs once per
  template (cached in `WeakMap`), not per item. In lists of 1000+ items,
  `repeat()` clones the already-parsed fragment. An optional Vite plugin
  to pre-process `html\`\`` at build time is on the roadmap but not
  implemented — the ROI is low given the existing caching.
- **Partial attribute interpolation** (Fix #2) — `class="btn ${active}"`
  still requires `class=${() => \`btn ${active}\`}`. The fix requires
  changes to `detectContext`/`buildHTML` to preserve static prefixes.
  On the roadmap.

## v3.0.3

### Fixed

- **`raw` export on the main entry** — `@deijose/nix-js` (root import) now
  re-exports `raw` (trusted raw HTML) and the `DomProtocolContext` /
  `HydrationProtocolContext` types. v3.0.2 exposed them only through
  `@deijose/nix-js/template`; the root entry omitted them.

## v3.0.2

### Added — keyed hydration, streaming chunks and render protocols

- **Keyed hydration for `repeat()`** — SSR now emits per-item key markers
  (`nix-ki`/`nix-ke`) inside hydratable roots; the hydrator reconstructs the
  key → DOM range map, adopts existing nodes without recreating them, reorders
  with the same LIS algorithm used by the DOM renderer, and detects duplicate
  or non-serializable keys with diagnostics (instead of silent `String(key)`
  collisions). Empty/add/remove/reorder and identity-preservation are covered
  by 10 new tests (`src/__tests__/hydrate-keyed.test.ts`).
- **Array range delimiters** — SSR emits `nix-ai`/`nix-aiend` boundaries around
  each array item so hydration can slice each item into its own range. This
  fixes a real bug where repeated marker indices across items of a reactive
  array (e.g. `list.value.map(x => html\`...\`)`) collided during hydration,
  causing wrong content/event association in the browser.
- **Interaction before hydration** — when hydrating `value`/`checked`/`selected`
  property bindings, if the DOM holds a value the user wrote before the binding
  activated (e.g. inside a lazy `visible`-directive island), the DOM value is
  kept and propagated to reactive model sources via a microtask event.
- **`renderToChunks()`** — `@deijose/nix-js/server` now streams incremental
  `RenderChunk`s (markup/boundary-start/boundary-end/error/done); `renderToString`
  is now a wrapper over the same chunk renderer, guaranteeing parity.
- **`createServerRenderScope()`** — public render scope with isolated
  provide/inject context, `render`, `renderToChunks` and `abort()`.
- **`RenderErrorInfo` / `onServerRender`** — `onError` now receives structured
  `RenderErrorInfo`; `NixComponent` gained a server-only `onServerRender()`
  lifecycle hook.
- **Render protocols `mountDom`/`hydrateDom`** — `NixRenderProtocol` is now a
  full protocol (`renderServer`, `mountDom`, `hydrateDom`); the DOM renderer
  and hydrator invoke them for custom values.
- **`raw()`** — explicit trusted raw HTML helper (server/mount/hydrate),
  the only path for unescaped markup (never inferred from plain strings).

### Changed

- **Minification** — library build now uses `minify: "oxc"` (Vite 8/Rolldown
  native) instead of disabling minification as a workaround. The esbuild
  name-collision bug from v3.0.1 is not reproduced by Oxc; the minified
  artifact (ESM + CJS) is validated by `npm run test:artifact`.

### Test

- New `renderToChunks`/scope/protocol tests, SSR/hydration matrix (forms,
  mismatch, abort, cleanup, nested providers), reactive-array and
  hydrate-array regression tests. Full suite now at 628 tests (was 595).

## v3.0.1

### Fixed — SSR rendering and hydration correctness

- **Array of templates in SSR** — `renderValue` correctly handled arrays of `NixTemplate` objects, but esbuild's minifier with shared chunks collided the import binding name (`NIX_RENDER_PROTOCOL` renamed to `e`) with the `.map()` callback parameter (also renamed to `e`), causing `r.map(e => f(e, n))` to call the Symbol instead of the callback. This produced `[object Object],[object Object]` for any array of templates rendered server-side (e.g. `data.posts.map(postCard)`). Fixed by disabling minification in the library build (`minify: false` in `vite.lib.config.ts`) — library code should not be minified; that is the consumer bundler's job.
- **Array of templates in hydration** — `hydrateNodeValue` and `mountNodeValue` in `src/nix/hydrate/index.ts` did not handle `Array.isArray(value)`, so reactive bindings returning arrays of templates (e.g. `filtered.value.map(post => html\`...\`)`) fell through to `document.createTextNode(String(array))` producing `[object Object],[object Object]` in the browser. Both functions now iterate arrays and hydrate/mount each item individually.
- **Log prefix** — all `[Nix]` prefixes in errors and warnings changed to `[nix-js]` for consistency with the package name. Affected: `hydrate`, `reactivity`, `store`, `component`, `server`, `context`, `template/html`, `template/bindings`, `template/sanitize`, `template/node-binding`, `template/error-boundary`, `router`.

## v3.0.0

### Added — SSR and hydration subpaths (nix-js-core-ssr-hydration-design)

- **`@deijose/nix-js/server`** — new subpath with a DOM-free server renderer (`renderToString`) that produces HTML from Nix.js templates without requiring any browser environment or DOM simulation. The server renderer works directly on the template descriptor (strings, values, bindings) and serializes to HTML.
- **`@deijose/nix-js/hydrate`** — new subpath with a real hydration API that activates event bindings, signals, and effects on existing SSR DOM nodes instead of replacing them. Preserves DOM identity, focus, input state, and scroll position. Includes mismatch detection and fallback remount when the SSR markup doesn't match the client template.
- **Package exports** — `./server` and `./hydrate` added to `package.json` exports map with `types`, `import`, and `require` conditions. The main bundle does not include server/hydrate code unless explicitly imported.

### Changed

- **Node engine** — `>=20.19.0` (was `>=18`). Aligns with Vite 7/8 requirements and the Kit v2 peer dependency.
- **Peer dependency for Kit** — `@deijose/nix-js-kit` now requires `@deijose/nix-js: ^3.0.0`.

## v2.6.0

- **feat(form): programmatic value manipulation** — `nixField`, `nixFieldArray`, and `createForm` now expose methods for setting and resetting values without user interaction:
  - `nixField.setValue(value, opts?)` with `shouldDirty`, `shouldTouch`, and `shouldValidate` options.
  - `nixFieldArray.setValues(items)` replaces the entire list; `nixFieldArray.patchValues(items)` updates existing items and appends extras while preserving untouched state; `nixFieldArray.reset(items?)` optionally accepts a new baseline.
  - `createForm.setValue(path, value, opts?)` sets a single top-level or nested dot-path field.
  - `createForm.setValues(values, opts?)` sets multiple fields at once with `keepDirty`, `keepTouched`, and `keepErrors` options.
  - `createForm.reset(newValues?)` resets all fields and, when called with an argument, updates the baseline so subsequent resets return to it.
- **feat(form): `DeepPartial<T>` exported** — the recursive partial type used by `setValues` is now exported from `@deijose/nix-js` and `@deijose/nix-js/form` for reuse in user code.
- **docs:** updated README forms section to use current `nixField` / `nixFieldArray` names and documented the new programmatic value APIs.
- **test:** added 39 new tests covering `setValue`, `setValues`, `patchValues`, and overloaded `reset` for fields, arrays, and forms. Form test suite now at 139 tests; full suite at 583 tests.

## v2.5.4

- **chore(build): removed unused `src/nix/template_old.ts`** — deleted 62 KB of dead code that was not referenced by any import or build entry. No runtime impact.

## v2.5.3

- **fix(template): error boundary fallback rendering is now protected** — if the fallback UI itself throws during render or during a reactive update, the boundary renders a minimal placeholder instead of letting the error propagate and crash the application.
- **fix(devtools): injected routers are now visible in devtools** — routers passed via `mount(component, host, { router })` are registered and inspected; devtools prefer the most recently mounted injected router over the global singleton.
- **fix(template): concurrent transitions no longer overlap** — rapid content swaps in `transition()` keep only the current content in the DOM; overlapping leave/enter animations are cancelled cleanly via `leaveGen` so stale after-leave callbacks never fire on replaced content.
- **fix(devtools): signal history growth is now bounded** — added a configurable `historyLimit` option (default `50`) to `enableDevTools()`. Histories are trimmed on every signal write and when devtools are enabled, preventing unbounded memory growth.
- **test:** added regression coverage for all four fixes above.

## v2.5.2

- **fix(store): `guardPlugin` no longer mutates `$patch`/`$reset`** — guards are now registered in an internal store registry, so multiple `guardPlugin` instances compose safely and each cleanup removes only its own guards instead of restoring stale originals.
- **feat(reactivity): `computed()` accepts a custom equality comparator** — `computed(fn, equals)` lets you avoid unnecessary updates when derived values produce new objects/arrays with structurally equal content. Defaults to `Object.is` (previous behavior).
- **feat(async): `lazy()` supports named exports** — `lazy(importFn, { selector: (mod) => mod.MyComponent })` allows dynamic loading of modules that export components by name, while the existing `lazy(importFn, fallback)` API remains unchanged.
- **test:** added regression coverage for the three changes above.

## v2.5.1

- **fix(component): `mount()` now catches errors thrown from `render()`** — previously `onError` only caught exceptions from `onInit()` and `onMount()`. Now `render()` failures are also routed through `onError` when present; if no handler exists, the error still propagates. This makes class components recoverable during the render phase and improves testability.
- **fix(forms): more robust `coerce()` for booleans and numbers** — numeric fields now return `NaN` for an empty input instead of `0`, preventing silent data corruption. Boolean fields now support checkbox/radio via `checked`, plus `<select>` and text inputs with `"true"`/`"false"`/`"1"`/`"0"` values. Unknown values fall back to the initial value instead of blindly casting `checked`.
- **feat(router): explicit router support for `RouterView` and `Link`** — both components now accept an optional `router` as the last constructor argument: `new RouterView(0, router)` and `new Link("/about", "About", router)`. When provided, the explicit router is used instead of the global/injected singleton. This enables isolated tests and multi-router applications.
- **test:** added regression coverage for the three fixes above.

## v2.5.0

- **feat(template): XSS hardening for URL attribute bindings** — dynamic bindings on URL-bearing attributes (`href`, `src`, `action`, `formaction`, `xlink:href`, `poster`, `background`, `cite`, `ping`, `data`) are now sanitized through `sanitizeUrl`. Values whose scheme resolves to `javascript:`, `vbscript:`, `livescript:`, `mocha:`, or a non-image `data:` URI are blocked (the attribute is set to an empty string and a warning is logged). Obfuscation via leading/embedded control characters, whitespace, BOM, or line separators is neutralized by normalizing the value before the scheme check. Safe raster `data:image/*` URIs (png, jpeg, gif, webp, avif, bmp, ico) are allowed; `data:image/svg+xml` is intentionally rejected because SVG can carry inline script. Sanitization runs on both the initial mount and every reactive update.
- **perf: zero-cost classification** — whether an attribute is URL-bearing or executable is computed once per template at compile time (cached on the `BindingContext`) and read as a cheap boolean in the render/update hot path. Non-URL attributes (`class`, `style`, `aria-*`, `data-*`, custom attributes) keep their exact previous code path and pay no sanitization cost. Only URL attributes run the scheme check, and only when their value changes.
- **feat(template): executable-attribute warning** — binding a dynamic value to an `on*` event handler attribute or `srcdoc` now logs a warning (events should use the `@event` syntax). The binding is not blocked, since the attribute name is always developer-authored.
- **feat(template): duplicate-key detection in `repeat()`** — `repeat()` now warns when `keyFn` produces a duplicate key, which previously caused silently orphaned DOM nodes and leaked reactive effects.
- **api(template): exports** — `sanitizeUrl`, `isUrlAttrName`, and `isExecutableAttrName` are now exported from `@deijose/nix-js/template`.
- **no breaking changes for legitimate usage** — only attribute values with dangerous URL schemes change behavior (they are now blocked instead of executed).

## v2.4.2

- **feat(router): new `intent` signal for animated transitions** — added a reactive `intent` signal that tracks the navigation `action` (`push`, `replace`, `pop`, `initial`), logical `direction` (`forward`, `back`, `root`, `none`), and an optional `animation` payload. This enables animated outlets (like `IonRouterOutlet`) to synchronize transitions with the router state without managing their own history machinery.
- **feat(router): automatic direction inference** — implemented a position counter in `history.state` that allows the router to automatically infer if a `popstate` event (browser back/forward) is a "back" or "forward" navigation.
- **feat(router): reactive `canGoBack` signal** — added a `canGoBack` signal that tracks if there is at least one previous entry in the current router's logical stack, simplifying the implementation of UI back buttons.
- **feat(router): programmatic animation support** — `navigate`, `replace`, `back`, and `forward` now accept custom animation builders or metadata in their options/arguments, which are passed through to the `intent` signal for consumption by animated outlets.
- **refactor(router): enhanced `NavigateOptions` API** — unified programmatic navigation options to include `query`, explicit `direction` overrides, and `animation` payloads.

## v2.3.0

- **fix(store): type inference restored for `createStore` options-object** — the named `CreateStoreOptions<T, A, G>` interface introduced in v2.2.1 caused TypeScript's generic inference to collapse, leaking the input shape into IDE autocompletion (e.g. `store.options.actions.someAction`, `store.$state.initialState`) instead of resolving to `Store<T, A, G>`. The options type is now declared inline in the `createStore` signature and applies `NoInfer<T>` (TS 5.4+) to factory parameters, so `T` is inferred exclusively from `initialState` and `(s) => ({ ... })` factories receive correctly typed signals without manual annotations.
- **fix(store): compile-time enforcement of getter immutability** — `ReadonlySignal` already threw at runtime on `.value` assignment, but TypeScript allowed the assignment silently at the type level. `StoreGetters` now uses an `Omit + readonly value` intersection pattern so `store.myGetter.value = x` is rejected by the compiler before reaching runtime.
- **fix(store): interface-declared state and actions now accepted** — the `T` and `A` generic constraints were relaxed from `Record<string, unknown>` to `object`, allowing user-declared `interface MyState { ... }` to be passed directly without TypeScript rejecting it in strict mode for missing index signatures.
- **feat(store): `$snapshot()` for passive state reads** — added `store.$snapshot(): T` that returns the current state values without creating a reactive subscription. Complements `$state` (reactive, creates subscription when read inside `effect`/`computed`). Plugins, loggers, and persistence layers can now choose between observing state changes (`$watch` / `$state`) and one-shot reads (`$snapshot()`), which uses `signal.peek()` internally to bypass dependency tracking entirely.
- **chore(types): TypeScript 5.4 minimum for `NoInfer`** — updated `peerDependencies` to `"typescript": ">=5.4.0"`.
- **runtime: no breaking changes** — code written against v2.2.1 / v2.2.2 runs identically. The only user-visible changes are correct IDE autocompletion, compiler errors on getter mutation, and the new `$snapshot()` method.

## v2.2.2

- **feat(store): native plugins exported as library entries** — `persistPlugin`, `loggerPlugin`, `guardPlugin`, and `bridgePlugin` are now exported from the main package and have their own entry points in `dist/lib/`. This enables better tree-shaking and allows importing them directly as `@deijose/nix-js/plugins`.
- **feat(store): asynchronous `persistPlugin` with custom storage adapters** — refactored the persistence plugin to support any `StorageAdapter` (compatible with `localStorage`, `sessionStorage`, `AsyncStorage`, etc.). The plugin now handles asynchronous storage operations and includes a `debounce` option to batch high-frequency writes.
- **core: optimized library build configuration** — updated Vite build to include `plugins.ts` as a library entry point and bumped the version across the ecosystem.

## v2.2.1
 
- **refactor(store)!: unified `createStore` options object API** — `actionsFactory` and `gettersFactory` positional arguments have been merged into `CreateStoreOptions` as `actions` and `getters` fields. The new signature is `createStore(initialState, options?)`, eliminating the need to pass `undefined` as a placeholder when only `plugins` or `name` are required.
- **feat(store): `ReadonlySignal` as a first-class class** — replaced the structural `type ReadonlySignal<T>` + `makeReadonly()` approach with a proper `ReadonlySignal<T> extends Signal<T>` class. This resolves TypeScript compatibility with `watch()` (which checks `instanceof Signal`) and removes the need for type casts in `bridgePlugin` and other plugin consumers.
- **fix(store): `bridgePlugin` type error resolved** — `watch(sourceStore.$stateSignal, ...)` no longer produces a type error because `ReadonlySignal<T>` now satisfies `Signal<T>` structurally and at runtime via class inheritance.

## v2.2.0

- **feat(store)!: reactive plugin system with lifecycle support** — added `NixPlugin` architecture enabling decoupled middleware like persistence, devtools, and sync. Plugins can return a cleanup function called on store disposal.
- **feat(store)!: new `$watch`, `$id`, and `$dispose` APIs** — replaced `$subscribe` with `$watch` (using core reactivity) and added store identification and resource cleanup mechanisms.
- **feat(store): atomic state updates via `batch()`** — `$reset` and `$patch` are now internally batched to prevent unnecessary reactive cycles and improve performance.
- **feat(store): raw state signal accessibility** — exposed `$stateSignal` (computed) so power users and plugins can derive custom reactive graphs from the store root.
- **fix(store): prototype pollution hardening** — hardened `assertKey` to explicitly block `__proto__`, `constructor`, and `prototype` keys.
- **fix(store): robust state serialization validation** — `initialState` is now verified with `structuredClone` (with descriptive error messages) to ensure state remains pure and serializable.
- **fix(store): read-only signal enforcement** — enhanced `makeReadonly` for getters and `$stateSignal` to provide descriptive errors on mutation or invalid disposal attempts.
- **fix(store): safe property reflection** — `$patch` now uses `Object.prototype.hasOwnProperty` for safer key detection, avoiding prototype chain leakage.
- **fix(store): strict getter type validation** — added `instanceof Signal` checks with `TypeError` reporting for getter factory outputs.

## v2.1.0

- **refactor(api)!: `use*` prefix renamed to `nix*` across the framework** — composables/hooks and related API names now use the `nix` prefix for consistency with package naming.
- **docs(api)!: updated examples and guides to the new `nix*` naming** — all public snippets were aligned to the breaking rename.
- **breaking**: projects using previous `use*` APIs must migrate imports and call sites to their `nix*` equivalents.

## v2.0.2

- **fix(devtools): components tab route-aware refresh** — components panel now invalidates/re-renders on route changes (`current` / `matched`) so navigation updates are reflected in real time even when page views are template-based.
- **ux(devtools): route context in components panel** — added visible `current` and `matched` route metadata to clarify page transitions when mounted class-component tree remains stable.
- **test(devtools): route-navigation regression** — added coverage to ensure components panel updates after `router.navigate()`.

## v2.0.1

- **fix(devtools): tab/content synchronization** — fixed stale panel rendering when switching tabs quickly; active tab button state and rendered panel content now stay in sync.
- **fix(devtools): component panel live refresh** — component rows now refresh using live instance references (debug name, slots, props), so component state changes are reflected without requiring remount.
- **fix(devtools): recursive unmount cleanup** — unmount now removes full tracked component subtrees to prevent stale entries in the component panel.
- **test(devtools): regression coverage for tab and component refresh behavior** — added tests for tab switching desync and component prop updates in the inspector.

## v2.0.0

- **feat(devtools): in-page overlay inspector** — added optional `@deijose/nix-js/devtools` entry with `enableDevTools()` / `disableDevTools()` and three panels (signals, component tree, router state).
- **feat(debug): component identity tracking hooks** — added internal component mount/unmount tracking with `_debugName` support for richer devtools trees.
- **feat(debug): signal metadata snapshots** — added internal signal registry snapshots with subscriber counts, last updated timestamp, and bounded history.
- **feat(debug): router snapshot API** — added internal router debug snapshots including current path, params/query, matched route chain, and active guards.
- **fix(reactivity): shared global runtime state across duplicated module instances** — moved reactive engine state to `globalThis` (`Symbol.for("@deijose/nix-js/reactivity-state")`) so effects/signals interoperate correctly even when dev bundlers prebundle/inject duplicate copies.

## v1.9.7

- **perf(reactivity): notify buffer shrink policy** — `_notifyBuf` now shrinks to 32 when capacity grows above 64 and subsequent top-level notify usage is under 16, preventing slow memory growth in long-running apps.
- **perf(reactivity): lazy computed initialization** — `computed()` now defers effect setup and first evaluation until `.value` is read for the first time, reducing unnecessary work for conditionally read derived signals.

## v1.9.5

- **feat(build): component and DI subpath parity** — added `@deijose/nix-js/component`, `@deijose/nix-js/context`, and `@deijose/nix-js/lifecycle` so `mount`, `NixComponent`, `provide`, `inject`, and `createInjectionKey` can be imported as dedicated tree-shakeable modules.

## v1.9.4

- **feat(build): subpath exports for modular imports** — added `@deijose/nix-js/signals`, `@deijose/nix-js/router`, `@deijose/nix-js/form`, `@deijose/nix-js/store`, `@deijose/nix-js/async`, and `@deijose/nix-js/template` export paths.
- **build(lib): multi-entry output for targeted consumption** — library build now emits dedicated entry files (`signals`, `router`, `form`, `store`, `async`, `template`) in both ESM and CJS formats.
- **build(lib): deterministic shared chunk filenames** — removed hashed chunk filenames from library output so shared modules now emit stable names across builds.

## v1.9.3

- **feat(router): named routes navigation** — `RouteRecord` now supports `name`, and router navigation accepts named locations (`navigate({ name, params?, query? })` / `replace({ name, params?, query? })`) with path-string compatibility preserved.

## v1.9.2

- **feat(router): DI-first router resolution with legacy fallback** — `nixRouter()` now resolves an injected router from context first (via `RouterKey`) and falls back to the singleton created by `createRouter()` when no DI router is available.
- **feat(component): router injection at mount root** — `mount(component, container, { router })` now provides the router instance to the mounted tree, including `NixComponent` and `NixTemplate` roots.
- **refactor(router): RouterView and Link consume `nixRouter()`** — internal router consumers now respect DI-scoped router instances, enabling isolated parallel app trees (tests/micro-frontends).
- **docs: README and npm README router DI guidance** — quick-start and API summary now include `mount(..., { router })` and `RouterKey`, with explicit backward-compatibility notes.

## v1.9.1

- **feat(async): extracted query APIs to `@deijose/nix-query`** — `createQuery`, `invalidateQueries`, `clearQueryCache`, and `setQueryCacheTime` were removed from `@deijose/nix-js` and moved to the dedicated query package.
- **refactor(async): core now keeps `suspend` and `lazy` only** — async rendering/lazy-loading remain in `@deijose/nix-js` with independent suspense cache internals.
- **docs: updated README and npm README** — async API tables now reflect the split and include installation guidance for `@deijose/nix-query`.

## v1.9.0

- **feat(router): route metadata (`meta`) in resolve/guards** — `RouteRecord` now supports optional `meta`, and `router.resolve(path)` returns the original matched route record so guards and layout logic can read `route.meta` directly.
- **feat(router): scroll restoration + custom `scrollBehavior`** — router now persists scroll position per history entry and restores it on back/forward. Added optional `scrollBehavior(to, from, savedPosition)` callback for custom scroll control.
- **feat(router): hash mode routing strategy** — added `mode: "hash"` in `createRouter` options, including hash-based path/query parsing, `hashchange` synchronization, and hash-aware `Link` href generation.
- **feat(store): computed getters factory** — `createStore(initialState, actionsFactory?, gettersFactory?)` now supports a third argument for computed getter signals.
- **feat(store): global subscriptions with `$subscribe`** — added `store.$subscribe((key, newValue, oldValue) => ...)` with unsubscribe support for middleware-like use cases (persist, devtools, telemetry).
- **feat(form): nested field paths (dot-path)** — `createForm` now supports nested structures through flattened field paths (e.g. `address.city`) across `fields`, `validators`, and `setErrors`, while preserving nested `values` output shape.
- **feat(form): cross-field validators** — validators now support full-form context with signature `(value, allValues?)`, enabling password confirmation, date-range checks, and conditional required rules.
- **feat(context): `inject` default fallback** — `inject(key, defaultValue?)` now returns the provided default when the key is not found.
- **test: suite expansion and validation coverage** — expanded test coverage for router, store, and form changes. Current CI run: **484 tests passing**.
- **test: coverage (v8)** — latest coverage report: **95.86% statements**, **87.42% branches**, **95.84% functions**, **97.69% lines**.

## v1.8.1

- **fix(template): DOM write microtask safety** — added a `try/catch` wrapper inside the `queueDOMWrite` microtask loop. Prevents unhandled render errors from terminating the entire UI rendering queue.
- **fix(template): boundary marker unmounts** — introduced an explicit `endMarker` text node during HTML component mounting. Component teardown now safely halts at its own boundary rather than traversing up to unrelated DOM anchor siblings.
- **fix(async): global query cache stability** — hardened `createQuery` internal cache logic. Memory cleanup (`clearQueryCache`) now aggressively terminates the global Garbage Collector timer, and subscriber reference counting remains accurate even when subscriptions start during inflight requests.
- **test: coverage reporting** — introduced `@vitest/coverage-v8` and extensive boundary testing across routing (`RouterView`, `Link`, popstate logic) and components (`mount()` edge cases). 

## v1.8.0

- **refactor(template): modularized template runtime internals** — replaced the monolithic `src/nix/template.ts` implementation with a split module layout under `src/nix/template/` (`bindings`, `html`, `portal`, `transitions`, and supporting utilities/types) to improve maintainability and internal separation of concerns while preserving the public API.
- **test: expanded test suite** — significantly increased automated testing coverage across the framework to effectively double the number of tests (now 462 tests passing, reaching 97% code coverage), ensuring a high level of confidence for future changes.
- **chore(release): version bump to 1.8.0** — updated package version metadata for the new npm release.
- **docs(npm): bundle badge refresh** — adjusted npm-facing README badge from `~8 KB` to `~10 KB` min+gzip to match the current published artifact.

## v1.7.9

- **perf(reactivity): double-buffered notification queue** — implemented a double-buffering scheme for the notification system, reducing array allocations and overhead during complex dependency cycles.
- **fix(test): async verification stability** — improved unit test reliability by ensuring proper microtask synchronization (`nextTick`) and DOM isolation in reactive tests.
- **chore: ecosystem-wide version bump** — synchronized all packages, templates, and benchmark apps to v1.7.9.

## v1.7.6

- **perf(template): heuristic reconciliation with LIS** — implemented the Longest Increasing Subsequence (LIS) algorithm for keyed list diffing (`repeat`), minimizing DOM moves during complex list reordering.
- **perf(template): regex-free parsing** — refactored `detectContext` to use manual string scanning instead of Regular Expressions, achieving maximum parsing speed during template initialization.
- **perf(template): single-pass flat marker resolution** — refactored marker resolution to use a single-pass `TreeWalker` that builds a flat index map, replacing recursive path-based resolution for even faster component cloning.
- **perf(reactivity): high-performance dependency tracking** — implemented double-buffering for effect dependencies to avoid `new Set()` allocations per execution, and replaced expensive array spreads with optimized loops.
- **perf(template): batched DOM updates** — implemented microtask-based DOM write batching for text nodes and attributes, grouping multiple reactive updates into a single frame to prevent Layout Thrashing.
- **perf(template): table-friendly TextNode markers** — replaced expensive Comment markers with lightweight empty TextNodes in critical areas (like keyed lists and scopes), significantly improving browser layout speed and compatibility inside `<table>` elements.
- **feat(template): enhanced global event delegation** — refined the global event manager to handle complex modifiers (`.stop`, `.prevent`, `.self`, keys) at the delegation level, reducing memory usage from individual listeners.
- **perf(reactivity): V8-friendly computed signals** — optimized `computed` signals by avoiding `.bind()` and using direct `.call()` for faster execution in modern engines.

## v1.7.3

Benchmark results (1,000 rows, compared against v1.3.0 stable baseline):

| Operation | v1.3.0 JS Only | v1.7.3 JS Only | Δ JS | v1.3.0 Full Render | v1.7.3 Full Render | Δ Full |
|---|---|---|---|---|---|---|
| Create 1,000 | 220.2 ms | 20.3 ms | **–90%** | 603.9 ms | 100.6 ms | **–83%** |
| Replace 1,000 | 286.5 ms | 26.2 ms | **–90%** | 567.5 ms | 110.8 ms | **–80%** |
| Update 1/10 | 0.8 ms | 0.4 ms | **–50%** | 40.1 ms | 31.3 ms | **–22%** |
| Select | 0.3 ms | 0.1 ms | **–66%** | 21.6 ms | 23.2 ms | +7% |
| Swap (2↔998) | 53.3 ms | 15.6 ms | **–70%** | 380.5 ms | 93.0 ms | **–75%** |
| Clear 1,000 | 43.2 ms | 17.2 ms | **–60%** | 307.5 ms | 33.1 ms | **–89%** |
| Delete (1 row) | 1.9 ms | 0.9 ms | **–52%** | 44.8 ms | 27.7 ms | **–38%** |

- **perf(template): optimized marker resolution** — refactored DOM marker location to use pre-calculated paths and sibling-walk traversal, eliminating expensive `TreeWalker` or `querySelectorAll` calls during component cloning.
- **perf(template): bulk keyed insertion** — implemented `DocumentFragment` grouping for contiguous new items in keyed lists, significantly improving performance for "Create" and "Append" operations in benchmarks.
- **perf(template): cleaner clones** — source templates are now cleaned of `data-nix-*` marker attributes after paths are recorded, resulting in faster `cloneNode` operations and lighter DOM.
- **fix(template): repeat individual item removal** — fixed a bug in the keyed list (`repeat`) implementation where removing a single item from a collection failed to remove its corresponding DOM nodes.
- **docs: README simplification** — streamlined `README.md` for better readability.
- **chore: version bump to 1.7.3** — updated library and benchmark dependencies.

## v1.7.1

- **fix(exports): missing nixFieldArray** — added `nixFieldArray` and its related types to the public library entry points.
- **feat(store): added $patch and $state** — included `$patch` and `$state` in the store implementation and documentation.

## v1.7.0

- **feat(form): dynamic field arrays** — added `nixFieldArray` hook for managing lists of fields with `append`, `remove`, `move`, and `replace` operations.
- **feat(form): validation modes** — added `validateOn` option (`blur`, `input`, `submit`) to `nixField` and `createForm` for fine-grained control over when errors appear.
- **feat(form): enhanced state tracking** — added `isSubmitting`, `submitCount`, and a global `touched` signal to `createForm`.
- **feat(form): memory management** — added `dispose()` methods to `createForm` and `nixFieldArray` to explicitly clean up internal computed signals.
- **feat(form): validation coercion safety** — improved `onInput` event handling to gracefully handle non-input event targets.

## v1.6.1

- **fix(template): orphaned markers cleanup** — improved error handling during component mounting to ensure internal markers (`<!--nix-ks-->`/`<!--nix-ke-->`) and their content are properly removed from the DOM if an error occurs.
- **docs: fix documentation URL** — corrected the live demo link in `README.md`.

## v1.6.0

- **feat(store): state snapshot** — added `$state` property to stores to provide a read-only snapshot of the current state.
- **feat(store): batch updates** — added `$patch` method to perform multiple state changes atomically.
- **feat(store): reserved keys protection** — prevented using reserved names (like `$patch`, `$state`, `$reset`) as state keys or action names.

## v1.5.9

- **fix(reactivity): safe effect disposal** — added internal `disposed` flag to `effect` to prevent execution after the disposal function has been called.
- **feat(reactivity): explicit computed disposal** — `computed` signals now expose a `.dispose()` method that explicitly cleans up the underlying effect.
- **fix(template): keyed list error resilience** — keyed markers (`<!--nix-ks-->`/`<!--nix-ke-->`) are now automatically removed from the DOM if the user's `renderFn` throws during initial insertion, preventing orphaned markers and memory leaks.
- **docs: README overhaul** — complete rewrite of the `README.md` with detailed architecture diagrams, comprehensive API reference for all modules, and developer guides.
- **docs: CHANGELOG cleanup** — corrected v1.5.8 benchmark metrics and clarified optimization summaries.

## v1.5.8

Benchmark results (1,000 rows, compared against v1.3.0 stable baseline):

| Operation | v1.3.0 JS Only | v1.5.8 JS Only | Δ JS | v1.3.0 Full Render | v1.5.8 Full Render | Δ Full |
|---|---|---|---|---|---|---|
| Create 1,000 | 220.20 ms | 66.77 ms | **–70%** | 603.90 ms | 154.87 ms | **–74%** |
| Replace 1,000 | 286.50 ms | 89.87 ms | **–69%** | 567.50 ms | 201.78 ms | **–64%** |
| Update 1/10 | 0.80 ms | 1.40 ms | +75%* | 40.10 ms | 28.33 ms | **–29%** |
| Select | 0.30 ms | 0.02 ms | **–93%** | 21.60 ms | 27.87 ms | +29%* |
| Swap (2↔998) | 53.30 ms | 25.47 ms | **–52%** | 380.50 ms | 121.03 ms | **–68%** |
| Clear 1,000 | 43.20 ms | 28.18 ms | **–35%** | 307.50 ms | 57.83 ms | **–81%** |
| Delete (1 row) | 1.90 ms | 1.50 ms | **–26%** | 44.80 ms | 33.27 ms | **–26%** |


- **perf(template): O(depth) marker resolution** — reaching markers via pre-computed index paths instead of TreeWalker, drastically reducing creation time (**–74% Full Render**).
- **perf(template): bulk keyed-list clear** — uses `Range.deleteContents()` for atomic list removal (**–81% Full Render**).
- **perf(template): DocumentFragment move buffer** — optimized keyed row reordering (**–68% Full Render**).
- **fix(bundle):** Resolved issues with the library bundle exports and structure.
- **chore:** Documentation and README updates.


## v1.5.6

Benchmark results (1,000 rows, js-framework-benchmark style — compared against v1.3.0 stable baseline):

| Operation | v1.3.0 JS Only | v1.5.6 JS Only | Δ JS | v1.3.0 Full Render | v1.5.6 Full Render | Δ Full |
|---|---|---|---|---|---|---|
| Create 1,000 | 220.20 ms | 90.10 ms | **–59%** | 603.90 ms | 187.00 ms | **–69%** |
| Replace 1,000 | 286.50 ms | 87.80 ms | **–69%** | 567.50 ms | 170.80 ms | **–70%** |
| Update 1/10 | 0.80 ms | 0.50 ms | **–37%** | 40.10 ms | 32.10 ms | **–20%** |
| Select | 0.30 ms | 0.20 ms | **–33%** | 21.60 ms | 22.40 ms | ~flat |
| Swap (2↔998) | 53.30 ms | 17.30 ms | **–68%** | 380.50 ms | 131.10 ms | **–66%** |
| Clear 1,000 | 43.20 ms | 23.40 ms | **–46%** | 307.50 ms | 31.00 ms | **–90%** |
| Delete (1 row) | 1.90 ms | 0.60 ms | **–68%** | 44.80 ms | 35.50 ms | **–21%** |

Every single operation improved. The most dramatic gains are in bulk operations — Clear Full Render dropped from 307 ms to 31 ms, and Create/Replace/Swap all shed roughly 65–70% of their original cost.

- **perf(template): O(depth) marker resolution with automatic fallback** — `TemplateCache` now stores pre-computed `childNodes` index paths (`commentMarkers`, `attrMarkers`) from the `DocumentFragment` root to each marker, calculated once via `_computePath` when a template literal is first encountered. Every render clone resolves markers via `_walkPath` — a plain `node = node.childNodes[step]` loop — eliminating TreeWalker and `querySelectorAll` from the per-row hot path entirely. When the browser inserts implicit structural nodes (`<tbody>`, SVG whitespace, etc.) that shift indices, `_walkPath` returns `null` and a lazy `_lazyScanComments` / `_lazyScanAttrs` fallback activates transparently; the result is memoized per clone so the scan runs at most once regardless of binding count. Primary driver of the Create/Replace improvements: **–59% / –69% JS-only, –69% / –70% Full Render**.
- **perf(template): bulk keyed-list clear via `Range.deleteContents()`** — a `<!--nix-kz-->` zone marker is inserted once before the first keyed entry. Clearing all rows issues a single `Range.deleteContents()` instead of N individual `removeChild` calls. Reactive effect cleanup still runs per-entry to unsubscribe signals — DOM ops inside are no-ops since nodes are already detached. **Clear JS-only: 43.20 ms → 23.40 ms (–46%). Clear Full Render: 307.50 ms → 31.00 ms (–90%).**
- **perf(template): `DocumentFragment` move buffer for keyed reorder** — nodes are extracted from the live DOM via `frag.appendChild` and reinserted with a single `insertBefore`, replacing a `Node[]` array + N individual `insertBefore` calls. Primary driver of the Swap improvement: **JS-only 53.30 ms → 17.30 ms (–68%). Full Render 380.50 ms → 131.10 ms (–66%).**
- **perf(template): `Set`-based event modifier lookup** — a `Set<string>` is built once at listener registration; per-fire checks (`prevent`, `stop`, `self`, etc.) use `Set.has` O(1) instead of `Array.includes` O(n). Contributes to Update and Delete JS improvements.
- **perf(template): template parse cache via `WeakMap<TemplateStringsArray>`** — HTML parsing, `buildHTML`, and context detection run once per unique `html\`\`` call site. Subsequent renders clone via `tpl.content.cloneNode(true)`.
- **refactor(template): `_mountComponent*` helper extraction** — `_mountComponent`, `_mountComponentSilent`, `_mountComponentWithCtx`, and `_mountComponentDeferred` replace ~9 inline repetitions of the push/pop context + lifecycle pattern. `createErrorBoundary` retains its inline block to intercept `errored` between render and mount phases.
- **refactor(template): misc micro-optimisations** — `COMMENT` constants object; `KEntry` promoted to module level; `skipLeading` → `Set<number>`; `KEY_MAP` moved to module level (was recreated per event binding); `_cssMaxDuration` uses `parseFloat(s.trim())`; `_waitTransitionEnd` simplified to `ms > 0 ? ms + 100 : fallbackMs`; loop variable `i` → `idx` in keyed list map.

## v1.5.4-beta.4
- **fix(template): null-safe `_walkPath` + lazy fallback scan** — the path-based marker lookup introduced in beta.2 crashed on templates where the browser inserts implicit nodes (`<tbody>`, SVG whitespace, etc.) that shift `childNodes` indices between the original template and its clone. `_walkPath` now returns `null` on out-of-bounds access instead of `undefined`-dereferencing. On any miss, a lazy `_lazyScanComments` / `_lazyScanAttrs` fallback runs once per clone (memoized in `fallbackComments` / `fallbackAttrs`) and is used for that binding only. Simple templates continue to use the O(depth) fast path; complex templates with implicit browser nodes fall back transparently with zero behavioural difference.

## v1.5.4-beta.3
- **fix(template): revert hard path-cache — replaced with null-safe version** — beta.2 path caching caused `Cannot read properties of undefined (reading 'parentNode')` on real-world project templates. Root cause: `_computePath` recorded indices from `tpl.content` after HTML parsing, but `cloneNode(true)` structural fidelity is not guaranteed when the browser inserts implicit nodes. Reverted to safe TreeWalker/querySelectorAll baseline while the null-safe+fallback approach was developed for beta.4.

## v1.5.4-beta.2
- **perf(template): pre-computed marker paths eliminate TreeWalker and querySelectorAll from hot render path** — `TemplateCache` now stores `commentMarkers: Map<number, CachedCommentMarker>` and `attrMarkers: Map<number, CachedAttrMarker>`. On first encounter of a template literal, `_computePath` records the `childNodes` index route from the `DocumentFragment` root to each marker node. Every subsequent render clone reaches its markers via `_walkPath` — a simple loop of `node = node.childNodes[step]` — in O(depth) instead of O(all nodes). TreeWalker and querySelectorAll are eliminated from the 1,000-row render hot path entirely. *(Note: this version contained a crash on templates with browser-inserted implicit nodes — fixed in beta.3/beta.4.)*

## v1.5.4-beta.1
- **perf(template): bulk keyed-list clear + `DocumentFragment` move buffer + `Set` modifier lookup** — three independent optimisations landed together:
  - `Range.deleteContents()` bulk clear: a `<!--nix-kz-->` zone marker is inserted once before the first keyed entry. Clearing all rows issues one browser operation instead of N `removeChild` calls. JS-only Clear benchmark: **157 ms → 21 ms (–87%)**.
  - `DocumentFragment` as move buffer for keyed reorder: nodes are extracted from the live DOM via `frag.appendChild` and reinserted with a single `insertBefore`, replacing a `Node[]` array + N individual `insertBefore` calls. Swap JS-only: **20 ms → 18.6 ms**.
  - `Set`-based modifier lookup: `new Set(mods)` is built once at listener registration; per-fire checks use `Set.has` (O(1)) instead of `Array.includes` (O(n)).

## v1.5.4-beta.0
- **perf(template): template parse cache + `_mountComponent*` helper extraction** — establishes the performance baseline for the v1.5.4 optimisation series.
  - `WeakMap<TemplateStringsArray, TemplateCache>` cache: HTML parsing, `buildHTML`, and context detection run once per unique `html\`\`` call site. Subsequent renders clone via `tpl.content.cloneNode(true)`. JS-only Create baseline recorded at **~86 ms** (down from ~78 ms before cache due to TreeWalker/querySelectorAll still running per clone — addressed in beta.2).
  - Extracted `_mountComponent`, `_mountComponentSilent`, `_mountComponentWithCtx`, and `_mountComponentDeferred` helpers, replacing ~9 inline repetitions of the push/pop context + lifecycle pattern. `createErrorBoundary` retains its inline block intentionally to intercept `errored` between render and mount phases.
  - Misc micro-opts: `COMMENT` constants object; `KEntry` to module level; `skipLeading` → `Set<number>`; `KEY_MAP` to module level (was recreated per event binding); `_cssMaxDuration` uses `parseFloat(s.trim())`; `_waitTransitionEnd` simplified; loop variable `i` → `idx` in keyed list map.

## v1.5.4
- **perf(template): bulk keyed-list clear via `Range.deleteContents()`** — clearing all rows (e.g. "Limpiar todo") now issues a single browser DOM operation instead of N individual `removeChild` calls. A `<!--nix-kz-->` zone marker is inserted once before the first keyed entry; on full clear a `Range` spanning that marker to the anchor removes all row DOM atomically. Reactive effect cleanup (`entry.cleanup()`) still runs per-entry to unsubscribe signals — DOM ops inside become no-ops since nodes are already detached. **Clear: 157 ms → 21 ms (–87%).**
- **perf(template): `DocumentFragment` as move buffer for keyed reorder** — when a keyed entry needs to move (swap, sort), nodes are now collected into a detached `DocumentFragment` via `appendChild` (which extracts them from the live DOM) and reinserted with a single `insertBefore`. Replaces the previous pattern of allocating an intermediate `Node[]` array and issuing N individual `insertBefore` calls. Eliminates the array allocation and halves DOM operations per move. **Swap JS time: 20 ms → 18.6 ms.**
- **perf(template): `Set`-based modifier lookup in event handlers** — event modifier checks (`prevent`, `stop`, `self`, etc.) previously used `Array.prototype.includes` (O(n)) on every event fire. A `Set<string>` is now built once at listener registration time, reducing per-fire modifier checks to O(1) `Set.has` calls.

## v1.5.3
- **perf(template): template cache via `WeakMap<TemplateStringsArray>`** — tagged template literals always return the same `strings` reference per call site. HTML parsing (`innerHTML`), context detection, and `buildHTML` string construction now run only once per unique `html\`\`` literal. Subsequent renders clone the cached `HTMLTemplateElement` via `tpl.content.cloneNode(true)` instead of creating a new element and re-parsing HTML.
- **refactor(template): extract four `_mountComponent*` helpers** — replaced ~9 repetitions of the push/pop context + lifecycle pattern with dedicated helpers: `_mountComponent`, `_mountComponentSilent`, `_mountComponentWithCtx`, and `_mountComponentDeferred`. `createErrorBoundary` intentionally keeps its inline block to intercept the `errored` flag between render and mount phases.
- **refactor(template): misc micro-optimizations** — `COMMENT` constants object for all comment marker strings; `KEntry` interface promoted to module level; `skipLeading` changed from `Array` to `Set<number>`; `KEY_MAP` moved to module level (was recreated per event binding); `_cssMaxDuration` uses `parseFloat(s.trim())`; `_waitTransitionEnd` wait calculation simplified to `ms > 0 ? ms + 100 : fallbackMs`; loop variable shadowing `i` → `idx` in keyed list map.

## v1.3.0
- **feat(router): robust base path support** — the router now natively supports running under a sub-path prefix (like GitHub Pages).
  - Automatically detects the `<base href>` tag injected by Vite when `base: "/slug/"` is configured.
  - Added new `RouterOptions` interface in `createRouter(routes, { base: '/slug/' })` for explicit configuration.
  - Native integration with `router.current`, `<Link>`, and History API pushes to seamlessly respect the active base.

## v1.2.0
- **feat(async): built-in query caching** — `createQuery` now caches resolved data globally by key (stale-while-revalidate). When a component remounts, cached data renders **instantly** (no loading spinner) while a background refetch runs.
- New `QueryOptions`:
  - `staleTime` — time (ms) that cached data is considered fresh (default `0`)
  - `refetchOnMount` — `"always"` | `"stale"` | `false` (default `"always"`)
- New `SuspenseOptions`:
  - `cacheKey` — opt-in caching for `suspend()` with the same global cache
  - `staleTime` — same semantics as `QueryOptions.staleTime`
- New exports: `clearQueryCache(key?)`, `setQueryCacheTime(ms)`
- `invalidateQueries(key)` now also clears the cache entry for that key
- Automatic garbage collection of unused cache entries (default 5 min TTL)

## v1.1.3
- chore: add homepage link to landing page

## v1.1.2
- chore: add MIT LICENSE file, include in npm package

## v1.1.1
- Fixed `createQuery`, `invalidateQueries`, and `QueryOptions` missing from the root `src/index.ts` export barrel (consumers got TS error: `has no exported member`)
- Also added `AfterEachHook` and `ResolvedRoute` router types that were missing from the root barrel

## v1.1.0
- Added `invalidate` option to `suspend()` — re-fetch data without destroying/recreating the DOM
- Added `createQuery(key, asyncFn, renderFn, opts)` — key-based async data fetching
- Added `invalidateQueries(key)` — global invalidation of active queries by key
- New exports: `createQuery`, `invalidateQueries`, `QueryOptions`
- 6 new tests (158 total)

## v1.0.9
- feat: `suspend()` invalidate + `createQuery` / `invalidateQueries` support

## v1.0.8
- Added `NixTemplate` return type annotation to all function component examples in README and `.readme-npm.md`
- Documented `NixTemplate` as the recommended pattern for pages and display components alongside `NixComponent`

## v1.0.7
- All source comments and JSDoc translated to concise English
- README rewritten: professional badges, expanded architecture diagram, Quick Start section, complete API Reference, accurate bundle sizes (~24 KB min / ~8 KB gzip), framework comparison (two tables), Contributing guide, Changelog

## v1.0.6
- Implemented all router methods: `replace`, `back`, `forward`, `go`, `isActive`, `resolve`, `afterEach`
- Fixed `.d.ts` type declarations for npm consumers

## v1.0.5
- Security audit: hardened `template.ts` against XSS via `textContent` for user-provided strings
- Encoded URI components in router to prevent path injection
- Added `decodeURIComponent` with fallback for malformed percent-encoding

## v1.0.4
- Added route guards (`beforeEach`, `beforeEnter`) with async support
- Added `afterEach` navigation hooks
- Added `router.resolve()` for route inspection without navigation

## v1.0.3
- Initial public API with reactivity, templates, components, router, forms, stores, DI, portals, error boundaries, and transitions
