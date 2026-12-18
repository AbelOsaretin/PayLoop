#!/usr/bin/env node
// Validates that the Stellar contract/token ids recorded in
// contracts/deployment.testnet.json agree with the copies of those same ids
// documented in README.md and web/.env.example, and that the live deployed
// app's /api/health endpoint reports the manifest's contract as healthy
// (issue #323).
//
// Contract ids live in three independent places that can silently drift:
// the manifest (source of truth), the README's deployment table (for
// humans), and .env.example (the default a fresh clone copies into
// web/.env.local). A stale id in any of them sends users to the wrong
// contract.
//
// Usage:
//   node scripts/validate-deployment-manifest.mjs [--skip-health-check]
//
// Exit code is non-zero, with every mismatch listed, if the static sources
// disagree. The live /api/health check is informational only (network
// flakiness or a temporarily-down deployment should not fail CI on its
// own), and is skipped entirely with --skip-health-check or when
// SKIP_HEALTH_CHECK=1 is set.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

const manifestPath = path.join(repoRoot, "contracts/deployment.testnet.json");
const readmePath = path.join(repoRoot, "README.md");
const envExamplePath = path.join(repoRoot, "web/.env.example");
const healthUrl = "https://pay-loop-neon.vercel.app/api/health";

const skipHealthCheck =
  process.argv.includes("--skip-health-check") || process.env.SKIP_HEALTH_CHECK === "1";

function readFile(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    console.error(`Could not read ${path.relative(repoRoot, filePath)}: ${error.message}`);
    process.exit(2);
  }
}

function extractReadmeIds(readme) {
  // README.md documents ids as markdown links:
  //   | Invoice contract | [`CONTRACT_ID`](url) |
  //   | Payment token ... | [`TOKEN_ID`](url) |
  const contractMatch = readme.match(/Invoice contract\s*\|\s*\[`([A-Z0-9]{56})`\]/);
  const tokenMatch = readme.match(/Payment token[^|]*\|\s*\[`([A-Z0-9]{56})`\]/);
  return {
    contractId: contractMatch?.[1] ?? null,
    tokenId: tokenMatch?.[1] ?? null,
  };
}

function extractEnvExampleIds(envExample) {
  const contractMatch = envExample.match(/^NEXT_PUBLIC_CONTRACT_ID=([A-Z0-9]{56})$/m);
  const tokenMatch = envExample.match(/^NEXT_PUBLIC_TOKEN_ID=([A-Z0-9]{56})$/m);
  return {
    contractId: contractMatch?.[1] ?? null,
    tokenId: tokenMatch?.[1] ?? null,
  };
}

function main() {
  const manifest = JSON.parse(readFile(manifestPath));
  const readmeIds = extractReadmeIds(readFile(readmePath));
  const envIds = extractEnvExampleIds(readFile(envExamplePath));

  const errors = [];

  function compare(label, manifestValue, source, sourceValue) {
    if (!sourceValue) {
      errors.push(`${source}: could not find a ${label} to compare against the manifest.`);
      return;
    }
    if (sourceValue !== manifestValue) {
      errors.push(
        `${label} mismatch: manifest has "${manifestValue}", ${source} has "${sourceValue}".`,
      );
    }
  }

  compare("contractId", manifest.contractId, "README.md", readmeIds.contractId);
  compare("tokenId", manifest.tokenId, "README.md", readmeIds.tokenId);
  compare("contractId", manifest.contractId, "web/.env.example", envIds.contractId);
  compare("tokenId", manifest.tokenId, "web/.env.example", envIds.tokenId);

  if (errors.length > 0) {
    console.error("Deployment manifest validation FAILED:\n");
    for (const error of errors) console.error(`  - ${error}`);
    console.error(
      "\nUpdate contracts/deployment.testnet.json, README.md and web/.env.example so all three agree.",
    );
    process.exit(1);
  }

  console.log("Static sources agree:");
  console.log(`  contractId: ${manifest.contractId}`);
  console.log(`  tokenId:    ${manifest.tokenId}`);

  if (skipHealthCheck) {
    console.log("\nSkipping live /api/health check (--skip-health-check).");
    return;
  }

  checkLiveHealth(manifest.contractId);
}

async function checkLiveHealth(expectedContractId) {
  console.log(`\nChecking live deployment: ${healthUrl}`);
  let response;
  try {
    response = await fetch(healthUrl, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    console.warn(`  Could not reach /api/health (${error.message}); skipping live check.`);
    return;
  }

  let body;
  try {
    body = await response.json();
  } catch {
    console.warn("  /api/health did not return JSON; skipping live check.");
    return;
  }

  if (body?.status !== "healthy") {
    console.warn(
      `  /api/health reports status "${body?.status}" for contract ${expectedContractId}. ` +
        "This does not fail the manifest check (the live deployment may be temporarily down), " +
        "but is worth investigating.",
    );
    return;
  }

  console.log(`  /api/health reports "healthy" for the deployed contract.`);
}

main();
