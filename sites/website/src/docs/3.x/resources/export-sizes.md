---
id: export-sizes
title: Export Sizes
layout: 3x
eleventyNavigation:
  key: export-sizes3x
  parent: resources3x
  title: Export Sizes
navigationOptions:
  activeKey: export-sizes3x
description: Bundle sizes for @microsoft/fast-element exports.
keywords:
  - export size
  - bundle size
---

# Export Sizes
Bundle sizes for `@microsoft/fast-element` exports.

Context and DI include a dependency-free, FAST-owned legacy metadata shim.
The shim is excluded from core and declarative bundles when Context/DI
are not used. Importing both shares a single metadata implementation.

| Export | Minified | Gzip | Brotli |
|--------|----------|------|--------|
| CDN Rollup Bundle | 81.86 KB | 25.08 KB | 22.26 KB |
| FASTElement (@microsoft/fast-element/fast-element.js) | 25.80 KB | 8.15 KB | 7.34 KB |
| Updates (@microsoft/fast-element/updates.js) | 473 B | 335 B | 290 B |
| Observable (@microsoft/fast-element/observable.js) | 6.75 KB | 2.51 KB | 2.23 KB |
| observable (@microsoft/fast-element/observable.js) | 6.79 KB | 2.52 KB | 2.24 KB |
| attr (@microsoft/fast-element/attr.js) | 477 B | 287 B | 244 B |
| children (@microsoft/fast-element/children.js) | 4.31 KB | 1.67 KB | 1.46 KB |
| ref (@microsoft/fast-element/ref.js) | 3.29 KB | 1.34 KB | 1.14 KB |
| slotted (@microsoft/fast-element/slotted.js) | 4.10 KB | 1.61 KB | 1.39 KB |
| volatile (@microsoft/fast-element/volatile.js) | 6.84 KB | 2.54 KB | 2.26 KB |
| when (@microsoft/fast-element/when.js) | 1.98 KB | 781 B | 630 B |
| html (@microsoft/fast-element/html.js) | 32.29 KB | 10.88 KB | 9.82 KB |
| repeat (@microsoft/fast-element/repeat.js) | 37.39 KB | 12.47 KB | 11.33 KB |
| css (@microsoft/fast-element/css.js) | 2.43 KB | 1.00 KB | 911 B |
| enableHydration (@microsoft/fast-element/hydration.js) | 52.82 KB | 16.36 KB | 14.71 KB |
| declarativeTemplate (@microsoft/fast-element/declarative.js) | 68.58 KB | 22.18 KB | 19.82 KB |
| ArrayObserver (@microsoft/fast-element/arrays.js) | 13.55 KB | 4.95 KB | 4.46 KB |
| observerMap (@microsoft/fast-element/observer-map.js) | 24.82 KB | 8.75 KB | 7.92 KB |
| attributeMap (@microsoft/fast-element/attribute-map.js) | 17.70 KB | 6.27 KB | 5.67 KB |
| Context (@microsoft/fast-element/context.js) | 6.20 KB | 2.32 KB | 2.03 KB |
| DI (@microsoft/fast-element/di.js) | 18.97 KB | 5.98 KB | 5.40 KB |
