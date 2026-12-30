# W1 storefront

Use an isolated checkout with Node 20 and Yarn 4.13.0. The suite rejects local `.env` files. Install dependencies before the isolated run.

```bash
cd lorikam-storefront
corepack enable
yarn install --immutable
export W1_TOOL_DIR="$(mktemp -d)"
export W1_OUTPUT="$(mktemp -d)"
export PLAYWRIGHT_BROWSERS_PATH="$W1_TOOL_DIR/browsers"
export W1_PLAYWRIGHT_MODULE="$W1_TOOL_DIR/node_modules/playwright"
npm install --prefix "$W1_TOOL_DIR" --no-save --no-package-lock playwright@1.58.2
node "$W1_PLAYWRIGHT_MODULE/cli.js" install chromium
export W1_APP_TREE="$(git rev-parse 'HEAD^{tree}')"
export W1_TOOLS_HEAD="$(git rev-parse HEAD)"
node --test tests/w1/fixture.test.cjs tests/w1/sources.test.cjs
node tests/w1/run.cjs
```

CI runs the production build and browser matrix inside a Linux network namespace with only loopback. For a local run, the same command installs the Node socket guard in Next processes and blocks non-local browser requests. Use the CI namespace command on supported Linux machines for operating system enforcement. Set `W1_EDGE=1` to append an installed Edge run at 320 × 740. The Chromium revision is fixed by Playwright 1.58.2. Do not start the browser matrix concurrently with PITR or another intensive suite.

`run.cjs` builds once and starts one production Next instance per invocation. It verifies the health endpoint and synthetic product marker before opening browsers. The three Chromium configurations run sequentially with a new browser context and reset fixture for every scenario. The output directory contains the environment manifest, build and server logs, startup fixture calls, browser results and screenshots. Use a fresh output directory outside the checkout for each of the three acceptance runs. Before build, the runtime requires the application's clean checkout to match the supplied `W1_APP_TREE` at HEAD. It independently resolves `W1_TOOLS_HEAD` as a tools commit or tree and matches the actual files under `lorikam-storefront/tests/w1` and `scripts/website-w1` against that tree. Use the same verified tool files for the baseline and candidate. The manifest records both resolved identities.

## Performance adapter

`performance.cjs` exports `start({ root, output })`. Set `root` or `W1_APP_ROOT` to the storefront directory of the exact application snapshot. The function returns `{ newCase, assertIsolated, close, manifest }`. `newCase(route, profile)` accepts `home`, `product`, `cart`, `checkout` or `order` and `mobile` or `desktop`. It returns `{ page, url, ready, action, counts, cache, settled, close }`. It creates a new context and initializes the synthetic session and cart. Navigate to `url` and call `ready()` after each visit. Cold and warm navigation use the same context and URL. Call `action()` only for product or checkout interaction samples. The measurement tool applies its own network and CPU throttling over CDP.

For each measured navigation, call `settled()` before taking the initial `counts()` and again after the page readiness and observers, before taking the final `counts()`. The difference counts Medusa Store GET requests that reached the fixture between the snapshots. `settled()` waits for observed request responses to close and has a 15-second deadline by default. It does not predict deferred browser or server work that has yet to reach the fixture. The action follows this window and its latency is reported separately. `assertIsolated()` checks the server deny log. Startup, case teardown and runtime stop also check it. Close the case and runtime in `finally` blocks.

## Boundaries

The functional matrix uses Playwright routing. The performance adapter uses Chromium CDP interception because Playwright routing disables the HTTP cache. The adapter exposes `cache()` with cumulative cache-hit and revalidation signals. Verify warm-cache signals and cache headers on the first measured run. A second navigation alone does not establish an HTTP cache hit, and dynamic documents may legitimately remain uncached.

The browser fixture checks UI interactions and models a Stripe authorization with `requires_capture`. It deliberately leaves actual capture and email delivery outside the browser fixture. Financial effects in C04–C06 and C08 belong to the backend integration suite. The C08 storefront check covers cancellation display. The simulations exclude real 3DS and physical devices. Unknown service routes and blocked requests are recorded as failures.
