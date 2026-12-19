# 2. Strict CSP Without Nonces

Accepted, 2026-12-17

## Context

A strict Content Security Policy (CSP) limits what injected code can do. The service worker caches the app for offline use, so the server cannot add a fresh nonce to each response.

## Decision

Scripts and styles load only from the app's own origin, without `unsafe-inline`, `unsafe-eval`, nonces or hashes. `csp.ts` is the only source of the policy.

## Alternatives

- **Nonces:** need a new value per response, which a cached app cannot have.
- **Hashes:** must be updated whenever a library changes the styles it injects.
- **`unsafe-inline` for styles:** allows more libraries, but weakens the policy.

## Consequences

- Libraries that inject styles or evaluate code at runtime cannot be used, which rules out many UI kits. Known ones are banned in `biome.json`.
- Map styles, fonts and icons are served by the app itself.
- The development server sends no policy, so a violation shows up only in the preview server, the container and the browser tests.

## More Information

`docs/architecture.md` describes how the policy is applied and tested.
