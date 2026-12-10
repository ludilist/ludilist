import { defineConfig } from 'vitest/config';

// Database tests share one database: run files one after the other so one file's writes never show up in another's reads.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], fileParallelism: false } });
