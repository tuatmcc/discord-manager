import { defineConfig } from 'drizzle-kit';

export default defineConfig({
	dialect: 'sqlite',
	driver: 'durable-sqlite',
	schema: './src/agent/schema.ts',
	out: './drizzle',
});
