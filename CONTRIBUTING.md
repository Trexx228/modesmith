# Contributing

## Requirements

- Node.js 22+; root has no runtime dependencies.
- BB plugin dependencies live in `integrations/bb-plugin/package-lock.json`;
  do not commit `node_modules/` or generated `dist/`.

## Checks before a PR

```powershell
node src/cli.mjs validate
npm test
npm run eval
npm run check:cjs
npm run typecheck
npm run release:check
```

Changes to registry data (`catalog/`) or router/skills/gateway code must pass
`validate`, `npm test` and `npm run eval`. New restrictions need a negative test
that fails when the restriction is removed. Keep docs (`README.ru.md` as the
Russian canonical README, translations, `docs/`, `CHANGELOG.md`) in sync.
