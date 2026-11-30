import { defineConfig } from 'vitest/config'
import ts from 'typescript'

/**
 * Downlevel standard TypeScript decorators before esbuild sees them.
 *
 * Vitest transforms TS with esbuild, which does not understand `@Remote`. Without
 * this pre-transform, importing `src/host/remote.ts` (or `src/index.ts`) is a syntax
 * error. Same transformation as `tsdown.config.ts`.
 */
const standardDecorators = {
  name: 'dsh-standard-decorators',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!id.endsWith('.ts') || !/^\s*@[A-Za-z_$][\w$]*/mu.test(code)) return undefined
    const result = ts.transpileModule(code, {
      fileName: id,
      compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext, sourceMap: true },
    })
    return { code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/mu, '\n'), map: result.sourceMapText }
  },
}

/**
 * Two isolated projects:
 * - `node` keeps pure unit tests fast (no DOM);
 * - `dom` renders the real panel component with jsdom + React Testing Library.
 *
 * The decorator transform must be registered per project: root-level plugins are not
 * inherited by `test.projects`.
 */
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [standardDecorators],
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/**/*.test.ts'],
          exclude: ['test/dom/**'],
        },
      },
      {
        plugins: [standardDecorators],
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['test/dom/**/*.test.tsx'],
          setupFiles: ['./test/dom/setup.ts'],
        },
      },
    ],
  },
})
