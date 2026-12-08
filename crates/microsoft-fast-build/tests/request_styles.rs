mod common;

use microsoft_fast_build::{
    compile_server_artifact, CompiledArtifact, Locator, NativeRenderOptions, PreparedState,
};
use serde_json::{json, Value};
use std::collections::HashMap;

fn compile(source: &str, locator: &Locator) -> CompiledArtifact {
    CompiledArtifact::load(&compile_server_artifact(source, locator).unwrap()).unwrap()
}

fn options() -> NativeRenderOptions {
    NativeRenderOptions {
        style_nonce: Some("request-nonce".into()),
        stylesheet_urls: HashMap::from([("theme".into(), "/theme.css".into())]),
        ..Default::default()
    }
}

#[test]
fn all_render_paths_escape_request_styles_without_hydration_bindings() {
    let source = r#"<style>a{content:"{{literal}} <link data-fast-stylesheet=ignored>"}</style><link REL="alternate StyleSheet" DATA-FAST-STYLESHEET="theme">"#;
    let locator = common::make_locator(&[("style-card", source)]);
    let artifact = compile(source, &locator);
    let prepared = PreparedState::from_json("{}").unwrap();
    for markers_v2 in [false, true] {
        let options = NativeRenderOptions {
            markers_v2,
            style_nonce: Some("n\"'&<>{{not.a.binding}}".into()),
            stylesheet_urls: HashMap::from([(
                "theme".into(),
                "/css?x=\"'&<>{{not.a.binding}}&amp;".into(),
            )]),
            ..Default::default()
        };
        let expected = r#"<style nonce="n&quot;&#39;&amp;&lt;&gt;{{not.a.binding}}">a{content:"{{literal}} <link data-fast-stylesheet=ignored>"}</style><link REL="alternate StyleSheet" href="/css?x=&quot;&#39;&amp;&lt;&gt;{{not.a.binding}}&amp;amp;">"#;
        for result in [
            artifact.render_entry_json("{}", &options),
            artifact.render_template_json("{}", &options),
            artifact.render_entry_prepared(&prepared, &options),
            artifact.render_template_prepared(&prepared, &options),
        ] {
            assert_eq!(result.unwrap(), expected);
        }
        let shadow = format!("<template shadowrootmode=\"open\">{expected}</template>");
        for result in [
            artifact.render_shadow_json("style-card", "{}", &options),
            artifact.render_shadow_prepared("style-card", &prepared, &options),
        ] {
            assert_eq!(result.unwrap(), shadow);
        }
        for result in [
            artifact.render_host_json("style-card", "{}", &options),
            artifact.render_host_prepared("style-card", &prepared, &options),
        ] {
            assert_eq!(
                result.unwrap(),
                format!("<style-card>{shadow}</style-card>")
            );
        }
        let state = common::empty_root();
        assert_eq!(artifact.render_entry(&state, &options).unwrap(), expected);
        assert_eq!(
            artifact.render_template(&state, &options).unwrap(),
            expected
        );
        assert_eq!(
            artifact
                .render_shadow("style-card", &state, &options)
                .unwrap(),
            shadow
        );
        assert_eq!(
            artifact
                .render_host("style-card", &state, &options)
                .unwrap(),
            format!("<style-card>{shadow}</style-card>")
        );
    }
}

#[test]
fn request_attributes_preserve_other_bindings_and_hydration_slots() {
    let source = r#"<style media="{{media}}" @load="{loaded()}">p{color:red}</style><link rel=stylesheet data-fast-stylesheet=theme media="{{media}}">"#;
    let baseline = source
        .replace(
            r#"@load="{loaded()}">"#,
            r#"@load="{loaded()}" nonce="request-nonce">"#,
        )
        .replace("data-fast-stylesheet=theme", r#"href="/theme.css""#);
    let artifact = compile(source, &common::make_locator(&[("style-card", source)]));
    let expected = compile(
        &baseline,
        &common::make_locator(&[("style-card", &baseline)]),
    );
    for markers_v2 in [false, true] {
        let options = NativeRenderOptions {
            markers_v2,
            ..options()
        };
        for state in [r#"{"media":"screen & print"}"#, r#"{"media":null}"#] {
            assert_eq!(
                artifact.render_entry_json(state, &options).unwrap(),
                expected.render_entry_json(state, &options).unwrap()
            );
            assert_eq!(
                artifact.render_template_json(state, &options).unwrap(),
                expected.render_template_json(state, &options).unwrap()
            );
            assert_eq!(
                artifact
                    .render_host_json("style-card", state, &options)
                    .unwrap(),
                expected
                    .render_host_json("style-card", state, &options)
                    .unwrap()
            );
            assert_eq!(
                artifact
                    .render_shadow_json("style-card", state, &options)
                    .unwrap(),
                expected
                    .render_shadow_json("style-card", state, &options)
                    .unwrap()
            );
        }
    }
}

#[test]
fn omitted_nonce_preserves_literal_tag_bytes_and_authored_nonces() {
    let unchanged = [
        "<style>p{color:red}</style>",
        "<STYLE  media = 'screen'\n\t >p{color:red}</STYLE>",
        "<style  />",
        "<STYLE\n/>",
        "<style/>",
        "<style NONCE>p{color:red}</style>",
        "<style nonce=''>p{color:red}</style>",
        "<style NoNcE = \"authored\"  >p{color:red}</style>",
        "<style nonce=first NONCE=second></style>",
    ];
    for source in unchanged {
        let artifact = compile(source, &common::make_locator(&[]));
        for markers_v2 in [false, true] {
            let omitted = NativeRenderOptions {
                markers_v2,
                ..Default::default()
            };
            for result in [
                artifact.render_entry_json("{}", &omitted),
                artifact.render_template_json("{}", &omitted),
            ] {
                let expected = source.replace("{{value}}", "");
                assert_eq!(result.unwrap(), expected, "{source}");
            }
            if source.to_ascii_lowercase().contains("nonce") {
                let supplied = NativeRenderOptions {
                    style_nonce: Some("\ninvalid but unused".into()),
                    ..omitted
                };
                assert_eq!(
                    artifact.render_entry_json("{}", &supplied).unwrap(),
                    source.replace("{{value}}", ""),
                    "{source}"
                );
            }
        }
    }
    for (source, expected) in [
        (
            "<STYLE  media = 'screen'\n\t >",
            "<STYLE  media = 'screen' nonce=\"request-nonce\"\n\t >",
        ),
        ("<style  />", "<style nonce=\"request-nonce\"  />"),
        ("<STYLE\n/>", "<STYLE nonce=\"request-nonce\"\n/>"),
        ("<style/>", "<style nonce=\"request-nonce\"/>"),
    ] {
        let artifact = compile(source, &common::make_locator(&[]));
        assert_eq!(
            artifact.render_entry_json("{}", &options()).unwrap(),
            expected
        );
    }
}

#[test]
fn authored_dynamic_nonces_are_evaluated_once_and_only_missing_values_use_fallback() {
    for (attribute, states) in [
        (
            r#"nonce="prefix-{{nonce}}-{{other}}""#,
            vec![
                (r#"{"nonce":"one","other":"two"}"#, "emitted"),
                (r#"{"nonce":false,"other":0}"#, "emitted"),
                (r#"{"nonce":"one","other":null}"#, ""),
                (r#"{"nonce":null,"other":"two"}"#, ""),
                ("{}", ""),
            ],
        ),
        (
            r#"NoNcE="{{nonce}}""#,
            vec![
                (r#"{"nonce":"authored<&"}"#, r#" NoNcE="authored&lt;&amp;""#),
                (r#"{"nonce":""}"#, r#" NoNcE="""#),
                (r#"{"nonce":false}"#, r#" NoNcE="false""#),
                (r#"{"nonce":42}"#, r#" NoNcE="42""#),
                (r#"{"nonce":{}}"#, r#" NoNcE="[Object]""#),
                (r#"{"nonce":[]}"#, r#" NoNcE="[Array]""#),
                (r#"{"nonce":null}"#, ""),
                ("{}", ""),
            ],
        ),
        (
            r#"?NoNcE="{{nonce}}""#,
            vec![
                (r#"{"nonce":true}"#, " NoNcE"),
                (r#"{"nonce":"authored"}"#, " NoNcE"),
                (r#"{"nonce":false}"#, ""),
                (r#"{"nonce":null}"#, ""),
                ("{}", ""),
            ],
        ),
    ] {
        let source =
            format!(r#"<style media="{{{{media}}}}" {attribute} title="{{{{title}}}}"></style>"#);
        let artifact = compile(&source, &common::make_locator(&[("style-card", &source)]));
        // A differently named ordinary tag provides the pre-nonce attribute
        // serialization and hydration contract without duplicating its rules.
        let ordinary = source.replace("style", "ordinary");
        let baseline = compile(
            &ordinary,
            &common::make_locator(&[("style-card", &ordinary)]),
        );
        for markers_v2 in [false, true] {
            for (state, emitted) in &states {
                let prepared = PreparedState::from_json(state).unwrap();
                let omitted = NativeRenderOptions {
                    markers_v2,
                    ..Default::default()
                };
                let expected = baseline
                    .render_entry_json(state, &omitted)
                    .unwrap()
                    .replace("ordinary", "style");
                assert_eq!(
                    artifact.render_entry_json(state, &omitted).unwrap(),
                    expected
                );
                let supplied = NativeRenderOptions {
                    style_nonce: Some("request-nonce".into()),
                    ..omitted.clone()
                };
                // Request fallback is appended after the authored attributes,
                // before the compiler-owned hydration marker and tag ending.
                let actual = artifact.render_entry_json(state, &supplied).unwrap();
                if emitted.is_empty() {
                    assert_eq!(actual.replace(" nonce=\"request-nonce\"", ""), expected);
                    assert_eq!(actual.matches("nonce=\"request-nonce\"").count(), 1);
                } else {
                    assert_eq!(actual, expected);
                }
                assert_eq!(
                    artifact
                        .render_entry_prepared(&prepared, &supplied)
                        .unwrap(),
                    actual
                );
                for (rendered, reference) in [
                    (
                        artifact.render_template_json(state, &supplied),
                        baseline.render_template_json(state, &omitted),
                    ),
                    (
                        artifact.render_template_prepared(&prepared, &supplied),
                        baseline.render_template_prepared(&prepared, &omitted),
                    ),
                    (
                        artifact.render_shadow_json("style-card", state, &supplied),
                        baseline.render_shadow_json("style-card", state, &omitted),
                    ),
                    (
                        artifact.render_shadow_prepared("style-card", &prepared, &supplied),
                        baseline.render_shadow_prepared("style-card", &prepared, &omitted),
                    ),
                    (
                        artifact.render_host_json("style-card", state, &supplied),
                        baseline.render_host_json("style-card", state, &omitted),
                    ),
                    (
                        artifact.render_host_prepared("style-card", &prepared, &supplied),
                        baseline.render_host_prepared("style-card", &prepared, &omitted),
                    ),
                ] {
                    let rendered = rendered.unwrap();
                    let reference = reference.unwrap().replace("ordinary", "style");
                    if emitted.is_empty() {
                        assert_eq!(rendered.replace(" nonce=\"request-nonce\"", ""), reference);
                        assert_eq!(rendered.matches("nonce=\"request-nonce\"").count(), 1);
                    } else {
                        assert_eq!(rendered, reference);
                    }
                }
                let invalid = NativeRenderOptions {
                    style_nonce: Some("\n".into()),
                    ..supplied.clone()
                };
                let result = artifact.render_entry_json(state, &invalid);
                if emitted.is_empty() {
                    assert_eq!(result.unwrap_err().code, "invalid-options");
                } else {
                    assert_eq!(result.unwrap(), expected);
                }
                assert_eq!(
                    artifact
                        .render_entry_json(
                            state,
                            &NativeRenderOptions {
                                max_output_bytes: actual.len(),
                                ..supplied.clone()
                            }
                        )
                        .unwrap(),
                    actual
                );
                assert_eq!(
                    artifact
                        .render_entry_json(
                            state,
                            &NativeRenderOptions {
                                max_output_bytes: actual.len() - 1,
                                ..supplied.clone()
                            }
                        )
                        .unwrap_err()
                        .code,
                    "render-limit"
                );
            }
        }
    }
    let artifact = compile(
        r#"<style nonce="{{first}}" title=x ?NONCE="{{second}}"></style>"#,
        &common::make_locator(&[]),
    );
    for (state, expected) in [
        (
            r#"{"first":null,"second":false}"#,
            "<style title=x nonce=\"request-nonce\"></style>",
        ),
        (
            r#"{"first":null,"second":true}"#,
            "<style title=x NONCE></style>",
        ),
        (
            r#"{"first":"one","second":true}"#,
            "<style nonce=\"one\" title=x NONCE></style>",
        ),
    ] {
        assert_eq!(
            artifact.render_entry_json(state, &options()).unwrap(),
            expected
        );
    }
}

#[test]
fn raw_html_inline_styles_and_old_nonce_markers_are_not_request_apis() {
    let source = r#"<div style="color:red" data-fast-style-nonce=ordinary>{{{html}}}</div><style data-fast-style-nonce=ordinary></style>"#;
    let artifact = compile(source, &common::make_locator(&[]));
    let state =
        r#"{"html":"<style data-fast-style-nonce></style><span style='color:blue'></span>"}"#;
    assert_eq!(
        artifact.render_entry_json(state, &options()).unwrap(),
        r#"<div style="color:red" data-fast-style-nonce=ordinary><style data-fast-style-nonce></style><span style='color:blue'></span></div><style data-fast-style-nonce=ordinary nonce="request-nonce"></style>"#
    );
    let source = r#"<style></style><style></style>"#;
    let artifact = compile(source, &common::make_locator(&[]));
    assert_eq!(
        artifact.render_entry_json("{}", &options()).unwrap(),
        r#"<style nonce="request-nonce"></style><style nonce="request-nonce"></style>"#
    );
    assert_eq!(
        artifact
            .render_entry_json("{}", &Default::default())
            .unwrap(),
        source
    );
}

#[test]
fn omitted_nonce_preserves_existing_dynamic_whitespace_and_endings() {
    for source in [
        "<STYLE\n  media = '{{media}}' \t/>",
        "<style \n NONCE = '{{nonce}}' \t >x</style>",
        "<STYLE \n ?NONCE = '{{show}}' @load='{load()}' \t/>",
    ] {
        let ordinary = source
            .replace("STYLE", "ORDINARY")
            .replace("style", "ordinary");
        let artifact = compile(source, &common::make_locator(&[]));
        let baseline = compile(&ordinary, &common::make_locator(&[]));
        for state in ["{}", r#"{"media":"screen","nonce":"","show":true}"#] {
            for markers_v2 in [false, true] {
                let options = NativeRenderOptions {
                    markers_v2,
                    ..Default::default()
                };
                for (actual, expected) in [
                    (
                        artifact.render_entry_json(state, &options),
                        baseline.render_entry_json(state, &options),
                    ),
                    (
                        artifact.render_template_json(state, &options),
                        baseline.render_template_json(state, &options),
                    ),
                ] {
                    assert_eq!(
                        actual.unwrap(),
                        expected
                            .unwrap()
                            .replace("ORDINARY", "STYLE")
                            .replace("ordinary", "style"),
                        "{source}: {state}"
                    );
                }
            }
        }
    }
}

#[test]
fn nested_repeated_styles_reuse_immutable_artifacts_and_preserve_binding_indices() {
    let locator = common::make_locator(&[(
        "style-card",
        r#"<style></style><span title="{{name}}">{{name}}</span>"#,
    )]);
    let artifact = compile(
        r#"<f-repeat value="{{item in items}}"><style-card :name="{{item}}"><link rel=stylesheet data-fast-stylesheet=theme></style-card></f-repeat>"#,
        &locator,
    );
    for markers_v2 in [false, true] {
        let mut options = NativeRenderOptions {
            markers_v2,
            ..options()
        };
        let first = artifact
            .render_entry_json(r#"{"items":["a","b"]}"#, &options)
            .unwrap();
        assert_eq!(first.matches("nonce=\"request-nonce\"").count(), 2);
        assert_eq!(first.matches("href=\"/theme.css\"").count(), 2);
        assert!(!first.contains("data-fast-style"));
        assert_eq!(
            first
                .matches(if markers_v2 {
                    "data-fe-b-0"
                } else {
                    "data-fe=\"1\""
                })
                .count(),
            2
        );
        options.style_nonce = Some("second".into());
        options
            .stylesheet_urls
            .insert("theme".into(), "https://cdn.example/theme.css".into());
        let second = artifact
            .render_entry_json(r#"{"items":["a","b"]}"#, &options)
            .unwrap();
        assert!(!second.contains("request-nonce"));
        assert_eq!(second.matches("nonce=\"second\"").count(), 2);
        assert_eq!(
            second
                .matches("href=\"https://cdn.example/theme.css\"")
                .count(),
            2
        );
        assert_eq!(
            first,
            artifact
                .render_entry_json(
                    r#"{"items":["a","b"]}"#,
                    &NativeRenderOptions {
                        markers_v2,
                        ..self::options()
                    }
                )
                .unwrap()
        );
    }
    let artifact = compile(
        r#"<f-repeat value="{{item in items}}"><style-card :nonce="{{item.nonce}}"></style-card></f-repeat>"#,
        &common::make_locator(&[("style-card", r#"<style nonce="{{nonce}}"></style>"#)]),
    );
    for markers_v2 in [false, true] {
        let output = artifact
            .render_entry_json(
                r#"{"items":[{"nonce":"authored"},{},{"nonce":""}]}"#,
                &NativeRenderOptions {
                    markers_v2,
                    ..options()
                },
            )
            .unwrap();
        assert_eq!(output.matches("nonce=\"authored\"").count(), 1);
        assert_eq!(output.matches("nonce=\"request-nonce\"").count(), 1);
        assert_eq!(output.matches("nonce=\"\"").count(), 1);
    }
}

#[test]
fn missing_invalid_values_fail_recoverably_only_when_used() {
    let artifact = compile(
        r#"prefix<f-when value="{{show}}"><style></style><link rel=stylesheet data-fast-stylesheet=theme></f-when>"#,
        &common::make_locator(&[]),
    );
    for options in [
        NativeRenderOptions::default(),
        NativeRenderOptions {
            style_nonce: Some("".into()),
            ..options()
        },
        NativeRenderOptions {
            style_nonce: Some("bad\nnonce".into()),
            ..options()
        },
        NativeRenderOptions {
            style_nonce: Some("bad\u{0085}nonce".into()),
            ..options()
        },
        NativeRenderOptions {
            stylesheet_urls: HashMap::new(),
            ..options()
        },
    ] {
        assert_eq!(
            artifact
                .render_entry_json(r#"{"show":true}"#, &options)
                .unwrap_err()
                .code,
            "invalid-options"
        );
        assert_eq!(
            artifact
                .render_entry_json(r#"{"show":false}"#, &options)
                .unwrap(),
            "prefix"
        );
        assert!(artifact
            .render_entry_json(r#"{"show":true}"#, &self::options())
            .is_ok());
    }
    let artifact = compile("<style></style>", &common::make_locator(&[]));
    assert!(artifact
        .render_entry_json(
            "{}",
            &NativeRenderOptions {
                style_nonce: Some("valid".into()),
                stylesheet_urls: HashMap::from([("unused".into(), "javascript:unused".into())]),
                ..Default::default()
            }
        )
        .is_ok());
}

#[test]
fn stylesheet_urls_reject_unsafe_schemes_controls_and_ambiguous_spelling() {
    let artifact = compile(
        "<link rel=stylesheet data-fast-stylesheet=theme>",
        &common::make_locator(&[]),
    );
    for url in [
        "",
        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        "data:text/css,a{}",
        "file:///theme.css",
        "ftp://example/theme.css",
        " /theme.css",
        "/theme.css ",
        "\t/theme.css",
        "/the\nme.css",
        "/theme.css\u{007f}",
        "/the\u{0085}me.css",
        "/\\example/theme.css",
        "\\\\example\\theme.css",
        "https:",
        "http:relative",
        "https:/example/theme.css",
        "https:///theme.css",
        "custom+scheme:theme",
    ] {
        let mut options = options();
        options.stylesheet_urls.insert("theme".into(), url.into());
        assert_eq!(
            artifact.render_entry_json("{}", &options).unwrap_err().code,
            "invalid-options",
            "{url:?}"
        );
    }
    for url in [
        "theme.css",
        "./theme.css",
        "../theme.css",
        "/theme.css",
        "//cdn.example/theme.css",
        "?theme=dark",
        "#theme",
        "http://example/theme.css",
        "HTTPS://example/theme.css",
        "/theme.css?path=javascript:ignored",
        "/css/a:b.css",
    ] {
        let mut options = options();
        options.stylesheet_urls.insert("theme".into(), url.into());
        assert_eq!(
            artifact.render_entry_json("{}", &options).unwrap(),
            format!("<link rel=stylesheet href=\"{url}\">")
        );
    }
}

#[test]
fn markers_are_validated_eagerly_with_authored_locations() {
    let invalid = [
        "<style data-fast-stylesheet=theme></style>",
        "<link rel=stylesheet data-fast-stylesheet=theme HREF=old>",
        "<link rel=stylesheet data-fast-stylesheet=theme :href=old>",
        "<link rel=stylesheet data-fast-stylesheet=theme DATA-FAST-STYLESHEET=other>",
        "<link data-fast-stylesheet=theme>",
        "<link rel=preload data-fast-stylesheet=theme>",
        "<link rel='{{kind}} stylesheet' data-fast-stylesheet=theme>",
        "<link rel=stylesheet rel=preload data-fast-stylesheet=theme>",
        "<link rel=stylesheet data-fast-stylesheet>",
        "<link rel=stylesheet data-fast-stylesheet=' '>",
        "<link rel=stylesheet data-fast-stylesheet='{{key}}'>",
        "<link rel=stylesheet data-fast-stylesheet='{key}'>",
        "<link rel=stylesheet data-fast-stylesheet='the\nme'>",
        "<f-template data-fast-stylesheet=theme></f-template>",
        "<f-when value='{{show}}' data-fast-stylesheet=theme note='<'>x</f-when>",
        "<f-repeat value='{{item in items}}' data-fast-stylesheet=theme note='<'>x</f-repeat>",
        "<f-when value='{{never}}'><link rel=preload data-fast-stylesheet=theme></f-when>",
    ];
    for source in invalid {
        let source = format!("é\n{source}");
        let error = compile_server_artifact(&source, &common::make_locator(&[])).unwrap_err();
        assert_eq!(error.code(), "invalid-template-metadata", "{source}");
        assert_eq!(error.location().unwrap().line, 2, "{source}");
        let locator = common::make_locator(&[("unused-card", &source)]);
        let error = compile_server_artifact("", &locator).unwrap_err();
        assert_eq!(error.template_name(), Some("unused-card"), "{source}");
        assert_eq!(error.location().unwrap().line, 2, "{source}");
    }
    let locator = common::make_locator_with_host_attrs(&[(
        "style-card",
        "",
        &[("DATA-FAST-STYLESHEET", None)],
    )]);
    assert!(compile_server_artifact("", &locator).is_err());
    let locator = Locator::from_template_definitions(HashMap::from([(
        "style-card".into(),
        (
            "".into(),
            vec![("data-fast-stylesheet".into(), Some("theme".into()))],
            vec![],
        ),
    )]));
    assert!(compile_server_artifact("", &locator).is_err());
}

#[test]
fn unmarked_markup_and_marker_lookalikes_are_unchanged() {
    let source = r#"<style nonce='authored'>a{content:"<link rel=stylesheet data-fast-stylesheet=ignored> {{css}}"}</style><link rel='stylesheet' href='fixed.css'><script>const text = '<style data-fast-style-nonce></style><link rel=stylesheet data-fast-stylesheet="theme">';</script><!-- <style data-fast-style-nonce></style><link rel=stylesheet data-fast-stylesheet=theme> --><div title="data-fast-style-nonce"></div>"#;
    let artifact = compile(source, &common::make_locator(&[]));
    for options in [
        NativeRenderOptions::default(),
        options(),
        NativeRenderOptions {
            style_nonce: Some("\n".into()),
            stylesheet_urls: HashMap::from([("theme".into(), "javascript:ignored".into())]),
            ..Default::default()
        },
    ] {
        assert_eq!(artifact.render_entry_json("{}", &options).unwrap(), source);
    }
    let source = r#"<code><style data-fast-style-nonce></style><link rel=stylesheet data-fast-stylesheet=theme></code>"#;
    let artifact = compile(source, &common::make_locator(&[]));
    for options in [NativeRenderOptions::default(), options()] {
        assert_eq!(artifact.render_entry_json("{}", &options).unwrap(), source);
    }
    let source = r#"<script>const text = '<STYLE></STYLE><style data-fast-style-nonce=ordinary></style>';</script><textarea><style></style><link data-fast-stylesheet=ignored></textarea><title><style></style></title><!-- <style></style><style data-fast-style-nonce> --><pre><code><style></style></code></pre>"#;
    let artifact = compile(source, &common::make_locator(&[]));
    for options in [
        options(),
        NativeRenderOptions {
            style_nonce: Some("\ninvalid but unused".into()),
            ..Default::default()
        },
    ] {
        assert_eq!(artifact.render_entry_json("{}", &options).unwrap(), source);
    }
    let source = "<title>{{title}}</title><textarea>{{value}}</textarea><script>{{script}}</script><!-- {{comment}} -->";
    let artifact = compile(source, &common::make_locator(&[]));
    let result = artifact
        .render_entry_json(
            r#"{"title":"Title","value":"Value","script":"Script","comment":"Comment"}"#,
            &options(),
        )
        .unwrap();
    assert_eq!(
        result,
        "<title>Title</title><textarea>Value</textarea><script>Script</script><!-- Comment -->"
    );
}

fn envelope(program: &Value, schema: u64) -> Vec<u8> {
    let mut result = if schema == 1 {
        program.clone()
    } else {
        json!({"inputs":{"entry":"","templates":{}},"program":program})
    };
    result["version"] = json!(schema);
    result["format"] = json!("fast-server-native");
    serde_json::to_vec(&result).unwrap()
}

#[test]
fn schema_three_style_operations_are_strict_and_eagerly_gated() {
    let bytes = compile_server_artifact(
        "<style></style><link rel=stylesheet data-fast-stylesheet=theme>",
        &common::make_locator(&[]),
    )
    .unwrap();
    let original: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(original["version"], 3);
    assert!(original["program"]["entry"]
        .as_array()
        .unwrap()
        .iter()
        .any(|op| op["type"] == "tag"));
    for schema in [1, 2] {
        assert_eq!(
            CompiledArtifact::load(&envelope(&original["program"], schema))
                .unwrap_err()
                .code,
            "invalid-artifact"
        );
    }
    for attribute in [
        json!({"type":"style-nonce"}),
        json!({"type":"style-nonce","fallback":{"type":"attribute","name":"NONCE","path":["nonce"],"boolean":false,"primitive":false}}),
        json!({"type":"style-nonce","fallback":{"type":"conditional","condition":{"type":"truthy","path":["nonce"]},"html":" NONCE"}}),
        json!({"type":"style-nonce","fallback":{"type":"quoted","name":"nonce","parts":[{"type":"segment","path":["nonce"]}]}}),
        json!({"type":"stylesheet-url","key":"theme"}),
    ] {
        for schema in [1, 2, 3] {
            let program = json!({
                "entry":[], "components":{}, "templates":{"unused":[{
                    "type":"tag", "plain":[{"type":"literal","html":"<style>"}],
                    "hydrated":[attribute], "count":0, "ending":">",
                }]},
            });
            let result = CompiledArtifact::load(&envelope(&program, schema));
            assert_eq!(result.is_ok(), schema == 3, "schema {schema}: {attribute}");
        }
    }
    for attribute in [
        json!({"type":"style-nonce","key":"unexpected"}),
        json!({"type":"style-nonce","fallback":null}),
        json!({"type":"style-nonce","fallback":{"type":"style-nonce"}}),
        json!({"type":"style-nonce","fallback":{"type":"attribute","name":"media","path":["value"],"boolean":false,"primitive":false}}),
        json!({"type":"style-nonce","fallback":{"type":"conditional","condition":{"type":"truthy","path":["nonce"]},"html":" href"}}),
        json!({"type":"stylesheet-url"}),
        json!({"type":"stylesheet-url","key":""}),
        json!({"type":"stylesheet-url","key":" "}),
        json!({"type":"stylesheet-url","key":"{{dynamic}}"}),
        json!({"type":"stylesheet-url","key":"line\nbreak"}),
        json!({"type":"stylesheet-url","key":1}),
        json!({"type":"stylesheet-url","key":"theme","extra":false}),
        json!({"type":"quoted","name":"href","parts":[{"type":"stylesheet-url","key":"theme"}]}),
    ] {
        let program = json!({
            "entry":[], "components":{}, "templates":{"unused":[{
                "type":"tag", "plain":[attribute.clone()], "hydrated":[attribute],
                "count":0, "ending":">",
            }]},
        });
        assert_eq!(
            CompiledArtifact::load(&envelope(&program, 3))
                .unwrap_err()
                .code,
            "invalid-artifact"
        );
    }
    let plain =
        compile_server_artifact("<style nonce>fixed</style>", &common::make_locator(&[])).unwrap();
    let plain: Value = serde_json::from_slice(&plain).unwrap();
    for schema in [1, 2, 3] {
        assert_eq!(
            CompiledArtifact::load(&envelope(&plain["program"], schema))
                .unwrap()
                .render_entry_json("{}", &Default::default())
                .unwrap(),
            "<style nonce>fixed</style>"
        );
    }
}

#[test]
fn escaped_styles_obey_exact_output_limits_and_recover_after_failures() {
    let artifact = compile(
        "<style></style><link rel=stylesheet data-fast-stylesheet=theme>",
        &common::make_locator(&[]),
    );
    for markers_v2 in [false, true] {
        let options = NativeRenderOptions {
            markers_v2,
            style_nonce: Some(format!("{}<&\"'é", "x".repeat(80))),
            stylesheet_urls: HashMap::from([("theme".into(), "/css?x=\"&<>'".into())]),
            ..Default::default()
        };
        let expected = artifact.render_entry_json("{}", &options).unwrap();
        assert_eq!(
            artifact
                .render_entry_json(
                    "{}",
                    &NativeRenderOptions {
                        max_output_bytes: expected.len(),
                        ..options.clone()
                    }
                )
                .unwrap(),
            expected
        );
        for limit in [0, 7, 17, expected.len() - 1] {
            assert_eq!(
                artifact
                    .render_entry_json(
                        "{}",
                        &NativeRenderOptions {
                            max_output_bytes: limit,
                            ..options.clone()
                        }
                    )
                    .unwrap_err()
                    .code,
                "render-limit"
            );
        }
        assert_eq!(
            artifact.render_entry_json("{}", &options).unwrap(),
            expected
        );
    }
}
