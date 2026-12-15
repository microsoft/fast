use microsoft_fast_build::{prepare_template_input, ErrorLocation, RenderError};

#[test]
fn preparation_preserves_legacy_unwrapped_publisher_content() {
    let html = "<f-template name='my-action'> <p>{{message}}</p> </f-template>";
    let result = prepare_template_input(html, "my-action", None, None).unwrap();
    assert_eq!(result.html, html);
    assert_eq!(
        &result.html[result.content_offset..],
        "<p>{{message}}</p> </f-template>"
    );
}

#[test]
fn identity_is_required_unless_mapping_is_explicit() {
    let html = "<!-- 🙂 -->\r\n<f-template name='library-action'><template>\
        <library-icon></library-icon>{{styles}}</template></f-template>";
    let error = prepare_template_input(html, "product-action", None, None).unwrap_err();
    assert!(matches!(
        error.kind(),
        RenderError::InvalidTemplateMetadata { .. }
    ));
    assert_eq!(error.location().unwrap().line, 2);
    assert!(error.to_string().contains("library-action"));
    let result =
        prepare_template_input(html, "product-action", Some("library-action"), None).unwrap();
    assert!(result
        .html
        .starts_with("<f-template name='product-action'>"));
    assert!(result
        .html
        .contains("<library-icon></library-icon>{{styles}}"));
    assert_eq!(
        result.source_offset,
        "<!-- 🙂 -->\r\n".encode_utf16().count()
    );
    assert_eq!(result.edits.len(), 1);
    let edit = &result.edits[0];
    let units: Vec<_> = html.encode_utf16().collect();
    assert_eq!(
        String::from_utf16(&units[edit.start..edit.end]).unwrap(),
        "library-action"
    );
    assert_eq!(
        &result.html[result.content_offset..],
        "<library-icon></library-icon>{{styles}}</template></f-template>"
    );
}

#[test]
fn placeholder_is_explicit_standalone_text_not_attributes_or_literals() {
    let html = r#"<f-template name="library-action"><template>
        {{ styles }}
        <span title="{{styles}}">label {{styles}}</span>
        <!-- {{styles}} -->
        <script>{{styles}}</script><style>{{styles}}</style>
        <textarea>{{styles}}</textarea><code>{{styles}}</code>
        <template><library-icon></library-icon></template>
    </template></f-template>"#;
    let untouched = prepare_template_input(html, "library-action", None, None).unwrap();
    assert_eq!(untouched.html, html);
    let result = prepare_template_input(
        html,
        "product-action",
        Some("library-action"),
        Some("styles"),
    )
    .unwrap();
    assert!(!result.html.contains("{{ styles }}"));
    for literal in [
        r#"title="{{styles}}""#,
        "label {{styles}}",
        "<!-- {{styles}} -->",
        "<script>{{styles}}</script>",
        "<style>{{styles}}</style>",
        "<textarea>{{styles}}</textarea>",
        "<code>{{styles}}</code>",
        "<library-icon></library-icon>",
    ] {
        assert!(result.html.contains(literal), "{literal}");
    }
}

#[test]
fn absent_ambiguous_and_non_text_placeholders_fail() {
    for content in [
        r#"<span title="{{styles}}"></span>"#,
        "<!-- {{styles}} -->",
        "<script>{{styles}}</script>",
        "<style>{{styles}}</style>",
        "<code>{{styles}}</code>",
        "{{{styles}}}",
        "prefix {{styles}}",
        "{{styles}}<i></i>{{ styles }}",
        "&#123;&#123;styles&#125;&#125;",
    ] {
        let html =
            format!("<f-template name='my-action'><template>{content}</template></f-template>");
        let error = prepare_template_input(&html, "my-action", None, Some("styles")).unwrap_err();
        assert!(
            error.to_string().contains("exactly one standalone"),
            "{content}: {error}"
        );
    }
}

#[test]
fn selection_ignores_fake_publishers_and_never_renames_nested_definitions() {
    let html = r#"<!-- <f-template name="fake-action"></f-template> -->
        <f-template name="library-action"><template>
        <script>"<f-template name='fake-action'>"</script>
        </template></f-template>"#;
    let result =
        prepare_template_input(html, "product-action", Some("library-action"), None).unwrap();
    assert!(result
        .html
        .starts_with(r#"<f-template name="product-action">"#));
    assert!(result.html.contains("<f-template name='fake-action'>"));
    let nested = "<f-template name='library-action'><template>\
        <f-template name='nested-action'><template></template></f-template>\
        </template></f-template>";
    assert!(matches!(
        prepare_template_input(nested, "product-action", Some("library-action"), None)
            .unwrap_err()
            .kind(),
        RenderError::MultipleFTemplates { .. }
    ));
}

#[test]
fn decoded_publisher_identity_and_original_offsets_are_retained() {
    let html = "<f-template name=\"library&#45;action\"><template>{{styles}}\
        <p>{{message}}</p></template></f-template>";
    let result = prepare_template_input(
        html,
        "my-longer-product-action",
        Some("library-action"),
        Some("styles"),
    )
    .unwrap();
    assert!(result
        .html
        .starts_with("<f-template name=\"my-longer-product-action\">"));
    assert!(!result.html.contains("{{styles}}"));
    assert!(result.html.contains("{{message}}"));
    assert_eq!(result.edits.len(), 2);
    assert!(result.edits[0].end <= result.edits[1].start);
}

#[test]
fn rust_rebases_document_and_trimmed_content_diagnostics_after_all_preparation_edits() {
    let html = "<!--😀-->\r\n<f-template name='library-action'>\r\n<template>\r\n{{styles}}\r\n<p>😀{{message}}</p>\r\n</template></f-template>";
    let prepared = prepare_template_input(
        html,
        "my-much-longer-product-action",
        Some("library-action"),
        Some("styles"),
    )
    .unwrap();
    for (line, content) in [(4, false), (1, true)] {
        let span = prepared
            .map_location(
                ErrorLocation {
                    line,
                    column: 6,
                    length: 11,
                },
                content,
            )
            .unwrap();
        assert_eq!((span.start.line, span.start.column), (5, 6));
        assert_eq!((span.end.line, span.end.column), (5, 17));
        assert_eq!(
            span.start.offset,
            html[..html.find("{{message}}").unwrap()]
                .encode_utf16()
                .count()
        );
    }
}

#[test]
fn diagnostics_inside_an_expanded_identity_map_to_the_original_attribute() {
    let html = "<!--😀-->\r<f-template name='lib-action'><template>x</template></f-template>";
    let prepared = prepare_template_input(
        html,
        "my-much-longer-product-action",
        Some("lib-action"),
        None,
    )
    .unwrap();
    let span = prepared
        .map_location(
            ErrorLocation {
                line: 1,
                column: 21,
                length: 3,
            },
            false,
        )
        .unwrap();
    assert_eq!((span.start.line, span.start.column), (2, 19));
    assert_eq!(span.start, span.end);
}

#[test]
fn mapping_rejects_out_of_range_coordinates_and_partial_surrogates() {
    let prepared = prepare_template_input(
        "<f-template name='my-action'><template>😀</template></f-template>",
        "my-action",
        None,
        None,
    )
    .unwrap();
    for location in [
        ErrorLocation {
            line: 0,
            column: 1,
            length: 0,
        },
        ErrorLocation {
            line: 1,
            column: 999,
            length: 0,
        },
        ErrorLocation {
            line: 1,
            column: 1,
            length: usize::MAX,
        },
        ErrorLocation {
            line: 1,
            column: 1,
            length: 1,
        },
    ] {
        assert!(prepared.map_location(location, true).is_err());
    }
}
