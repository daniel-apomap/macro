//! Serves an `aws_sdk_sqs::Client` from PostgreSQL queues (`pg_queue`), for
//! self-hosted installations without SQS.
//!
//! [`PgSqsConnector`] is an HTTP connector for the AWS SDK: a client built with
//! it never opens a socket. Each SQS JSON-protocol request is answered from
//! `workspace_queue` instead, so code written against SQS (producers,
//! `sqs_worker` consumers, receipt handles, visibility changes and receive
//! counts) runs unchanged. Only the queue URLs a process is configured with
//! are served; any other URL answers `QueueDoesNotExist`, so nothing falls
//! back to AWS.
//!
//! Semantics are `pg_queue`'s: at-least-once delivery, the queue's visibility
//! timeout and receive limit, then a dead letter. Message attributes are not
//! stored (send them in the body when a consumer needs them), and FIFO groups
//! and deduplication keys behave as `pg_queue` documents.

#![deny(missing_docs)]

mod protocol;

use std::{collections::HashMap, sync::Arc};

use aws_smithy_runtime_api::client::{
    http::{
        HttpClient, HttpConnector, HttpConnectorFuture, HttpConnectorSettings, SharedHttpConnector,
    },
    orchestrator::HttpRequest,
    result::ConnectorError,
    runtime_components::RuntimeComponents,
};
use http_body_util::BodyExt;
use pg_queue::PgQueue;
pub use pg_queue::QueueSettings;
use sqlx::PgPool;

#[cfg(test)]
mod test;

/// One SQS queue URL served from a PostgreSQL queue.
#[derive(Clone, Debug)]
pub struct QueueRoute {
    /// The queue URL (or name) callers pass as `QueueUrl`.
    pub url: String,
    /// The queue's name in `workspace_queue.messages`.
    pub queue: &'static str,
    /// The SQS queue's visibility timeout and receive limit.
    pub settings: QueueSettings,
}

/// An AWS SDK HTTP connector that answers SQS requests from `pg_queue`.
#[derive(Clone, Debug)]
pub struct PgSqsConnector {
    queues: Arc<HashMap<String, PgQueue>>,
}

impl PgSqsConnector {
    /// Serve `routes` from `pool`. A later route with the same URL replaces
    /// an earlier one.
    pub fn new(pool: PgPool, routes: impl IntoIterator<Item = QueueRoute>) -> Self {
        let queues = routes
            .into_iter()
            .map(|route| {
                (
                    route.url,
                    PgQueue::new(pool.clone(), route.queue, route.settings),
                )
            })
            .collect();
        Self {
            queues: Arc::new(queues),
        }
    }

    /// An SQS client from `config` whose requests this connector answers.
    pub fn client(&self, config: aws_sdk_sqs::config::Builder) -> aws_sdk_sqs::Client {
        aws_sdk_sqs::Client::from_conf(config.http_client(self.clone()).build())
    }

    fn queue(&self, url: &str) -> Option<&PgQueue> {
        self.queues.get(url)
    }
}

impl HttpClient for PgSqsConnector {
    fn http_connector(
        &self,
        _settings: &HttpConnectorSettings,
        _components: &RuntimeComponents,
    ) -> SharedHttpConnector {
        SharedHttpConnector::new(self.clone())
    }
}

impl HttpConnector for PgSqsConnector {
    fn call(&self, request: HttpRequest) -> HttpConnectorFuture {
        let connector = self.clone();
        let operation = request
            .headers()
            .get("x-amz-target")
            .and_then(|target| target.strip_prefix("AmazonSQS."))
            .map(str::to_owned);
        let body = request.into_body();
        HttpConnectorFuture::new(async move {
            // Read the body as a socket transport would. The SDK's
            // stalled-stream protection watches the upload until its body is
            // consumed, and times out a request whose body is never read once
            // the grace period (5 s by default) ends: every long poll that
            // waits longer would fail.
            let body = body.collect().await.map_err(ConnectorError::user)?;
            Ok(protocol::serve(&connector, operation.as_deref(), &body.to_bytes()).await)
        })
    }
}
