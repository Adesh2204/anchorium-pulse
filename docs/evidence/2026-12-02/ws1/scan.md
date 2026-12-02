# WS1 secret scan, 2026-12-02T10:05:15Z, gitleaks 8.30.1

## Full history, all branches and tags (git log --all)
3:35PM INF 21 commits scanned.
3:35PM INF scanned ~1940965 bytes (1.94 MB) in 206ms
3:35PM INF no leaks found

## Tracked files only (git ls-files, as GitHub sees them)
3:35PM INF scanned ~1371492 bytes (1.37 MB) in 127ms
3:35PM INF no leaks found

## Regex sweep of git log --all -p (mongodb+srv creds, GOCSPX-, AUTH_SECRET=, client_secret, PEM keys)
matches: 0
64-hex values: 1 = Anvil default account #0 key in contracts/script/local-dev.sh (derives to 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266, public test key); 1 = calldata example in CONTRACT_INTERFACE.md

## GitHub
secret-scanning alerts: 0
secret_scanning: enabled, push_protection: enabled
Parth-2004 fork vs ours: ahead_by=0 behind_by=15 (fork holds only a subset of our clean history)
PRs #2-#7: all merged; their diffs are in the scanned history.

## Pre-commit hook test (throwaway repo, random dummy ghp_ token)
gitleaks protect --staged: leaks found: 1 -> commit refused, no commit created
