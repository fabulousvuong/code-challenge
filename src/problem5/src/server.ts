// Importing lib/env has the side effect of validating config and exiting on
// bad input, so a misconfigured process never reaches listen().
import { env } from './lib/env.js';
import { createApp } from './app.js';

createApp().listen(env.PORT, () => {
  console.log(`[problem5] listening on http://localhost:${env.PORT}`);
});
