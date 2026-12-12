# Live check: library or CLI

1. Tests pass. Each changed public function or command has at least one test that calls it: MAJOR if not.
2. CLI: run `--help` and one real command from the README. Exit code 0 on success, non-zero on failure: MAJOR if wrong.
3. Renamed or removed public exports, commands or flags: MAJOR unless the version's major number went up or the changelog says so.
4. README examples that changed still run: MAJOR if not.
