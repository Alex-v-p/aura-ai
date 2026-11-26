import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Library aliases come from `tsconfig.base.json` paths, so new libraries need no edit here. */
function tsconfigPathAliases(): Record<string, string> {
  const { config } = ts.readConfigFile(`${root}tsconfig.base.json`, (path) =>
    readFileSync(path, 'utf8'),
  );
  const paths = (config?.compilerOptions?.paths ?? {}) as Record<string, string[]>;
  return Object.fromEntries(
    Object.entries(paths)
      .filter(([alias, targets]) => !alias.includes('*') && targets.length > 0)
      .map(([alias, [target]]) => [alias, `${root}${target}`]),
  );
}

/**
 * Angular decorators need TypeScript's legacy (experimentalDecorators) emit; transpile every
 * workspace source file that declares one instead of keeping a hand-written file list.
 */
const angularDecorator =
  /^\s*@(?:Injectable|Component|Directive|Pipe|NgModule|Input|Output|HostListener|HostBinding|ViewChild|ViewChildren|ContentChild|ContentChildren|Inject|Optional|Self|SkipSelf)\(/m;
const workspaceSource = /[\\/](?:libs|apps)[\\/].*\.ts$/;

export default defineConfig({
  plugins: [
    {
      name: 'angular-legacy-decorators',
      enforce: 'pre',
      transform(code, id) {
        const file = id.split('?')[0];
        if (!workspaceSource.test(file) || file.includes('node_modules')) return undefined;
        if (!angularDecorator.test(code)) return undefined;
        const output = ts.transpileModule(code, {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            experimentalDecorators: true,
            useDefineForClassFields: false,
            sourceMap: true,
          },
          fileName: file,
        });
        return {
          code: output.outputText,
          map: output.sourceMapText ? JSON.parse(output.sourceMapText) : null,
        };
      },
    },
  ],
  resolve: { alias: tsconfigPathAliases() },
  test: {
    environment: 'jsdom',
    include: [
      'apps/aura-web/src/**/*.spec.ts',
      'apps/observatory-web/src/**/*.spec.ts',
      'libs/**/*.spec.ts',
    ],
    exclude: ['apps/aura-web-e2e/**'],
    reporters: ['default'],
    // TEST-7: report-only coverage (`pnpm test:coverage`); no thresholds yet, so it never fails a run.
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      include: [
        'libs/**/src/**/*.ts',
        'apps/aura-web/src/**/*.ts',
        'apps/observatory-web/src/**/*.ts',
      ],
      exclude: ['**/*.spec.ts', '**/*.stories.ts', '**/generated/**', '**/index.ts'],
    },
  },
});
