# Change Log - @microsoft/fast-test-harness

<!-- This log was last generated on Wed, 16 Dec 2026 18:00:42 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.9.0

Wed, 16 Dec 2026 18:00:42 GMT

### Minor changes

- Support package-export HTML inputs with explicit publisher mapping, opt-in style placeholders, and shared prepared templates for conversion and SSR. (7559015+janechu@users.noreply.github.com)
- Share explicit CSS asset processing across client generation and SSR stylesheets with dependency watching and missing-file recovery. (7559015+janechu@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.26.0

## 0.8.3

Mon, 14 Dec 2026 18:07:46 GMT

### Patches

- Support FAST Build 0.25 while retaining compatibility with 0.24. (7559015+janechu@users.noreply.github.com)

## 0.8.2

Tue, 08 Dec 2026 23:44:02 GMT

### Patches

- Update FAST Build compatibility to version 0.24.0 for SSR fixtures and authored-source generation. (7559015+janechu@users.noreply.github.com)

## 0.8.1

Mon, 30 Nov 2026 21:44:27 GMT

### Patches

- Use automatic discovery of the installed FAST Build native addon for SSR fixtures without path configuration. (7559015+janechu@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.23.1

## 0.8.0

Wed, 25 Nov 2026 06:23:44 GMT

### Minor changes

- Add opt-in automatic HTML/CSS-to-TypeScript generation from explicit components with per-component generated directories and class-based binding types, and deprecate compiled-template extraction without changing the default workflow. (7559015+janechu@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.23.0

### Patches

- Reuse shared component-source resolution and document authored component configuration exclusively. (7559015+janechu@users.noreply.github.com)

## 0.7.0

Wed, 18 Nov 2026 06:21:31 GMT

### Minor changes

- Require an explicitly configured source-built native addon for SSR fixtures and propagate compilation and rendering failures. (7559015+janechu@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.21.0

## 0.6.0

Thu, 12 Nov 2026 07:56:25 GMT

### Minor changes

- Introduce an API-breaking prerelease migration to AOT fixture generation: `render()` now returns `Promise<RenderResult>`, so direct callers must await it. (7559015+janechu@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.17.0

## 0.5.1

Thu, 01 Oct 2026 05:10:35 GMT

### Patches

- Bump @microsoft/fast-build to v0.11.0
- Bump @microsoft/fast-element to v3.0.4

## 0.5.0

Wed, 19 Aug 2026 18:40:05 GMT

### Minor changes

- Add multi-route support (863023+radium-v@users.noreply.github.com)

## 0.4.1

Wed, 29 Jul 2026 19:34:55 GMT

### Patches

- Add support for repeat and when directives. (863023+radium-v@users.noreply.github.com)
- Preserve attributes on inner template in f-template to webui conversion. (863023+radium-v@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.10.0
- Bump @microsoft/fast-element to v3.0.2

## 0.4.0

Thu, 25 Jun 2026 05:31:58 GMT

### Minor changes

- Migrate build utilities to consume declarative HTML syntax from @microsoft/fast-element. (7559015+janechu@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.9.0
- Bump @microsoft/fast-element to v3.0.0

### Patches

- Handle browser-valid whitespace in f-template wrapper tags. (7559015+janechu@users.noreply.github.com)

## 0.3.1

Mon, 08 Jun 2026 20:39:45 GMT

### Patches

- fix: correct output directory structure for generated CSS files (863023+radium-v@users.noreply.github.com)
- Bump @microsoft/fast-html to v1.0.0-alpha.54

## 0.3.0

Sat, 23 May 2026 00:13:09 GMT

### Minor changes

- refactor: remove parseDefaultValue and CEM-related logic from SSR renderer (863023+radium-v@users.noreply.github.com)

## 0.2.0

Thu, 21 May 2026 00:04:58 GMT

### Minor changes

- feat: add support for shadow DOM options in template generation and SSR rendering (863023+radium-v@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.7.0
- Bump @microsoft/fast-html to v1.0.0-alpha.53

## 0.1.0

Fri, 01 May 2026 00:15:38 GMT

### Minor changes

- feat: enhance SSR renderer and CLI with new template generation capabilities (863023+radium-v@users.noreply.github.com)
- Bump @microsoft/fast-build to v0.6.0
- Bump @microsoft/fast-html to v1.0.0-alpha.52
