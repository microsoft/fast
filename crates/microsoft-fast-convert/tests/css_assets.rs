use microsoft_fast_convert::{analyze_stylesheet, CssReferenceKind, CssReferenceSyntax};

#[test]
fn finds_fetching_references_without_matching_comments_strings_or_preludes() {
    let css = r#"
        @namespace svg url("https://www.w3.org/2000/svg");
        @document url("https://example.com") {
            a { background: URL("./one.png"); }
        }
        /* url("./comment.png") */
        .card {
            content: 'url("./string.png")';
            mask: url(./check\20 mark.svg);
            background: cross-fade(url("./two.png"), linear-gradient(red, blue));
            a:hover { cursor: url("./grab.cur") 8 8, grab }
        }
    "#;
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(
        result
            .references
            .iter()
            .map(|reference| reference.url.as_str())
            .collect::<Vec<_>>(),
        ["./one.png", "./check mark.svg", "./two.png", "./grab.cur"]
    );
    assert_eq!(result.namespaces.len(), 1);
}

#[test]
fn classifies_special_constructs_and_only_image_set_candidate_strings() {
    let css = r#"
        @import "./base.css" layer(controls.base) supports(display: grid) screen and (min-width: 40rem);
        @font-face { src: local("Example"), url("./font.woff2") format("woff2") tech(variations) }
        a {
            background: image-set("one.png" 1x, url("two.png") 2x type("image/png"), linear-gradient(red,blue) 3x);
            mask: -webkit-image-set("legacy.png" 1x);
            --image: url("./unresolved.svg");
        }
    "#;
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(
        result
            .references
            .iter()
            .map(|reference| reference.kind)
            .collect::<Vec<_>>(),
        [
            CssReferenceKind::Import,
            CssReferenceKind::Font,
            CssReferenceKind::ImageSet,
            CssReferenceKind::ImageSet,
            CssReferenceKind::ImageSet,
            CssReferenceKind::CustomProperty,
        ]
    );
    let import = &result.imports[0];
    assert_eq!(import.layer.as_deref(), Some("controls.base"));
    assert_eq!(import.supports.as_deref(), Some("(display: grid)"));
    assert_eq!(import.media, "screen and (min-width: 40rem)");
    assert!(import.valid_position);
    assert_eq!(result.references[2].syntax, CssReferenceSyntax::String);
    assert_eq!(result.references[3].syntax, CssReferenceSyntax::Url);
}

#[test]
fn preserves_utf16_spans_and_authored_locations() {
    let css = "/*😀*/\r\n.card { background: url(\"./图.png\"); }";
    let result = analyze_stylesheet(css).unwrap();
    let reference = &result.references[0];
    let units: Vec<_> = css.encode_utf16().collect();
    assert_eq!(
        String::from_utf16(&units[reference.span.start..reference.span.end]).unwrap(),
        "url(\"./图.png\")"
    );
    assert_eq!(reference.line, 2);
    assert_eq!(reference.column, 21);
}

#[test]
fn detects_import_positions_and_rejects_malformed_or_excessive_nesting() {
    let result =
        analyze_stylesheet("@layer reset; @import 'a.css'; a {} @import 'b.css';").unwrap();
    assert!(result.imports[0].valid_position);
    assert!(!result.imports[1].valid_position);
    for source in [
        "a { background: url('bad\n') }",
        "a {",
        "@import 'a.css' layer(foo,bar);",
    ] {
        assert!(analyze_stylesheet(source).is_err(), "{source}");
    }
    let nested = format!("a {{ x: {}1{}; }}", "f(".repeat(130), ")".repeat(130));
    assert!(analyze_stylesheet(&nested).is_err());
}
