# 3. shadcn/ui on Base UI

Accepted, 2026-12-17

## Context

The app needs accessible components such as drawers, comboboxes and toasts with undo. They must work under the policy of `docs/adr/0002-strict-csp-without-nonces.md` and take the app's own design without overriding a library's styles.

## Decision

Components come from [shadcn/ui](https://ui.shadcn.com) in its [Base UI](https://base-ui.com) variant, styled with [Tailwind CSS](https://tailwindcss.com) v4. They are copied into `src/components/ui` and adapted there through variants and tokens.

## Alternatives

- **shadcn/ui on Radix:** its toast and scroll lock packages inject styles at runtime, and its drawer package is unmaintained.
- **Kits based on React Aria, such as HeroUI and Intent UI:** inject styles at runtime that would need CSP hashes.
- **Styled kits, such as MUI, Mantine and Chakra:** bring a second design system, and several create styles at runtime.

## Consequences

- The component files belong to this repository: upstream fixes are merged by hand.
- A missing component is built on Base UI, as in `number-field.tsx`.
- Base UI can still render style elements, so `CSPProvider` in `src/main.tsx` turns them off.

## More Information

If Base UI fails on a target device, [Ark UI](https://ark-ui.com) is the fallback for the component behavior.
