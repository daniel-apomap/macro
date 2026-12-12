//! Task retrieval on a Mistral-only installation. The existing PostgreSQL
//! store checks scope and dismissed pairs, and the task judge decides matches.
use std::time::Duration;

use anyhow::ensure;
use embedding::{
    Content, Embeddable, EmbeddingModel, LabeledEmbedding, RerankModel, Reranked, SearchResults,
    embedding_provider::openai::DIMS,
};
use serde::Deserialize;

pub(crate) struct MistralEmbeddings {
    client: reqwest::Client,
    key: String,
}

impl MistralEmbeddings {
    pub(crate) fn new(key: &str) -> anyhow::Result<Self> {
        ensure!(!key.trim().is_empty(), "missing task embedding key");
        Ok(Self {
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(15))
                .build()?,
            key: key.to_owned(),
        })
    }
}

#[derive(Deserialize)]
struct Response {
    data: Vec<Row>,
}

#[derive(Deserialize)]
struct Row {
    index: usize,
    embedding: Vec<f32>,
}

impl EmbeddingModel<DIMS> for MistralEmbeddings {
    async fn embed(
        &self,
        content: &(dyn Embeddable + Sync),
    ) -> anyhow::Result<Vec<LabeledEmbedding<'static, DIMS>>> {
        let fields: Vec<_> = content
            .embedding_content()
            .into_iter()
            .map(|(key, text)| (key, text.chars().take(4000).collect::<String>()))
            .collect();
        if fields.is_empty() {
            return Ok(Vec::new());
        }
        let input: Vec<_> = fields.iter().map(|(_, text)| text).collect();
        let mut response: Response = self
            .client
            .post("https://api.mistral.ai/v1/embeddings")
            .bearer_auth(&self.key)
            .json(&serde_json::json!({"model": "mistral-embed", "input": input}))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        ensure!(
            response.data.len() == fields.len(),
            "missing task embeddings"
        );
        response.data.sort_unstable_by_key(|row| row.index);
        fields
            .into_iter()
            .zip(response.data)
            .enumerate()
            .map(|(index, ((search_key, text), row))| {
                ensure!(row.index == index, "invalid embedding index");
                Ok(LabeledEmbedding {
                    search_key,
                    content: Content::Owned(text),
                    embedding: store_vector(&row.embedding)?,
                })
            })
            .collect()
    }
}

/// Zero extension preserves cosine distance without changing the existing
/// index. Never mix hosted and private embeddings in the same installation.
pub(crate) fn store_vector(values: &[f32]) -> anyhow::Result<[f32; DIMS]> {
    ensure!(
        values.len() == 1024
            && values.iter().all(|n| n.is_finite())
            && values.iter().any(|n| *n != 0.0),
        "invalid Mistral embedding"
    );
    let mut vector = [0.0; DIMS];
    vector[..values.len()].copy_from_slice(values);
    Ok(vector)
}

/// Keep the strongest matching field per task. The upstream judge runs on
/// the resulting shortlist, without sending task contents to Cohere.
pub(crate) struct BestField;

impl RerankModel<DIMS> for BestField {
    async fn rerank<'a, T: Send>(
        &self,
        _query: Content<'a>,
        candidates: Vec<SearchResults<T, DIMS>>,
    ) -> anyhow::Result<Vec<Reranked<T>>> {
        let mut ranked: Vec<_> = candidates
            .into_iter()
            .filter_map(|task| {
                let score = task
                    .matches
                    .iter()
                    .map(|field| field.score)
                    .max_by(f32::total_cmp)?;
                Some(Reranked {
                    item: task.metadata,
                    score,
                })
            })
            .collect();
        ranked.sort_by(|a, b| b.score.total_cmp(&a.score));
        Ok(ranked)
    }
}
