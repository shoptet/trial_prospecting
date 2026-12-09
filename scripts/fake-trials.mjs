// Generates made-up trials for working on the UI without a Keboola token:
//   node scripts/fake-trials.mjs > .cache/fake-trials.json
//   TRIALS_FIXTURE=.cache/fake-trials.json in .env
// Every value is random; nothing comes from real data.
const reps = ['Obchodník A', 'Obchodník B', 'Obchodník C', 'Obchodník D', 'Obchodník E', null, null];
const statuses = ['New Contact', 'New Contact', 'Attempting Contact', 'Contact Made', 'Converted', 'Disqualified', null];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const day = 86_400_000;
const iso = (t) => new Date(t).toISOString().replace('Z', '');
const now = Date.now();
const rows = Array.from({ length: 400 }, (_, i) => {
  const from = now - Math.floor(Math.random() * 30) * day;
  const owner = pick(reps);
  const status = owner ? pick(statuses) : pick([null, 'New Contact']);
  const opp = status === 'Converted' || Math.random() < 0.05;
  const calls = status && status !== 'New Contact' ? Math.floor(Math.random() * 3) : Math.random() < 0.15 ? 1 : 0;
  const assigned = owner ? from + Math.floor(Math.random() * 3) * day + 9 * 3_600_000 : null;
  return {
    project_id: 900000 + i, project_name: `Demo obchod ${i}`, url: `https://demo-${i}.example.cz/`,
    trial_from: new Date(from).toISOString().slice(0, 10), trial_to: new Date(from + 30 * day).toISOString().slice(0, 10),
    internal_project: pick(['Shoptet.cz', 'Shoptet.cz', 'Shoptet.sk', 'Shoptet.hu']), project_category: pick(['Móda', 'Elektronika', 'Dům a zahrada', null]),
    channel_group: pick(['Organic', 'Paid', 'Partner']), ownership_channel: null, shoptet_owner: null,
    company_name: Math.random() < 0.4 ? `Firma ${i} s.r.o.` : null, company_ico: Math.random() < 0.4 ? String(10000000 + i) : null,
    login_cnt: Math.floor(Math.random() * 6), last_login: iso(from + day), categories_count: 13 + Math.floor(Math.random() * 10),
    has_phone: Math.random() < 0.4, has_ico: Math.random() < 0.4, categories_changed: Math.random() < 0.3,
    has_facebook: Math.random() < 0.2, has_instagram: Math.random() < 0.2, facebook_url: null, instagram_account: null,
    changed_attributes: Math.floor(Math.random() * 4), date_valid: new Date(now - day).toISOString().slice(0, 10),
    sf_project_id: `a0X${i}`, crm_url: null, tier: pick(['Tier 1', 'Tier 2', null, null]), sales_relevant: Math.random() < 0.5,
    sales_relevant_reason: 'Phone in Trial', sales_relevant_exclusion: null, sales_owner: owner, rep: owner, rep_source: owner ? 'sales_owner' : null,
    assigned_at: assigned ? iso(assigned) : null, sales_owner_assigned_at: assigned ? iso(assigned) : null, first_touch_at: calls && assigned ? iso(assigned + day / 2) : null,
    touch_source: null, sales_outcome: status === 'Disqualified' ? 'Disqualified' : opp ? 'Opportunity' : owner ? 'In Progress' : null,
    lead_id: status ? `00Q${i}` : null, lead_status: status, lead_owner: owner, lead_created_at: iso(from),
    disq_category: status === 'Disqualified' ? pick(['Not interested', 'Fake trial', 'Other']) : null, disq_reason: null, disq_detail: null, disq_date: null,
    opp_id: opp ? `006${i}` : null, opp_stage: opp ? pick(['Meeting Arranged', 'Negotiation', 'Closed Won', 'Closed Lost']) : null,
    opp_closed: false, opp_won: false, opp_mrr: opp ? 500 + Math.floor(Math.random() * 3000) : null, opp_currency: 'CZK', opp_owner: owner,
    opp_created_at: null, opp_lost_category: null, opp_lost_reason: null,
    calls_done: calls, last_call_at: null, activities_done: calls, last_activity_at: null,
    open_tasks: Math.random() < 0.3 ? 1 : 0, next_task_date: null,
  };
});
for (const r of rows) {
  r.phone_source = r.has_phone ? 'projekt' : null;
  r.ico_source = r.has_ico ? 'projekt' : null;
  if (r.opp_stage === 'Closed Won') { r.opp_closed = true; r.opp_won = true; }
  if (r.opp_stage === 'Closed Lost') r.opp_closed = true;
}
console.log(JSON.stringify(rows));
