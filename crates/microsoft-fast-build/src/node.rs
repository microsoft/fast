//! Synchronous JSON-only Node-API transport; execution stays in `native`.
use crate::{AttributeNameStrategy, CompiledArtifact, NativeRenderError, NativeRenderOptions};
use napi::{bindgen_prelude::Buffer, Error, Result};
use napi_derive::napi;
use serde::Deserialize;
use std::borrow::Cow;
use std::collections::HashMap;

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
        style_nonce: None,
        stylesheet_urls: HashMap::new(),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RequestOptions {
    #[serde(default, deserialize_with = "request_nonce")]
    style_nonce: Option<String>,
    #[serde(default)]
    stylesheet_urls: HashMap<String, String>,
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
    options.style_nonce = request.style_nonce;
    options.stylesheet_urls = request.stylesheet_urls;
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
