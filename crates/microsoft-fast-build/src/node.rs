//! Synchronous JSON-only Node-API transport; execution stays in `native`.
use crate::{
    AttributeNameStrategy, CompiledArtifact, NativeRenderError, NativeRenderOptions,
    NativeStyleOptions,
};
use napi::{bindgen_prelude::Buffer, Error, Result};
use napi_derive::napi;
use serde::Deserialize;
use std::borrow::Cow;

#[napi(object)]
pub struct NativeHostInfo {
    pub version: String,
    pub napi_version: u32,
    pub artifact_format: String,
    pub artifact_schemas: Vec<u32>,
}

#[napi]
pub fn native_host_info() -> NativeHostInfo {
    NativeHostInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        napi_version: 8,
        artifact_format: "fast-server-native".to_owned(),
        artifact_schemas: vec![1, 2, 3],
    }
}

fn error(error: NativeRenderError) -> Error<String> {
    Error::new(error.code.to_owned(), error.message)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Strategy {
    CamelCase,
    None,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Options {
    markers_v2: Option<bool>,
    dsd: Option<Vec<String>>,
    attribute_name_strategy: Option<Strategy>,
    max_output_bytes: Option<usize>,
    max_steps: Option<usize>,
}

fn options(input: &str) -> Result<NativeRenderOptions, String> {
    let options: Options = serde_json::from_str(input)
        .map_err(|e| Error::new("invalid-options".to_owned(), e.to_string()))?;
    let defaults = NativeRenderOptions::default();
    Ok(NativeRenderOptions {
        markers_v2: options.markers_v2.unwrap_or(defaults.markers_v2),
        dsd: options.dsd,
        attribute_name_strategy: match options.attribute_name_strategy {
            Some(Strategy::None) => AttributeNameStrategy::None,
            _ => AttributeNameStrategy::CamelCase,
        },
        max_output_bytes: options
            .max_output_bytes
            .unwrap_or(defaults.max_output_bytes),
        max_steps: options.max_steps.unwrap_or(defaults.max_steps),
        style: NativeStyleOptions::default(),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RequestOptions {
    #[serde(default, deserialize_with = "request_style")]
    style: StyleOptions,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct StyleOptions {
    #[serde(default, deserialize_with = "request_nonce")]
    nonce: Option<String>,
}

fn request_style<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<StyleOptions, D::Error> {
    struct StyleVisitor;

    impl<'de> serde::de::Visitor<'de> for StyleVisitor {
        type Value = StyleOptions;

        fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
            formatter.write_str("a style options object")
        }

        fn visit_map<M: serde::de::MapAccess<'de>>(
            self,
            map: M,
        ) -> std::result::Result<Self::Value, M::Error> {
            StyleOptions::deserialize(serde::de::value::MapAccessDeserializer::new(map))
        }
    }

    deserializer.deserialize_map(StyleVisitor)
}

fn request_nonce<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<Option<String>, D::Error> {
    String::deserialize(deserializer).map(Some)
}

fn request_options(
    defaults: &NativeRenderOptions,
    input: Option<String>,
) -> Result<Cow<'_, NativeRenderOptions>, String> {
    let Some(input) = input else {
        return Ok(Cow::Borrowed(defaults));
    };
    if !input.trim_start().starts_with('{') {
        return Err(Error::new(
            "invalid-options".to_owned(),
            "Request options must be a JSON object.",
        ));
    }
    let request: RequestOptions = serde_json::from_str(&input)
        .map_err(|e| Error::new("invalid-options".to_owned(), e.to_string()))?;
    let mut options = defaults.clone();
    options.style = NativeStyleOptions {
        nonce: request.style.nonce,
    };
    Ok(Cow::Owned(options))
}

fn render(
    state: Buffer,
    execute: impl FnOnce(&str) -> std::result::Result<String, NativeRenderError>,
) -> Result<Buffer, String> {
    let json = std::str::from_utf8(&state)
        .map_err(|_| Error::new("invalid-state".to_owned(), "JSON must be strict UTF-8"))?;
    execute(json)
        .map(|output| Buffer::from(output.into_bytes()))
        .map_err(error)
}

#[napi]
pub struct NativeProgram {
    artifact: CompiledArtifact,
    options: NativeRenderOptions,
}

#[napi]
impl NativeProgram {
    #[napi(constructor)]
    pub fn new(artifact: Buffer, input_options: String) -> Result<Self, String> {
        Ok(Self {
            artifact: CompiledArtifact::load(&artifact).map_err(error)?,
            options: options(&input_options)?,
        })
    }

    #[napi]
    pub fn render_entry_json(
        &self,
        state: Buffer,
        input_request: Option<String>,
    ) -> Result<Buffer, String> {
        let options = request_options(&self.options, input_request)?;
        render(state, |json| {
            self.artifact.render_entry_json(json, &options)
        })
    }

    #[napi]
    pub fn render_template_json(
        &self,
        state: Buffer,
        input_request: Option<String>,
    ) -> Result<Buffer, String> {
        let options = request_options(&self.options, input_request)?;
        render(state, |json| {
            self.artifact.render_template_json(json, &options)
        })
    }

    #[napi]
    pub fn render_host_json(
        &self,
        name: String,
        state: Buffer,
        input_request: Option<String>,
    ) -> Result<Buffer, String> {
        let options = request_options(&self.options, input_request)?;
        render(state, |json| {
            self.artifact.render_host_json(&name, json, &options)
        })
    }

    #[napi]
    pub fn render_shadow_json(
        &self,
        name: String,
        state: Buffer,
        input_request: Option<String>,
    ) -> Result<Buffer, String> {
        let options = request_options(&self.options, input_request)?;
        render(state, |json| {
            self.artifact.render_shadow_json(&name, json, &options)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_style_options_accept_only_nested_nonce() {
        let defaults = NativeRenderOptions::default();
        for input in ["{}", r#"{"style":{}}"#, r#"{"style":{"nonce":"request"}}"#] {
            let options = request_options(&defaults, Some(input.into())).unwrap();
            assert_eq!(
                options.style.nonce.as_deref(),
                input.contains("\"request\"").then_some("request")
            );
        }
        assert!(matches!(
            request_options(&defaults, None).unwrap(),
            Cow::Borrowed(_)
        ));
        assert!(defaults.style.nonce.is_none());
    }

    #[test]
    fn request_style_options_reject_flat_removed_and_invalid_fields() {
        let defaults = NativeRenderOptions::default();
        for input in [
            "null",
            "[]",
            r#"{"nonce":"request"}"#,
            r#"{"styleNonce":"request"}"#,
            r#"{"style_nonce":"request"}"#,
            r#"{"stylesheetUrls":{}}"#,
            r#"{"style":null}"#,
            r#"{"style":[]}"#,
            r#"{"style":["request"]}"#,
            r#"{"style":"request"}"#,
            r#"{"style":{"nonce":null}}"#,
            r#"{"style":{"nonce":42}}"#,
            r#"{"style":{"nonce":true}}"#,
            r#"{"style":{"nonce":[]}}"#,
            r#"{"style":{"nonce":{}}}"#,
            r#"{"style":{"stylesheetUrls":{}}}"#,
            r#"{"style":{"extra":false}}"#,
            r#"{"style":{"nonce":"first","nonce":"second"}}"#,
            r#"{"style":{"nonce":"request"},"styleNonce":"flat"}"#,
        ] {
            assert_eq!(
                request_options(&defaults, Some(input.into()))
                    .unwrap_err()
                    .status,
                "invalid-options",
                "{input}"
            );
        }
    }

    #[test]
    fn request_nonce_value_validation_remains_lazy() {
        let defaults = NativeRenderOptions::default();
        for input in [
            r#"{"style":{"nonce":""}}"#,
            r#"{"style":{"nonce":"bad\nnonce"}}"#,
        ] {
            // Correctly typed strings are validated only if rendering uses them.
            assert!(request_options(&defaults, Some(input.into())).is_ok());
        }
        for input in [r#"{"style":{}}"#, r#"{"style":{"nonce":"request"}}"#] {
            assert_eq!(options(input).unwrap_err().status, "invalid-options");
        }
    }
}
