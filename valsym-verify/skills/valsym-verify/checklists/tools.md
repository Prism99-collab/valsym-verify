# Picking tools for this run

Choose from what is loaded in this session (skills, plugins, MCP tools, commands on PATH). Use the first that exists in each row; every tool named here is optional, and a row with nothing available falls back as shown. State the picks in one line. Never install without asking.

| Need | Prefer | Fallback | If nothing works |
| --- | --- | --- | --- |
| Drive a browser | Playwright plugin MCP (`mcp__plugin_playwright_playwright__*`), then Claude in Chrome (`mcp__claude-in-chrome__*`) | A short `npx playwright` script (ask before first install) | Live web check = not checked |
| Target page elements | Playwright `browser_snapshot` / `browser_find` | Playwright locators and the accessibility snapshot | Use plain selectors |
| Talk to an MCP server | `npx @modelcontextprotocol/inspector --cli` | A small stdio client script with the MCP SDK the repo already uses | Live MCP check = not checked |
| See a Windows app | Computer use (`mcp__computer-use__*`, call `request_access` for the app first) | Launch the exe, read its log, UI Automation (FlaUI) if the repo uses it | Live app check = not checked |
| Secrets | `gitleaks` on PATH | `node scripts/secrets.mjs` | never skipped |
| Dead code | knip / ts-prune (TS), vulture (Python), .NET analyzers IDE0051 and IDE0052 | Grep for references in the verifier | reviewer only |
| Static security | semgrep on PATH | reviewer only | reviewer only |
| Live site QA (deployed URL) | A web QA skill, if one is installed | Playwright against the URL | Live web check = not checked |
| Accessibility | An accessibility skill, or axe through the browser tool | Playwright snapshot: alt text, labels | reviewer only |
| Second opinion on security | `/security-review`, built into Claude Code (ship mode only) | valsym-verifier only | reviewer only |
| Second opinion on bloat | Any code-review skill or command loaded in the session (ship mode only) | valsym-verifier only | reviewer only |

Second opinions add findings to the same list: each still needs `path:line` and evidence, and the main session confirms BLOCKER and MAJOR the same way.

Start every server or app with a timeout, keep its process id, and stop it before the report.
