# Contributing to OpenPrism

Thanks for helping! Anyone can propose changes; a maintainer reviews and merges them.

1. Fork the repo and create a branch.
2. `npm install && npm run dev` (needs Node 22; Tectonic downloads itself on first compile).
3. Keep changes focused, run `npm run typecheck` and `npm run build`, and open a pull request describing what and why.

`main` is protected: every pull request needs an approving review before it can merge.
Good first areas: templates, provider presets (`src/lib/settings.ts`), editor features, docs.
