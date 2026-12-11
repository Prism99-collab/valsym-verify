# Live check: website or web app

Needs `commands.dev` (or `live.devUrl` for an already running site). Evidence goes to `.valsym/evidence/web/`.

1. Start the dev server; wait until the URL answers (max 60 s). If it never answers: BLOCKER with the last 40 lines of server output.
2. Routes: every route the diff touches (from file paths and router config), plus `/`. Cap: 4 routes in full mode, 8 in ship.
3. On each route, record console errors and failed requests (status >= 400 or network errors). Any new one: BLOCKER for a crash or blank page, MAJOR otherwise.
4. Screenshots: 1440x900 only in full mode; add 390x844 in ship mode. Prefer the accessibility snapshot (text) over a screenshot when it answers the question. Judge against the change's intent: overlap, cut-off text, broken layout, unstyled content. Visual breakage on a changed route: MAJOR.
5. Click through the changed flow once (form submit, menu, modal, navigation), targeting elements with the browser tool's accessibility snapshot. Flow fails: BLOCKER.
6. Accessibility on changed pages: images have alt text, buttons and inputs have labels. Missing: MINOR (MAJOR on a form).
7. Changed pages keep a title, a meta description and a share image. Missing: MINOR.
8. Stop the dev server.
