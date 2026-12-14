use microsoft_fast_convert::{
    convert_template, convert_template_with_options, syntax_metadata, syntax_metadata_json,
    ConvertOptions, ConvertWarning, TypeContracts,
};

fn fast_template(inner: &str) -> String {
    format!(r#"<f-template name="my-element">{inner}</f-template>"#)
}

#[test]
fn exposes_syntax_metadata() {
    let metadata = syntax_metadata();

    assert_eq!(metadata.len(), 3);
    assert_eq!(metadata[0].name, "webui-prerelease");
    assert_eq!(metadata[0].extension, ".html");
    assert_eq!(metadata[0].suffix, ".webui.html");
    assert_eq!(metadata[1].name, "fast-v3-ts");
    assert_eq!(metadata[1].extension, ".ts");
    assert_eq!(metadata[1].suffix, ".template.ts");
    assert_eq!(metadata[2].name, "webui-framework-prerelease");
    assert_eq!(metadata[2].extension, ".html");
    // Deliberately distinct from `webui-prerelease`'s `.webui.html` default so
    // converting the same input for both targets without an explicit
    // `--output` cannot silently overwrite the other target's file.
    assert_eq!(metadata[2].suffix, ".webui-framework.html");
    assert_eq!(
        syntax_metadata_json(),
        r#"[{"syntax":"webui-prerelease","extension":".html","suffix":".webui.html"},{"syntax":"fast-v3-ts","extension":".ts","suffix":".template.ts"},{"syntax":"webui-framework-prerelease","extension":".html","suffix":".webui-framework.html"}]"#
    );
}

#[test]
fn webui_unwraps_template() {
    let input = fast_template(r#"<template><span>{{name}}</span></template>"#);
    let output = convert_template(&input, "webui-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><span>{{name}}</span></template>"#
    );
    assert!(output.warnings.is_empty());
}

#[test]
fn webui_converts_repeat_and_when() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><f-when value="{{item.visible}}"><span>{{item.name}}</span></f-when></f-repeat></template>"#,
    );
    let output = convert_template(&input, "webui-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><for each="item in items"><if condition="item.visible"><span>{{item.name}}</span></if></for></template>"#
    );
}

#[test]
fn fast_v3_ts_converts_basic_text_and_attributes() {
    let input = fast_template(r#"<template><h1 title="{{title}}">{{title}}</h1></template>"#);
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\n\nexport const template = html`<template><h1 title=\"${x => x.title}\">${x => x.title}</h1></template>`;\n"
    );
    assert!(output.warnings.is_empty());
}

#[test]
fn fast_v3_ts_converts_unescaped_content_to_a_property_binding() {
    let input = fast_template("<template>Before {{{ markup }}} after</template>");
    let output = convert_template(&input, "fast-v3-ts").unwrap();
    assert!(output
        .output
        .contains("Before <div :innerHTML=\"${x => x.markup}\"></div> after"));

    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}">{{{item.markup}}}</f-repeat></template>"#,
    );
    assert!(convert_template(&input, "fast-v3-ts")
        .unwrap()
        .output
        .contains("<div :innerHTML=\"${x => x?.markup}\"></div>"));
}

#[test]
fn fast_v3_ts_converts_repeat() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><span>{{item.name}}</span></f-repeat></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\nimport { repeat } from \"@microsoft/fast-element/repeat.js\";\n\nexport const template = html`<template>${repeat(x => x.items, x => html`<span>${x => x?.name}</span>`)}</template>`;\n"
    );
}

#[test]
fn fast_v3_ts_converts_when() {
    let input = fast_template(
        r#"<template><f-when value="{{isVisible && count > 0}}"><span>Shown</span></f-when></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\nimport { when } from \"@microsoft/fast-element/when.js\";\n\nexport const template = html`<template>${when(x => x.isVisible && x.count > 0, html`<span>Shown</span>`)}</template>`;\n"
    );
}

#[test]
fn fast_v3_ts_converts_f_attribute_mappings() {
    let input = fast_template(
        r#"<template><h1 f-ref="title"></h1><slot f-slotted="{slottedNodes}"></slot><ul f-children="items"></ul></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\nimport { ref } from \"@microsoft/fast-element/ref.js\";\nimport { children } from \"@microsoft/fast-element/children.js\";\nimport { slotted } from \"@microsoft/fast-element/slotted.js\";\n\nexport const template = html`<template><h1 ${ref(\"title\")}></h1><slot ${slotted(\"slottedNodes\")}></slot><ul ${children(\"items\")}></ul></template>`;\n"
    );
}

#[test]
fn fast_v3_ts_converts_node_directive_element_filters() {
    for (attribute, helper, tag) in [
        ("f-slotted", "slotted", "slot"),
        ("f-children", "children", "div"),
    ] {
        for (selector, filter) in [
            ("", "elements()"),
            ("li", r#"elements("li")"#),
            ("li, p", r#"elements("li, p")"#),
            (":is(li, p)", r#"elements(":is(li, p)")"#),
            (r#"[data-kind="li"]"#, r#"elements("[data-kind=\"li\"]")"#),
            (r".foo\:bar", r#"elements(".foo\\:bar")"#),
        ] {
            let input = fast_template(&format!(
                "<template><{tag} {attribute}='{{items filter elements({selector})}}'></{tag}></template>"
            ));
            let output = convert_template(&input, "fast-v3-ts").unwrap();

            assert_eq!(
                output.output,
                format!(
                    "import {{ html }} from \"@microsoft/fast-element/html.js\";\n\
                     import {{ {helper} }} from \"@microsoft/fast-element/{helper}.js\";\n\
                     import {{ elements }} from \"@microsoft/fast-element\";\n\n\
                     export const template = html`<template><{tag} ${{{helper}({{ property: \"items\", filter: {filter} }})}}></{tag}></template>`;\n"
                ),
                "{attribute} with selector {selector:?}"
            );
            assert!(output.warnings.is_empty());
        }
    }
}

#[test]
fn fast_v3_ts_converts_event_e_and_c_arguments() {
    let input = fast_template(
        r#"<template><button @click="{handleClick($e)}" @mouseover="{handleOver($c)}"></button></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\n\ntype DOMEventFor<TMap, TName extends string> =\n    TName extends keyof TMap ? TMap[TName] : globalThis.Event;\n\nexport const template = html`<template><button @click=\"${(x, c) => x.handleClick(c.event as DOMEventFor<globalThis.HTMLElementEventMap, \"click\">)}\" @mouseover=\"${(x, c) => x.handleOver(c)}\"></button></template>`;\n"
    );
}

#[test]
fn fast_v3_ts_selects_element_event_maps_through_nested_template_scopes() {
    for (body, map) in [
        (
            r#"<slot @custom="{handle($e)}"></slot>"#,
            "HTMLElementEventMap",
        ),
        (
            r#"<audio @custom="{handle($e)}"></audio>"#,
            "HTMLMediaElementEventMap",
        ),
        (
            r#"<VIDEO @custom="{handle($e)}"></VIDEO>"#,
            "HTMLVideoElementEventMap",
        ),
        (
            r#"<body @custom="{handle($e)}"></body>"#,
            "HTMLBodyElementEventMap",
        ),
        (
            r#"<frameset @custom="{handle($e)}"></frameset>"#,
            "HTMLFrameSetElementEventMap",
        ),
        (
            r#"<svg @custom="{handle($e)}"></svg>"#,
            "SVGSVGElementEventMap",
        ),
        (
            r#"<svg><g @custom="{handle($e)}"></g></svg>"#,
            "SVGElementEventMap",
        ),
        (
            r#"<svg><foreignObject><video @custom="{handle($e)}"></video></foreignObject></svg>"#,
            "HTMLVideoElementEventMap",
        ),
        (
            r#"<svg><foreignObject></foreignObject><a @custom="{handle($e)}"></a></svg>"#,
            "SVGElementEventMap",
        ),
        (
            r#"<svg><f-when value="{{shown}}"><g @custom="{handle($e)}"></g></f-when></svg>"#,
            "SVGElementEventMap",
        ),
        (
            r#"<svg><f-repeat value="{{item in items}}"><g @custom="{handle($e)}"></g></f-repeat></svg>"#,
            "SVGElementEventMap",
        ),
        (
            r#"<math><mi @custom="{handle($e)}"></mi></math>"#,
            "MathMLElementEventMap",
        ),
        (
            r#"<math><mtext><span @custom="{handle($e)}"></span></mtext></math>"#,
            "HTMLElementEventMap",
        ),
        (
            r#"<math><mtext><mglyph @custom="{handle($e)}"></mglyph></mtext></math>"#,
            "MathMLElementEventMap",
        ),
        (
            r#"<math><annotation-xml encoding="application/xhtml+xml"><video @custom="{handle($e)}"></video></annotation-xml></math>"#,
            "HTMLVideoElementEventMap",
        ),
        (
            r#"<math><annotation-xml><svg @custom="{handle($e)}"></svg></annotation-xml></math>"#,
            "SVGSVGElementEventMap",
        ),
    ] {
        let output = convert_template(
            &fast_template(&format!("<template>{body}</template>")),
            "fast-v3-ts",
        )
        .unwrap()
        .output;
        assert!(
            output.contains(&format!(
                "c.event as DOMEventFor<globalThis.{map}, \"custom\">"
            )),
            "{body}: {output}"
        );
    }
}

#[test]
fn fast_v3_ts_resolves_data_paths_without_dereferencing_missing_values() {
    let input = fast_template(
        r#"<template>{{profile.address.city}}<f-repeat value="{{item in items}}">{{item.name}}</f-repeat><button @click="{record(profile.address.city)}"></button></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap().output;
    assert!(output.contains("x => x.profile?.address?.city"), "{output}");
    assert!(output.contains("x => x?.name"), "{output}");
    assert!(
        output.contains("x.record(x.profile?.address?.city)"),
        "{output}"
    );
}

#[test]
fn fast_v3_ts_converts_client_only_property_bindings() {
    let input = fast_template(
        r#"<template><input :value="{name}"><my-child :value="{{name}}"></my-child></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap().output;
    assert_eq!(
        output.matches(r#":value="${x => x.name}""#).count(),
        2,
        "{output}"
    );
}

#[test]
fn fast_v3_ts_resolves_host_bindings_at_each_repeat_depth() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><span title="{{title}}">{{item.name}}/{{title}}</span><f-repeat value="{{child in extras}}"><f-when value="{{show}}">{{title}}</f-when></f-repeat></f-repeat></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap().output;
    assert!(output.contains("(x, c) => c.parent?.title"), "{output}");
    assert!(output.contains("(x, c) => c.parent?.extras"), "{output}");
    assert!(
        output.contains("(x, c) => c.parentContext?.parent?.show"),
        "{output}"
    );
    assert!(
        output.contains("(x, c) => c.parentContext?.parent?.title"),
        "{output}"
    );
    assert!(output.contains("x => x?.name"), "{output}");
}

#[test]
fn fast_v3_ts_preserves_execution_context_paths() {
    let input = fast_template(
        r#"<template><button @click="{handle($c.event)}"></button><f-repeat value="{{item in items}}"><b>{{$c.parent.title}}</b><button @click="{$c.parent.handle($c.event)}"></button></f-repeat></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap().output;
    assert!(
        output.contains(
            "(x, c) => x.handle(c.event as DOMEventFor<globalThis.HTMLElementEventMap, \"click\">)"
        ),
        "{output}"
    );
    assert!(output.contains("(x, c) => c.parent?.title"), "{output}");
    assert!(
        output.contains("(x, c) => c.parent.handle(c.event as DOMEventFor<globalThis.HTMLElementEventMap, \"click\">)"),
        "{output}"
    );
}

#[test]
fn fast_v3_ts_maps_nested_repeat_event_parent_chain() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><f-repeat value="{{child in item.children}}"><button @click="{handleClick($e)}">{{child.name}}</button></f-repeat></f-repeat></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\nimport { repeat } from \"@microsoft/fast-element/repeat.js\";\n\ntype DOMEventFor<TMap, TName extends string> =\n    TName extends keyof TMap ? TMap[TName] : globalThis.Event;\n\nexport const template = html`<template>${repeat(x => x.items, x => html`${repeat(x => x?.children, x => html`<button @click=\"${(x, c) => c.parentContext.parent.handleClick(c.event as DOMEventFor<globalThis.HTMLElementEventMap, \"click\">)}\">${x => x?.name}</button>`)}`)}</template>`;\n"
    );
}

#[test]
fn fast_v3_ts_escapes_template_literal_content() {
    let input = fast_template(
        "<template><span data-text=\"a ` ${ b \\ c\">\u{2b50} literal ` ${ \\</span></template>",
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\n\nexport const template = html`<template><span data-text=\"a \\` \\${ b \\\\ c\">\u{2b50} literal \\` \\${ \\\\</span></template>`;\n"
    );
}

#[test]
fn fast_v3_ts_converts_aspected_attribute_bindings() {
    let input = fast_template(
        r#"<template><input ?disabled="{{disabled}}" :value="{{value}}" /></template>"#,
    );
    let output = convert_template(&input, "fast-v3-ts").unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\n\nexport const template = html`<template><input ?disabled=\"${x => x.disabled}\" :value=\"${x => x.value}\" /></template>`;\n"
    );
}

#[test]
fn fast_v3_ts_emits_type_source_generic_without_import() {
    let input = fast_template(r#"<template><h1 title="{{title}}"></h1></template>"#);
    let options = ConvertOptions {
        type_source: Some("MyElement".to_string()),
        type_source_import: None,
        ..ConvertOptions::default()
    };
    let output = convert_template_with_options(&input, "fast-v3-ts", &options).unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\n\nexport const template = html<MyElement>`<template><h1 title=\"${x => x.title}\"></h1></template>`;\n"
    );
}

#[test]
fn binding_contracts_require_explicit_trust_and_receiver_guarantees() {
    let input = fast_template("<template>{{user.profile.name}}</template>");
    for (receiver, expected) in [
        (
            r#"{"type":"object","nullable":false,"optional":false}"#,
            "x.user.profile?.name",
        ),
        (
            r#"{"type":"object","nullable":true,"optional":false}"#,
            "x.user?.profile?.name",
        ),
        (
            r#"{"type":"object","nullable":false,"optional":true}"#,
            "x.user?.profile?.name",
        ),
        (
            r#"{"type":"object","nullable":false}"#,
            "x.user?.profile?.name",
        ),
        (
            r#"{"type":"object","optional":false,"default":{}}"#,
            "x.user?.profile?.name",
        ),
        (
            r#"{"type":"unknown","nullable":false,"optional":false}"#,
            "x.user?.profile?.name",
        ),
    ] {
        let schema = TypeContracts::from_json(&format!(
            r#"{{"version":1,"components":{{"my-element":{{"type":"object","properties":{{"user":{receiver}}}}}}}}}"#
        )).unwrap();
        let mut options = ConvertOptions {
            type_contracts: Some(schema),
            ..ConvertOptions::default()
        };
        assert_eq!(
            convert_template_with_options(&input, "fast-v3-ts", &options).unwrap(),
            convert_template(&input, "fast-v3-ts").unwrap()
        );
        options.trust_type_contracts = true;
        let output = convert_template_with_options(&input, "fast-v3-ts", &options)
            .unwrap()
            .output;
        assert!(output.contains(expected), "{receiver}: {output}");
    }
}

#[test]
fn trusted_contracts_preserve_nullable_ancestors_and_handler_calls() {
    let input = fast_template(
        r#"<template>{{user.profile.name}}<input :value="{user.profile.name}"><b title="Hello {{user.profile.name}}"></b><button @click="{service.handle(user.profile.name)}"></button></template>"#,
    );
    let options = ConvertOptions {
        type_contracts: Some(
            TypeContracts::from_json(
                r#"{
            "version":1,"components":{"my-element":{"type":"object","properties":{
                "user":{"type":"object","nullable":true,"optional":false,"properties":{
                    "profile":{"type":"object","nullable":false,"optional":false}
                }}
            }}}
        }"#,
            )
            .unwrap(),
        ),
        trust_type_contracts: true,
        ..ConvertOptions::default()
    };
    let output = convert_template_with_options(&input, "fast-v3-ts", &options)
        .unwrap()
        .output;
    assert_eq!(
        output.matches("x.user?.profile.name").count(),
        4,
        "{output}"
    );
    assert!(
        output.contains("x.service.handle(x.user?.profile.name)"),
        "{output}"
    );
}

#[test]
fn trusted_contracts_follow_nested_repeat_items_root_paths_and_explicit_parents() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}">
        {{item.profile.name}}/{{profile.name}}
        <f-repeat value="{{item in item.children}}">
            {{item.name}}/{{profile.name}}/{{$c.parent.profile.name}}/{{$c.parentContext.parent.profile.name}}
        </f-repeat>
    </f-repeat></template>"#,
    );
    let options = ConvertOptions {
        type_contracts: Some(
            TypeContracts::from_json(
                r#"{
            "version":1,"components":{"my-element":{
                "type":"object","nullable":false,"optional":false,"properties":{
                    "profile":{"type":"object","nullable":false,"optional":false},
                    "items":{"type":"array","nullable":false,"optional":false,"items":{
                        "type":"object","nullable":false,"optional":false,"properties":{
                            "profile":{"type":"object","nullable":false,"optional":false},
                            "children":{"type":"array","nullable":true,"optional":false,"items":{
                                "type":"object","nullable":true,"optional":false
                            }}
                        }
                    }}
                }
            }}
        }"#,
            )
            .unwrap(),
        ),
        trust_type_contracts: true,
        ..ConvertOptions::default()
    };
    let output = convert_template_with_options(&input, "fast-v3-ts", &options)
        .unwrap()
        .output;
    for expected in [
        "x => x.profile.name",
        "x => x.children",
        "x => x?.name",
        "(x, c) => c.parent.profile.name",
        "(x, c) => c.parentContext?.parent.profile.name",
    ] {
        assert!(output.contains(expected), "{expected}: {output}");
    }
    let other = input.replace("my-element", "other-element");
    assert_eq!(
        convert_template_with_options(&other, "fast-v3-ts", &options).unwrap(),
        convert_template(&other, "fast-v3-ts").unwrap()
    );
}

#[test]
fn binding_contracts_validate_versions_shapes_and_opt_in() {
    let mut value = r#"{"type":"object"}"#.to_string();
    for depth in 0..=33 {
        let schema = format!(r#"{{"version":1,"components":{{"my-element":{value}}}}}"#);
        if depth <= 32 {
            TypeContracts::from_json(&schema).unwrap();
        } else {
            assert_eq!(
                TypeContracts::from_json(&schema).unwrap_err().code(),
                "invalid-type-contracts"
            );
        }
        value = format!(r#"{{"type":"object","properties":{{"child":{value}}}}}"#);
    }
    for schema in [
        r#"{"version":2,"components":{}}"#,
        r#"{"version":1,"components":{"my-element":{"type":"string","items":{}}}}"#,
        r#"{"version":1,"components":{"my-element":{"type":"unknown","properties":{"name":{}}}}}"#,
        r#"{"version":1,"components":{},"trust":true}"#,
    ] {
        assert_eq!(
            TypeContracts::from_json(schema).unwrap_err().code(),
            "invalid-type-contracts"
        );
    }
    let input = fast_template("<template>{{name}}</template>");
    let options = ConvertOptions {
        trust_type_contracts: true,
        ..ConvertOptions::default()
    };
    assert_eq!(
        convert_template_with_options(&input, "fast-v3-ts", &options)
            .unwrap_err()
            .code(),
        "invalid-type-contracts"
    );
    assert_eq!(
        convert_template_with_options(&input, "webui-prerelease", &options)
            .unwrap_err()
            .code(),
        "type-contracts-unsupported-for-syntax"
    );
}

#[test]
fn fast_v3_ts_emits_type_source_generic_with_import() {
    let input = fast_template(r#"<template><h1 title="{{title}}"></h1></template>"#);
    let options = ConvertOptions {
        type_source: Some("MyElement".to_string()),
        type_source_import: Some("./my-element.js".to_string()),
        ..ConvertOptions::default()
    };
    let output = convert_template_with_options(&input, "fast-v3-ts", &options).unwrap();

    assert_eq!(
        output.output,
        "import { html } from \"@microsoft/fast-element/html.js\";\nimport type { MyElement } from \"./my-element.js\";\n\nexport const template = html<MyElement>`<template><h1 title=\"${x => x.title}\"></h1></template>`;\n"
    );
}

#[test]
fn fast_v3_ts_accepts_dotted_type_source() {
    let input = fast_template(r#"<template><span></span></template>"#);
    let options = ConvertOptions {
        type_source: Some("Namespace.MyElement".to_string()),
        type_source_import: None,
        ..ConvertOptions::default()
    };
    let output = convert_template_with_options(&input, "fast-v3-ts", &options).unwrap();

    assert!(output.output.contains("html<Namespace.MyElement>`"));
}

// ---------------------------------------------------------------------------
// `webui-framework-prerelease` target (shadow DOM, f-ref, events)
// ---------------------------------------------------------------------------

#[test]
fn webui_framework_metadata_is_present() {
    let metadata = syntax_metadata();
    let framework = metadata
        .iter()
        .find(|entry| entry.name == "webui-framework-prerelease")
        .expect("webui-framework-prerelease metadata entry present");

    assert_eq!(framework.extension, ".html");
    // Intentionally distinct from `webui-prerelease`'s `.webui.html` default
    // so converting the same input for both targets without an explicit
    // `--output` cannot silently overwrite the other target's file.
    assert_eq!(framework.suffix, ".webui-framework.html");

    let prerelease = metadata
        .iter()
        .find(|entry| entry.name == "webui-prerelease")
        .expect("webui-prerelease metadata entry present");
    assert_eq!(prerelease.extension, ".html");
    assert_eq!(prerelease.suffix, ".webui.html");
}

#[test]
fn webui_framework_light_dom_has_no_shadow_attributes() {
    let input = fast_template(r#"<template><span>{{name}}</span></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><span>{{name}}</span></template>"#
    );
}

#[test]
fn webui_framework_moves_shadow_root_mode_to_inner_template() {
    let input = r#"<f-template name="my-element" shadowrootmode="open"><template><span>{{name}}</span></template></f-template>"#;
    let output = convert_template(input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template shadowrootmode="open"><span>{{name}}</span></template>"#
    );
}

#[test]
fn webui_framework_accepts_matching_inner_shadow_root_mode_deterministically() {
    let input = r#"<f-template name="my-element" shadowrootmode="open"><template shadowrootmode="open"><span>{{name}}</span></template></f-template>"#;
    let output = convert_template(input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template shadowrootmode="open"><span>{{name}}</span></template>"#
    );
}

#[test]
fn webui_framework_converts_repeat_and_when() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><f-when value="{{item.visible}}"><span>{{item.name}}</span></f-when></f-repeat></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><for each="item in items"><if condition="item.visible"><span>{{item.name}}</span></if></for></template>"#
    );
}

#[test]
fn webui_framework_converts_f_ref_to_braced_w_ref() {
    let input = fast_template(r#"<template><input f-ref="{input}" /></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><input w-ref="{input}" /></template>"#
    );
}

#[test]
fn webui_framework_converts_event_e_argument_to_bare_e() {
    let input = fast_template(r#"<template><button @click="{select($e)}"></button></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><button @click="{select(e)}"></button></template>"#
    );
}

#[test]
fn webui_framework_passes_through_no_arg_and_ordinary_argument_calls() {
    let input = fast_template(
        r#"<template><button @click="{save()}"></button><button @click="{select(item.id)}"></button><button @click="{select('a', 1)}"></button></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><button @click="{save()}"></button><button @click="{select(item.id)}"></button><button @click="{select('a', 1)}"></button></template>"#
    );
}

#[test]
fn webui_framework_passes_through_compatible_bindings() {
    let input = fast_template(
        r#"<template><span>{{title}}</span><h1 title="{{title}}"></h1><input ?disabled="{{disabled}}" :config="{{config}}" /></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><span>{{title}}</span><h1 title="{{title}}"></h1><input ?disabled="{{disabled}}" :config="{{config}}" /></template>"#
    );
}

#[test]
fn webui_framework_retains_nested_repeat_and_when_scope() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><f-repeat value="{{child in item.children}}"><f-when value="{{child.visible}}"><span>{{child.name}}</span></f-when></f-repeat></f-repeat></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><for each="item in items"><for each="child in item.children"><if condition="child.visible"><span>{{child.name}}</span></if></for></for></template>"#
    );
}

#[test]
fn webui_framework_comments_with_fast_looking_text_pass_through_unchanged() {
    let input = fast_template(
        r#"<template><!-- <f-repeat value="{{item in items}}">{{x}}</f-repeat> --><span>{{title}}</span></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><!-- <f-repeat value="{{item in items}}">{{x}}</f-repeat> --><span>{{title}}</span></template>"#
    );
}

#[test]
fn webui_framework_supports_single_and_double_quoted_attributes() {
    // Both quote styles parse successfully; the converter normalizes output
    // attribute values to double quotes regardless of the source quote style.
    let input =
        fast_template(r#"<template><h1 title='{{title}}' data-id="fixed"></h1></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><h1 title="{{title}}" data-id="fixed"></h1></template>"#
    );
}

#[test]
fn webui_framework_is_deterministic() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><button @click="{select($e)}">{{item.name}}</button></f-repeat></template>"#,
    );
    let first = convert_template(&input, "webui-framework-prerelease").unwrap();
    let second = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(first, second);
}

#[test]
fn webui_framework_avatar_fixture_after_caller_adaptation() {
    // The source has already been adapted by the caller: the default slot
    // uses `w-ref`/`@slotchange` directly rather than `f-slotted`, since
    // `f-slotted` has no WebUI Framework equivalent and is stripped (with a
    // warning) by this target.
    let input = r#"<f-template name="fast-avatar" shadowrootmode="open"><template><div class="link"><slot w-ref="{defaultSlot}" @slotchange="{syncSlottedDefaults()}"></slot></div></template></f-template>"#;
    let output = convert_template(input, "webui-framework-prerelease").unwrap();

    assert!(output
        .output
        .contains(r#"<template shadowrootmode="open">"#));
    assert!(output.output.contains(r#"w-ref="{defaultSlot}""#));
    assert!(output
        .output
        .contains(r#"@slotchange="{syncSlottedDefaults()}""#));
    assert!(!output.output.contains("<f-template"));
    assert!(!output.output.contains("f-ref"));
    assert!(!output.output.contains("f-slotted"));
    assert!(!output.output.contains("f-children"));
    assert!(!output.output.contains("$e"));
    assert!(!output.output.contains("$c"));
    assert!(output.warnings.is_empty());
}

#[test]
fn webui_framework_raw_text_script_content_is_not_rewritten() {
    let input = fast_template(
        r#"<template><script>const msg = "f-repeat and {{not a binding in js}}";</script></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><script>const msg = "f-repeat and {{not a binding in js}}";</script></template>"#
    );
}

#[test]
fn webui_framework_preserves_uppercase_tag_and_attribute_case() {
    // The converter is case-sensitive: directive keywords (`f-repeat`,
    // `f-when`, `f-ref`, …) are only recognized in lowercase. An uppercase
    // tag/attribute is treated as an ordinary element and its case is
    // preserved rather than rewritten.
    let input = fast_template(r#"<template><DIV CLASS="x">{{title}}</DIV></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><DIV CLASS="x">{{title}}</DIV></template>"#
    );
}

// ---------------------------------------------------------------------------
// `f-slotted` / `f-children`: stripped with a warning rather than rejected
// ---------------------------------------------------------------------------

#[test]
fn webui_framework_strips_f_slotted_with_warning() {
    let input = fast_template(r#"<template><slot f-slotted="{x}"></slot></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(output.output, r#"<template><slot></slot></template>"#);
    assert_eq!(output.warnings.len(), 1);
    assert!(matches!(
        &output.warnings[0],
        ConvertWarning::StrippedUnsupportedDirective { directive, .. } if directive == "f-slotted"
    ));
    assert!(output.warnings[0].to_string().contains("f-slotted"));
}

#[test]
fn webui_framework_strips_f_children_with_warning() {
    let input = fast_template(r#"<template><div f-children="{x}"></div></template>"#);
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(output.output, r#"<template><div></div></template>"#);
    assert_eq!(output.warnings.len(), 1);
    assert!(matches!(
        &output.warnings[0],
        ConvertWarning::StrippedUnsupportedDirective { directive, .. } if directive == "f-children"
    ));
}

#[test]
fn webui_framework_strips_multiple_unsupported_directives_with_one_warning_each() {
    let input = fast_template(
        r#"<template><slot f-slotted="{x}"></slot><div f-children="{y}"></div></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><slot></slot><div></div></template>"#
    );
    assert_eq!(output.warnings.len(), 2);
}

#[test]
fn webui_framework_strips_f_slotted_alongside_other_attributes() {
    let input = fast_template(
        r#"<template><slot class="default" f-slotted="{x}" id="s"></slot></template>"#,
    );
    let output = convert_template(&input, "webui-framework-prerelease").unwrap();

    assert_eq!(
        output.output,
        r#"<template><slot class="default" id="s"></slot></template>"#
    );
    assert_eq!(output.warnings.len(), 1);
}
