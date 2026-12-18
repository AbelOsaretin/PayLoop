#!/usr/bin/env bash
# Deploy helper for the local Stellar Quickstart network (docker-compose.yml).
# Generates deployer/issuer keys, deploys the test USDC asset and the invoice
# contract, initializes it, and writes web/.env.local so the web app can
# point at the freshly deployed local network.
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
rpc_url="${RPC_URL:-http://quickstart:8000/soroban/rpc}"
network_passphrase="${NETWORK_PASSPHRASE:-Standalone Network ; February 2017}"
env_file="$repository_root/web/.env.local"

echo "Waiting for Quickstart RPC at $rpc_url ..."
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "${rpc_url%/soroban/rpc}/health" 2>/dev/null; then
    break
  fi
  sleep 2
done

stellar network add local \
  --rpc-url "$rpc_url" \
  --network-passphrase "$network_passphrase" \
  --overwrite

stellar keys generate local-deployer --network local --fund --overwrite
stellar keys generate local-usdc-issuer --network local --fund --overwrite

deployer_address="$(stellar keys address local-deployer)"
issuer_address="$(stellar keys address local-usdc-issuer)"
issuer_secret="$(stellar keys show local-usdc-issuer)"

token_id="$(stellar contract asset deploy \
  --asset "USDC:$issuer_address" \
  --source local-deployer \
  --network local)"

cd "$repository_root/contracts"
stellar contract build --locked

contract_id="$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/payloop_invoice.wasm \
  --source local-deployer \
  --network local)"

stellar contract invoke \
  --id "$contract_id" \
  --source local-deployer \
  --network local \
  -- initialize \
  --admin "$deployer_address" \
  --payment_token "$token_id"

cat >"$env_file" <<EOF
NEXT_PUBLIC_NETWORK=STANDALONE
NEXT_PUBLIC_RPC_URL=$rpc_url
NEXT_PUBLIC_NETWORK_PASSPHRASE=$network_passphrase
NEXT_PUBLIC_CONTRACT_ID=$contract_id
NEXT_PUBLIC_TOKEN_ID=$token_id
USDC_ISSUER_SECRET=$issuer_secret
EOF

echo "Deployed. Wrote $env_file"
echo "Contract ID: $contract_id"
echo "Token ID:    $token_id"
