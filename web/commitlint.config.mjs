// Enforces the Conventional Commits convention this repo already documents
// in CONTRIBUTING.md (fix:, feat:, docs:, chore:, test:, ...). Runs via the
// lefthook commit-msg hook (see lefthook.yml) and in CI against PR titles.
export default {
  extends: ["@commitlint/config-conventional"],
};
