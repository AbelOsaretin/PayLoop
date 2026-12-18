# PayLoop Testing Guide

This document describes the testing approach and best practices for the PayLoop dApp.

## Overview

PayLoop has two main components that benefit from different testing strategies:

1. **Smart Contract (`contracts/invoice/`)** — Rust/Soroban, unit-tested with MockAuth patterns
2. **Web App (`web/`)** — Next.js/TypeScript, ESLint linting and type checking

## Smart Contract Testing

### Test Organization

The contract test suite lives in `contracts/invoice/src/test/` as a modular tree sharing a `Fixture` builder (`contracts/invoice/src/test/mod.rs`):

- `contracts/invoice/src/test/mod.rs` — shared `Fixture` / `FixtureBuilder` and resource-budget measurement helpers
- `contracts/invoice/src/test/create.rs` — constructor state, invoice creation, input validation, `InvoiceCreated` event, freelancer `MockAuth`, and semantic version checks
- `contracts/invoice/src/test/fund.rs` — funding lifecycle, double-funding/balance guards, client & third-party payer `MockAuth`, `InvoicePaid` events, and `release_funds`
- `contracts/invoice/src/test/history.rs` — freelancer/client history, `invoice_count`, pagination (`get_invoice_range`), and resource-budget regression tests
- `contracts/invoice/src/test/tokens.rs` — multi-token allowlist management, idempotency, and admin authorization
- `contracts/invoice/src/test/properties.rs` — deterministic `proptest` invariants

The suite covers three testing styles:

#### Core Functionality (Using `mock_all_auths`)

- Fast tests that verify business logic with all authorizations mocked
- Examples: `create_then_fund_pays_freelancer`, `double_funding_is_rejected`, `funding_short_balance_errors`
- These are the first tests to write for a new feature

#### Authorization Tests (Using `MockAuth` without `mock_all_auths`)

- Explicitly verify that exactly the correct parties signed each operation
- Use `MockAuth` and `MockAuthInvoke` to construct precise auth chains
- Include `sub_invokes` for nested token transfers to show the full authorization flow
- Examples: `create_invoice_succeeds_with_freelancer_auth`, `fund_invoice_succeeds_with_client_auth`

#### Edge Cases and Pagination

- Boundary conditions: empty descriptions, self-directed invoices, insufficient balance
- Pagination and counting: invoice IDs increment, range queries respect bounds
- Unknown addresses: return empty lists (no errors)

### Running Contract Tests

```bash
cd contracts
cargo test --locked
```

### Contract Code Coverage (`cargo-llvm-cov`)

Contract CI (`.github/workflows/contract.yml`) runs `cargo-llvm-cov` on every push and pull request, prints a summary table in the job log and step summary, and uploads an LCOV report (`contract-coverage-lcov`). No hard failing threshold is enforced initially.

Run locally:

```bash
cd contracts
rustup component add llvm-tools-preview
cargo install cargo-llvm-cov --locked
cargo llvm-cov --locked --lcov --output-path lcov.info
cargo llvm-cov report --summary-only
```

### Mutation Testing (`cargo-mutants`)

Mutation testing verifies that the test suite catches real logic, boundary, and authorization regressions in `contracts/invoice/src/lib.rs` (not just line coverage).

Run locally:

```bash
cd contracts
cargo install cargo-mutants --locked
cargo mutants --package payloop-invoice --file invoice/src/lib.rs --output mutants.out
```

An optional manual CI job (`mutation-test` in `.github/workflows/contract.yml`) can also be triggered from **Actions → Contract CI → Run workflow** with `run_mutants: true`.

#### Mutation Audit & Killed Mutants

Auditing `contracts/invoice/src/lib.rs` against the original 44-test suite identified the following surviving mutants, which are now killed by dedicated tests:

| Target in `lib.rs` | Mutant | Risk | Killing Test(s) |
| --- | --- | --- | --- |
| `add_allowed_token` | Remove `admin.require_auth()` | **Security**: unauthorized caller could extend token allowlist | `tokens::add_allowed_token_requires_admin_auth` |
| `add_allowed_token` | Skip duplicate check (`existing == token`) | Duplicate allowlist entries inflate storage/iteration cost | `tokens::add_allowed_token_is_idempotent_for_duplicate_token` |
| `create_invoice_inner` | `amount <= 0` → `amount == 0` or `amount < 0` | **Security**: negative amounts accepted or `amount == 1` rejected | `create::rejects_negative_amount`, `create::accepts_minimum_positive_amount` |
| `create_invoice_inner` | Drop `InvoiceCreated::publish` or corrupt fields | Broken indexer events / persisted invoice fields | `create::create_invoice_publishes_created_event_and_persists_fields` |
| `fund_invoice_inner` | `balance < invoice.amount` off-by-one boundary | Boundary mismatch between balance pre-check and transfer | `fund::funding_one_stroop_short_errors` |
| `fund_invoice` | Drop `InvoicePaid::publish` on direct client path | Missing `InvoicePaid` event when funded via `fund_invoice` | `fund::fund_invoice_publishes_paid_event_with_client_as_payer` |
| `fund_invoice_as_payer` | Skip `InvoiceNotFound` / `AlreadyPaid` error paths | Silent or wrong error handling on third-party payer path | `fund::fund_invoice_as_payer_missing_and_already_paid_errors` |
| `release_funds` | Replace body with `Ok(())` | Skips `InvoiceNotFound` existence validation | `fund::release_funds_validates_invoice_existence` |
| `get_invoice` | Replace missing-key error handling | Unverified `InvoiceNotFound` path on reads | `create::get_invoice_missing_returns_not_found` |

### Contract ABI Snapshot (`contracts/invoice/abi.json`)

The contract's public interface (functions, structs, enums, error codes, and events) is locked by `contracts/invoice/abi.json`. On every push and pull request, `.github/workflows/contract.yml` builds the optimized WASM with the pinned `stellar-cli` toolchain, extracts the spec via `stellar contract info interface`, and diffs it against `contracts/invoice/abi.json`. Any unintended interface change fails CI.

If you make an **intentional** contract interface change:

1. Update the contract and bump `version()` according to `contracts/invoice/README.md`.
2. Regenerate the committed ABI snapshot using the pinned Stellar CLI:

```bash
cd contracts
stellar contract build --locked
stellar contract info interface \
  --wasm target/wasm32v1-none/release/payloop_invoice.wasm \
  --output json-formatted > invoice/abi.json
```

3. Review `git diff contracts/invoice/abi.json` and commit the updated file alongside your change.

### Authorization Pattern (Best Practice)

The contract demonstrates a reusable Soroban authorization pattern:

```rust
// Step 1: Set up with explicit MockAuth (not mock_all_auths)
env.mock_auths(&[MockAuth {
    address: &signer,
    invoke: &MockAuthInvoke {
        contract: &contract_id,
        fn_name: "fund_invoice",
        args: /* the exact args */,
        sub_invokes: &[
            // Nested authorize for token.transfer inside fund_invoice
            MockAuthInvoke {
                contract: &token,
                fn_name: "transfer",
                args: /* exact transfer args */,
                sub_invokes: &[],
            }
        ],
    },
}]);

// Step 2: Call the contract (authorization will be verified against the MockAuth above)
contract.fund_invoice(&id);
```

This pattern proves:

- The signer is exactly the right address (not an impostor)
- The function name matches what was actually called
- The arguments match exactly
- Nested token transfers are authorized by the same party

**Why this matters:** Soroban `require_auth` calls are runtime guards; if you forget to call `require_auth(signer)`, the test with `mock_all_auths` will pass but the authorization is not actually checked. The `MockAuth` pattern forces you to prove it.

### Adding a New Contract Test

1. **For business logic:** Use `mock_all_auths()`, write the happy path, then add error cases
2. **For authorization:** Use `MockAuth`, construct the exact invoke chain, then verify error paths (no auth, wrong address)
3. **For edge cases:** Use `mock_all_auths()`, test boundaries and invalid inputs
4. **Always verify state:** After each operation, assert that contract state changed (or didn't) as expected

Example template:

```rust
#[test]
fn my_new_feature_works() {
    let s = Fixture::new();  // or Fixture::explicit_auth() for MockAuth tests

    // Execute the operation
    let id = s.create_default_invoice(1_000_000);

    // Verify state changed correctly
    let stored = s.contract.get_invoice(&id);
    assert_eq!(stored.amount, 1_000_000);
}
```

## Web App Testing

### Current Approach

The web app uses:

- **TypeScript strict mode** (`tsconfig.json`) — catches type errors at build time
- **ESLint** (`npm run lint` in `web/`) — enforces code style and common bugs
- **Vitest** (`npm run test:vitest`) — unit tests for TypeScript modules
- **Node.js native test runner** (`npm run test:node`) — unit tests for JavaScript/CommonJS modules
- **Next.js build** (`npm run build`) — catches route and config issues

Running all tests:

```bash
cd web
npm install
npm test  # Runs both Vitest (.ts) and Node native tests (.mjs)
```

Vitest tests only:

```bash
npm run test:vitest
```

Node native tests only:

```bash
npm run test:node
```

### Component tests

Vitest runs in the `node` environment by default. A test that renders React
lives next to the component as `components/<Name>.test.tsx` and starts with:

```tsx
// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
```

`web/vitest.setup.ts` unmounts rendered trees after each test.
`components/ui.test.tsx` is a small working example. Run it with:

```bash
cd web
npx vitest run components/ui.test.tsx
```

### Manual Testing Checklist

1. **Wallet connection** — Freighter connects and displays account balance
2. **Create invoice** — Form validates, preview shows correct data, submission succeeds
3. **Fund invoice** — Payment link works, funds transferred atomically, receipt displays
4. **History page** — Invoices list in correct order, filters work, search works
5. **Activity page** — Live stats update, CSV export downloads
6. **Offline handling** — Errors display clearly, retry works
7. **Mobile layout** — Responsive on mobile browsers
8. **Dark/light mode** — Toggle works, preference persists

### Adding Type Safety

The app uses TypeScript `strict` mode. When adding features:

```typescript
// ✅ Good: explicit types
function createInvoice(
  freelancer: Address,
  amount: i128,
): Promise<InvoiceResult> {
  // ...
}

// ❌ Bad: implicit any
function createInvoice(freelancer, amount) {
  // ...
}
```

### Adding Lint Rules

If you add a new utility or component:

```bash
cd web
npm run lint
```

Fix any warnings before committing. Violations are also caught in the GitHub Actions CI on every PR.

## CI/CD Pipeline

Both components are tested in GitHub Actions on every push and pull request:

| Workflow       | Tests                                                              | Required to pass PR |
| -------------- | ------------------------------------------------------------------ | ------------------- |
| `contract.yml` | `cargo test`, `cargo-llvm-cov`, ABI snapshot diff, `stellar build` | Yes                 |
| `web.yml`      | `npm run lint`, `npm run build`                                    | Yes                 |

Failing tests or lint errors block PR merge until fixed.

## Writing Testable Code

### Contracts

✅ **Testable pattern:**

- Separate concerns: storage, authorization, business logic
- Use `require_auth` explicitly for every write operation
- Return typed `Result<T, Error>` from fallible operations
- Emit events for indexers (InvoiceCreated, InvoicePaid)

❌ **Hard to test:**

- Global state mutations without clear guards
- Implicit authorization (relying on a wrapper to call `require_auth`)
- Panics instead of error returns
- Silent failures or missing events

### Web App

✅ **Testable pattern:**

- Pure functions for formatting and validation
- Extract contract calls into `lib/contract.ts` (testable via TypeScript type checking)
- Use error boundaries for failure states
- Log errors to Sentry for monitoring

❌ **Hard to test:**

- Complex component logic mixed with render
- Network calls deep in component trees
- Hardcoded addresses or secrets (use env vars)

## Debugging Test Failures

### Contract

```bash
# Run one test with output
cargo test test_name -- --nocapture

# See what auth was expected vs. what was provided
# (error will include the MockAuth mismatch)
```

### Web App

```bash
# Type errors
npm run build

# Lint warnings
npm run lint

# Manual test: open DevTools and check console for errors
```

## Resources

- [Soroban testing docs](https://developers.stellar.org/docs/learn/testing)
- [Rust testing](https://doc.rust-lang.org/book/ch11-00-testing.html)
- [Next.js deployment](https://nextjs.org/docs/deployment)
- [TypeScript strict mode](https://www.typescriptlang.org/tsconfig#strict)

## Questions?

See [CONTRIBUTING.md](../CONTRIBUTING.md) for how to report test bugs or suggest improvements.
