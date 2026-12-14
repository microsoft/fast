# Bindings

Fixtures for testing the various binding types supported by FAST Element's
declarative templates.

| Fixture | Description |
|---|---|
| `attribute` | Attribute binding via `@attr` and `@observable`, including omitted null/missing attributes, retained empty strings, and hydration of omitted binding slots. |
| `content` | Content binding with `{{text}}` for escaped HTML and `{{{html}}}` for unescaped HTML injection. |
| `dot-syntax` | Dot-notation path access in bindings (e.g., `{{user.name}}`, `{{user.address.city}}`). |
| `event` | Event binding syntax with `@click="{handleClick()}"`, `$e`/`$c` access, and event identity, handler return values and default prevention in hydrated and client-created views. |
| `host` | Host element bindings for applying styles and attributes to the host element. |
