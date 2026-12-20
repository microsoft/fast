//! Build-time compiler and template tooling for FAST declarative HTML.
//!
//! Compile native artifacts with [`compile_server_artifact`] and load them with
//! [`CompiledArtifact`]. Node hosting uses the same native executor.

mod attribute;
mod attribute_lookup;
mod binding_metadata;
mod code_escape;
mod content;
mod directive;
mod error;
mod expression;
mod f_template;
mod json;
mod locator;
mod native;
#[cfg(all(feature = "node-host", not(target_arch = "wasm32")))]
mod node;
mod plan;
mod server_ir;
mod server_plan;
mod template_input;
mod template_slots;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use binding_metadata::{BindingMetadata, BindingScope, SourcePosition, SourceSpan};
pub use error::{ErrorContext, ErrorLocation, RenderError};
pub use f_template::{
    compose_f_template_styles, compose_f_template_styles_with_options, ComposedTemplate,
    CompositionSource, CompositionSpan, Stylesheet,
};
pub use json::{JsonError, JsonValue};
pub use locator::{parse_f_templates, FTemplate, Locator};
pub use native::{
    compile_server_artifact, parse_render_state, AttributeNameStrategy, CompiledArtifact,
    NativeRenderError, NativeRenderOptions, NativeStyleOptions, PreparedState,
};
pub use server_plan::NATIVE_VERSION as SERVER_ARTIFACT_VERSION;
pub use template_input::{prepare_template_input, PreparedTemplateInput, TemplateInputEdit};
pub use template_slots::{extract_template_slots, TemplateSlot};

/// Version of generated template metadata; unversioned maps remain supported.
pub const TEMPLATE_FORMAT_VERSION: u32 = 1;
