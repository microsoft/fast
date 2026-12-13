# Static template host attributes

FAST Build and FAST Convert reject static attributes on an inner `<template>`
with `unsupported-static-host-attribute`. This includes static boolean attributes
and equivalent `hostAttributes` / Rust `host_attributes` compiler metadata, even
when the template is unused or the host already supplies the attribute.

Place static attributes on the host element rather than its template:

```html
<my-element tabindex="0"></my-element>

<f-template name="my-element">
    <template>
        <slot></slot>
    </template>
</f-template>
```

Dynamic host bindings, attributes on elements inside template content, and
shadow-root configuration remain supported. FAST Element runtime behavior is
unchanged; its static template host-attribute support is planned for removal
in the upcoming major version, tracked by
[#7904](https://github.com/microsoft/fast/issues/7904).

This does not fit current thinking around supporting gaps declaratively.
The template element should not carry declarations that must be rendered on
the host: doing so requires traversal back to previously parsed fragments,
causing performance regressions.

Existing compiled artifact wire formats remain supported. Recompiling affected
template sources requires removing their static template host attributes.
