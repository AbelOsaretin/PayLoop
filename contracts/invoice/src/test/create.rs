extern crate alloc;

use super::{create_token, Fixture};
use crate::{Error, InvoiceContract, InvoiceContractClient, InvoiceCreated, InvoiceStatus};
use alloc::string::ToString;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, Event as _, IntoVal, String, Symbol,
};

#[test]
fn constructor_sets_the_same_state_initialize_did() {
    let s = Fixture::new();
    // Exactly the state the old `initialize` wrote: admin, default token,
    // allowlist seeded with the default token, no invoices created yet.
    assert_eq!(s.contract.default_token_address(), s.token);
    let allowed = s.contract.get_allowed_tokens();
    assert_eq!(allowed.len(), 1);
    assert_eq!(allowed.get(0).unwrap(), s.token);
    assert_eq!(s.contract.invoice_count(), 0);
}

#[test]
fn attacker_cannot_hijack_a_deployment() {
    let s = Fixture::new();

    // The old attack: deploy, then race the deployer to `initialize` the
    // fresh instance with the attacker's own admin and token. With the
    // constructor there is no separate initialize step to race — the state
    // is set inside the deployment itself — and `initialize` no longer
    // exists as an entrypoint, so there is nothing to call.
    //
    // The most an attacker can do is deploy their own separate instance.
    // That gives them their own contract, never the deployer's.
    let attacker = Address::generate(&s.env);
    let (attacker_token, _) = create_token(&s.env, &attacker);
    let attacker_id = s
        .env
        .register(InvoiceContract, (attacker.clone(), attacker_token.clone()));
    let attacker_contract = InvoiceContractClient::new(&s.env, &attacker_id);

    // The attacker's instance has the attacker's admin and token.
    assert_eq!(attacker_contract.default_token_address(), attacker_token);
    // The deployer's instance is untouched: still the deployer's token,
    // still only that token in the allowlist, still no invoices created.
    assert_eq!(s.contract.default_token_address(), s.token);
    let allowed = s.contract.get_allowed_tokens();
    assert_eq!(allowed.len(), 1);
    assert_eq!(allowed.get(0).unwrap(), s.token);
    assert_eq!(s.contract.invoice_count(), 0);
}

#[test]
fn timestamps_are_recorded() {
    let s = Fixture::builder()
        .timestamp(1_700_000_000)
        .client_balance(10_000_000)
        .build();

    let id = s.contract.create_invoice(
        &s.freelancer,
        &s.client,
        &5_000_000i128,
        &String::from_str(&s.env, "job"),
        &1_700_100_000u64,
    );
    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.created_at, 1_700_000_000);
    assert_eq!(inv.due_date, 1_700_100_000);
    assert_eq!(inv.paid_at, 0);

    s.env.ledger().with_mut(|l| l.timestamp = 1_700_050_000);
    s.contract.fund_invoice(&id);
    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.paid_at, 1_700_050_000);
}

#[test]
fn create_invoice_ids_increment() {
    let s = Fixture::new();
    let a = s.create_default_invoice(1_000_000);
    let b = s.create_default_invoice(1_000_000);
    let c = s.create_default_invoice(1_000_000);
    assert_eq!((a, b, c), (1, 2, 3));
}

#[test]
fn rejects_non_positive_amount() {
    let s = Fixture::new();
    let res = s.contract.try_create_invoice(
        &s.freelancer,
        &s.client,
        &0i128,
        &String::from_str(&s.env, "job"),
        &0u64,
    );
    assert_eq!(res, Err(Ok(Error::InvalidAmount)));
}

#[test]
fn rejects_negative_amount() {
    let s = Fixture::new();
    let res = s.contract.try_create_invoice(
        &s.freelancer,
        &s.client,
        &-1i128,
        &String::from_str(&s.env, "job"),
        &0u64,
    );
    assert_eq!(res, Err(Ok(Error::InvalidAmount)));
}

#[test]
fn accepts_minimum_positive_amount() {
    let s = Fixture::new();
    let id = s.create_default_invoice(1);
    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.amount, 1);
    assert_eq!(inv.status, InvoiceStatus::Pending);
}

#[test]
fn rejects_self_directed_invoice() {
    let s = Fixture::new();
    let res = s.contract.try_create_invoice(
        &s.freelancer,
        &s.freelancer,
        &1_000_000i128,
        &String::from_str(&s.env, "job"),
        &0u64,
    );
    assert_eq!(res, Err(Ok(Error::InvalidParties)));
}

#[test]
fn rejects_empty_description() {
    let s = Fixture::new();
    let res = s.contract.try_create_invoice(
        &s.freelancer,
        &s.client,
        &1_000_000i128,
        &String::from_str(&s.env, ""),
        &0u64,
    );
    assert_eq!(res, Err(Ok(Error::InvalidDescription)));
}

#[test]
fn create_invoice_publishes_created_event_and_persists_fields() {
    let s = Fixture::builder().timestamp(1_700_000_123).build();
    let description = String::from_str(&s.env, "Design milestone");
    let id = s.contract.create_invoice(
        &s.freelancer,
        &s.client,
        &2_500_000i128,
        &description,
        &1_700_999_999u64,
    );

    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.id, 1);
    assert_eq!(inv.freelancer, s.freelancer);
    assert_eq!(inv.client, s.client);
    assert_eq!(inv.token, s.token);
    assert_eq!(inv.amount, 2_500_000i128);
    assert_eq!(inv.description, description);
    assert_eq!(inv.due_date, 1_700_999_999u64);
    assert_eq!(inv.status, InvoiceStatus::Pending);
    assert_eq!(inv.created_at, 1_700_000_123);
    assert_eq!(inv.paid_at, 0);

    let events = s.env.events().all().filter_by_contract(&s.contract.address);
    assert_eq!(
        events.events(),
        &[InvoiceCreated {
            freelancer: s.freelancer.clone(),
            client: s.client.clone(),
            id,
            amount: 2_500_000i128,
        }
        .to_xdr(&s.env, &s.contract.address)],
    );
}

#[test]
fn get_invoice_missing_returns_not_found() {
    let s = Fixture::new();
    let res = s.contract.try_get_invoice(&42u64);
    assert_eq!(res, Err(Ok(Error::InvoiceNotFound)));
}

#[test]
fn create_invoice_succeeds_with_freelancer_auth() {
    let a = Fixture::explicit_auth();
    let id = a.create_invoice_with_freelancer_auth();
    assert_eq!(id, 1);
}

#[test]
fn create_invoice_fails_without_freelancer_auth() {
    let a = Fixture::explicit_auth();
    // No auth at all: the freelancer's require_auth must fail the call.
    let res = a.contract.try_create_invoice(
        &a.freelancer,
        &a.client,
        &1_000_000i128,
        &String::from_str(&a.env, "job"),
        &0u64,
    );
    assert!(res.is_err());
}

#[test]
fn create_invoice_rejects_impostor_auth() {
    let a = Fixture::explicit_auth();
    let impostor = Address::generate(&a.env);
    // The impostor signs a create_invoice invoke, but the contract requires
    // the *freelancer's* auth — a different address — so it must fail.
    a.env.mock_auths(&[MockAuth {
        address: &impostor,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "create_invoice",
            args: (
                a.freelancer.clone(),
                a.client.clone(),
                1_000_000i128,
                String::from_str(&a.env, "job"),
                0u64,
            )
                .into_val(&a.env),
            sub_invokes: &[],
        },
    }]);
    let res = a.contract.try_create_invoice(
        &a.freelancer,
        &a.client,
        &1_000_000i128,
        &String::from_str(&a.env, "job"),
        &0u64,
    );
    assert!(res.is_err());
}

#[test]
fn version_reports_the_current_semantic_version() {
    let s = Fixture::new();
    // The version is a semantic version, major_minor_patch, per the policy
    // in contracts/invoice/README.md. The old "v1" value is gone.
    assert_eq!(s.contract.version(), Symbol::new(&s.env, "1_1_0"));
    assert_ne!(s.contract.version(), Symbol::new(&s.env, "v1"));
}

#[test]
fn version_is_a_semantic_version() {
    let s = Fixture::new();
    let v = s.contract.version().to_string();
    // Three numeric parts separated by two underscores. Dots are not
    // allowed in a Soroban Symbol, so underscores stand in for them.
    assert_eq!(v.split('_').count(), 3);
    assert!(v.chars().all(|c| c.is_ascii_digit() || c == '_'));
}
