//! Project authorized PostgreSQL hits into the canonical search responses.

use opensearch_types::SearchEntityType;
use search_types::{
    Highlight, SearchGotoChannel, SearchGotoContent, SearchGotoEmail, SearchHighlight,
    SimpleSearchResponse, SimpleSearchResponseItem,
    agent_session::{AgentSessionSearchResponseItem, AgentSessionSearchResult},
    channel::{ChannelMessageSearchResponseItem, ChannelMetadata, ChannelNameSearchResponseItem},
    chat::{
        ChatMessageSearchResult, ChatMetadata, ChatSearchResponseItem,
        ChatSearchResponseItemWithMetadata,
    },
    document::{
        DocumentMetadata, DocumentSearchResponseItem, DocumentSearchResponseItemWithMetadata,
        DocumentSearchResult,
    },
    email::{
        EmailSearchParticipant, EmailSearchResponseItem, EmailSearchResponseItemWithMetadata,
        EmailSearchResult,
    },
    project::{
        ProjectMetadata, ProjectSearchResponseItem, ProjectSearchResponseItemWithMetadata,
        ProjectSearchResult,
    },
    unified::{UnifiedSearchResponse, UnifiedSearchResponseItem},
};
use soup_types::SoupProperty;

use super::{PostgresSearchPage, encode_cursor};
use crate::domain::postgres::{Item, ItemDetails, Kind, SearchHit};

impl PostgresSearchPage {
    pub(in crate::api::search) fn into_unified(self) -> UnifiedSearchResponse {
        UnifiedSearchResponse {
            next_cursor: self.page.next.and_then(encode_cursor),
            results: self
                .page
                .hits
                .into_iter()
                .map(|hit| unified_hit(hit, &self.terms))
                .collect(),
            query_filters: None,
        }
    }

    pub(in crate::api::search) fn into_simple(self) -> SimpleSearchResponse {
        SimpleSearchResponse {
            results: self
                .page
                .hits
                .into_iter()
                .map(|hit| {
                    let highlight = highlight(&hit, &self.terms);
                    let entity_type = match hit.item.details.kind() {
                        Kind::Document => SearchEntityType::Documents,
                        Kind::Chat => SearchEntityType::Chats,
                        Kind::Project => SearchEntityType::Projects,
                        Kind::Channel | Kind::ChannelMessage => SearchEntityType::Channels,
                        Kind::AgentSession => SearchEntityType::AgentSessions,
                        Kind::Email => SearchEntityType::Emails,
                    };
                    let (entity_id, goto) = match hit.item.details {
                        ItemDetails::Email(mail) => (
                            hit.item.id,
                            Some(SearchGotoContent::Emails(SearchGotoEmail {
                                email_message_id: mail.message_id,
                                sender: mail.sender,
                                sent_at: mail.sent_at,
                                recipients: Vec::new(),
                                cc: Vec::new(),
                                bcc: Vec::new(),
                                labels: Vec::new(),
                            })),
                        ),
                        ItemDetails::ChannelMessage { channel_id, .. } => (
                            channel_id,
                            Some(SearchGotoContent::Channels(SearchGotoChannel {
                                channel_message_id: hit.item.id,
                            })),
                        ),
                        _ => (hit.item.id, None),
                    };
                    SimpleSearchResponseItem {
                        entity_id,
                        entity_type: entity_type.to_string(),
                        score: None,
                        highlight: Highlight {
                            name: highlight.name,
                            content: highlight.content,
                        },
                        goto,
                    }
                })
                .collect(),
        }
    }
}

fn highlight(hit: &SearchHit, terms: &[String]) -> SearchHighlight {
    let mark = |text: &str| {
        terms
            .iter()
            .find_map(|term| name_search::highlight_name(text, term))
    };
    SearchHighlight {
        name: hit.name_match.then(|| mark(&hit.item.name)).flatten(),
        content: hit
            .body_excerpt
            .as_deref()
            .map(|text| mark(text).unwrap_or_else(|| text.to_owned()))
            .into_iter()
            .collect(),
        ..Default::default()
    }
}

fn unified_hit(hit: SearchHit, terms: &[String]) -> UnifiedSearchResponseItem {
    let highlight = highlight(&hit, terms);
    let properties: Vec<_> = hit
        .properties
        .into_iter()
        .filter_map(|property| {
            Some(SoupProperty {
                id: property.assignment_id?,
                definition: property.definition,
                value: property.value,
                selected_options: Vec::new(),
            })
        })
        .collect();
    let properties = (!properties.is_empty()).then_some(properties);
    let Item {
        id,
        name,
        owner,
        project_id,
        created_at,
        updated_at,
        details,
    } = hit.item;
    match details {
        ItemDetails::Email(mail) => {
            let subject = (!name.is_empty()).then_some(name);
            let participants = if mail.sender.is_empty() {
                Vec::new()
            } else {
                vec![EmailSearchParticipant {
                    email: mail.sender.clone(),
                    name: mail.sender_name.clone(),
                }]
            };
            UnifiedSearchResponseItem::Email(EmailSearchResponseItemWithMetadata {
                created_at,
                updated_at,
                viewed_at: None,
                snippet: hit.body_excerpt,
                is_read: mail.is_read,
                inbox_visible: mail.inbox_visible,
                has_received_mail: mail.has_received_mail,
                is_draft: mail.is_draft,
                is_important: mail.is_important,
                properties,
                extra: EmailSearchResponseItem {
                    id,
                    name: subject.clone(),
                    owner_id: owner.clone(),
                    subject,
                    thread_id: id,
                    user_id: owner,
                    link_id: mail.link_id,
                    email_message_search_results: vec![EmailSearchResult {
                        message_id: Some(mail.message_id),
                        pretty_sender: mail.sender_name.unwrap_or_else(|| mail.sender.clone()),
                        sender: mail.sender,
                        sent_at: mail.sent_at,
                        recipients: Vec::new(),
                        cc: Vec::new(),
                        bcc: Vec::new(),
                        labels: Vec::new(),
                        highlight,
                        score: None,
                    }],
                    participants,
                },
            })
        }
        ItemDetails::Document {
            file_type,
            sub_type,
        } => UnifiedSearchResponseItem::Document(DocumentSearchResponseItemWithMetadata {
            metadata: Some(DocumentMetadata {
                created_at,
                updated_at,
                viewed_at: None,
                project_id,
                deleted_at: None,
            }),
            properties,
            extra: DocumentSearchResponseItem {
                id,
                name: name.clone(),
                owner_id: owner,
                document_id: id,
                document_name: name,
                file_type,
                sub_type,
                document_search_results: vec![DocumentSearchResult {
                    node_id: None,
                    highlight,
                    raw_content: None,
                    score: None,
                }],
            },
        }),
        ItemDetails::Chat => UnifiedSearchResponseItem::Chat(ChatSearchResponseItemWithMetadata {
            metadata: Some(ChatMetadata {
                created_at,
                updated_at,
                viewed_at: None,
                project_id,
                deleted_at: None,
            }),
            properties: None,
            extra: ChatSearchResponseItem {
                id,
                name,
                owner_id: owner.clone(),
                chat_id: id,
                user_id: owner,
                chat_search_results: vec![ChatMessageSearchResult {
                    chat_message_id: None,
                    role: None,
                    highlight,
                    score: None,
                }],
            },
        }),
        ItemDetails::Project => {
            UnifiedSearchResponseItem::Project(ProjectSearchResponseItemWithMetadata {
                metadata: Some(ProjectMetadata {
                    created_at,
                    updated_at,
                    viewed_at: None,
                    parent_project_id: project_id,
                    deleted_at: None,
                }),
                properties,
                extra: ProjectSearchResponseItem {
                    id,
                    name,
                    owner_id: owner,
                    updated_at,
                    created_at,
                    project_search_results: vec![ProjectSearchResult {
                        highlight,
                        score: None,
                    }],
                },
            })
        }
        ItemDetails::Channel { channel_type } => {
            UnifiedSearchResponseItem::Channel(ChannelNameSearchResponseItem {
                metadata: Some(ChannelMetadata {
                    created_at,
                    updated_at,
                    viewed_at: None,
                    interacted_at: None,
                }),
                id,
                channel_id: id,
                owner_id: Some(owner),
                channel_type,
                highlight,
                score: None,
            })
        }
        ItemDetails::AgentSession { bot_id } => {
            UnifiedSearchResponseItem::AgentSession(AgentSessionSearchResponseItem {
                id,
                name,
                owner_id: owner,
                bot_id,
                created_at,
                updated_at,
                agent_session_search_results: vec![AgentSessionSearchResult {
                    goto: None,
                    highlight,
                    score: None,
                }],
            })
        }
        ItemDetails::ChannelMessage {
            channel_id,
            channel_type,
            thread_id,
        } => UnifiedSearchResponseItem::ChannelMessage(ChannelMessageSearchResponseItem {
            id: channel_id,
            owner_id: None,
            channel_id,
            channel_type,
            channel_name: None,
            message_id: id,
            thread_id,
            sender_id: owner,
            created_at,
            updated_at,
            deleted_at: None,
            highlight,
            score: None,
        }),
    }
}
