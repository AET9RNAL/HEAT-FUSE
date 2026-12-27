# Registry processor (Cloudflare Worker)

The Worker checks every upload in the `fuse-staging` bucket. For a plugin package it computes the SHA-256, checks the zip and the manifest, and reports to Supabase. For an icon or an avatar it checks the real image type and size, then copies the image to the `fuse-cdn` bucket.

Tests (no Cloudflare account needed):

```
node test/zip.test.mts
node test/image.test.mts
```

## Setup runbook

Do these steps one time. You need a Cloudflare account with R2 and a domain on Cloudflare for the CDN.

1. Buy the Workers Paid plan: Dashboard > Workers & Pages > Plans. The Free plan has a 10 ms CPU limit, which cannot hash a package.
2. Install the tools. In `workers/registry-processor`, run `npm install`.
3. Sign in: `npx wrangler login`.
4. Create the buckets:
   - `npx wrangler r2 bucket create fuse-staging`
   - `npx wrangler r2 bucket create fuse-cdn`
5. Create the queues:
   - `npx wrangler queues create fuse-staging-events`
   - `npx wrangler queues create fuse-staging-events-dlq`
6. Connect the bucket events to the queue:
   `npx wrangler r2 bucket notification create fuse-staging --event-type object-create --queue fuse-staging-events`
7. Connect the CDN domain: Dashboard > R2 > fuse-cdn > Settings > Custom Domains. Add a subdomain, for example `cdn.example.com`.
8. Add a response header rule for the CDN domain: Rules > Transform Rules > Modify Response Header. Set `X-Content-Type-Options` to `nosniff`.
9. Add a lifecycle rule to `fuse-staging`: Dashboard > R2 > fuse-staging > Settings > Object lifecycle rules. Abort incomplete multipart uploads after 1 day.
10. Set the Worker secrets. Each command asks for one value. If wrangler asks to create the Worker, answer `Y`.
    - `npx wrangler secret put SUPABASE_URL`: the project URL, `https://jypsytkbliqrwjipolhx.supabase.co`, with no slash at the end.
    - `npx wrangler secret put SUPABASE_SERVICE_KEY`: the service role key (Supabase Dashboard > Settings > API Keys).
11. Deploy the Worker: `npx wrangler deploy`.
12. Create an R2 API token for the edge functions: Dashboard > R2 > Manage API tokens. Give it Object Read & Write on `fuse-staging`, `fuse-cdn` and `fuse-marketplace`.
13. Set the Supabase function secrets (Dashboard > Edge Functions > Secrets):
    - `R2_STAGING_BUCKET` = `fuse-staging`
    - `R2_CDN_BUCKET` = `fuse-cdn`
    - `CDN_PUBLIC_URL` = `https://cdn.example.com`
    - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` from the token of step 12.
14. Send the CDN domain to the App team. The App allows downloads only from that domain.

## Check that it works

1. Upload a small `.fuse` package from the App (New plugin, step 2).
2. Run `npx wrangler tail`. The log shows one queue message for `uploads/<id>`.
3. In the App, the file card changes from Uploading to Verified within a few seconds.
