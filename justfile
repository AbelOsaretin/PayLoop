# Task runner for common commands across contracts/ and web/.
# Install: https://github.com/casey/just#installation
#
# `just check` mirrors what CI runs in .github/workflows/contract.yml and
# .github/workflows/web.yml (minus install/setup steps, which just targets
# below run directly against your local toolchain).

default:
    @just --list

# Format both parts.
fmt: fmt-contracts fmt-web

fmt-contracts:
    cd contracts && cargo fmt --all

fmt-web:
    cd web && npm run format

# Run both test suites.
test: test-contracts test-web

test-contracts:
    cd contracts && cargo test --locked

test-web:
    cd web && npm test

# Mirror CI: format check, lint, and test for both parts.
check: check-contracts check-web

check-contracts:
    cd contracts && cargo fmt --all --check
    cd contracts && cargo clippy --all-targets --locked -- -D warnings
    cd contracts && cargo test --locked

check-web:
    cd web && npm run format:check
    cd web && npm run lint
    cd web && npm test
    cd web && npm run build
