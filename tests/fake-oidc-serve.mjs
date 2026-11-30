// The fake OpenID provider (app/src/testing/fake-oidc.ts) on a fixed loopback port, standing in for Microsoft and Google
// in the accessibility audit and the browser smoke run. Start the API with KAINOW_DEV_OIDC_ISSUER set to the address it
// prints (APP_URL must be this computer too, and NODE_ENV not production). Needs `npm run build` in app first.
//   node tests/fake-oidc-serve.mjs [port]      (default 3199; stop it with Ctrl+C)
// A browser sent to sign in gets a one-field form: type `<sub>|<email>|<tid>|<amr csv>|<email_verified>` and press Sign in.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { fakeOidc } = createRequire(import.meta.url)(join(here, '..', 'app', 'dist', 'testing', 'fake-oidc.js'));
const port = Number(process.argv[2] ?? process.env.KAINOW_FAKE_OIDC_PORT ?? 3199);
const fake = await fakeOidc.start({ port });
console.log(`fake OpenID provider listening at ${fake.base}`);
const stop = () => fake.stop().finally(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
