import eslint from "@eslint/js";
import prettier from "eslint-config-prettier";
import i18next from "eslint-plugin-i18next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const onlyTheGateActs = {
  group: ["@/page/act"],
  message: "Only the safety gate may act on the page. Go through safety/gate.",
};

export default tseslint.config(
  { ignores: ["dist", "public", "test-results", "playwright-report"] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-console": "error",
      "no-restricted-imports": ["error", { patterns: [onlyTheGateActs] }],
    },
  },
  { files: ["src/safety/gate.ts"], rules: { "no-restricted-imports": "off" } },
  {
    files: ["src/ui/**/*.tsx"],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": [
        "error",
        {
          mode: "jsx-only",
          "jsx-attributes": { include: ["aria-label", "title", "alt"] },
        },
      ],
    },
  },
  prettier,
);
