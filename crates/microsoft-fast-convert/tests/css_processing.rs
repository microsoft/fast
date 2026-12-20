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
            CssProcessingStep::ReadStylesheet { .. } => panic!("imports were not enabled"),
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

fn imports(
    source: &str,
    files: &[(&str, &str)],
) -> Result<(String, Vec<CssDiagnostic>, Vec<String>), CssDiagnostic> {
    let mut processor = CssAssetProcessor::with_imports("root.css".into(), source.into(), true)?;
    let mut step = processor.advance(None)?;
    let mut reads = Vec::new();
    loop {
        let response = match step {
            CssProcessingStep::Resolve { reference, .. } => {
                match files.iter().find(|file| file.0 == reference.url) {
                    Some((id, _)) => CssResourceResponse::Resolved {
                        id: (*id).into(),
                        extension: if id.ends_with(".svg") { ".svg" } else { ".css" }.into(),
                    },
                    None => CssResourceResponse::Missing,
                }
            }
            CssProcessingStep::ReadStylesheet { id, .. }
            | CssProcessingStep::ReadAsset { id, .. } => {
                let source = files.iter().find(|file| file.0 == id).unwrap().1;
                reads.push(id);
                CssResourceResponse::Content {
                    content: source.into(),
                }
            }
            CssProcessingStep::Complete { css, warnings } => return Ok((css, warnings, reads)),
        };
        step = processor.advance(Some(response))?;
    }
}

#[test]
fn rust_flattens_repeated_imports_and_owns_condition_order_and_shared_asset_caching() {
    let (css, warnings, reads) = imports(
        "@import 'child.css' layer(theme) supports(display: grid) screen; @import 'child.css'; .root{}",
        &[("child.css", "@charset \"UTF-8\"; @import 'deep.css'; .child{mask:url(icon.svg)}"), ("deep.css", ".deep{}"), ("icon.svg", "AA==")],
    ).unwrap();
    assert!(css.starts_with("@layer theme {\n@supports (display: grid) {\n@media screen {\n "));
    assert!(!css.contains("@charset"));
    assert!(!css.contains("@import"));
    assert_eq!(css.matches(".deep{}").count(), 2);
    assert_eq!(css.matches("data:image/svg+xml;base64,AA==").count(), 2);
    assert_eq!(
        reads,
        ["child.css", "icon.svg", "deep.css", "child.css", "deep.css"]
    );
    assert!(warnings.is_empty());
}

#[test]
fn rust_rejects_import_semantic_changes_with_original_sources_and_chains() {
    for (root, child, code, filename) in [
        (
            "@import 'child.css'; @namespace svg 'urn:svg';",
            ".child{}",
            "css-import-namespace",
            "root.css",
        ),
        (
            "@import 'child.css';",
            "@namespace svg 'urn:svg';",
            "css-import-namespace",
            "child.css",
        ),
        (
            "@import 'child.css'; @import 'https://example.com/a.css';",
            ".child{}",
            "css-import-order",
            "root.css",
        ),
        (
            "@import 'child.css';",
            "@import 'remote.css';",
            "css-import-retained",
            "child.css",
        ),
        (
            ".root{} @import 'child.css';",
            ".child{}",
            "css-import-position",
            "root.css",
        ),
        (
            "@import 'child.css';",
            ".child{mask:url(unlisted.svg)}",
            "css-import-url-base",
            "child.css",
        ),
        (
            "@import 'child.css';",
            "@charset \"ISO-8859-1\"; .child{}",
            "css-import-encoding",
            "child.css",
        ),
    ] {
        let error = imports(root, &[("child.css", child)]).unwrap_err();
        assert_eq!(error.code, code);
        assert_eq!(error.filename, filename);
        if filename == "child.css" {
            assert_eq!(error.import_chain, ["root.css", "child.css"]);
        }
    }
    let error = imports(
        "@import 'child.css';",
        &[("child.css", "/*😀*/\r\n.child{mask:url(bad name)}")],
    )
    .unwrap_err();
    assert_eq!(error.code, "invalid-css");
    assert_eq!((error.line, error.column), (2, 13));
    assert_eq!(error.import_chain, ["root.css", "child.css"]);
}

#[test]
fn rust_detects_active_canonical_import_cycles_and_depth_limits() {
    let error = imports(
        "@import 'child.css';",
        &[
            ("child.css", "@import 'root.css';"),
            ("root.css", "@import 'child.css';"),
        ],
    )
    .unwrap_err();
    assert_eq!(error.code, "css-import-cycle");
    assert_eq!(error.import_chain, ["root.css", "child.css", "root.css"]);
    let files: Vec<_> = (0..129)
        .map(|index| {
            (
                format!("{index}.css"),
                format!("@import '{}.css';", index + 1),
            )
        })
        .collect();
    let borrowed: Vec<_> = files
        .iter()
        .map(|(id, source)| (id.as_str(), source.as_str()))
        .collect();
    let error = imports("@import '0.css';", &borrowed).unwrap_err();
    assert_eq!(error.code, "css-import-cycle");
    assert_eq!(error.import_chain.len(), 129);
}
