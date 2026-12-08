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
    let source = r#"<style DATA-FAST-STYLE-NONCE>a{content:"{{literal}} <link data-fast-stylesheet=ignored>"}</style><link REL="alternate StyleSheet" DATA-FAST-STYLESHEET="theme">"#;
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
    let source = r#"<style data-fast-style-nonce media="{{media}}" @load="{loaded()}">p{color:red}</style><link rel=stylesheet data-fast-stylesheet=theme media="{{media}}">"#;
    let baseline = source
        .replace("data-fast-style-nonce", r#"nonce="request-nonce""#)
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
fn nested_repeated_styles_reuse_immutable_artifacts_and_preserve_binding_indices() {
    let locator = common::make_locator(&[(
        "style-card",
        r#"<style data-fast-style-nonce></style><span title="{{name}}">{{name}}</span>"#,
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
}

#[test]
fn missing_invalid_values_fail_recoverably_only_when_used() {
    let artifact = compile(
        r#"prefix<f-when value="{{show}}"><style data-fast-style-nonce></style><link rel=stylesheet data-fast-stylesheet=theme></f-when>"#,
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
    let artifact = compile(
        "<style data-fast-style-nonce></style>",
        &common::make_locator(&[]),
    );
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
        "<div data-fast-style-nonce></div>",
        "<style data-fast-stylesheet=theme></style>",
        "<link rel=stylesheet data-fast-style-nonce>",
        "<style data-fast-style-nonce=unexpected></style>",
        "<style data-fast-style-nonce nonce=old></style>",
        "<style DATA-FAST-STYLE-NONCE ?NONCE='{{value}}'></style>",
        "<style data-fast-style-nonce data-fast-style-nonce></style>",
        "<style data-fast-style-nonce DATA-FAST-STYLESHEET=theme></style>",
        "<link rel=stylesheet data-fast-stylesheet=theme HREF=old>",
        "<link rel=stylesheet data-fast-stylesheet=theme :href=old>",
        "<link data-fast-stylesheet=theme>",
        "<link rel=preload data-fast-stylesheet=theme>",
        "<link rel='{{kind}} stylesheet' data-fast-stylesheet=theme>",
        "<link rel=stylesheet rel=preload data-fast-stylesheet=theme>",
        "<link rel=stylesheet data-fast-stylesheet>",
        "<link rel=stylesheet data-fast-stylesheet=' '>",
        "<link rel=stylesheet data-fast-stylesheet='{{key}}'>",
        "<link rel=stylesheet data-fast-stylesheet='{key}'>",
        "<link rel=stylesheet data-fast-stylesheet='the\nme'>",
        "<f-template data-fast-style-nonce></f-template>",
        "<f-when value='{{show}}' data-fast-style-nonce note='<'>x</f-when>",
        "<f-repeat value='{{item in items}}' data-fast-style-nonce note='<'>x</f-repeat>",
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
        &[("DATA-FAST-STYLE-NONCE", None)],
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
    assert_eq!(
        artifact
            .render_entry_json("{}", &Default::default())
            .unwrap(),
        source
    );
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
        "<style data-fast-style-nonce></style><link rel=stylesheet data-fast-stylesheet=theme>",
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
        compile_server_artifact("<style>fixed</style>", &common::make_locator(&[])).unwrap();
    let plain: Value = serde_json::from_slice(&plain).unwrap();
    for schema in [1, 2, 3] {
        assert_eq!(
            CompiledArtifact::load(&envelope(&plain["program"], schema))
                .unwrap()
                .render_entry_json("{}", &Default::default())
                .unwrap(),
            "<style>fixed</style>"
        );
    }
}

#[test]
fn escaped_styles_obey_exact_output_limits_and_recover_after_failures() {
    let artifact = compile(
        "<style data-fast-style-nonce></style><link rel=stylesheet data-fast-stylesheet=theme>",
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
