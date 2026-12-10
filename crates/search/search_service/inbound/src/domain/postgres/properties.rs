use item_filters::ast::properties::DateRange;
use properties_types::{
    service::{property_definition::PropertyDefinition, property_value::PropertyValue},
    shared::{DataType, EntityType},
};
use system_properties_core::model::SystemPropertyKey;
use uuid::Uuid;

use super::{Item, ItemDetails};

pub(crate) const TASK_PROPERTIES: &[Uuid] = &[
    SystemPropertyKey::ASSIGNEES_UUID,
    SystemPropertyKey::STATUS_UUID,
    SystemPropertyKey::PRIORITY_UUID,
    SystemPropertyKey::START_DATE_UUID,
    SystemPropertyKey::DUE_DATE_UUID,
    SystemPropertyKey::PROJECT_UUID,
];

pub(crate) struct SearchProperty {
    // An accessible definition with no assignment still satisfies `has_date: false`.
    pub assignment_id: Option<Uuid>,
    pub definition: PropertyDefinition,
    pub value: Option<PropertyValue>,
}

#[derive(Default)]
pub(crate) struct PropertyFilters {
    pub document_conditions: Vec<PropertyCondition>,
    pub tag_ids: Vec<Uuid>,
    pub all_tags: bool,
}

impl PropertyFilters {
    pub(crate) fn definition_ids(&self) -> Vec<Uuid> {
        let mut ids = self
            .document_conditions
            .iter()
            .map(|condition| condition.definition_id)
            .collect::<Vec<_>>();
        ids.extend_from_slice(TASK_PROPERTIES);
        ids.sort_unstable();
        ids.dedup();
        ids
    }

    pub(crate) fn needs_properties(&self, item: &Item) -> bool {
        match item.property_entity_type() {
            Some(EntityType::Task) => true,
            Some(EntityType::Document) => {
                !self.document_conditions.is_empty() || !self.tag_ids.is_empty()
            }
            Some(EntityType::Project) => !self.tag_ids.is_empty(),
            _ => false,
        }
    }

    pub(super) fn matches(&self, item: &Item, properties: &[SearchProperty]) -> bool {
        if matches!(&item.details, ItemDetails::Document { .. })
            && !self.document_conditions.iter().all(|condition| {
                let entity_type = item.property_entity_type();
                condition
                    .entity_type
                    .is_none_or(|kind| Some(kind) == entity_type)
                    && properties.iter().any(|property| {
                        condition.definition_id == property.definition.id
                            && condition.matches(property.value.as_ref())
                    })
            })
        {
            return false;
        }

        if self.tag_ids.is_empty() {
            return true;
        }
        let has_tag = |tag: &Uuid| {
            properties.iter().any(|property| {
                property.definition.data_type == DataType::Tag
                    && matches!(&property.value, Some(PropertyValue::SelectOption(ids)) if ids.contains(tag))
            })
        };
        if self.all_tags {
            self.tag_ids.iter().all(has_tag)
        } else {
            self.tag_ids.iter().any(has_tag)
        }
    }
}

pub(crate) struct PropertyCondition {
    pub definition_id: Uuid,
    pub entity_type: Option<EntityType>,
    pub values: Vec<String>,
    pub date_range: Option<DateRange>,
    pub has_date: Option<bool>,
}

impl PropertyCondition {
    fn matches(&self, value: Option<&PropertyValue>) -> bool {
        if !self.values.is_empty() {
            let matches = match value {
                Some(PropertyValue::SelectOption(ids)) => {
                    ids.iter().any(|id| self.values.contains(&id.to_string()))
                }
                Some(PropertyValue::EntityRef(refs)) => {
                    refs.iter().any(|r| self.values.contains(&r.entity_id))
                }
                _ => false,
            };
            if !matches {
                return false;
            }
        }

        let date = match value {
            Some(PropertyValue::Date(value)) => Some(value.at()),
            _ => None,
        };
        self.has_date
            .is_none_or(|present| present == date.is_some())
            && self.date_range.as_ref().is_none_or(|range| {
                date.is_some_and(|date| {
                    range.start.is_none_or(|start| date >= start)
                        && range.end.is_none_or(|end| date < end)
                })
            })
    }
}
