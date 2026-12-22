# 0013. UI: Tailwind v4 with unstyled Radix primitives

- **Status:** accepted, 2026-12-22.
- **Decided by:** Avi. **Drafted by:** Claude Code.

## Decision

- **Tailwind v4** through `starter/tailwind.css`, which maps the design tokens and removes Tailwind's own colors, fonts, shadows and breakpoints.
- **Radix primitives**, unstyled, for dialogs, menus, popovers and similar widgets.
- Anything Radix doesn't cover, such as the message list's arrow-key navigation, is our own code.

## Why

The tokens already exist in Tailwind form, and Radix handles focus and keyboard behaviour that is easy to get subtly wrong.

- **shadcn/ui** starts faster, but its color names and look would have to be remapped, and the result is recognizable.
- **CSS Modules** would work with `tokens.css`, but are slower to write and ignore the starter's config.
