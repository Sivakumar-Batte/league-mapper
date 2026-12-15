/* Priority Datafeed Check: hosted configuration (GitHub Pages). Committed.
   The hosted page reads the production League Mapper project.
   - Configure the project URL and its matching publishable key (sb_publishable_...).
   - Never put a secret key (sb_secret_...) or service-role key here.
   - For local development, pdc-config.local.js (not committed) is loaded after this
     file on localhost / file:// and replaces this object when present. */
window.PDC_CONFIG = {
  supabaseUrl: 'https://ywfvifcityihcfvyeisd.supabase.co',
  publishableKey: 'sb_publishable_Oym01Q8PYn7Xp8kuWLmRNQ_H3RI4B5l'
};
