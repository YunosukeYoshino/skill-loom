.PHONY: help build typecheck test test-deletion-safety publication-check

help:
	@echo "bun install && bun install --cwd app/frontend"
	@echo "make build | typecheck | test | test-deletion-safety | publication-check"

build:
	cd app/frontend && bun run build

typecheck:
	bunx tsc --noEmit -p tsconfig.json
	cd app/frontend && bun run typecheck

test:
	bun run test

test-deletion-safety:
	bun run test:deletion-safety

publication-check:
	bash scripts/publication-check
