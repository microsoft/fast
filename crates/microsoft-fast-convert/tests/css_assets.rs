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

#[test]
fn decodes_escaped_names_urls_and_import_keywords() {
    let css = r#"
        @\69mport u\72l("./base\2e css") l\61yer(controls.base);
        @font\2d face { s\72 c: u\72l(./font\2e woff2) }
        a {
            background: IMAGE\2d SET("./one\2e png" 1x, u\72l(./two.png) 2x);
            mask: url(./check\ mark\).svg);
        }
    "#;
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(
        result
            .references
            .iter()
            .map(|reference| (reference.kind, reference.url.as_str()))
            .collect::<Vec<_>>(),
        [
            (CssReferenceKind::Import, "./base.css"),
            (CssReferenceKind::Font, "./font.woff2"),
            (CssReferenceKind::ImageSet, "./one.png"),
            (CssReferenceKind::ImageSet, "./two.png"),
            (CssReferenceKind::Url, "./check mark).svg"),
        ]
    );
    assert_eq!(result.imports[0].layer.as_deref(), Some("controls.base"));
    let units: Vec<_> = css.encode_utf16().collect();
    for reference in result.references {
        let token = String::from_utf16(&units[reference.span.start..reference.span.end]).unwrap();
        assert!(
            token.starts_with("u\\72l(") || token.starts_with('"') || token.starts_with("url("),
            "{token}"
        );
    }
}

#[test]
fn keeps_hashes_dimensions_and_non_url_function_names_distinct() {
    let css = r#"
        #url("selector.png") {
            a: #url("hash.png");
            b: 1url("integer.png");
            c: -.5url("decimal.png");
            d: +1.25e-3url("exponent.png");
            e: 2u\72l("dimension.png");
            f: --url("custom.png");
            g: éurl("unicode.png");
            h: url ("separated.png");
            i: url/**/("comment-separated.png");
            j: url(real.png);
        }
    "#;
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(result.references.len(), 1);
    assert_eq!(result.references[0].url, "real.png");
}

#[test]
fn distinguishes_comments_strings_and_unquoted_url_contents() {
    let css = r#"
        <!--
        /* url(comment.png) */
        a {
            content: "url(string.png) /* not a comment */ }";
            border-image: /*/url(hidden.png)*/;
            background: url( /*literal*/asset.png );
            mask: url( "quoted/*literal*/asset.png" /* comment */ );
        }
        -->
        /* unterminated comments extend to EOF
    "#;
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(
        result
            .references
            .iter()
            .map(|reference| reference.url.as_str())
            .collect::<Vec<_>>(),
        ["/*literal*/asset.png", "quoted/*literal*/asset.png"]
    );
}

#[test]
fn handles_string_continuations_hex_terminators_and_invalid_code_points() {
    let css = "a { a: url(\"one\\\r\ntwo\\\nthree\\\u{c}four.png\"); \
        b: url(\"\\000061 b\\63\r\nd.png\"); \
        c: url(\\0 \\d800 \\110000 \0.png); \
        d: url(\"\\1f600 .png\"); }";
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(
        result
            .references
            .iter()
            .map(|reference| reference.url.as_str())
            .collect::<Vec<_>>(),
        ["onetwothreefour.png", "abcd.png", "����.png", "😀.png"]
    );
}

#[test]
fn preserves_nested_group_and_condition_boundaries() {
    let css = r#"
        @import url("./base.css") layer(controls.base)
            supports((display: grid) and (not (color: red))) screen and (width > 10px);
        @media (width > 10px) {
            a[data-value="url(selector.png)"] {
                --theme: { background: url(custom.png); nested: [url(other.png)] };
                background: cross-fade(image-set("one.png" 1x), url(two.png));
            }
        }
    "#;
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(
        result.imports[0].supports.as_deref(),
        Some("(display: grid) and (not (color: red))")
    );
    assert_eq!(result.imports[0].media, "screen and (width > 10px)");
    assert_eq!(
        result
            .references
            .iter()
            .map(|reference| (reference.kind, reference.url.as_str()))
            .collect::<Vec<_>>(),
        [
            (CssReferenceKind::Import, "./base.css"),
            (CssReferenceKind::CustomProperty, "custom.png"),
            (CssReferenceKind::CustomProperty, "other.png"),
            (CssReferenceKind::ImageSet, "one.png"),
            (CssReferenceKind::Url, "two.png"),
        ]
    );
}

#[test]
fn rejects_bad_urls_strings_and_mismatched_closers_at_authored_locations() {
    for source in [
        "a{x:url(unescaped space.png)}",
        "a{x:url(bad\"quote.png)}",
        "a{x:url(bad'quote.png)}",
        "a{x:url(nested(open.png))}",
        "a{x:url(bad\\\nline.png)}",
        "a{x:url(bad\u{7f}.png)}",
        "a{x:'bad\rline'}",
        "a{x:'bad\u{c}line'}",
        "a{x:f([)]);}",
        "a{x:f([1)}",
        "a{x:'unterminated}",
        "a{x:url(unterminated}",
        "a{x:1}}",
    ] {
        assert!(analyze_stylesheet(source).is_err(), "{source}");
    }
    let failure = analyze_stylesheet("/*😀*/\r\n.a {\n  mask: url(bad name.png)\n}").unwrap_err();
    assert_eq!((failure.line, failure.column), (3, 9));
}

#[test]
fn preserves_utf16_ranges_after_multibyte_names_and_escaped_line_breaks() {
    let css = "/*😀*/\r\n.图 {\r mask: U\\52L(\"./😀\\\r\n图.png\");\u{c}x: url(two.png); }";
    let result = analyze_stylesheet(css).unwrap();
    assert_eq!(result.references[0].url, "./😀图.png");
    assert_eq!(
        (result.references[0].line, result.references[0].column),
        (3, 8)
    );
    assert_eq!(result.references[1].line, 5);
    let units: Vec<_> = css.encode_utf16().collect();
    assert_eq!(
        String::from_utf16(&units[result.references[0].span.start..result.references[0].span.end])
            .unwrap(),
        "U\\52L(\"./😀\\\r\n图.png\")"
    );
}
