// Boot-time config check. Bad config kills the process here instead of
// turning into 500s later.
import { z } from 'zod';

try {
  process.loadEnvFile(); // Node builtin — no dotenv dependency.
} catch {
  // No .env file. Real environment variables only; the schema below decides
  // whether that's enough.
}

const parsed = z
  .object({
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    PORT: z.coerce.number().int().positive().default(4000),
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  })
  .safeParse(process.env);

if (!parsed.success) {
  console.error('[env] bad config:');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
