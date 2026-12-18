# Contributing to PayLoop

Thanks for your interest in improving PayLoop. This short guide covers how to
report problems, propose changes, and get PRs merged.

Please read our [Code of Conduct](CODE_OF_CONDUCT.md) — by participating in
this project you agree to abide by its terms.

## Reporting bugs

Open a GitHub issue. A good bug report includes:

1. **What you did** — which page/route and what you clicked or signed.
2. **What happened vs. what you expected** — include the exact error text.
3. **Environment** — browser + Freighter version, network (testnet/mainnet),
   and whether you're on the live app or a local build.
4. **On-chain evidence** if relevant — a
   [stellar.expert](https://stellar.expert) transaction or contract link
   (contract addresses are in the root README).

Feature requests are also welcome as issues — include the user problem you're
trying to solve rather than a specific implementation.

## Submitting a pull request

1. Fork, then create a branch off `main` (e.g. `fix/faucet-rate-limit`).
2. Keep PRs small and single-purpose. One logical change per PR.
3. Follow the existing code style:
   - Rust: `cargo fmt` formatting, no new clippy warnings,
     conventional commits (`fix:`, `feat:`, `docs:`, `chore:`, `test:`).
   - TypeScript: the repo ESLint config (`npm run lint` in `web/`).
4. Write every commit message, and the PR title, as a
   [Conventional Commit](https://www.conventionalcommits.org) (`type: subject`,
   e.g. `fix: reject negative invoice amounts`). This is enforced locally by
   the `commit-msg` lefthook hook and in CI by `.github/workflows/commitlint.yml`,
   which lints both the PR title and every commit on the branch (so it holds
   whether the PR is squash-merged or rebase-merged). Config is in
   `web/commitlint.config.mjs` (extends `@commitlint/config-conventional`).
   Opt out per-commit with `git commit --no-verify` or `LEFTHOOK=0 git commit ...`;
   a PR that opts out locally still needs to pass the CI check before merge.
5. Add or update tests for anything behavioral.
6. Link the issue being fixed (`Fixes #123`).

## Required checks before opening a PR

The fastest way to run everything below is [`just`](https://github.com/casey/just#installation):

```bash
just check   # fmt-check + clippy + test for contracts, and format-check + lint + test + build for web
just test    # cargo test + npm test only
just fmt     # cargo fmt + npm run format (reformats in place)
```

`just check` mirrors the checks CI runs in `.github/workflows/contract.yml` and
`.github/workflows/web.yml`. Run `just --list` to see every available recipe.
The manual, per-project commands below are equivalent if you don't have `just`
installed.

For contract changes (`contracts/invoice/`):

```bash
cd contracts
cargo fmt --all --check
cargo clippy --all-targets
# Workspace lints ([workspace.lints] in contracts/Cargo.toml) forbid unsafe_code and deny clippy::all locally.
cargo test
stellar contract build --locked         # optional; CI builds it
```

### Test snapshots

`cargo test` writes JSON snapshots to `contracts/invoice/test_snapshots/`.
They are build output, so they are **not committed**: the directory is listed
in `.gitignore` and the contract CI fails if any file under a `test_snapshots/`
folder is tracked. If git shows them as changes, you have an old checkout;
run `git rm -r --cached contracts/invoice/test_snapshots` and do not add them
back. Assertions belong in the tests themselves, not in snapshot diffs.

For web changes (`web/`):

```bash
cd web
npm install
npm test
npm run lint
npm run typecheck    # tsc --noEmit; catches type errors before they surface in build
npm run build
```

### Install scripts

`web/.npmrc` sets `ignore-scripts=true`, so `npm install` and `npm ci` do not run
dependency install scripts, locally or in CI. No package is currently
allow-listed. The packages in the lockfile that declare one ship prebuilt
binaries or only use it for optional checks:

| Package | What its script does | Needed |
| --- | --- | --- |
| `@parcel/watcher`, `fsevents`, `unrs-resolver`, `@swc/core` | native binary check or build fallback; prebuilt binaries are used | No |
| `bufferutil`, `utf-8-validate`, `secp256k1` | optional native build; prebuilds load at runtime | No |
| `@reown/appkit` | post-install check | No |
| `lefthook` | installs git hooks; run `lefthook install` yourself (below) | No |

If a new dependency really needs its script, rebuild only that package, add the
command to this table and to the CI workflow:

```bash
npm rebuild <package> --ignore-scripts=false
```

`ignore-scripts` also disables `pre*` and `post*` npm scripts, so do not rely on
them in `package.json`.

### Formatting

The `web/` project is formatted with [Prettier](https://prettier.io) (config in
`web/.prettierrc`, editor defaults in the root `.editorconfig`). Before opening
a PR that touches `web/`, run:

```bash
cd web
npm run format        # reformat changed files in place
npm run format:check  # verify formatting without changing files
```

CI runs `format:check` on every PR. Formatting the existing `web/` tree is a
separate one-time step, so do not reformat unrelated files in your PR.

CI (`.github/workflows/`) runs the same checks on every PR; both must be green
for review.

## Git hooks (optional, recommended)

[lefthook](https://lefthook.dev) runs Prettier and ESLint on staged `web/`
files and `cargo fmt --check` on staged `contracts/` Rust files, so
formatting and lint failures are caught locally before CI. Hooks only run on
relevant staged files and are configured in `lefthook.yml`. A separate
`commit-msg` hook lints every commit message against the Conventional Commits
convention with [commitlint](https://commitlint.js.org) (see the "Submitting
a pull request" section above for the opt-out).

Install once after cloning (from the repo root):

```bash
cd web && npm install
./web/node_modules/.bin/lefthook install
```

To skip hooks for a single commit, use `git commit --no-verify` or prefix the
command with `LEFTHOOK=0`.

## Review process

- Maintainers review PRs by impact area: contract changes get a deliberate
  security/authorization read (`require_auth` placement, error paths, storage
  growth) before approval; web changes get a UX-and-truthfulness read
  (displayed data must match what the contract actually recorded).
- Contract changes that alter stored-data layouts or entrypoint semantics are
  discussed in an issue before implementation, because the deployed testnet
  instance is relied on by the activity page and prior invoice records.
- Honest scope beats impressive scope: PRs should state clearly what is
  implemented versus mocked or documentation-only (see `docs/ARCHITECTURE.md`
  and `docs/ANCHOR.md` for the current split).

## Labels and difficulty

Issues carry a few kinds of label. A label's description in the GitHub label
list is the short version of what is below.

**Where you can start**

- `good first issue`: small, well-scoped, no discussion needed. Start here if
  you are new to the repo.
- `help wanted`: maintainers would like outside help on it.
- `needs-discussion`: agree on the approach in the issue **before** writing
  code (for example anything that needs a contract redeploy or changes stored
  data). Do not open a PR for these until a maintainer has replied.

**Difficulty**

- `difficulty: beginner`: suitable for first-time contributors.
- `difficulty: intermediate`: needs some familiarity with the codebase.
- `difficulty: advanced`: large or design-heavy; talk to a maintainer first.

**Area**

- `contract` (Soroban contract) and `web` (Next.js app) say which part of the
  repo the issue touches.
- `a11y`, `security`, `testing`, `dx` (developer experience), `ux`, `design`,
  `performance`, `integration` (third-party or ecosystem) and `refactor` (no
  behaviour change) say what kind of change it is.

**Type and status**

- `bug`, `enhancement` and `documentation` say what kind of work it is.
- `question` is for questions, not tasks.
- `duplicate`, `invalid` and `wontfix` mean the issue is closed without work.
- `Stellar Wave` marks issues that belong to the Stellar wave program.

### Claiming an issue

1. Comment on the issue that you would like to take it. Wait for a maintainer
   to assign it to you before starting; for `needs-discussion` issues also wait
   for the approach to be agreed.
2. Work on one issue at a time, and keep the PR to what the issue asks for.
3. Link it in your PR with `Fixes #123`.
4. If you can no longer work on it, say so on the issue so someone else can
   take it.

## Test policy

- `contracts/invoice/src/test.rs` must pass in full (23 tests; `MockAuth`-based
  authorization tests sit next to `mock_all_auths` convenience tests — new
  state-changing entrypoints should get both).
- Do not weaken or delete existing tests to make a change pass. If a test is
  genuinely obsolete, explain why in the PR and update it purposefully.

## Seeding sample testnet data

To develop the web UI you need a funded Stellar account and a few invoices in
different states (Pending, Paid, Overdue). `scripts/seed-testnet.sh` automates
this against the shared Testnet and the contract/token recorded in
`contracts/deployment.testnet.json`:

```bash
export USDC_ISSUER_SECRET=S...   # optional; needed to mint test USDC and pay the sample "Paid" invoice
./scripts/seed-testnet.sh
```

- It refuses to run against anything but testnet (checks `STELLAR_NETWORK`).
- It is idempotent: re-running reuses the same local `seed-freelancer`/
  `seed-client` CLI identities (so their trustlines and balances persist)
  and simply creates another batch of sample invoices.
- `USDC_ISSUER_SECRET` is read from the environment only, to sign the test-USDC
  mint payment; it is never written to a file or printed, and must never be
  committed. Without it, the script still creates all three sample invoices
  and funds both test identities with XLM, but skips minting test USDC and
  leaves the "Paid" sample invoice Pending (with a printed command to pay it
  manually once the client has a balance).
- Import either identity's secret into Freighter to view the invoices in the
  app: `stellar keys show seed-freelancer` or `stellar keys show seed-client`.

See [docs/LOCAL_NETWORK.md](docs/LOCAL_NETWORK.md) if you'd rather develop
against a local Stellar Quickstart network instead of shared testnet.

## Where to start

Good first issues are labeled `good first issue`. Another low-risk entry point
is improving docs or tests for the contract
(`contracts/invoice/README.md` documents the lifecycle, auth matrix and error
codes).
