/* Priority Datafeed Check: hosted configuration (GitHub Pages). Committed.
   DEVELOPMENT Supabase project only.
   - publishableKey must be the dev project's PUBLISHABLE key (sb_publishable_...).
   - Never put a secret key (sb_secret_...), a service-role key or any production
     project value here. The page refuses them anyway.
   - For local development, pdc-config.local.js (not committed) is loaded after this
     file on localhost / file:// and replaces this object when present. */
window.PDC_CONFIG = {
  supabaseUrl: 'https://fjmnvmrciyjnovtkrwlb.supabase.co',
  publishableKey: 'sb_publishable_Oym01Q8PYn7Xp8kuWLmRNQ_H3RI4B5lv'
};
