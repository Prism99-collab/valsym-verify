# Security detail: dependencies and supply chain

- **Lockfile committed** and used: `npm ci`, `pnpm install --frozen-lockfile`, `uv sync --locked`. Missing: MAJOR.
- **Known vulnerabilities:** `osv-scanner -r .` (all ecosystems) or `npm audit --omit=dev`, `pip-audit`, `dotnet list package --vulnerable --include-transitive`, `cargo audit`, `govulncheck ./...`. High or critical in a runtime dependency: BLOCKER. Moderate: MAJOR. Dev-only: MAJOR at most.
- **New packages,** above all ones an AI suggested: the exact name exists on the registry (invented names get registered by attackers), it is not one letter off a popular package, and it has real downloads, maintainers, recent releases and a matching repo link. A package under a month old or with very few downloads: MAJOR until checked.
- **Install scripts:** read the `preinstall` and `postinstall` of every new package.
- **Abandoned packages:** no release in two years plus open security issues: replace (MAJOR).
- **Pinning:** exact versions for anything security-sensitive; update pull requests run the tests; major updates never merged automatically.
- **Runtimes:** Node, Python, .NET, PHP and the framework on a supported release. End of life means no security fixes: BLOCKER.
- **CDN scripts:** fixed versions with Subresource Integrity.
- **Docker base images and GitHub Actions:** pinned by digest or SHA.
- **Licences:** copyleft in a closed-source product is a note, not a security finding, but report it.
