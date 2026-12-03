# Full Time AI Intelligence Core — deployment and test guide

## Before deployment

This package is prepared from the uploaded source ZIP and the database metadata you pasted. It has not been applied to Supabase or deployed to Render.

The trigger-query output was not included in the database inspection. The migration only creates new objects, but the trigger inventory should still be collected before production rollout.

Because the site has real users, first test on a separate Supabase staging project and a staging copy of the frontend.

## 1. Database migration

Review `supabase/migrations/202612040001_intelligence_core.sql`.

Apply it to staging first using the Supabase SQL Editor (paste the complete migration) or your normal migration workflow. It creates only new `research_*`, `competition_metadata`, and `standings_snapshots` objects. It does not modify existing football tables, profiles, polls, messages, predictions, functions, or policies.

After applying, run:

```sql
select table_name
from information_schema.tables
where table_schema='public'
  and (table_name like 'research_%'
       or table_name in ('competition_metadata','standings_snapshots'))
order by table_name;

select public.research_admin_summary();
```

Expected: 13 new tables and an initial summary with zero jobs and zero enabled sources.

## 2. Deploy the research Edge Function

From the linked project root:

```powershell
supabase secrets set RESEARCH_WORKER_SECRET=YOUR_LONG_RANDOM_SECRET
supabase functions deploy research-worker --no-verify-jwt
```

Use a unique random secret. Set the same value in the Render service environment. Never commit it or paste it into chat.

`--no-verify-jwt` is required because the independent queue runner authenticates with the dedicated secret header. Admin dashboard requests still validate the Supabase user JWT and the existing administrator UUID/profile role inside the function.

The function uses the standard Supabase environment variables `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`; do not put the service-role key in the browser or Render runner.

## 3. Deploy the separate queue runner

Create a Render service from `render-intelligence-worker.yaml`, or create a Web Service manually with:

- Root directory: `workers`
- Build command: `npm install`
- Start command: `npm start`
- Health path: `/health`

Set these environment variables in Render:

- `RESEARCH_WORKER_URL` = your Supabase project URL, e.g. `https://YOUR_PROJECT_REF.supabase.co`
- `RESEARCH_WORKER_SECRET` = the same secret set in Supabase
- `RESEARCH_POLL_INTERVAL_MS` = `10000`
- `RESEARCH_BATCH_SIZE` = `3`

This runner checks the internal job queue every 10 seconds. It does not fetch external websites every 10 seconds. External source requests happen only when a `source_fetch` job is due and are bounded by the worker's source allowlist, timeout and response-size limit.

## 4. Configure permitted sources

No external search provider or licensed research feed credentials were present in the uploaded project. Do not invent source URLs. Add a source only after checking that its terms permit the intended public feed/API access.

Example template (replace placeholders with a source you have permission to access):

```sql
insert into public.research_sources
  (source_key, name, source_type, base_url, trusted_domains,
   permitted_access, reliability_score, enabled)
values
  ('your-source-key', 'Your approved source', 'official',
   'https://FEED_HOST/PUBLIC_FEED_PATH',
   array['FEED_HOST'],
   'public_feed', 0.90, true);
```

For JSON sources, enqueue with `field_mappings`, for example:

```json
{
  "job_type": "source_fetch",
  "payload": {
    "source_id": "SOURCE_UUID",
    "field_mappings": [
      {
        "entity_type": "team",
        "entity_key": "canonical-team-key",
        "field_key": "recent_form",
        "value_path": "data.form"
      }
    ]
  }
}
```

For RSS/Atom, the worker stores feed items as reported observations; an analyst or later extraction adapter must map those items to specific football facts before they can be verified.

## 5. Queue and verification examples

Admin enqueue endpoint:

`POST https://YOUR_PROJECT_REF.supabase.co/functions/v1/research-worker?action=enqueue`

Headers:
- `apikey: YOUR_PUBLIC_ANON_KEY`
- `Authorization: Bearer ADMIN_USER_ACCESS_TOKEN`
- `Content-Type: application/json`

Example body to verify a field:

```json
{
  "job_type": "verify_field",
  "entity_type": "team",
  "entity_key": "canonical-team-key",
  "payload": {
    "entity_type": "team",
    "entity_key": "canonical-team-key",
    "field_key": "recent_form"
  }
}
```

Supported job types:
- `source_fetch`
- `verify_field`
- `match_prefetch`
- `rebuild_standings`
- `analysis_readiness`

## 6. Frontend deployment

The updated `index_massive_update_7.html` adds:
- User dashboard Live section using the existing real live fixture cache.
- Competition and team search filters.
- Admin Intelligence Monitor with research queue and source metrics.
- Shared immutable analysis input snapshot metadata.

`sw.js` cache version is advanced to `ft-v3` so clients fetch the updated app shell after deployment.

Deploy the HTML and service worker through your existing Render/static-site process. Keep the current `config.js`, OAuth settings and Supabase public key unchanged.

## 7. Verification checklist

- [ ] Existing login, logout, password/email flows work.
- [ ] Existing admin access still checks the current admin account and profile role.
- [ ] Existing football API fixtures, results, tables and crest mapping still work.
- [ ] User Live section shows only matches returned by the real football feed.
- [ ] Research tables have RLS enabled and no anon/authenticated policies.
- [ ] Browser roles cannot read research tables directly.
- [ ] Admin Intelligence Monitor loads counts after the migration and Edge Function deployment.
- [ ] Render runner `/health` returns HTTP 200.
- [ ] A test job can be enqueued, claimed and completed.
- [ ] A source outside its allowlist or a redirect is rejected.
- [ ] Conflicting observations remain conflicting.
- [ ] Standings remain provisional until match coverage and competition rules are checked.
- [ ] Existing football API cache/rate limiter and one-minute refresh job remain unchanged.

## 8. Rollout safeguards

- Keep `auto_correct_existing_football_records=false`.
- Keep `auto_publish_standings=false`.
- Do not enable a source until its domain, access terms and data mapping have been reviewed.
- Do not label an unconfigured competition as researched or verified.
- Do not claim confirmed lineups, injury status or live events unless a source actually provides them.
- Roll out to staging, verify, then deploy production during a quiet period with a rollback copy of the current HTML and service worker.
