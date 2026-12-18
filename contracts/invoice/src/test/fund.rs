use super::{create_token, Fixture};
use crate::{Error, InvoiceContract, InvoiceContractClient, InvoicePaid, InvoiceStatus};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, Env, Event as _, IntoVal, String,
};

#[test]
fn create_then_fund_pays_freelancer() {
    let s = Fixture::builder().client_balance(2_000_000_000).build();

    let id = s.contract.create_invoice(
        &s.freelancer,
        &s.client,
        &2_000_000_000i128,
        &String::from_str(&s.env, "Landing page copy"),
        &0u64,
    );
    assert_eq!(id, 1);

    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.status, InvoiceStatus::Pending);
    assert_eq!(inv.amount, 2_000_000_000i128);

    let token_client = s.token_client();
    assert_eq!(token_client.balance(&s.client), 2_000_000_000i128);
    assert_eq!(token_client.balance(&s.freelancer), 0);

    s.contract.fund_invoice(&id);

    // Instant release: funds moved client -> freelancer.
    assert_eq!(token_client.balance(&s.client), 0);
    assert_eq!(token_client.balance(&s.freelancer), 2_000_000_000i128);

    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.status, InvoiceStatus::Paid);
    assert!(inv.paid_at >= inv.created_at);
}

#[test]
fn double_funding_is_rejected() {
    let s = Fixture::builder().client_balance(10_000_000).build();
    let id = s.create_default_invoice(5_000_000);
    s.contract.fund_invoice(&id);

    let res = s.contract.try_fund_invoice(&id);
    assert_eq!(res, Err(Ok(Error::AlreadyPaid)));
}

#[test]
fn funding_missing_invoice_errors() {
    let s = Fixture::new();
    let res = s.contract.try_fund_invoice(&999u64);
    assert_eq!(res, Err(Ok(Error::InvoiceNotFound)));
}

#[test]
fn funding_whole_balance_succeeds_exactly() {
    let s = Fixture::builder().client_balance(1_000_000).build();
    let id = s.create_default_invoice(1_000_000);
    s.contract.fund_invoice(&id);

    let token_client = s.token_client();
    assert_eq!(token_client.balance(&s.freelancer), 1_000_000i128);
    assert_eq!(token_client.balance(&s.client), 0i128);
}

#[test]
fn funding_short_balance_errors() {
    let s = Fixture::builder().client_balance(500_000).build();
    let id = s.create_default_invoice(1_000_000);
    let res = s.contract.try_fund_invoice(&id);
    assert_eq!(res, Err(Ok(Error::InsufficientBalance)));
    // Unchanged state after the failed attempt.
    let inv = s.contract.get_invoice(&id);
    assert_eq!(inv.status, InvoiceStatus::Pending);
    assert_eq!(s.contract.get_invoice_history(&s.freelancer).len(), 1);
}

#[test]
fn funding_one_stroop_short_errors() {
    let s = Fixture::builder().client_balance(999_999).build();
    let id = s.create_default_invoice(1_000_000);
    let res = s.contract.try_fund_invoice(&id);
    assert_eq!(res, Err(Ok(Error::InsufficientBalance)));
    assert_eq!(s.contract.get_invoice(&id).status, InvoiceStatus::Pending);
}

#[test]
fn fund_invoice_succeeds_with_client_auth() {
    let a = Fixture::builder()
        .explicit_auth()
        .client_balance(1_000_000)
        .build();
    let id = a.create_invoice_with_freelancer_auth();

    // fund_invoice requires the client's auth — once for the contract call and,
    // because fund_invoice itself calls token.transfer (client → freelancer),
    // again for the token transfer. mock_all_auths can't distinguish those;
    // MockAuth with a sub_invoke expresses exactly what was authorized.
    a.env.mock_auths(&[MockAuth {
        address: &a.client,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "fund_invoice",
            args: (id,).into_val(&a.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &a.token,
                fn_name: "transfer",
                args: (a.client.clone(), a.freelancer.clone(), 1_000_000i128).into_val(&a.env),
                sub_invokes: &[],
            }],
        },
    }]);
    a.contract.fund_invoice(&id);

    let token_client = a.token_client();
    assert_eq!(token_client.balance(&a.freelancer), 1_000_000i128);
    assert_eq!(token_client.balance(&a.client), 0i128);
}

#[test]
fn fund_invoice_fails_without_client_auth() {
    let a = Fixture::builder()
        .explicit_auth()
        .client_balance(1_000_000)
        .build();
    let id = a.create_invoice_with_freelancer_auth();

    // No client auth granted: fund must fail.
    let res = a.contract.try_fund_invoice(&id);
    assert!(res.is_err());

    // The invoice must remain Pending and unfunded.
    let inv = a.contract.get_invoice(&id);
    assert_eq!(inv.status, InvoiceStatus::Pending);
}

#[test]
fn fund_invoice_as_payer_succeeds_with_payer_auth() {
    let a = Fixture::explicit_auth();
    let payer = Address::generate(&a.env);
    a.mint_with_admin_auth(&payer, 1_000_000);
    let id = a.create_invoice_with_freelancer_auth();

    // Only the payer named on the call may authorize it, and the nested
    // token.transfer must be from that same payer to the freelancer.
    a.env.mock_auths(&[MockAuth {
        address: &payer,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "fund_invoice_as_payer",
            args: (id, payer.clone()).into_val(&a.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &a.token,
                fn_name: "transfer",
                args: (payer.clone(), a.freelancer.clone(), 1_000_000i128).into_val(&a.env),
                sub_invokes: &[],
            }],
        },
    }]);
    a.contract.fund_invoice_as_payer(&id, &payer);

    let token_client = a.token_client();
    assert_eq!(token_client.balance(&a.freelancer), 1_000_000i128);
    assert_eq!(token_client.balance(&payer), 0i128);
    assert_eq!(a.contract.get_invoice(&id).status, InvoiceStatus::Paid);
}

#[test]
fn fund_invoice_as_payer_fails_without_payer_auth() {
    let a = Fixture::explicit_auth();
    let payer = Address::generate(&a.env);
    a.mint_with_admin_auth(&payer, 1_000_000);
    let id = a.create_invoice_with_freelancer_auth();

    // No payer auth granted: the require_auth must fail.
    let res = a.contract.try_fund_invoice_as_payer(&id, &payer);
    assert!(res.is_err());
    assert_eq!(a.contract.get_invoice(&id).status, InvoiceStatus::Pending);
}

#[test]
fn fund_invoice_as_payer_rejects_impostor_auth() {
    let a = Fixture::explicit_auth();
    let payer = Address::generate(&a.env);
    let impostor = Address::generate(&a.env);
    a.mint_with_admin_auth(&impostor, 1_000_000);
    let id = a.create_invoice_with_freelancer_auth();

    // The impostor signs as if they were the declared payer. The contract
    // requires the declared payer's auth, so the call must fail.
    a.env.mock_auths(&[MockAuth {
        address: &impostor,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "fund_invoice_as_payer",
            args: (id, payer.clone()).into_val(&a.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &a.token,
                fn_name: "transfer",
                args: (payer.clone(), a.freelancer.clone(), 1_000_000i128).into_val(&a.env),
                sub_invokes: &[],
            }],
        },
    }]);
    let res = a.contract.try_fund_invoice_as_payer(&id, &payer);
    assert!(res.is_err());
    assert_eq!(a.contract.get_invoice(&id).status, InvoiceStatus::Pending);
}

#[test]
fn fund_invoice_as_payer_rejects_freelancer_as_payer() {
    let s = Fixture::new();
    s.token_admin.mint(&s.freelancer, &1_000_000i128);
    let id = s.create_default_invoice(1_000_000);

    let res = s.contract.try_fund_invoice_as_payer(&id, &s.freelancer);
    assert_eq!(res, Err(Ok(Error::InvalidParties)));
    assert_eq!(s.contract.get_invoice(&id).status, InvoiceStatus::Pending);
}

#[test]
fn fund_invoice_as_payer_missing_and_already_paid_errors() {
    let s = Fixture::new();
    let payer = Address::generate(&s.env);
    s.token_admin.mint(&payer, &2_000_000i128);

    assert_eq!(
        s.contract.try_fund_invoice_as_payer(&999u64, &payer),
        Err(Ok(Error::InvoiceNotFound))
    );

    let id = s.create_default_invoice(1_000_000);
    s.contract.fund_invoice_as_payer(&id, &payer);
    assert_eq!(
        s.contract.try_fund_invoice_as_payer(&id, &payer),
        Err(Ok(Error::AlreadyPaid))
    );
}

#[test]
fn paid_event_records_actual_payer() {
    let s = Fixture::builder().timestamp(1_700_000_000).build();
    let payer = Address::generate(&s.env);
    s.token_admin.mint(&payer, &1_000_000i128);
    let id = s.create_default_invoice(1_000_000);

    s.contract.fund_invoice_as_payer(&id, &payer);

    // Filter out the token contract's transfer events; the invoice contract
    // must publish the named client and the actual payer as separate topics.
    let events = s.env.events().all().filter_by_contract(&s.contract.address);
    assert_eq!(
        events.events(),
        &[InvoicePaid {
            freelancer: s.freelancer.clone(),
            client: s.client.clone(),
            payer: payer.clone(),
            id,
            amount: 1_000_000i128,
            paid_at: 1_700_000_000,
        }
        .to_xdr(&s.env, &s.contract.address)],
    );
}

#[test]
fn fund_invoice_publishes_paid_event_with_client_as_payer() {
    let s = Fixture::builder()
        .timestamp(1_700_000_500)
        .client_balance(1_000_000)
        .build();
    let id = s.create_default_invoice(1_000_000);

    s.contract.fund_invoice(&id);

    let events = s.env.events().all().filter_by_contract(&s.contract.address);
    assert_eq!(
        events.events(),
        &[InvoicePaid {
            freelancer: s.freelancer.clone(),
            client: s.client.clone(),
            payer: s.client.clone(),
            id,
            amount: 1_000_000i128,
            paid_at: 1_700_000_500,
        }
        .to_xdr(&s.env, &s.contract.address)],
    );
}

#[test]
fn release_funds_validates_invoice_existence() {
    let s = Fixture::new();
    assert_eq!(
        s.contract.try_release_funds(&999u64),
        Err(Ok(Error::InvoiceNotFound))
    );

    let id = s.create_default_invoice(1_000_000);
    assert_eq!(s.contract.try_release_funds(&id), Ok(Ok(())));
}

// --- Event & CEI reentrancy tests (from upstream/main) ----------------------

#[test]
fn fund_invoice_emits_invoice_paid_event_with_exact_topics_and_data() {
    let s = Fixture::builder()
        .timestamp(1_700_000_000)
        .client_balance(7_500_000)
        .build();
    let amount = 7_500_000i128;

    let id = s.contract.create_invoice(
        &s.freelancer,
        &s.client,
        &amount,
        &String::from_str(&s.env, "Audit work"),
        &0u64,
    );

    let paid_at = 1_700_042_000u64;
    s.env.ledger().with_mut(|l| l.timestamp = paid_at);
    s.contract.fund_invoice(&id);

    let events = s.env.events().all().filter_by_contract(&s.contract.address);
    assert_eq!(
        events.events(),
        &[InvoicePaid {
            freelancer: s.freelancer.clone(),
            client: s.client.clone(),
            payer: s.client.clone(),
            id,
            amount,
            paid_at,
        }
        .to_xdr(&s.env, &s.contract.address)],
    );
}

#[test]
fn fund_invoice_as_authorized_payer_emits_invoice_paid_event() {
    let a = Fixture::builder()
        .explicit_auth()
        .timestamp(1_700_010_000)
        .client_balance(3_000_000)
        .build();

    a.env.mock_auths(&[MockAuth {
        address: &a.freelancer,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "create_invoice",
            args: (
                a.freelancer.clone(),
                a.client.clone(),
                3_000_000i128,
                String::from_str(&a.env, "Payer auth event test"),
                0u64,
            )
                .into_val(&a.env),
            sub_invokes: &[],
        },
    }]);
    let id = a.contract.create_invoice(
        &a.freelancer,
        &a.client,
        &3_000_000i128,
        &String::from_str(&a.env, "Payer auth event test"),
        &0u64,
    );

    let paid_at = 1_700_020_000u64;
    a.env.ledger().with_mut(|l| l.timestamp = paid_at);
    a.env.mock_auths(&[MockAuth {
        address: &a.client,
        invoke: &MockAuthInvoke {
            contract: &a.contract_address,
            fn_name: "fund_invoice",
            args: (id,).into_val(&a.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &a.token,
                fn_name: "transfer",
                args: (a.client.clone(), a.freelancer.clone(), 3_000_000i128).into_val(&a.env),
                sub_invokes: &[],
            }],
        },
    }]);
    a.contract.fund_invoice(&id);

    let events = a.env.events().all().filter_by_contract(&a.contract_address);
    assert_eq!(
        events.events(),
        &[InvoicePaid {
            freelancer: a.freelancer.clone(),
            client: a.client.clone(),
            payer: a.client.clone(),
            id,
            amount: 3_000_000i128,
            paid_at,
        }
        .to_xdr(&a.env, &a.contract_address)],
    );
}

#[test]
fn failed_fund_calls_emit_no_events() {
    let s = Fixture::new();

    // Missing invoice
    assert_eq!(
        s.contract.try_fund_invoice(&404u64),
        Err(Ok(Error::InvoiceNotFound))
    );
    assert!(s
        .env
        .events()
        .all()
        .filter_by_contract(&s.contract.address)
        .events()
        .is_empty());

    // Insufficient balance
    let id = s.create_default_invoice(5_000_000);
    assert_eq!(
        s.contract.try_fund_invoice(&id),
        Err(Ok(Error::InsufficientBalance))
    );
    assert!(s
        .env
        .events()
        .all()
        .filter_by_contract(&s.contract.address)
        .events()
        .is_empty());

    // Already paid (double funding)
    s.token_admin.mint(&s.client, &10_000_000i128);
    s.contract.fund_invoice(&id);
    assert_eq!(
        s.contract.try_fund_invoice(&id),
        Err(Ok(Error::AlreadyPaid))
    );
    assert!(s
        .env
        .events()
        .all()
        .filter_by_contract(&s.contract.address)
        .events()
        .is_empty());
}

#[test]
fn non_emitting_entrypoints_publish_no_events() {
    let s = Fixture::new();
    let (token2, _) = create_token(&s.env, &s.admin);

    s.contract.add_allowed_token(&s.admin, &token2);
    assert!(s
        .env
        .events()
        .all()
        .filter_by_contract(&s.contract.address)
        .events()
        .is_empty());

    let id = s.create_default_invoice(1_000_000);
    s.contract.release_funds(&id);
    assert!(s
        .env
        .events()
        .all()
        .filter_by_contract(&s.contract.address)
        .events()
        .is_empty());
}

#[contract]
struct HostileToken;

#[contractimpl]
impl HostileToken {
    pub fn set_target(env: Env, target: Address) {
        env.storage().instance().set(&0u32, &target);
    }

    pub fn balance(_env: Env, _id: Address) -> i128 {
        1_000
    }

    pub fn transfer(env: Env, _from: Address, _to: Address, _amount: i128) {
        let target: Address = env.storage().instance().get(&0u32).unwrap();
        assert_eq!(
            InvoiceContractClient::new(&env, &target).try_fund_invoice(&1),
            Err(Ok(Error::AlreadyPaid))
        );
    }
}

#[test]
fn reentrant_token_fails_with_already_paid() {
    let env = Env::default();
    env.mock_all_auths();
    let hostile = env.register(HostileToken, ());
    let contract_id = env.register(InvoiceContract, (Address::generate(&env), hostile.clone()));
    HostileTokenClient::new(&env, &hostile).set_target(&contract_id);
    let client = InvoiceContractClient::new(&env, &contract_id);
    let id = client.create_invoice(
        &Address::generate(&env),
        &Address::generate(&env),
        &100,
        &String::from_str(&env, "x"),
        &0,
    );
    client.fund_invoice(&id);
}
