import eslint from '@eslint/js'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig(
  {
    ignores: ['.claude', 'node_modules', 'out', '**/out', 'playwright-report', 'test-results', 'docs/style/vendor']
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['docs/style/code-highlight.js', 'docs/style/docs-tools.js'],
    languageOptions: {
      globals: { document: 'readonly', window: 'readonly' }
    }
  },
  {
    files: ['tests/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { require: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  }
)
