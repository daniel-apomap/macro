use std::{
    convert::Infallible,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::FromRequestParts,
    http::{
        Request,
        header::{AUTHORIZATION, COOKIE},
        request::Builder,
    },
};
use axum_extra::extract::Cached;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use macro_auth::{
    credential::access_token_cookie_name,
    macro_api_token::{EncodeMacroApiTokenArgs, encode_macro_api_token},
    middleware::decode_jwt::{JwtValidationArgs, MacroAccessToken},
};
use macro_authorization::{
    CODE_EXECUTION_HEADER, INTERNAL_API_KEY_HEADER, INTERNAL_MACRO_ORGANIZATION_ID_HEADER,
    INTERNAL_MACRO_USER_ID_HEADER, InternalAuthConfig, MacroAuthJwtValidator,
    MacroAuthorizationRejection, MacroAuthorizationServiceImpl, MacroAuthorizationState,
    NoBotAuthorizer, OptionalMacroAuthorizationExtractor, ResolvedApiKeyUser, USER_API_KEY_HEADER,
    UserApiKeyAuthorizationRepo, UserApiKeyAuthorizerService, UserOrInternalService,
};
use macro_user_id::user_id::MacroUserIdStr;

use super::*;

const OWNER: &str = "macro|owner@example.com";
const ACCOUNT: Uuid = Uuid::from_u128(1);
const INTERNAL_KEY: &str = "fixture-internal-key";
const USER_KEY: &str = "mak_fixture";
const GRAPHQL_PATH: &str = "/dss/items/soup/graphql";
const PRIVATE: &str = include_str!(
    "../../../../../../tooling/xtask/crates/xtask_local/src/local/identity/macro-api-token.local.private.pem"
);
const PUBLIC: &str = include_str!(
    "../../../../../../tooling/xtask/crates/xtask_local/src/local/identity/macro-api-token.local.public.pem"
);

#[derive(Clone)]
struct FixtureApiKeys;

impl UserApiKeyAuthorizationRepo for FixtureApiKeys {
    type Err = Infallible;

    async fn find_key_owner(&self, api_key: &str) -> Result<Option<ResolvedApiKeyUser>, Self::Err> {
        Ok((api_key == USER_KEY).then(|| ResolvedApiKeyUser {
            macro_user_id: MacroUserIdStr::parse_from_str(OWNER).unwrap(),
            fusion_user_id: ACCOUNT.to_string(),
            organization_id: Some(42),
            account_manager: None,
        }))
    }

    async fn mark_account_manager_grant_used(&self, _: Uuid) -> Result<(), Self::Err> {
        unreachable!("the fixture key belongs to the account owner")
    }
}

fn session_token() -> String {
    let exp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as usize
        + 300;
    let claims = MacroAccessToken {
        aud: String::new(),
        exp,
        tid: "fixture-tenant".into(),
        iss: String::new(),
        email: "owner@example.com".into(),
        fusion_user_id: ACCOUNT.to_string(),
        macro_user_id: OWNER.into(),
        macro_organization_id: Some(42),
        root_macro_id: None,
    };
    let mut header = Header::new(Algorithm::HS256);
    header.kid = Some("fixture-access-token".into());
    jsonwebtoken::encode(&header, &claims, &EncodingKey::from_secret(b"")).unwrap()
}

fn macro_api_token(routine_id: Option<Uuid>) -> String {
    encode_macro_api_token(EncodeMacroApiTokenArgs {
        fusionauth_id: ACCOUNT.to_string(),
        macro_user_id: OWNER.into(),
        organization_id: Some(42),
        issuer: "fixture".into(),
        private_key: PRIVATE.into(),
        expiry_seconds: 300,
        agent_id: None,
        agent_via: None,
        agent_correlation_id: None,
        agent_session_id: None,
        routine_id,
        agent_scope: None,
    })
    .unwrap()
}

/// Use the same extractor and actor builder as the DSS GraphQL HTTP handler,
/// without starting the other services that make up the Soup schema.
async fn extract_viewer(
    request: Builder,
) -> Result<Option<GraphqlViewer>, MacroAuthorizationRejection> {
    let authorization = MacroAuthorizationState::new(Arc::new(MacroAuthorizationServiceImpl::new(
        MacroAuthJwtValidator::new(JwtValidationArgs::testing_macro_token("fixture", PUBLIC)),
        InternalAuthConfig {
            api_key: INTERNAL_KEY.into(),
            default_user_id: None,
        },
        NoBotAuthorizer,
        UserApiKeyAuthorizerService::new(FixtureApiKeys),
    )));
    let (mut parts, ()) = request.body(()).unwrap().into_parts();
    let Cached(auth) = Cached::<OptionalMacroAuthorizationExtractor<_, UserOrInternalService>>::from_request_parts(
        &mut parts,
        &authorization,
    )
    .await?;
    Ok(auth
        .authorization
        .as_ref()
        .and_then(|principal| GraphqlViewer::for_http(principal, &parts.headers)))
}

#[tokio::test]
async fn only_a_direct_unmarked_session_gives_the_graphql_actor_session_authority() {
    let cookie = format!("{}={}", access_token_cookie_name(), session_token());
    let bearer = format!("Bearer {}", session_token());
    for (case, request, expected_session) in [
        (
            "human browser session",
            Request::post(GRAPHQL_PATH).header(COOKIE, cookie.as_str()),
            true,
        ),
        (
            "internal service acting as the same owner",
            Request::post(GRAPHQL_PATH)
                .header(COOKIE, cookie.as_str())
                .header(INTERNAL_API_KEY_HEADER, INTERNAL_KEY)
                .header(INTERNAL_MACRO_USER_ID_HEADER, OWNER)
                .header(INTERNAL_MACRO_ORGANIZATION_ID_HEADER, "42"),
            false,
        ),
        (
            "program with a session token",
            Request::post(GRAPHQL_PATH)
                .header(AUTHORIZATION, bearer.as_str())
                .header(CODE_EXECUTION_HEADER, "1"),
            false,
        ),
        (
            "Macro API JWT without program attribution",
            Request::post(GRAPHQL_PATH)
                .header(COOKIE, cookie.as_str())
                .header(AUTHORIZATION, format!("Bearer {}", macro_api_token(None))),
            false,
        ),
        (
            "routine JWT signed for the same owner",
            Request::post(GRAPHQL_PATH).header(
                AUTHORIZATION,
                format!("Bearer {}", macro_api_token(Some(Uuid::from_u128(2)))),
            ),
            false,
        ),
        (
            "user API key for the same owner",
            Request::post(GRAPHQL_PATH)
                .header(COOKIE, cookie.as_str())
                .header(USER_API_KEY_HEADER, USER_KEY),
            false,
        ),
    ] {
        let viewer = extract_viewer(request).await.unwrap().unwrap();
        // These credentials still establish the ordinary GraphQL actor.
        assert_eq!(viewer.actor.user_id.as_ref(), OWNER, "{case}");
        assert_eq!(viewer.actor.organization_id, Some(42), "{case}");
        assert_eq!(
            viewer.actor.has_verified_human_session, expected_session,
            "{case}"
        );
    }
}

#[tokio::test]
async fn unverified_identity_headers_do_not_create_a_graphql_actor() {
    let request = Request::post(GRAPHQL_PATH)
        .header(INTERNAL_MACRO_USER_ID_HEADER, OWNER)
        .header(INTERNAL_MACRO_ORGANIZATION_ID_HEADER, "42");
    assert!(extract_viewer(request).await.unwrap().is_none());

    let request = Request::post(GRAPHQL_PATH).header(AUTHORIZATION, "Bearer invalid-session");
    assert!(extract_viewer(request).await.is_err());
}
