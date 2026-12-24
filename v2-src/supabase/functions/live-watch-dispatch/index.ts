// Supabase Edge Function: live-watch-dispatch
// Triggers timothycedwards42-hue/sca-scorebook-generator/.github/workflows/watch-live-match.yml
// directly from Field Mode without exposing any GitHub token in browser code.
//
// Required Supabase Secrets:
//   GH_DISPATCH_TOKEN  — Fine-grained GitHub PAT scoped to sca-scorebook-generator (Actions: Read & Write)
// Optional Secrets:
//   GH_OWNER           — defaults to "timothycedwards42-hue"
//   GH_REPO            — defaults to "sca-scorebook-generator"
//   GH_WORKFLOW_FILE   — defaults to "watch-live-match.yml"
//   GH_REF             — defaults to "main"
//   ALLOWED_ORIGIN     — defaults to "*" (set to "https://timothycedwards42-hue.github.io" for strict CORS)
//
// Built-in Supabase Edge runtime env vars (auto-injected):
//   SUPABASE_URL, SUPABASE_ANON_KEY

const GH_OWNER = Deno.env.get('GH_OWNER') || 'timothycedwards42-hue';
const GH_REPO = Deno.env.get('GH_REPO') || 'sca-scorebook-generator';
const GH_WORKFLOW_FILE = Deno.env.get('GH_WORKFLOW_FILE') || 'watch-live-match.yml';
const GH_REF = Deno.env.get('GH_REF') || 'main';
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') || '*';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json'
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders()
  });
}

async function verifyCoachOrOwner(authHeader: string): Promise<{ ok: boolean; status: number; error?: string; role?: string }> {
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!supabaseUrl || !anonKey) {
    return { ok: false, status: 500, error: 'Supabase runtime env vars are missing.' };
  }
  if (!authHeader || !/^Bearer\s+/i.test(authHeader)) {
    return { ok: false, status: 401, error: 'Sign in as an Owner or Coach to dispatch live watch jobs.' };
  }

  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/cpa_whoami`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: authHeader,
      'Content-Type': 'application/json'
    },
    body: '{}'
  });

  if (!res.ok) {
    return { ok: false, status: 401, error: 'Could not verify Supabase session.' };
  }

  const who = await res.json().catch(() => null);
  const role = String(who?.role || '').toLowerCase();
  if (!who?.authenticated || (role !== 'owner' && role !== 'coach')) {
    return { ok: false, status: 403, error: 'Only Owners and Coaches can start or stop live match watchers.' };
  }
  return { ok: true, status: 200, role };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed. Use POST.' }, 405);
  }

  const authCheck = await verifyCoachOrOwner(req.headers.get('Authorization') || '');
  if (!authCheck.ok) {
    return jsonResponse({ error: authCheck.error }, authCheck.status);
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || '').toLowerCase();

  // Remote stop is handled by Field Mode updating live_watch_control in Supabase,
  // which watch-live-match.mjs polls every 10s and exits cleanly.
  if (action === 'stop') {
    return jsonResponse({ ok: true, action: 'stop', message: 'Stop signal acknowledged.' });
  }

  if (action !== 'start') {
    return jsonResponse({ error: 'Invalid action. Expected "start" or "stop".' }, 400);
  }

  const ghToken = (Deno.env.get('GH_DISPATCH_TOKEN') || '').trim();
  if (!ghToken) {
    return jsonResponse({ error: 'GH_DISPATCH_TOKEN secret is not configured in Supabase.' }, 500);
  }

  const teamName = String(body?.team_name || '').trim();
  const matchUrl = String(body?.match_url || '').trim();
  const season = String(body?.season || '2026-27').trim() || '2026-27';
  const intervalSec = String(Math.max(20, Number(body?.interval_sec) || 60));
  const maxMinutes = String(Math.max(15, Number(body?.max_minutes) || 360));

  if (!teamName || !matchUrl) {
    return jsonResponse({ error: 'Both team_name and match_url are required.' }, 400);
  }

  const dispatchUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/actions/workflows/${encodeURIComponent(GH_WORKFLOW_FILE)}/dispatches`;
  const ghRes = await fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'cpa-live-watch-dispatch'
    },
    body: JSON.stringify({
      ref: GH_REF,
      inputs: {
        team_name: teamName,
        match_url: matchUrl,
        season,
        interval_sec: intervalSec,
        max_minutes: maxMinutes
      }
    })
  });

  if (!ghRes.ok) {
    const errText = await ghRes.text().catch(() => '');
    return jsonResponse(
      { error: `GitHub dispatch failed (${ghRes.status}): ${errText || ghRes.statusText}` },
      502
    );
  }

  return jsonResponse({
    ok: true,
    action: 'start',
    repo: `${GH_OWNER}/${GH_REPO}`,
    workflow: GH_WORKFLOW_FILE,
    team_name: teamName,
    match_url: matchUrl,
    run_page: `https://github.com/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW_FILE}`
  });
});
