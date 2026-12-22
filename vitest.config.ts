import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "node:test": resolve(__dirname, "test-shim/node-test-shim.ts"),
      "node:assert": resolve(__dirname, "test-shim/node-assert-shim.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // 从 macOS 拷过来的目录会带上 ._*.test.ts（AppleDouble 元数据），
    // include 会把它当测试文件、解析必然失败。删掉是一劳永逸，这里再兜一层：
    // 覆盖默认排除项时必须把默认值一并写回，否则 node_modules/dist 也会被扫。
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.{idea,git,cache,output,temp}/**",
      "**/._*",
    ],
    globals: false,
    testTimeout: 15_000,
    pool: "forks",
    poolOptions: {
      forks: { singleFork: true },
    },
  },
});
