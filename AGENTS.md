# Tests

Keep tests focused on important domain behavior and regressions that help future maintenance. Avoid tests that merely mirror implementation details or add little maintenance value.

# Commits

Before creating a commit that includes changes under `server/`, run the `change-understanding:change-understanding` skill on the `server/` changes included in that commit.

For commits with agent contributions, append a `Co-authored-by: Name <email>` trailer using the agent's documented attribution identity. Do not add agent attribution to human-only commits.
