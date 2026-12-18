#![cfg(test)]

//! # PayLoop Invoice Contract Test Suite
//!
//! Organized into domain modules sharing a common [`Fixture`] builder:
//! - [`create`]: constructor, invoice creation, validation, events, auth, and version checks
//! - [`fund`]: funding lifecycle, client/payer authorization, events, and `release_funds`
//! - [`history`]: freelancer/client history, invoice counts, pagination, and budget regressions
//! - [`tokens`]: multi-token allowlist management and authorization
//! - [`properties`]: deterministic `proptest` invariants

mod create;
mod fund;
mod history;
mod properties;
mod tokens;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token, Address, Env, IntoVal, String,
};

/// Deploys a Stellar Asset Contract (SAC) controlled by `admin` and returns
/// its address along with an admin client for minting.
pub(crate) fn create_token(
    env: &Env,
    admin: &Address,
) -> (Address, token::StellarAssetClient<'static>) {
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_admin = token::StellarAssetClient::new(env, &sac.address());
    (sac.address(), token_admin)
}

/// Shared contract test environment with pre-generated participants and clients.
pub(crate) struct Fixture {
    pub(crate) env: Env,
    pub(crate) contract: InvoiceContractClient<'static>,
    pub(crate) contract_address: Address,
    pub(crate) token: Address,
    pub(crate) token_admin: token::StellarAssetClient<'static>,
    pub(crate) admin: Address,
    pub(crate) freelancer: Address,
    pub(crate) client: Address,
}

/// Builder for configuring a [`Fixture`] without repeating boilerplate.
pub(crate) struct FixtureBuilder {
    mock_all_auths: bool,
    timestamp: Option<u64>,
    client_balance: Option<i128>,
}

impl FixtureBuilder {
    pub(crate) fn new() -> Self {
        Self {
            mock_all_auths: true,
            timestamp: None,
            client_balance: None,
        }
    }

    pub(crate) fn explicit_auth(mut self) -> Self {
        self.mock_all_auths = false;
        self
    }

    pub(crate) fn timestamp(mut self, timestamp: u64) -> Self {
        self.timestamp = Some(timestamp);
        self
    }

    pub(crate) fn client_balance(mut self, amount: i128) -> Self {
        self.client_balance = Some(amount);
        self
    }

    pub(crate) fn build(self) -> Fixture {
        let env = Env::default();
        if self.mock_all_auths {
            env.mock_all_auths();
        }
        if let Some(ts) = self.timestamp {
            env.ledger().with_mut(|l| l.timestamp = ts);
        }

        let admin = Address::generate(&env);
        let (token, token_admin) = create_token(&env, &admin);
        let contract_address = env.register(InvoiceContract, (admin.clone(), token.clone()));
        let contract = InvoiceContractClient::new(&env, &contract_address);
        let freelancer = Address::generate(&env);
        let client = Address::generate(&env);

        let fixture = Fixture {
            env,
            contract,
            contract_address,
            token,
            token_admin,
            admin,
            freelancer,
            client,
        };

        if let Some(amount) = self.client_balance {
            if self.mock_all_auths {
                fixture.token_admin.mint(&fixture.client, &amount);
            } else {
                fixture.mint_with_admin_auth(&fixture.client, amount);
            }
        }

        fixture
    }
}

impl Fixture {
    /// Default fixture with `mock_all_auths` enabled.
    pub(crate) fn new() -> Self {
        FixtureBuilder::new().build()
    }

    /// Fixture without `mock_all_auths`, for explicit `MockAuth` tests.
    pub(crate) fn explicit_auth() -> Self {
        FixtureBuilder::new().explicit_auth().build()
    }

    /// Configurable builder for custom timestamps, balances, or auth modes.
    pub(crate) fn builder() -> FixtureBuilder {
        FixtureBuilder::new()
    }

    pub(crate) fn token_client(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.token)
    }

    pub(crate) fn mint_with_admin_auth(&self, to: &Address, amount: i128) {
        self.env.mock_auths(&[MockAuth {
            address: &self.admin,
            invoke: &MockAuthInvoke {
                contract: &self.token,
                fn_name: "mint",
                args: (to.clone(), amount).into_val(&self.env),
                sub_invokes: &[],
            },
        }]);
        self.token_admin.mint(to, &amount);
    }

    pub(crate) fn create_invoice_for(
        &self,
        freelancer: &Address,
        client: &Address,
        amount: i128,
    ) -> u64 {
        self.contract.create_invoice(
            freelancer,
            client,
            &amount,
            &String::from_str(&self.env, "job"),
            &0u64,
        )
    }

    pub(crate) fn create_default_invoice(&self, amount: i128) -> u64 {
        self.create_invoice_for(&self.freelancer, &self.client, amount)
    }

    /// Creates a standard invoice notarized with the freelancer's `MockAuth`.
    pub(crate) fn create_invoice_with_freelancer_auth(&self) -> u64 {
        self.env.mock_auths(&[MockAuth {
            address: &self.freelancer,
            invoke: &MockAuthInvoke {
                contract: &self.contract_address,
                fn_name: "create_invoice",
                args: (
                    self.freelancer.clone(),
                    self.client.clone(),
                    1_000_000i128,
                    String::from_str(&self.env, "job"),
                    0u64,
                )
                    .into_val(&self.env),
                sub_invokes: &[],
            },
        }]);
        self.contract.create_invoice(
            &self.freelancer,
            &self.client,
            &1_000_000i128,
            &String::from_str(&self.env, "job"),
            &0u64,
        )
    }
}

pub(crate) struct BudgetMetrics {
    pub(crate) cpu: u64,
    pub(crate) mem: u64,
}

pub(crate) fn measure_budget<F, R>(env: &Env, f: F) -> (R, BudgetMetrics)
where
    F: FnOnce() -> R,
{
    env.cost_estimate().budget().reset_default();
    let res = f();
    let cpu = env.cost_estimate().budget().cpu_instruction_cost();
    let mem = env.cost_estimate().budget().memory_bytes_cost();
    (res, BudgetMetrics { cpu, mem })
}
