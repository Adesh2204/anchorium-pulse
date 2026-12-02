#!/bin/sh
# One-time setup per clone: run git hooks from .githooks/ (pre-commit = gitleaks on staged changes).
set -e
cd "$(git rev-parse --show-toplevel)"
git config core.hooksPath .githooks
command -v gitleaks >/dev/null 2>&1 || echo "Install gitleaks too: brew install gitleaks"
echo "Git hooks installed (.githooks)."
