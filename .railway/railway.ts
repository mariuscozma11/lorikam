import {
  bucket,
  defineRailway,
  github,
  group,
  postgres,
  preserve,
  project,
  redis,
  service,
  volume,
} from "railway/iac";

// Lorikam infrastructure, as code.
//
// Scope: everything. The Medusa backend (+ Postgres, Redis, uploads volume)
// and the Next.js storefront both run here, in the same region. The
// storefront used to be on Vercel, where its server functions ran in
// Washington (iad1) and every server render crossed the Atlantic, several
// times, to reach a backend in Amsterdam.
//
// Apply with `npm run deploy` (= `railway config apply`). Preview first with
// `npm run plan`. Both commands are non-destructive until you confirm.
//
// NOTE: editors will flag `railway/iac` as unresolved — there is no such
// package on npm (the `railway` name belongs to an unrelated 2012 project).
// The Railway CLI evaluates this file with its own built-in TypeScript engine,
// so `plan` / `apply` work regardless of what the editor thinks.

// Amsterdam. Closest Railway region to RO customers, and keeps EU personal
// data in the EU. The volume must sit in the same region as the service that
// mounts it.
//
// Two different spellings on purpose. A service's replica map accepts the
// region name, but a volume stores the concrete zone Railway placed it in, and
// reports drift against anything else:
//
//   ~ Update backend-static config.region ("europe-west4-drams3a" -> "europe-west4")
//   ! 1 destructive change(s) will remove Railway resources or variables.
//
// Applying that recreates the volume and takes every uploaded image with it, so
// VOLUME_ZONE must stay exactly as Railway reports it. Check with
// `railway volume list` after any region change.
const REGION = "europe-west4";
const VOLUME_ZONE = "europe-west4-drams3a";

// Both services build from this one repo. Change it here when the repo moves
// to another GitHub owner, and make sure Railway's GitHub app can see it there,
// or pushes stop triggering deploys without any error.
const REPO = "mariuscozma11/lorikam";

// Railway-generated domain of the backend (outside IaC, see below). The
// storefront talks to the backend through it, and uploaded image URLs carry it.
const BACKEND_URL = "https://backend-production-c8c0.up.railway.app";

// Railway domain of the storefront, declared below with a fixed name instead
// of a generated one, so that the URLs depending on it can be written down here
// before the service exists. Until lorikam.com points at the storefront, this is
// where the store is served.
const STOREFRONT_RAILWAY_DOMAIN = "lorikam-storefront.up.railway.app";
const STOREFRONT_URL = `https://${STOREFRONT_RAILWAY_DOMAIN}`;

// A Railway-generated domain (backend-production-c8c0.up.railway.app) also
// points at this service, for testing before api.lorikam.ro has DNS. It is not
// declared here: Railway generates it outside IaC, and it needs no CORS entry
// because the admin at /app is served by this same service, so its API calls
// are same-origin. Anything cross-origin (a separately hosted admin, or a
// storefront on localhost) does need adding to the lists below.

export default defineRailway(() => {
  const db = postgres("postgres");
  const cache = redis("redis");

  // Product images are written to disk by Medusa's `file-local` provider
  // (see medusa-config.ts). Without a volume they vanish on every redeploy.
  //
  // 500 MB is the per-volume ceiling on the current Railway plan; asking for
  // more fails the whole change set with "Max size of 500 MB on current plan",
  // which also rolls back the service being created alongside it. Raise this
  // after upgrading the plan, or move uploads to R2/S3 (@medusajs/file-s3).
  const uploads = volume("backend-static", { region: VOLUME_ZONE, sizeMB: 5000 });

  // Where Postgres point-in-time recovery stores continuous backups. Created by
  // `railway postgres pitr enable`, NOT by this file -- but it must be declared
  // here anyway: anything Railway holds that the config does not mention is
  // treated as removable, and the next apply planned
  //
  //   - Delete bucket Postgres-PITR
  //   ! 1 destructive change(s) will remove Railway resources or variables.
  //
  // which would have deleted the database backups. The name must match exactly
  // what `railway status` reports.
  //
  // The region must also match exactly, or the plan fails with "Bucket region
  // cannot be changed after creation". Read it with `railway bucket info
  // --bucket Postgres-PITR --json`.
  //
  // NOTE: Railway placed this in "sjc" (San Jose, US), not in the EU, even
  // though Postgres runs in europe-west4. These backups contain customer
  // personal data, so under GDPR this is a US transfer. Railway gives no way to
  // pick the bucket region when enabling PITR; moving it means disabling PITR,
  // creating an EU bucket and re-enabling. Flagged, not resolved.
  const pitrBackups = bucket("Postgres-PITR", { region: "sjc" });

  const backend = service("backend", {
    source: github(REPO, {
      branch: "main",
      rootDirectory: "lorikam",
    }),

    // Railway builds lorikam/Dockerfile automatically; the image's CMD starts
    // the server, so no builder / `start` override belongs here.
    //
    // Watch patterns, because the repo holds two services: without them a
    // storefront-only push rebuilds the backend too (and re-runs migrations),
    // and vice versa. Paths are from the repo root, not from rootDirectory.
    build: { watchPatterns: ["/lorikam/**"] },

    // Migrations run once per deploy, between build and traffic switch —
    // not in the container CMD, which would re-run them on every replica.
    preDeploy: "yarn medusa db:migrate",

    // Medusa serves /health once the server is actually listening. Railway
    // holds the old deploy until this passes, so a failed migration or bad
    // env var never takes the store down.
    healthcheck: "/health",
    // `medusa build` + migrations are slow on a cold start; the 30s default
    // would fail the deploy before the server finishes booting.
    healthcheckTimeout: 300,

    replicas: { [REGION]: 1 },

    volumeMounts: {
      "/app/static": uploads,
    },

    // NOTE: no `domains` here. Railway rejects custom-domain registration from
    // IaC ("Custom-domain registration is not supported by Railway
    // configuration"), even though the docs show a `domains` option. The domain
    // is created once from the CLI instead — scripts/railway-bootstrap.ps1 does
    // it, or by hand:
    //   railway domain api.lorikam.com --service backend --port 9000

    env: {
      NODE_ENV: "production",

      // Railway injects its own PORT. Pinning it to 9000 keeps the container,
      // the Dockerfile's EXPOSE, and the domain's target port in agreement —
      // a mismatch here surfaces as a 502 from the edge proxy, not as an
      // application error, which is a miserable thing to debug.
      PORT: "9000",

      DATABASE_URL: db.env.DATABASE_URL,
      REDIS_URL: cache.env.REDIS_URL,

      // CORS — the storefront is on Vercel, so its own domains go in
      // STORE_CORS, not the Railway one.
      //
      // lorikam.com, not lorikam.ro: lorikam.ro was never registered (it has no
      // nameservers at all), while lorikam.com is the domain the business
      // actually owns. Everything here was originally written against the .ro
      // name, which would never have resolved.
      // localhost:8000 is the storefront's dev port (see its package.json).
      // Kept here on purpose: without it the browser blocks every client-side
      // call from a local storefront against this backend, which makes the one
      // environment where the checkout can actually be rehearsed useless. It
      // grants nothing to a third party - an attacker cannot make a visitor's
      // browser treat their machine as localhost:8000.
      // The Vercel production URL is listed alongside the final domains because
      // the storefront is served from it until lorikam.com is pointed at
      // Vercel. Without it the browser blocks every client-side call from the
      // deployed storefront, which looks like a broken store rather than a
      // CORS problem. Drop it once the custom domain is live.
      STORE_CORS: [
        "https://lorikam.com",
        "https://www.lorikam.com",
        // Vercel's production alias for the project. Note this is the short
        // one: the per-deployment URLs (lorikam-<hash>-...vercel.app) change on
        // every deploy and are not worth listing.
        "https://lorikam.vercel.app",
        // The storefront's Railway domain, where it is served until cutover.
        STOREFRONT_URL,
        "http://localhost:8000",
      ].join(","),
      ADMIN_CORS: "https://api.lorikam.com",
      AUTH_CORS:
        "https://api.lorikam.com,https://lorikam.com,https://www.lorikam.com",

      // Used to build public URLs for uploaded images, and these URLs are
      // PERSISTED IN THE DATABASE at upload time — whatever host is set here
      // when an image is uploaded is baked into that product forever.
      //
      // Deliberately the Railway service domain rather than api.lorikam.com:
      // the store is being populated with its real catalogue before the custom
      // domain has DNS, and pointing this at a host that does not resolve would
      // bake dead URLs into every uploaded image, forcing a full re-upload
      // after cutover.
      //
      // This survives the cutover: Railway keeps the service domain alive
      // alongside any custom domain, so images uploaded now keep working. Only
      // switch this to https://api.lorikam.com once that domain resolves, and
      // accept that images stay on the railway.app host until re-uploaded.
      BACKEND_PUBLIC_URL: BACKEND_URL,

      // Where the STOREFRONT lives, which is not this backend. Links inside an
      // email cannot be relative, and the password-reset mail has to send the
      // customer to a page that can actually take a new password -
      // BACKEND_PUBLIC_URL would drop them on a JSON 404.
      //
      // Still the Vercel production alias: that is the storefront customers
      // and the client use today. Switch it to STOREFRONT_URL once the Railway
      // storefront is verified, and to lorikam.com at cutover. Without this
      // set, the reset link falls back to http://localhost:8000 and is useless.
      STOREFRONT_URL: "https://lorikam.vercel.app",

      // Default sender. Can be overridden from the admin UI (Emailuri →
      // Expeditor) without a redeploy. The domain must be verified in Resend
      // or Resend answers 403 and no mail goes out at all.
      RESEND_FROM: "Lorikam <comenzi@lorikam.com>",

      // Secrets live in Railway, never in git. `preserve()` means "keep the
      // value that is already there", so applying this file never clobbers
      // them. Set them once with scripts/railway-bootstrap.ps1, or by hand:
      //   railway variable set JWT_SECRET=... --service backend
      JWT_SECRET: preserve(),
      COOKIE_SECRET: preserve(),
      STRIPE_API_KEY: preserve(),
      STRIPE_WEBHOOK_SECRET: preserve(),
      RESEND_API_KEY: preserve(),
    },
  });

  // The Next.js storefront, built from lorikam-storefront/Dockerfile
  // (standalone output, `node server.js` on port 8000).
  const storefront = service("storefront", {
    source: github(REPO, {
      branch: "main",
      rootDirectory: "lorikam-storefront",
    }),

    build: { watchPatterns: ["/lorikam-storefront/**"] },

    // A route outside the middleware matcher: every other path answers with a
    // 307 to /<countryCode>, which Railway does not count as healthy. See
    // src/app/api/health/route.ts.
    healthcheck: "/api/health",
    // `next build` prerenders the catalogue against the live backend.
    healthcheckTimeout: 300,

    // Same region as the backend: every server render calls it several times.
    replicas: { [REGION]: 1 },

    networking: {
      serviceDomains: { [STOREFRONT_RAILWAY_DOMAIN]: { port: 8000 } },
    },

    // Railway passes these to the Docker build as build args too, which the
    // Dockerfile declares with ARG. That matters: NEXT_PUBLIC_* are inlined
    // into the bundle and MEDUSA_BACKEND_URL feeds the prerender, so a change
    // to any of them needs a rebuild, not a restart.
    env: {
      // Matches the Dockerfile's EXPOSE and the domain's target port.
      PORT: "8000",

      // Server-side only (not NEXT_PUBLIC): the storefront's data calls run on
      // the server. It is also where next.config.js gets the image host from,
      // so it must stay the host that uploaded image URLs carry.
      MEDUSA_BACKEND_URL: BACKEND_URL,

      // Canonicals, OG tags, metadataBase, sitemap. Becomes
      // https://lorikam.com at cutover.
      NEXT_PUBLIC_BASE_URL: STOREFRONT_URL,
      NEXT_PUBLIC_DEFAULT_REGION: "ro",

      // Both are publishable keys: they ship in the browser bundle to every
      // visitor, so they are config, not secrets. The Stripe one is the TEST
      // key; swap it for the pk_live_ key together with STRIPE_API_KEY on the
      // backend when the store goes live.
      NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY:
        "pk_be2663fe915fbb905b04b029e51d086c2833706034b0cf71b611ec770ea776a9",
      NEXT_PUBLIC_STRIPE_KEY:
        "pk_test_51U3z0JEHS83avvMehGcCOjCwk8o6EYg8v2xM85kVBHGtzFrs8s7PrRNINvql3xItrQRROFvr2lRmfOQxwxt2CqBF00h5hdPc62",
    },
  });

  return project("lorikam", {
    // pitrBackups sits inside the group because Railway created it there,
    // alongside the Postgres service it backs up. Declaring it at top level
    // instead plans a groupId change to null on every apply.
    resources: [
      group("Backend", [backend, db, cache, pitrBackups]),
      uploads,
      storefront,
    ],
  });
});
