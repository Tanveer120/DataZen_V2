import js from "@eslint/js";
import tseslint from "typescript-eslint";
import boundaries from "eslint-plugin-boundaries";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ["dist/**", "public/**", "node_modules/**"],
  },
  {
    plugins: { boundaries },
    settings: {
      "boundaries/elements": [
        { type: "web-views", pattern: "src/web/views/**" },
        { type: "web-routes", pattern: "src/web/routes/**" },
        { type: "api", pattern: "src/api/**" },
        { type: "services", pattern: "src/server/services/**" },
        { type: "domain", pattern: "src/server/domain/**" },
        { type: "repositories", pattern: "src/server/repositories/**" },
        { type: "db", pattern: "src/server/db/**" },
      ],
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react/*", "react-dom", "react-dom/*", "next", "next/*", "zustand", "@tanstack/react-query"],
              message: "DataZen v2 is Zero-React / Zero-SPA. Do not import React, Next.js, or SPA state libraries.",
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          property: "dangerouslySetInnerHTML",
          message: "dangerouslySetInnerHTML is banned.",
        },
      ],
      "boundaries/element-types": [
        "error",
        {
          default: "allow",
          rules: [
            { from: "web-views", disallow: ["repositories", "db"] },
            { from: "domain", disallow: ["repositories", "db", "web-views", "web-routes", "api"] },
          ],
        },
      ],
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  }
);
