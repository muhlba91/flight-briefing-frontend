# 1. React Single-Page App

Accepted, 2026-12-17

## Context

The app is used on a phone with poor reception, so it must be installable and work offline. The code is written by AI coding assistants, so a widely used framework with mature test tools counts more than small differences in bundle size.

## Decision

The frontend is a single-page app with [React](https://react.dev) 19 and TypeScript, built with [Vite](https://vite.dev) and served as static files.

## Alternatives

- **Vue 3:** equally capable and the close second, but coding assistants know React better and its library choice is wider.
- **Svelte 5:** has slightly smaller bundles, but its router and form libraries depend on SvelteKit, and coding assistants mix in Svelte 4 syntax.
- **Next.js or SvelteKit with a server:** adds a second server runtime next to the backend.
- **htmx:** needs the server for each interaction, so offline support is weak.

## Consequences

- The server only delivers static files; all data comes from the backend API.
- Offline support, routing and data loading are client code.
- A change of framework means rewriting the components. The offline storage is plain TypeScript and can stay.
