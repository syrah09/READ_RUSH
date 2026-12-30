# Security policy

Please report suspected vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/syrah09/READ_RUSH/security/advisories/new) if enabled, or contact the repository owner privately. Do not publish credentials, private data, or exploit demonstrations in public issues.

## Architecture and trust boundaries

READRUSH is a public, static browser game. It has no account system, password store, admin panel, private HTTP API, or database. Browser scores and preferences are not authoritative. No private credential can be safely stored in downloadable HTML, JavaScript, JSON, or build-time frontend variables.

Multiplayer uses PeerJS's public signaling service and WebRTC data channels. A room code is an invitation, not a verified identity or a password. The host must explicitly approve a join; share codes privately, accept only expected friends, and leave the room when finished. Connection metadata may be visible to the signaling service or peer. Uploaded lessons and media are intended for local browser use; do not include confidential material. Client-side throttling is a defense-in-depth measure, not a server-side abuse boundary.

## Deployment and checks

- Build with Node.js 22.7+ using `node scripts/build-public.mjs`; publish only `dist/`, never the source checkout. Prefer Vercel or the included Nginx container for security headers. Do not publish the checkout through GitHub Pages' branch-root setting.
- Vercel and Nginx enforce a restrictive content security policy and other browser security headers. When intentionally changing an inline script in `index.html`, regenerate and review its exact SHA-256 CSP hash in both configurations. Inline styles remain permitted for game rendering.
- The production page has no cross-origin API permissions. Vercel declares the canonical game origin for static CORS responses, with no credentialed cross-origin access. Nginx does not grant cross-origin access. PeerJS signaling is the only explicitly permitted external connection. Do not enable permissive CORS as a workaround for blocked requests. Verify security headers on both the canonical root URL and the static assets after deployment.
- Keep all future service credentials in server-only environment variables or a secret manager, not the client or repository. Rotate any credential suspected to have leaked, rather than merely deleting it from a commit.
- Run `python3 scripts/scan-secrets.py` before publishing. This is a redacted pattern-based scan, not a guarantee that all possible secrets are detected. Use GitHub secret protection and provider-side rotation where available.
- Audit the recorded dependency resolution using `npm audit --prefix security/dependencies --omit=dev --package-lock-only --audit-level=moderate`. The audit-only lock records library versions; the game uses vendored browser builds and has no runtime npm install. Also review official library advisories and licenses when updating vendors.
- Run the security and gameplay regressions in the [contribution guide](CONTRIBUTING.md). The browser smoke test serves only `dist/` and verifies CSP and sensitive-path exclusion.

## Future accounts or storage

If accounts, admin actions, private APIs or a database are introduced, enforce authorization on the server for every protected operation, use a vetted identity provider or strong server-side password hashing (such as Argon2id), secure session cookies, CSRF protection where applicable, schema validation and parameterized database queries. Use least-privilege database credentials, per-user authorization and server-side rate limits. Do not implement security-sensitive decisions only in JavaScript on the client.
