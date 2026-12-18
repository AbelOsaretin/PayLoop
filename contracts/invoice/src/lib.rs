#![no_std]
#![warn(missing_docs)]

//! PayLoop invoice contract.
//!
//! The core loop is: `create_invoice` -> `fund_invoice` -> funds land with the
//! freelancer. `fund_invoice` transfers from the named client (instant release);
//! `fund_invoice_as_payer` is the opt-in path for an authorized third party to
//! pay from its own wallet. `release_funds` is kept in the
//! ABI as the seam for future milestone/held-escrow flows, where funds would be
//! parked in the contract until a release trigger fires.
//!
//! Full developer documentation (lifecycle, auth matrix, errors, events, and
//! integration examples) lives in `contracts/invoice/README.md`.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Symbol, Vec,
};

/// Maximum number of invoices one `get_invoice_range` call returns.
///
/// The page size is capped so a single read cannot exceed Soroban resource
/// limits and callers can rely on the bound. Requests for more are silently
/// capped, never rejected.
const MAX_PAGE_SIZE: u32 = 50;

/// Lifecycle state of an invoice.
#[contracttype]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum InvoiceStatus {
    /// Created and awaiting payment.
    Pending = 0,
    /// Funded and settled to the freelancer.
    Paid = 1,
}

/// On-chain invoice record.
#[contracttype]
#[derive(Clone)]
pub struct Invoice {
    /// Unique 1-based invoice identifier.
    pub id: u64,
    /// Address that created the invoice and receives payment.
    pub freelancer: Address,
    /// Designated client address expected to pay.
    pub client: Address,
    /// Token contract address used for settlement.
    pub token: Address,
    /// Payment amount in token base units.
    pub amount: i128,
    /// Human-readable description of the billed work.
    pub description: String,
    /// Unix timestamp (seconds) when payment is due.
    pub due_date: u64,
    /// Current lifecycle status of the invoice.
    pub status: InvoiceStatus,
    /// Ledger timestamp (seconds) when the invoice was created.
    pub created_at: u64,
    /// Ledger timestamp (seconds) when paid, or `0` while pending.
    pub paid_at: u64,
}

/// Contract error codes returned by invoice entrypoints.
#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Error {
    /// Contract storage has not been initialized.
    NotInitialized = 1,
    /// No invoice exists with the requested identifier.
    InvoiceNotFound = 3,
    /// Invoice has already been paid.
    AlreadyPaid = 4,
    /// Invoice amount must be positive.
    InvalidAmount = 5,
    // Codes 6+ are appended after the original deployment; existing codes keep
    // their wire encoding, so a deployed v1 contract stays compatible.
    /// Description is empty or exceeds the maximum length.
    InvalidDescription = 6,
    /// Parties are invalid (for example, freelancer equals client or payer).
    InvalidParties = 7,
    /// Payer token balance is lower than the invoice amount.
    InsufficientBalance = 8,
    /// Token is not in the contract's allowlist.
    TokenNotAllowed = 9,
    InvalidDueDate = 10,
}

#[contracttype]
enum DataKey {
    Admin,
    DefaultToken,
    AllowedTokens,
    NextId,
    Invoice(u64),
    History(Address),
    ClientHistory(Address),
}

// Events -------------------------------------------------------------------

/// Event emitted when a new invoice is created.
#[contractevent]
#[derive(Clone)]
pub struct InvoiceCreated {
    /// Freelancer who created the invoice.
    #[topic]
    pub freelancer: Address,
    /// Client named on the invoice.
    #[topic]
    pub client: Address,
    /// Assigned invoice identifier.
    pub id: u64,
    /// Invoice amount in token base units.
    pub amount: i128,
}

/// Event emitted when an invoice is funded and paid.
#[contractevent]
#[derive(Clone)]
pub struct InvoicePaid {
    /// Freelancer who received the payment.
    #[topic]
    pub freelancer: Address,
    /// Client named on the invoice.
    #[topic]
    pub client: Address,
    /// Address that actually funded the payment.
    #[topic]
    pub payer: Address,
    /// Paid invoice identifier.
    pub id: u64,
    /// Paid amount in token base units.
    pub amount: i128,
    /// Ledger timestamp (seconds) when payment settled.
    pub paid_at: u64,
}

/// Soroban smart contract for creating and settling freelance invoices.
#[contract]
pub struct InvoiceContract;

#[contractimpl]
impl InvoiceContract {
    /// Runs once, atomically with deployment. The deployer supplies the admin
    /// and the payment token as constructor arguments, so there is no window
    /// between deployment and setup where anyone else could initialize the
    /// instance with their own admin and token and take it over.
    ///
    /// No authorization is checked here on purpose: the constructor runs
    /// inside the deployment transaction itself, so only the deployer can
    /// provide the arguments. `payment_token` is the default token (test USDC
    /// SAC on testnet) used when an invoice does not specify its own token,
    /// and it is the first entry in the allowlist.
    ///
    /// Deliberate design decisions: the admin has **no post-initialization
    /// power** (no rotation, no pausing, no recovery), and the default token is
    /// immutable after init — a redeploy is the intended upgrade path. The only
    /// admin action added for multi-token support is growing the token
    /// allowlist; tokens can never be removed from an existing instance.
    ///
    /// This replaces the old separate `initialize` entrypoint, which was a
    /// second transaction after deployment and could be front-run.
    pub fn __constructor(env: Env, admin: Address, payment_token: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::DefaultToken, &payment_token);
        let mut allowed: Vec<Address> = Vec::new(&env);
        allowed.push_back(payment_token);
        env.storage()
            .instance()
            .set(&DataKey::AllowedTokens, &allowed);
        env.storage().instance().set(&DataKey::NextId, &1u64);
    }

    /// Adds a token contract to the allowlist so invoices can be raised in it.
    /// The default token is always present; existing entries are never removed,
    /// so no previously created invoice can become unfundable.
    ///
    /// # Errors
    /// `NotInitialized` when the contract state is missing (cannot happen on
    /// a deployed instance: construction runs with deployment).
    pub fn add_allowed_token(env: Env, admin: Address, token: Address) -> Result<(), Error> {
        admin.require_auth();
        let mut allowed = Self::allowed_tokens(&env)?;
        for existing in allowed.iter() {
            if existing == token {
                return Ok(());
            }
        }
        allowed.push_back(token);
        env.storage()
            .instance()
            .set(&DataKey::AllowedTokens, &allowed);
        Ok(())
    }

    /// Register a new invoice on-chain using the deployment's default token.
    /// Only the freelancer being credited can create their own invoice. Returns
    /// the new invoice id. This entrypoint is unchanged from v1 so existing
    /// clients keep working.
    ///
    /// # Arguments
    /// - `freelancer` — address credited on the invoice; must authorize.
    /// - `client` — address expected to pay; must differ from `freelancer`.
    /// - `amount` — payable amount in base units of the default token; must be > 0.
    /// - `description` — non-empty work description recorded on-chain.
    /// - `due_date` — Unix seconds, informational (not enforced).
    ///
    /// # Errors
    /// `NotInitialized`, `InvalidAmount`, `InvalidParties`, `InvalidDescription`.
    pub fn create_invoice(
        env: Env,
        freelancer: Address,
        client: Address,
        amount: i128,
        description: String,
        due_date: u64,
    ) -> Result<u64, Error> {
        let token = Self::default_token(&env)?;
        Self::create_invoice_inner(
            env,
            freelancer,
            client,
            amount,
            description,
            due_date,
            token,
        )
    }

    /// Register a new invoice denominated in an explicit allowlisted token.
    /// The token is stored on the invoice and used by `fund_invoice`, so one
    /// contract instance can settle invoices in several stablecoins.
    ///
    /// # Errors
    /// `NotInitialized`, `TokenNotAllowed`, `InvalidAmount`, `InvalidParties`,
    /// `InvalidDescription`.
    pub fn create_invoice_with_token(
        env: Env,
        freelancer: Address,
        client: Address,
        amount: i128,
        description: String,
        due_date: u64,
        token: Address,
    ) -> Result<u64, Error> {
        if !Self::is_token_allowed(&env, &token)? {
            return Err(Error::TokenNotAllowed);
        }
        Self::create_invoice_inner(
            env,
            freelancer,
            client,
            amount,
            description,
            due_date,
            token,
        )
    }

    fn create_invoice_inner(
        env: Env,
        freelancer: Address,
        client: Address,
        amount: i128,
        description: String,
        due_date: u64,
        token: Address,
    ) -> Result<u64, Error> {
        freelancer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if freelancer == client {
            return Err(Error::InvalidParties);
        }
        if description.is_empty() {
            return Err(Error::InvalidDescription);
        }

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        let now = env.ledger().timestamp();
        if due_date != 0 && due_date < now {
            return Err(Error::InvalidDueDate);
        }

        let invoice = Invoice {
            id,
            freelancer: freelancer.clone(),
            client: client.clone(),
            token,
            amount,
            description,
            due_date,
            status: InvoiceStatus::Pending,
            created_at: now,
            paid_at: 0,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Invoice(id), &invoice);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));

        let mut history: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::History(freelancer.clone()))
            .unwrap_or(Vec::new(&env));
        history.push_back(id);
        env.storage()
            .persistent()
            .set(&DataKey::History(freelancer.clone()), &history);

        let mut client_history: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::ClientHistory(client.clone()))
            .unwrap_or(Vec::new(&env));
        client_history.push_back(id);
        env.storage()
            .persistent()
            .set(&DataKey::ClientHistory(client.clone()), &client_history);

        InvoiceCreated {
            freelancer,
            client,
            id,
            amount,
        }
        .publish(&env);

        Ok(id)
    }

    /// Client pays the invoice. Requires the named client's auth and transfers
    /// `amount` of the invoice token straight to the freelancer (instant
    /// release), then marks the invoice Paid. This is the default rule and keeps
    /// the original v2 ABI.
    ///
    /// Idempotency: once `Paid`, further attempts revert with `AlreadyPaid`, so
    /// double payment is impossible at the contract level.
    ///
    /// # Errors
    /// `InvoiceNotFound`, `AlreadyPaid`, `InsufficientBalance`.
    pub fn fund_invoice(env: Env, invoice_id: u64) -> Result<(), Error> {
        let invoice = Self::load_invoice(&env, invoice_id)?;
        let client = invoice.client.clone();
        Self::fund_invoice_inner(env, invoice, client)
    }

    /// Pay an invoice from a different wallet, for example an employer treasury
    /// or an agency paying on a client's behalf.
    ///
    /// The supplied `payer` must authorize both this entrypoint and the nested
    /// token transfer. The invoice's named client is unchanged, and the
    /// `InvoicePaid` event records the actual payer as a topic. The freelancer
    /// cannot pay their own invoice through this path.
    ///
    /// # Errors
    /// `InvoiceNotFound`, `AlreadyPaid`, `InvalidParties`, `InsufficientBalance`.
    pub fn fund_invoice_as_payer(env: Env, invoice_id: u64, payer: Address) -> Result<(), Error> {
        let invoice = Self::load_invoice(&env, invoice_id)?;
        Self::fund_invoice_inner(env, invoice, payer)
    }

    fn load_invoice(env: &Env, invoice_id: u64) -> Result<Invoice, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_id))
            .ok_or(Error::InvoiceNotFound)
    }

    fn fund_invoice_inner(env: Env, mut invoice: Invoice, payer: Address) -> Result<(), Error> {
        if invoice.status == InvoiceStatus::Paid {
            return Err(Error::AlreadyPaid);
        }

        payer.require_auth();
        if payer == invoice.freelancer {
            return Err(Error::InvalidParties);
        }

        let token_client = token::Client::new(&env, &invoice.token);
        // Advisory pre-check so a short payer balance fails with a typed
        // contract error instead of an opaque token-contract trap. The transfer
        // below remains the authoritative check.
        let balance = token_client.balance(&payer);
        if balance < invoice.amount {
            return Err(Error::InsufficientBalance);
        }

        let now = env.ledger().timestamp();
        invoice.status = InvoiceStatus::Paid;
        invoice.paid_at = now;
        env.storage()
            .persistent()
            .set(&DataKey::Invoice(invoice.id), &invoice);

        token_client.transfer(&payer, &invoice.freelancer, &invoice.amount);

        InvoicePaid {
            freelancer: invoice.freelancer.clone(),
            client: invoice.client.clone(),
            payer,
            id: invoice.id,
            amount: invoice.amount,
            paid_at: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Reserved for the milestone/held-escrow roadmap. In the MVP instant-release
    /// model funds already moved to the freelancer during `fund_invoice`, so this
    /// is a no-op that simply confirms the invoice is settled.
    ///
    /// In the deployed v1 design this function performs **no state change and no
    /// funds movement**. It exists so a future held-escrow model can reuse the
    /// entrypoint name without an interface break. Callers that depend on it
    /// doing anything today are integrating the wrong contract version; a
    /// future redeploy with milestone escrow must deploy a new contract
    /// instance.
    pub fn release_funds(env: Env, invoice_id: u64) -> Result<(), Error> {
        let invoice: Invoice = env
            .storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_id))
            .ok_or(Error::InvoiceNotFound)?;
        let _ = invoice;
        Ok(())
    }

    // Reads ----------------------------------------------------------------

    /// Returns a single invoice by identifier, or `Error::InvoiceNotFound`.
    pub fn get_invoice(env: Env, invoice_id: u64) -> Result<Invoice, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_id))
            .ok_or(Error::InvoiceNotFound)
    }

    /// All invoices raised by a freelancer, oldest first. This is the reputation
    /// / income-history feed the dashboard renders.
    pub fn get_invoice_history(env: Env, freelancer: Address) -> Vec<Invoice> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::History(freelancer))
            .unwrap_or(Vec::new(&env));
        let mut out: Vec<Invoice> = Vec::new(&env);
        for id in ids.iter() {
            if let Some(inv) = env.storage().persistent().get(&DataKey::Invoice(id)) {
                out.push_back(inv);
            }
        }
        out
    }

    /// Returns the total number of invoices ever created. `0` before the first
    /// invoice, then `1` after the first, and so on. Invoice ids are 1-based, so
    /// the stored `NextId` counter is one more than the count; this saturating
    /// subtraction keeps the function total for any stored value.
    pub fn invoice_count(env: Env) -> Result<u64, Error> {
        let next_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .ok_or(Error::NotInitialized)?;
        Ok(next_id.saturating_sub(1))
    }

    /// Paginated read of invoices for a freelancer. Returns up to `len` invoices
    /// starting at index `start` (0-indexed), oldest first.
    ///
    /// A single call returns at most [`MAX_PAGE_SIZE`] invoices; a larger
    /// `len` is capped. The end index is computed with saturating arithmetic:
    /// on the 32-bit wasm target `usize` is 32 bits and the release profile
    /// enables `overflow-checks`, so `start + len` would trap on extreme
    /// inputs with plain addition. With saturation those inputs return an
    /// empty or capped page instead.
    pub fn get_invoice_range(env: Env, freelancer: Address, start: u32, len: u32) -> Vec<Invoice> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::History(freelancer))
            .unwrap_or(Vec::new(&env));

        let start_idx = start as usize;
        let len_val = len.min(MAX_PAGE_SIZE) as usize;
        let mut out: Vec<Invoice> = Vec::new(&env);
        let end_idx = start_idx.saturating_add(len_val).min(ids.len() as usize);
        
        for i in start_idx..end_idx {
            if let Some(inv) = env
                .storage()
                .persistent()
                .get(&DataKey::Invoice(ids.get(i as u32).unwrap()))
            {
                out.push_back(inv);
            }
        }
        out
    }

    /// All invoices owed by a client (payer), oldest first.
    pub fn get_client_history(env: Env, client: Address) -> Vec<Invoice> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::ClientHistory(client))
            .unwrap_or(Vec::new(&env));
        let mut out: Vec<Invoice> = Vec::new(&env);
        for id in ids.iter() {
            if let Some(inv) = env.storage().persistent().get(&DataKey::Invoice(id)) {
                out.push_back(inv);
            }
        }
        out
    }

    /// Returns the default payment token address configured at deployment.
    pub fn default_token_address(env: Env) -> Result<Address, Error> {
        Self::default_token(&env)
    }

    /// Every token an invoice may be created with on this instance.
    pub fn get_allowed_tokens(env: Env) -> Result<Vec<Address>, Error> {
        Self::allowed_tokens(&env)
    }

    /// The contract interface version, as a semantic version symbol.
    ///
    /// Soroban Symbols only allow `[A-Za-z0-9_]`, so the dots of a semantic
    /// version are written as underscores: this is 1.1.0. The old value
    /// `"v1"` was the first release, so under this scheme it is 1.0.0. The
    /// interface has since gained entrypoints and error codes without
    /// breaking anything, so this is 1.1.0. The full policy (what each bump
    /// means) lives in `contracts/invoice/README.md`.
    pub fn version(env: Env) -> Symbol {
        Symbol::new(&env, "1_1_0")
    }

    fn default_token(env: &Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::DefaultToken)
            .ok_or(Error::NotInitialized)
    }

    fn allowed_tokens(env: &Env) -> Result<Vec<Address>, Error> {
        env.storage()
            .instance()
            .get(&DataKey::AllowedTokens)
            .or_else(|| {
                env.storage()
                    .instance()
                    .get(&DataKey::DefaultToken)
                    .map(|default| {
                        let mut tokens: Vec<Address> = Vec::new(env);
                        tokens.push_back(default);
                        tokens
                    })
            })
            .ok_or(Error::NotInitialized)
    }

    fn is_token_allowed(env: &Env, token: &Address) -> Result<bool, Error> {
        let allowed = Self::allowed_tokens(env)?;
        for existing in allowed.iter() {
            if existing == *token {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

#[cfg(test)]
mod test;
