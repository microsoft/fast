use microsoft_fast_convert::{
    CssAssetProcessor, CssDiagnostic, CssProcessingStep, CssResourceResponse,
};

fn process(
    source: &str,
    resources: &[(&str, &str, &str, &str)],
) -> (String, Vec<CssDiagnostic>, Vec<String>) {
    let mut processor = CssAssetProcessor::new("/styles/card.css".into(), source.into()).unwrap();
    let mut step = processor.advance(None).unwrap();
    let mut reads = Vec::new();
    loop {
        let response = match step {
            CssProcessingStep::Resolve {
                filename,
                reference,
            } => {
                assert_eq!(filename, "/styles/card.css");
                match resources
                    .iter()
                    .find(|resource| resource.0 == reference.url)
                {
                    Some((_, id, extension, _)) => CssResourceResponse::Resolved {
                        id: (*id).into(),
                        extension: (*extension).into(),
                    },
                    None => CssResourceResponse::Missing,
                }
            }
            CssProcessingStep::ReadAsset { id, .. } => {
                let resource = resources.iter().find(|resource| resource.1 == id).unwrap();
                reads.push(id);
                CssResourceResponse::Content {
                    content: resource.3.into(),
                }
            }
            CssProcessingStep::Complete { css, warnings } => return (css, warnings, reads),
        };
        step = processor.advance(Some(response)).unwrap();
    }
}

#[test]
fn rust_owns_mime_data_uri_edits_and_request_local_alias_caching() {
    let source = "/*😀*/\r\n图 { mask: url(\"./图.svg\"); cursor: url(./alias.SVG) 1 1, auto; }";
    let (css, warnings, reads) = process(
        source,
        &[
            ("./图.svg", "/asset.svg", ".svg", "AP8="),
            ("./alias.SVG", "/asset.svg", ".SVG", "AP8="),
        ],
    );
    assert_eq!(css, "/*😀*/\r\n图 { mask: url(\"data:image/svg+xml;base64,AP8=\"); cursor: url(\"data:image/svg+xml;base64,AP8=\") 1 1, auto; }");
    assert!(warnings.is_empty());
    assert_eq!(reads, ["/asset.svg"]);
}

#[test]
fn rust_preserves_ambiguous_values_and_returns_authored_diagnostics_without_reading() {
    let source = "/*😀*/\r\na { --mask: url(./one.svg); a: url(./one.svg#x); b: url(./other.xyz); c: url(https://example.com/a.svg); d: url(/one.svg); }";
    let (css, warnings, reads) = process(
        source,
        &[
            ("./one.svg", "/one.svg", ".svg", ""),
            ("./one.svg#x", "/one.svg", ".svg", ""),
            ("./other.xyz", "/other.xyz", ".xyz", ""),
        ],
    );
    assert_eq!(css, source);
    assert!(reads.is_empty());
    assert_eq!(
        warnings
            .iter()
            .map(|warning| warning.code)
            .collect::<Vec<_>>(),
        [
            "custom-property-url",
            "asset-url-suffix",
            "unsupported-asset-type"
        ]
    );
    assert_eq!(warnings[0].filename, "/styles/card.css");
    assert_eq!((warnings[0].line, warnings[0].column), (2, 13));
    assert_eq!(warnings[0].url.as_deref(), Some("./one.svg"));
}

#[test]
fn rust_replaces_image_set_candidates_without_touching_selection_metadata() {
    let source = r#"a { background: image-set("one.png" 1x, url(two.png) 2x type("image/png"), linear-gradient(red, blue) 3x); }"#;
    let (css, warnings, reads) = process(
        source,
        &[
            ("one.png", "/one.png", ".png", "AA=="),
            ("two.png", "/two.png", ".png", "AQ=="),
        ],
    );
    assert_eq!(
        css,
        r#"a { background: image-set("data:image/png;base64,AA==" 1x, url("data:image/png;base64,AQ==") 2x type("image/png"), linear-gradient(red, blue) 3x); }"#
    );
    assert!(warnings.is_empty());
    assert_eq!(reads, ["/one.png", "/two.png"]);
}

#[test]
fn rust_selects_font_mimes_only_in_font_source_contexts() {
    let source = r#"@font-face { src: local("Example"), url(font.WOFF2) format("woff2") tech(variations), url(fallback.otf); font-weight: 100 900; } a { mask: url(font.WOFF2) }"#;
    let (css, warnings, reads) = process(
        source,
        &[
            ("font.WOFF2", "/font.woff2", ".WOFF2", "AA=="),
            ("fallback.otf", "/fallback.otf", ".otf", "AQ=="),
        ],
    );
    assert_eq!(
        css,
        r#"@font-face { src: local("Example"), url("data:font/woff2;base64,AA==") format("woff2") tech(variations), url("data:font/otf;base64,AQ=="); font-weight: 100 900; } a { mask: url(font.WOFF2) }"#
    );
    assert_eq!(warnings[0].code, "unsupported-asset-type");
    assert_eq!(reads, ["/font.woff2", "/fallback.otf"]);
}

#[test]
fn invalid_url_resolution_is_a_rust_diagnostic_and_does_not_change_source() {
    let source = "a { mask: url(./bad%FF.svg) }";
    let mut processor = CssAssetProcessor::new("card.css".into(), source.into()).unwrap();
    assert!(matches!(
        processor.advance(None).unwrap(),
        CssProcessingStep::Resolve { .. }
    ));
    let CssProcessingStep::Complete { css, warnings } = processor
        .advance(Some(CssResourceResponse::InvalidUrl))
        .unwrap()
    else {
        panic!("expected completion")
    };
    assert_eq!(css, source);
    assert_eq!(warnings[0].code, "invalid-asset-url");
}

#[test]
fn rejects_mismatched_host_responses_and_non_base64_payloads() {
    let mut processor =
        CssAssetProcessor::new("card.css".into(), "a{x:url(a.png)}".into()).unwrap();
    processor.advance(None).unwrap();
    assert_eq!(
        processor
            .advance(Some(CssResourceResponse::Content {
                content: "AA==".into()
            }))
            .unwrap_err()
            .code,
        "invalid-css-response"
    );
    let mut processor =
        CssAssetProcessor::new("card.css".into(), "a{x:url(a.png)}".into()).unwrap();
    processor.advance(None).unwrap();
    processor
        .advance(Some(CssResourceResponse::Resolved {
            id: "a.png".into(),
            extension: ".png".into(),
        }))
        .unwrap();
    assert_eq!(
        processor
            .advance(Some(CssResourceResponse::Content {
                content: "\");bad".into()
            }))
            .unwrap_err()
            .code,
        "invalid-css-response"
    );
}
