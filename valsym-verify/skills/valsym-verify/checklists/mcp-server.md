# Live check: MCP server

Needs `live.mcpCommand` (for example `node dist/index.js` or `uv run server.py`); detect it from package.json `bin`/`main` or pyproject scripts and save it to the config if missing. Evidence goes to `.valsym/evidence/mcp/`.

1. Start the server over its transport. Crash or protocol error on start: BLOCKER.
2. `tools/list` (plus `resources/list`, `prompts/list` when offered). For every tool:
   - name is clear and specific: MINOR if not;
   - description says what it does and when to use it, in 1 to 3 sentences: MAJOR if missing or vague, because the model picks tools by description;
   - input schema is valid JSON Schema, every property described, required fields listed: MAJOR if not.
3. For each changed tool, call it twice: once with valid input, once with clearly invalid input.
   - Valid call gives a correct, compact result: BLOCKER if it errors.
   - Invalid call returns a clean error (`isError: true`, a readable message, no stack trace, no crash): MAJOR if not.
4. Output size: a result over ~25k characters without paging or trimming: MAJOR.
5. Secrets come from environment variables only, never from tool arguments, results or logs: BLOCKER if leaked.
6. Ship mode, optional host test: when the user has set `live.hostTest: true`, run one headless Claude Code prompt with the server in a temporary MCP config and confirm the model picks the right tool for a plain request. Never edit the user's global MCP settings.
7. Stop the server.
