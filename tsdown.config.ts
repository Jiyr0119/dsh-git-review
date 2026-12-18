/**
 * tsdown build: Host half (`lib/index.js`, plain-node ESM) + browser client bundle
 * (`lib/client.js`, a CommonJS closure handed to `window.__ModuleLoader__`).
 *
 * Two rules this file exists to enforce:
 *
 * 1. The bundle id MUST equal the npm package name (with scope). Client modules are
 *    keyed by package name; a mismatch mounts nothing and fails silently.
 * 2. Platform modules stay external and are resolved through the loader module table.
 *    Bundling `react` or `@deepseek-ai/cordis` duplicates the runtime and breaks the
 *    host's single-instance guarantees.
 *
 * After renaming the package, change `ID` below and `PACKAGE_NAME` in `src/shared.ts`.
 */
import { readFile } from 'node:fs/promises'
import { basename, dirname, resolve as resolvePath } from 'node:path'
import type { UserConfig } from 'tsdown'
import { transform } from 'lightningcss'
import ts from 'typescript'

/** Must match `package.json` `name` and `src/shared.ts` `PACKAGE_NAME`. */
const ID = '@jiyr0119/dsh-git-review'

/** Loader module-table seed: everything the plugin may `import` at runtime. */
const CLIENT_EXTERNALS: readonly string[] = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
]

/**
 * Lower standard TypeScript decorators before bundling.
 *
 * DSH's `@Remote` is a standard decorator; rolldown/oxc and esbuild do not downlevel
 * decorator syntax, and the Host half has to run as plain-node ESM. This mirrors the
 * official `@deepseek-ai/dsh-typert-generator/tsdown` `decoratorPlugin()`, which only
 * supports the DSH monorepo layout.
 */
const TYPESCRIPT_MODULE = /^[^?]*\.[cm]?tsx?(?:\?|$)/
const DECORATOR_SYNTAX = /^\s*@[A-Za-z_$][\w$]*/mu
const standardDecorators = {
  name: 'dsh-standard-decorators',
  transform: {
    filter: { id: TYPESCRIPT_MODULE },
    handler(code: string, id: string) {
      if (!TYPESCRIPT_MODULE.test(id) || !DECORATOR_SYNTAX.test(code)) return
      const file = id.replace(/\?.*$/su, '')
      const result = ts.transpileModule(code, {
        fileName: file,
        compilerOptions: {
          target: ts.ScriptTarget.ES2024,
          module: ts.ModuleKind.ESNext,
          ...file.endsWith('x') ? { jsx: ts.JsxEmit.ReactJSX } : {},
          sourceMap: true,
        },
      })
      return {
        code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/mu, '\n'),
        map: result.sourceMapText,
      }
    },
  },
}

const CSS_PREFIX = '\0dsh-css:'
const CSS_SUFFIX = '.mjs'

/** Packages a browser bundle may inline (wire layers are pure data). */
const INLINE_SAFE = /^@deepseek-ai\/dsh-(host-apiproxy|session|llm|tools|brand)(\/|$)/

const nodeLib: UserConfig = {
  name: ID,
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2022',
  fixedExtension: false,
  dts: false,
  // Platform packages are resolved by the DSH runtime from the install tree, not by
  // this package. Bundling them would duplicate protocol objects (especially the
  // Typert identity used by the gateway).
  deps: {
    neverBundle: [
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-typert-protocol',
      '@deepseek-ai/dsh-subprocess',
      '@deepseek-ai/schemastery',
    ],
  },
  plugins: [standardDecorators],
  // Never clean `lib`: `tsc -p tsconfig.build.json` writes `lib/types` after tsdown.
  clean: false,
}

const client: UserConfig = {
  name: `${ID}/client`,
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: false,
  clean: false,
  external: [...CLIENT_EXTERNALS],
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id) ? undefined : true),
  plugins: [
    {
      name: 'dsh-client-bundle-purity',
      resolveId(source: string) {
        if (!source.startsWith('@deepseek-ai/')) return null
        if (CLIENT_EXTERNALS.includes(source)) return null
        if (INLINE_SAFE.test(source)) return null
        throw new Error(`client bundle purity: "${source}" is not a platform module — collaborate through cordis services`)
      },
    },
    {
      name: 'dsh-css-modules-inline',
      resolveId(source: string, importer: string | undefined) {
        if (!source.endsWith('.module.css')) return null
        const abs = importer !== undefined ? resolvePath(dirname(importer), source) : source
        return CSS_PREFIX + abs + CSS_SUFFIX
      },
      async load(virtualId: string) {
        if (!virtualId.startsWith(CSS_PREFIX)) return null
        const fileId = virtualId.slice(CSS_PREFIX.length, -CSS_SUFFIX.length)
        this.addWatchFile(fileId)
        const source = await readFile(fileId)
        const { code, exports: cssExports } = transform({
          filename: fileId,
          code: source,
          cssModules: { pattern: '[hash]_[local]' },
          minify: true,
        })
        // Sorted keys keep the class map reproducible: lightningcss export order is
        // not stable, which would make every build produce a diff-noisy map.
        const classMap: Record<string, string> = {}
        const exported: Record<string, { name: string }> = cssExports ?? {}
        for (const local of Object.keys(exported).sort()) classMap[local] = exported[local].name
        const tagId = `${ID}/${basename(fileId)}`
        return [
          `const css = ${JSON.stringify(code.toString())};`,
          `const tagId = ${JSON.stringify(tagId)};`,
          'if (typeof document !== \'undefined\') {',
          '  const selector = \'style[data-plugin-css=\' + JSON.stringify(tagId) + \']\';',
          '  const existing = document.querySelector(selector);',
          '  if (existing !== null) {',
          // Hot updates (HMR / plugin reload) run the new bundle while the previous
          // <style> is still attached: update it in place instead of skipping the
          // injection, otherwise updated contrast/rules stay stale until a full refresh.
          '    if (existing.textContent !== css) existing.textContent = css;',
          '  } else {',
          '    const tag = document.createElement(\'style\');',
          `    tag.dataset.plugin = ${JSON.stringify(ID)};`,
          '    tag.dataset.pluginCss = tagId;',
          '    tag.textContent = css;',
          '    document.head.appendChild(tag);',
          '  }',
          '}',
          `export default ${JSON.stringify(classMap)};`,
        ].join('\n')
      },
    },
  ],
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

export default [nodeLib, client]
