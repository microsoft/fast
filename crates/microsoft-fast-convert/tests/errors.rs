use microsoft_fast_convert::{
    convert_template, convert_template_with_options, ConvertError, ConvertOptions,
};

fn fast_template(inner: &str) -> String {
    format!(r#"<f-template name="my-element">{inner}</f-template>"#)
}

#[test]
fn unknown_syntax_lists_accepted_values() {
    let err = convert_template("", "unknown").unwrap_err();
    assert!(matches!(err, ConvertError::UnsupportedSyntax { .. }));
    assert!(err.to_string().contains("webui-prerelease"));
    assert!(err.to_string().contains("fast-v3-ts"));
}

#[test]
fn structured_error_locations_rebase_nested_utf16_source_windows() {
    let input = "\r\n<f-template name=\"card\">\r\n\
        <template><f-when value=\"{{shown}}\">\r\n\
        \u{1f600}\t<f-unknown></f-unknown></f-when></template></f-template>";
    for syntax in [
        "webui-prerelease",
        "fast-v3-ts",
        "webui-framework-prerelease",
    ] {
        let error = convert_template(input, syntax).unwrap_err();
        assert_eq!(error.code(), "unsupported-f-element");
        assert_eq!(error.template_name(), Some("card"));
        assert_eq!(
            error.location(),
            Some(microsoft_fast_convert::ErrorLocation {
                line: 4,
                column: 4,
                length: "<f-unknown>".len(),
            })
        );
    }
}

#[test]
fn missing_f_template_is_rejected() {
    let err = convert_template("<template></template>", "webui-prerelease").unwrap_err();
    assert!(matches!(err, ConvertError::MissingFTemplate));
}

#[test]
fn multiple_f_templates_are_rejected() {
    let err = convert_template(
        r#"<f-template name="one"><template></template></f-template><f-template name="two"><template></template></f-template>"#,
        "webui-prerelease",
    )
    .unwrap_err();
    assert!(matches!(
        err.kind(),
        ConvertError::MultipleFTemplates { count: 2 }
    ));
}

#[test]
fn empty_f_template_name_is_rejected() {
    let err = convert_template(
        r#"<f-template name=""><template></template></f-template>"#,
        "webui-prerelease",
    )
    .unwrap_err();
    assert!(matches!(err.kind(), ConvertError::EmptyFTemplateName));
}

#[test]
fn missing_inner_template_is_rejected() {
    let err = convert_template(
        r#"<f-template name="my-element"><span></span></f-template>"#,
        "webui-prerelease",
    )
    .unwrap_err();
    assert!(matches!(err.kind(), ConvertError::MissingInnerTemplate));
}

#[test]
fn multiple_inner_templates_are_rejected() {
    let err = convert_template(
        r#"<f-template name="my-element"><template></template><template></template></f-template>"#,
        "webui-prerelease",
    )
    .unwrap_err();
    assert!(matches!(
        err.kind(),
        ConvertError::MultipleInnerTemplates { count: 2 }
    ));
}

#[test]
fn invalid_repeat_value_is_rejected() {
    let input = fast_template(r#"<template><f-repeat value="{{items}}"></f-repeat></template>"#);
    let err = convert_template(&input, "webui-prerelease").unwrap_err();
    assert!(matches!(err, ConvertError::InvalidRepeatExpression { .. }));
}

#[test]
fn invalid_repeat_key_path_is_rejected() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}" key="item..id"></f-repeat></template>"#,
    );
    let err = convert_template(&input, "fast-v3-ts").unwrap_err();
    assert!(matches!(err, ConvertError::UnsupportedExpression { .. }));
    assert!(err.to_string().contains("item property path"));
}

#[test]
fn missing_when_value_is_rejected() {
    let input = fast_template(r#"<template><f-when>Shown</f-when></template>"#);
    let err = convert_template(&input, "fast-v3-ts").unwrap_err();
    assert!(matches!(err, ConvertError::MissingValueAttribute { .. }));
}

#[test]
fn unsupported_f_attribute_is_rejected() {
    let input = fast_template(r#"<template><span f-unknown="value"></span></template>"#);
    let err = convert_template(&input, "fast-v3-ts").unwrap_err();
    assert!(matches!(err, ConvertError::UnsupportedFAttribute { .. }));
}

#[test]
fn invalid_node_directive_filters_are_rejected() {
    for attribute in ["f-slotted", "f-children"] {
        for value in [
            "{items filter custom()}",
            "{items filter elements(}",
            "{items filter elements(li) trailing}",
            "{ filter elements()}",
        ] {
            let input = fast_template(&format!(
                r#"<template><slot {attribute}="{value}"></slot></template>"#
            ));
            let error = convert_template(&input, "fast-v3-ts").unwrap_err();
            assert!(matches!(
                error.kind(),
                ConvertError::UnsupportedFAttribute { attribute: name, .. } if name == attribute
            ));
        }
    }

    let input =
        fast_template(r#"<template><div f-ref="{items filter elements()}"></div></template>"#);
    let error = convert_template(&input, "fast-v3-ts").unwrap_err();
    assert!(matches!(
        error.kind(),
        ConvertError::UnsupportedFAttribute { attribute, .. } if attribute == "f-ref"
    ));
}

#[test]
fn unsupported_expression_function_call_is_rejected() {
    let input = fast_template(r#"<template>{{formatName(name)}}</template>"#);
    let err = convert_template(&input, "fast-v3-ts").unwrap_err();
    assert!(matches!(err, ConvertError::UnsupportedExpression { .. }));
}

#[test]
fn malformed_unescaped_content_is_rejected() {
    for (body, code) in [
        ("{{{markup", "unclosed-binding"),
        ("{{{ }}}", "empty-binding"),
    ] {
        let error = convert_template(
            &fast_template(&format!("<template>{body}</template>")),
            "fast-v3-ts",
        )
        .unwrap_err();
        assert_eq!(error.code(), code);
    }
}

#[test]
fn ancestor_alias_inside_repeat_is_rejected() {
    let input = fast_template(
        r#"<template><f-repeat value="{{item in items}}"><f-repeat value="{{child in item.children}}"><span>{{item.title}}</span></f-repeat></f-repeat></template>"#,
    );
    let err = convert_template(&input, "fast-v3-ts").unwrap_err();
    assert!(matches!(err, ConvertError::UnsupportedExpression { .. }));
}

#[test]
fn type_source_is_rejected_for_webui_syntax() {
    let input = fast_template(r#"<template><span></span></template>"#);
    let options = ConvertOptions {
        type_source: Some("MyElement".to_string()),
        type_source_import: None,
        ..ConvertOptions::default()
    };
    let err = convert_template_with_options(&input, "webui-prerelease", &options).unwrap_err();
    assert!(matches!(
        err,
        ConvertError::TypeSourceUnsupportedForSyntax { .. }
    ));
    assert!(err.to_string().contains("webui-prerelease"));
}

#[test]
fn type_source_import_without_type_source_is_rejected() {
    let input = fast_template(r#"<template><span></span></template>"#);
    let options = ConvertOptions {
        type_source: None,
        type_source_import: Some("./my-element.js".to_string()),
        ..ConvertOptions::default()
    };
    let err = convert_template_with_options(&input, "fast-v3-ts", &options).unwrap_err();
    assert!(matches!(
        err,
        ConvertError::TypeSourceImportRequiresTypeSource
    ));
}

#[test]
fn invalid_type_source_is_rejected() {
    let input = fast_template(r#"<template><span></span></template>"#);
    let options = ConvertOptions {
        type_source: Some("My Element<T>".to_string()),
        type_source_import: None,
        ..ConvertOptions::default()
    };
    let err = convert_template_with_options(&input, "fast-v3-ts", &options).unwrap_err();
    assert!(matches!(err, ConvertError::InvalidTypeSource { .. }));
}

// ---------------------------------------------------------------------------
// `webui-framework-prerelease` target
//
// `f-slotted`/`f-children` are intentionally *not* tested here: they are
// stripped with a warning rather than rejected (see `tests/conversions.rs`).
// Every other unsupported construct below remains a hard error.
// ---------------------------------------------------------------------------

#[test]
fn webui_framework_unsupported_publisher_attribute_is_rejected() {
    let input = r#"<f-template name="my-element" data-extra="value"><template><span></span></template></f-template>"#.to_string();
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::UnsupportedPublisherAttribute { ref attribute, .. } if attribute == "data-extra"
    ));
}

#[test]
fn webui_framework_conflicting_shadow_root_mode_is_rejected() {
    let input = r#"<f-template name="my-element" shadowrootmode="open"><template shadowrootmode="closed"><span></span></template></f-template>"#.to_string();
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::ConflictingShadowRootMode { .. }
    ));
}

#[test]
fn webui_framework_non_braced_f_ref_is_rejected() {
    let input = fast_template(r#"<template><input f-ref="input" /></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::InvalidAttributeValue { ref attribute, .. } if attribute == "f-ref"
    ));
}

#[test]
fn webui_framework_event_context_c_is_rejected() {
    let input = fast_template(r#"<template><button @click="{select($c)}"></button></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::UnsupportedEventContext { ref value, .. } if value == "$c"
    ));
}

#[test]
fn webui_framework_event_context_traversal_is_rejected() {
    let input =
        fast_template(r#"<template><button @click="{select($c.parent)}"></button></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::UnsupportedEventContext { ref value, .. } if value == "$c.parent"
    ));

    let input =
        fast_template(r#"<template><button @click="{select($e.target)}"></button></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::UnsupportedEventContext { ref value, .. } if value == "$e.target"
    ));
}

#[test]
fn webui_framework_unknown_f_element_is_rejected() {
    let input = fast_template(r#"<template><f-mystery></f-mystery></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(err, ConvertError::UnsupportedFElement { ref tag, .. } if tag == "f-mystery"));
}

#[test]
fn webui_framework_unknown_f_attribute_is_rejected() {
    let input = fast_template(r#"<template><span f-unknown="value"></span></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(
        err,
        ConvertError::UnsupportedFAttribute { ref attribute, .. } if attribute == "f-unknown"
    ));
}

#[test]
fn webui_framework_unclosed_binding_is_rejected() {
    let input = fast_template(r#"<template><span>{{title</span></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(err, ConvertError::UnclosedBinding { .. }));
}

#[test]
fn webui_framework_empty_binding_is_rejected() {
    let input = fast_template(r#"<template><span>{{}}</span></template>"#);
    let err = convert_template(&input, "webui-framework-prerelease").unwrap_err();
    assert!(matches!(err, ConvertError::EmptyBinding { .. }));
}
#[test]
fn rejects_mixed_case_fast_directives_without_normalizing_html() {
    for body in [
        r#"<F-WHEN value="{{show}}">x</F-WHEN>"#,
        r#"<f-Repeat value="{{item in items}}">{{item}}</f-Repeat>"#,
        r#"<div F-REF="{root}"></div>"#,
        r#"<slot f-Slotted="{nodes}"></slot>"#,
        r#"<div F-CHILDREN="{nodes}"></div>"#,
        r#"<f-when VALUE="{{show}}">x</f-when>"#,
    ] {
        let error = convert_template(
            &fast_template(&format!("<template>{body}</template>")),
            "fast-v3-ts",
        )
        .unwrap_err();
        assert_eq!(error.code(), "invalid-directive-casing", "{body}");
        assert!(error.location().is_some(), "{body}");
    }
    convert_template(&fast_template(
        r#"<template><!-- <F-WHEN> --><style>.x { content: "<F-WHEN>"; }</style><script>const text = "<F-WHEN>";</script><svg viewBox="0 0 1 1"></svg><DIV TITLE="valid"></DIV></template>"#
    ), "fast-v3-ts").unwrap();
}
