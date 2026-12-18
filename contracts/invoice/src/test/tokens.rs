use super::{create_token, Fixture};
use crate::Error;
use soroban_sdk::{
    testutils::{MockAuth, MockAuthInvoke},
    token, IntoVal, String,
};

#[test]
fn create_invoice_with_allowed_token_succeeds() {
    let s = Fixture::new();

    // Create a second token and add it to the allowlist
    let (token2, token2_admin) = create_token(&s.env, &s.admin);
    s.contract.add_allowed_token(&s.admin, &token2);

    // Verify token2 is in the allowlist
    let allowed = s.contract.get_allowed_tokens();
    assert_eq!(allowed.len(), 2); // default token + token2

    // Mint on the second token
    token2_admin.mint(&s.client, &5_000_000i128);

    // Create an invoice using the second token
    let id = s.contract.create_invoice_with_token(
        &s.freelancer,
        &s.client,
        &5_000_000i128,
        &String::from_str(&s.env, "job in token2"),
        &0u64,
        &token2,
    );
    assert_eq!(id, 1);

    // Verify invoice stored the token
    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.token, token2);
    assert_eq!(inv.amount, 5_000_000i128);

    // Fund with token2
    let token2_client = token::Client::new(&s.env, &token2);
    assert_eq!(token2_client.balance(&s.client), 5_000_000i128);

    s.contract.fund_invoice(&id);

    // Verify funds transferred in token2
    assert_eq!(token2_client.balance(&s.client), 0);
    assert_eq!(token2_client.balance(&s.freelancer), 5_000_000i128);
}

#[test]
fn create_invoice_with_disallowed_token_fails() {
    let s = Fixture::new();

    // Create a token but do NOT add it to the allowlist
    let (token_disallowed, _) = create_token(&s.env, &s.admin);

    // Attempt to create an invoice with the disallowed token
    let res = s.contract.try_create_invoice_with_token(
        &s.freelancer,
        &s.client,
        &1_000_000i128,
        &String::from_str(&s.env, "job"),
        &0u64,
        &token_disallowed,
    );

    // Must fail with TokenNotAllowed error
    assert_eq!(res, Err(Ok(Error::TokenNotAllowed)));
}

#[test]
fn default_token_always_in_allowlist() {
    let s = Fixture::new();

    // After construction, the default token should be in the allowlist
    let allowed = s.contract.get_allowed_tokens();
    assert_eq!(allowed.len(), 1);
    assert_eq!(allowed.get(0).unwrap(), s.token);
}

#[test]
fn create_invoice_uses_default_token_when_not_specified() {
    let s = Fixture::builder().client_balance(1_000_000).build();

    // Create invoice without specifying token (uses default)
    let id = s.create_default_invoice(1_000_000);

    // Verify invoice used the default token
    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.token, s.token);
}

#[test]
fn add_allowed_token_is_idempotent_for_duplicate_token() {
    let s = Fixture::new();
    let (token2, _) = create_token(&s.env, &s.admin);

    s.contract.add_allowed_token(&s.admin, &token2);
    s.contract.add_allowed_token(&s.admin, &token2);
    s.contract.add_allowed_token(&s.admin, &s.token);

    let allowed = s.contract.get_allowed_tokens();
    assert_eq!(allowed.len(), 2);
    assert_eq!(allowed.get(0).unwrap(), s.token);
    assert_eq!(allowed.get(1).unwrap(), token2);
}

#[test]
fn add_allowed_token_requires_admin_auth() {
    let a = Fixture::explicit_auth();
    let (token2, _) = create_token(&a.env, &a.admin);

    // Without admin authorization, adding a token must fail.
    let res = a.contract.try_add_allowed_token(&a.admin, &token2);
    assert!(res.is_err());
    assert_eq!(a.contract.get_allowed_tokens().len(), 1);

    // With explicit admin authorization, adding the token succeeds.
    a.env.mock_auths(&[MockAuth {
        address: &a.admin,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "add_allowed_token",
            args: (a.admin.clone(), token2.clone()).into_val(&a.env),
            sub_invokes: &[],
        },
    }]);
    a.contract.add_allowed_token(&a.admin, &token2);
    assert_eq!(a.contract.get_allowed_tokens().len(), 2);
}
