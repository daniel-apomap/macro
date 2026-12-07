//! The SQS JSON protocol (`awsJson1_0`, `X-Amz-Target: AmazonSQS.<Action>`)
//! for the actions Macro's queue code uses.

use std::{
    collections::HashMap,
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use aws_smithy_runtime_api::{client::orchestrator::HttpResponse, http::StatusCode};
use aws_smithy_types::body::SdkBody;
use md5::{Digest, Md5};
use pg_queue::{OutgoingMessage, PgQueue, QueueError, Receipt, ReceivedMessage};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::PgSqsConnector;

/// SQS caps a long poll at 20 seconds and a receive at 10 messages.
const MAX_WAIT_SECONDS: i64 = 20;
const MAX_RECEIVE: i64 = 10;
/// SQS caps a message delay at 15 minutes.
const MAX_DELAY_SECONDS: i64 = 900;
/// SQS caps a visibility timeout at 12 hours.
const MAX_VISIBILITY_SECONDS: i64 = 12 * 60 * 60;

/// A refused or failed request, rendered as an SQS JSON error.
#[derive(Debug)]
pub(crate) struct Fault {
    status: u16,
    code: &'static str,
    message: &'static str,
}

impl Fault {
    fn client(code: &'static str, message: &'static str) -> Self {
        Self {
            status: 400,
            code,
            message,
        }
    }

    fn queue(error: QueueError) -> Self {
        match error {
            QueueError::MalformedReceipt => {
                Self::client("ReceiptHandleIsInvalid", "malformed receipt handle")
            }
            // A 500 is retried by the SDK's standard retry policy.
            QueueError::Database(error) => {
                tracing::warn!(error = %error, "postgres queue request failed");
                Self {
                    status: 500,
                    code: "InternalError",
                    message: "queue database request failed",
                }
            }
        }
    }
}

pub(crate) async fn serve(
    connector: &PgSqsConnector,
    operation: Option<&str>,
    body: Option<&[u8]>,
) -> HttpResponse {
    let outcome = match (operation, body) {
        (Some(operation), Some(body)) => dispatch(connector, operation, body).await,
        _ => Err(Fault::client("InvalidAction", "unsupported request")),
    };
    match outcome {
        Ok(value) => response(200, &value),
        Err(fault) => {
            let mut response = response(
                fault.status,
                &json!({
                    "__type": format!("com.amazonaws.sqs#{}", fault.code),
                    "message": fault.message,
                }),
            );
            // SQS keeps its query-protocol error codes; the SDK matches
            // modeled errors by this header.
            if let Some(code) = query_code(fault.code) {
                let sender = if fault.status < 500 {
                    "Sender"
                } else {
                    "Receiver"
                };
                response
                    .headers_mut()
                    .insert("x-amzn-query-error", format!("{code};{sender}"));
            }
            response
        }
    }
}

fn query_code(code: &str) -> Option<&'static str> {
    match code {
        "QueueDoesNotExist" => Some("AWS.SimpleQueueService.NonExistentQueue"),
        "ReceiptHandleIsInvalid" => Some("ReceiptHandleIsInvalid"),
        "InvalidParameterValue" => Some("InvalidParameterValue"),
        "InvalidAction" => Some("InvalidAction"),
        _ => None,
    }
}

fn response(status: u16, value: &Value) -> HttpResponse {
    let status = StatusCode::try_from(status)
        .unwrap_or_else(|_| StatusCode::try_from(500).expect("500 is a valid status code"));
    let mut response = HttpResponse::new(status, SdkBody::from(value.to_string()));
    response
        .headers_mut()
        .insert("content-type", "application/x-amz-json-1.0");
    response
}

fn input<T: DeserializeOwned>(body: &[u8]) -> Result<T, Fault> {
    serde_json::from_slice(body)
        .map_err(|_| Fault::client("InvalidParameterValue", "malformed request body"))
}

fn output<T: Serialize>(value: T) -> Result<Value, Fault> {
    serde_json::to_value(value).map_err(|_| Fault {
        status: 500,
        code: "InternalError",
        message: "could not encode the response",
    })
}

async fn dispatch(
    connector: &PgSqsConnector,
    operation: &str,
    body: &[u8],
) -> Result<Value, Fault> {
    match operation {
        "SendMessage" => send_message(connector, input(body)?).await,
        "SendMessageBatch" => send_message_batch(connector, input(body)?).await,
        "ReceiveMessage" => receive_message(connector, input(body)?).await,
        "DeleteMessage" => delete_message(connector, input(body)?).await,
        "DeleteMessageBatch" => delete_message_batch(connector, input(body)?).await,
        "ChangeMessageVisibility" => change_visibility(connector, input(body)?).await,
        "ChangeMessageVisibilityBatch" => change_visibility_batch(connector, input(body)?).await,
        "GetQueueUrl" => get_queue_url(connector, input(body)?),
        _ => Err(Fault::client("InvalidAction", "unsupported SQS action")),
    }
}

fn queue<'c>(connector: &'c PgSqsConnector, url: &str) -> Result<&'c PgQueue, Fault> {
    connector.queue(url).ok_or_else(|| {
        tracing::warn!("SQS request for a queue that has no postgres route");
        Fault::client("QueueDoesNotExist", "the queue has no postgres route")
    })
}

fn md5_hex(value: &str) -> String {
    Md5::digest(value.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// A message id for the response. `pg_queue` does not return the row ids of
/// a send, and no caller reads them beyond logging.
fn message_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let started = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default();
    format!("pg-{started:x}-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

fn seconds(value: Option<i64>, max: i64) -> Duration {
    Duration::from_secs(value.unwrap_or(0).clamp(0, max).unsigned_abs())
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct SendMessageInput {
    queue_url: String,
    message_body: String,
    delay_seconds: Option<i64>,
    message_group_id: Option<String>,
    message_deduplication_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct SendMessageBatchInput {
    queue_url: String,
    entries: Vec<SendMessageBatchEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct SendMessageBatchEntry {
    id: String,
    message_body: String,
    delay_seconds: Option<i64>,
    message_group_id: Option<String>,
    message_deduplication_id: Option<String>,
}

fn outgoing(
    body: String,
    delay: Option<i64>,
    group: Option<String>,
    deduplication_key: Option<String>,
) -> OutgoingMessage {
    OutgoingMessage {
        body,
        delay: seconds(delay, MAX_DELAY_SECONDS),
        group,
        deduplication_key,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct SentMessage {
    #[serde(rename = "MD5OfMessageBody")]
    md5_of_message_body: String,
    message_id: String,
}

async fn send_message(connector: &PgSqsConnector, input: SendMessageInput) -> Result<Value, Fault> {
    let digest = md5_hex(&input.message_body);
    queue(connector, &input.queue_url)?
        .send(&[outgoing(
            input.message_body,
            input.delay_seconds,
            input.message_group_id,
            input.message_deduplication_id,
        )])
        .await
        .map_err(Fault::queue)?;
    output(SentMessage {
        md5_of_message_body: digest,
        message_id: message_id(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct SentBatchEntry {
    id: String,
    #[serde(rename = "MD5OfMessageBody")]
    md5_of_message_body: String,
    message_id: String,
}

async fn send_message_batch(
    connector: &PgSqsConnector,
    input: SendMessageBatchInput,
) -> Result<Value, Fault> {
    let queue = queue(connector, &input.queue_url)?;
    let mut sent = Vec::with_capacity(input.entries.len());
    let mut messages = Vec::with_capacity(input.entries.len());
    for entry in input.entries {
        sent.push(SentBatchEntry {
            id: entry.id,
            md5_of_message_body: md5_hex(&entry.message_body),
            message_id: message_id(),
        });
        messages.push(outgoing(
            entry.message_body,
            entry.delay_seconds,
            entry.message_group_id,
            entry.message_deduplication_id,
        ));
    }
    // One transaction: the whole batch is stored or none of it is.
    queue.send(&messages).await.map_err(Fault::queue)?;
    output(json!({ "Successful": sent, "Failed": [] }))
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ReceiveMessageInput {
    queue_url: String,
    max_number_of_messages: Option<i64>,
    wait_time_seconds: Option<i64>,
    visibility_timeout: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct Message {
    message_id: String,
    receipt_handle: String,
    #[serde(rename = "MD5OfBody")]
    md5_of_body: String,
    body: String,
    attributes: HashMap<&'static str, String>,
}

impl From<ReceivedMessage> for Message {
    fn from(message: ReceivedMessage) -> Self {
        Self {
            message_id: message.receipt.message_id().to_string(),
            receipt_handle: message.receipt.to_string(),
            md5_of_body: md5_hex(&message.body),
            attributes: HashMap::from([(
                "ApproximateReceiveCount",
                message.receipt.receive_count().to_string(),
            )]),
            body: message.body,
        }
    }
}

async fn receive_message(
    connector: &PgSqsConnector,
    input: ReceiveMessageInput,
) -> Result<Value, Fault> {
    let queue = queue(connector, &input.queue_url)?;
    let limit = input
        .max_number_of_messages
        .unwrap_or(1)
        .clamp(1, MAX_RECEIVE);
    let messages = queue
        .receive(
            u16::try_from(limit).unwrap_or(1),
            seconds(input.wait_time_seconds, MAX_WAIT_SECONDS),
        )
        .await
        .map_err(Fault::queue)?;
    if let Some(timeout) = input.visibility_timeout {
        // The claim used the queue's timeout; apply the receive's own.
        let timeout = seconds(Some(timeout), MAX_VISIBILITY_SECONDS);
        for message in &messages {
            queue
                .change_visibility(message.receipt, timeout)
                .await
                .map_err(Fault::queue)?;
        }
    }
    output(json!({
        "Messages": messages.into_iter().map(Message::from).collect::<Vec<_>>(),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct DeleteMessageInput {
    queue_url: String,
    receipt_handle: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct DeleteMessageBatchInput {
    queue_url: String,
    entries: Vec<DeleteMessageBatchEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct DeleteMessageBatchEntry {
    id: String,
    receipt_handle: String,
}

fn receipt(handle: &str) -> Result<Receipt, Fault> {
    handle.parse().map_err(Fault::queue)
}

/// A stale receipt deletes nothing: the message was delivered again and the
/// newer delivery owns it, as with an expired SQS receipt handle.
async fn delete(queue: &PgQueue, handle: &str) -> Result<(), Fault> {
    let deleted = queue.delete(receipt(handle)?).await.map_err(Fault::queue)?;
    if !deleted {
        tracing::debug!(queue = queue.name(), "delete with a stale receipt");
    }
    Ok(())
}

async fn delete_message(
    connector: &PgSqsConnector,
    input: DeleteMessageInput,
) -> Result<Value, Fault> {
    delete(queue(connector, &input.queue_url)?, &input.receipt_handle).await?;
    Ok(json!({}))
}

async fn delete_message_batch(
    connector: &PgSqsConnector,
    input: DeleteMessageBatchInput,
) -> Result<Value, Fault> {
    let queue = queue(connector, &input.queue_url)?;
    let mut successful = Vec::with_capacity(input.entries.len());
    for entry in input.entries {
        delete(queue, &entry.receipt_handle).await?;
        successful.push(json!({ "Id": entry.id }));
    }
    Ok(json!({ "Successful": successful, "Failed": [] }))
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ChangeVisibilityInput {
    queue_url: String,
    receipt_handle: String,
    visibility_timeout: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ChangeVisibilityBatchInput {
    queue_url: String,
    entries: Vec<ChangeVisibilityBatchEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ChangeVisibilityBatchEntry {
    id: String,
    receipt_handle: String,
    visibility_timeout: i64,
}

async fn hide(queue: &PgQueue, handle: &str, timeout: i64) -> Result<(), Fault> {
    let changed = queue
        .change_visibility(
            receipt(handle)?,
            seconds(Some(timeout), MAX_VISIBILITY_SECONDS),
        )
        .await
        .map_err(Fault::queue)?;
    if !changed {
        tracing::debug!(
            queue = queue.name(),
            "visibility change with a stale receipt"
        );
    }
    Ok(())
}

async fn change_visibility(
    connector: &PgSqsConnector,
    input: ChangeVisibilityInput,
) -> Result<Value, Fault> {
    hide(
        queue(connector, &input.queue_url)?,
        &input.receipt_handle,
        input.visibility_timeout,
    )
    .await?;
    Ok(json!({}))
}

async fn change_visibility_batch(
    connector: &PgSqsConnector,
    input: ChangeVisibilityBatchInput,
) -> Result<Value, Fault> {
    let queue = queue(connector, &input.queue_url)?;
    let mut successful = Vec::with_capacity(input.entries.len());
    for entry in input.entries {
        hide(queue, &entry.receipt_handle, entry.visibility_timeout).await?;
        successful.push(json!({ "Id": entry.id }));
    }
    Ok(json!({ "Successful": successful, "Failed": [] }))
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct GetQueueUrlInput {
    queue_name: String,
}

fn get_queue_url(connector: &PgSqsConnector, input: GetQueueUrlInput) -> Result<Value, Fault> {
    queue(connector, &input.queue_name)?;
    Ok(json!({ "QueueUrl": input.queue_name }))
}
