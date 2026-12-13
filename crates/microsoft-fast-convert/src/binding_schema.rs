use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::ConvertError;

/// A language-independent, versioned contract keyed by template name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BindingSchema {
    pub version: u32,
    pub components: BTreeMap<String, BindingType>,
}

/// The supported binding value shapes. Unknown shapes never remove guards.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BindingTypeKind {
    #[default]
    Unknown,
    Object,
    Array,
    String,
    Number,
    Boolean,
}

/// A binding value's type and presence guarantees, not inferred initialization state.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BindingType {
    #[serde(default, rename = "type")]
    pub kind: BindingTypeKind,
    /// Whether this value can be null; omission means unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nullable: Option<bool>,
    /// Whether this value can be missing or undefined; omission means unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optional: Option<bool>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub properties: BTreeMap<String, BindingType>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub items: Option<Box<BindingType>>,
    /// Initialization metadata only; never used to remove optional access.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<serde_json::Value>,
}

impl BindingSchema {
    /// Parse and validate a JSON binding contract without executing component code.
    pub fn from_json(source: &str) -> Result<Self, ConvertError> {
        let schema: Self =
            serde_json::from_str(source).map_err(|error| ConvertError::InvalidBindingSchema {
                message: error.to_string(),
            })?;
        schema.validate()?;
        Ok(schema)
    }

    pub(crate) fn validate(&self) -> Result<(), ConvertError> {
        if self.version != 1 {
            return Err(ConvertError::InvalidBindingSchema {
                message: format!("unsupported version {}; expected 1", self.version),
            });
        }
        for value in self.components.values() {
            value.validate(0)?;
        }
        Ok(())
    }
}

impl BindingType {
    pub(crate) fn non_nullable(&self) -> bool {
        self.kind != BindingTypeKind::Unknown
            && self.nullable == Some(false)
            && self.optional == Some(false)
    }

    pub(crate) fn property(&self, name: &str) -> Option<&Self> {
        (self.kind == BindingTypeKind::Object)
            .then(|| self.properties.get(name))
            .flatten()
    }

    pub(crate) fn item(&self) -> Option<&Self> {
        (self.kind == BindingTypeKind::Array)
            .then(|| self.items.as_deref())
            .flatten()
    }

    fn validate(&self, depth: usize) -> Result<(), ConvertError> {
        if depth > 32
            || (!self.properties.is_empty() && self.kind != BindingTypeKind::Object)
            || (self.items.is_some() && self.kind != BindingTypeKind::Array)
        {
            return Err(ConvertError::InvalidBindingSchema {
                message: "properties require an object, items require an array, and nesting must not exceed 32 levels".to_string(),
            });
        }
        for property in self.properties.values() {
            property.validate(depth + 1)?;
        }
        if let Some(item) = &self.items {
            item.validate(depth + 1)?;
        }
        Ok(())
    }
}
