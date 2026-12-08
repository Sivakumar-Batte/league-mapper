/* =====================================================================
   pdc_auth.js  (window.PDC_AUTH)  --  minimal Supabase Auth for
   Priority Datafeed Check. Invite-only: there is NO sign-up function.

   Follows the patterns of plfm_auth.js (request timeouts, secret redaction,
   profile read with the user's own bearer token, local clear before the
   network on sign-out, generation counter against stale responses), with
   these differences:
     - invite acceptance: reads the Supabase redirect (#access_token=...&type=invite),
       removes the tokens from the address bar at once, and lets the user set
       a password (PUT /auth/v1/user);
     - the publishable key is sent ONLY as the "apikey" header. It is never used
       as "Authorization: Bearer". A request that needs a user token and has
       none is refused instead of falling back to the key;
     - access tokens are refreshed (grant_type=refresh_token) shortly before
       expiry and once after a 401; if that fails the user is signed out with
       an "expired" message;
     - the session is kept in sessionStorage under its own key (pdc-auth-<ref>),
       so it never touches the PLFM or League Mapper sessions.

   PDC_AUTH.create({ url, key, fetch, storage, clock, location, history }) -> {
     init()                       -> Promise   (handles an invite redirect, else restores)
     signIn(email, password)      -> Promise<{ok, message, field?}>
     setPassword(password, again) -> Promise<{ok, message, field?}>
     signOut(reason?)             -> Promise   (local state cleared synchronously first)
     refreshProfile()             -> Promise<gate>
     getAccessToken()             -> Promise<string>  (rejects when not signed in)
     handleUnauthorized()         -> Promise<string|null>  (new token, or null + signed out)
     getState()                   -> { gate, email, role, message }
     onChange(cb)                 -> unsubscribe
   }
   Gates: signedOut | setPassword | verifying | active | pending | disabled |
          noProfile | unverified
   ===================================================================== */
(function (root, factory) {
  "use strict";
  var api = factory(root);
  if (typeof module !== "undefined" && module.exports) { module.exports = api; }
  if (root) { root.PDC_AUTH = api; }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function (root) {
  "use strict";

  var AUTH_TIMEOUT_MS = 15000;
  var PROFILE_TIMEOUT_MS = 10000;
  var REFRESH_MARGIN_S = 60;              // refresh when fewer than 60 s remain
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var STATUSES = { pending: 1, active: 1, disabled: 1 };

  var MSG = {
    unreachable: "The sign-in service is unreachable. Try again later.",
    badLogin: "Email or password is incorrect.",
    expired: "Your session has expired. Please sign in again.",
    signedOut: "You have signed out.",
    inviteExpired: "This invitation link has expired or has already been used. Ask an administrator to send a new invitation.",
    inviteInvalid: "This invitation link is not valid. Ask an administrator to send a new invitation.",
    setPassword: "Welcome. Choose a password to finish accepting your invitation.",
    passwordSet: "Your password has been set.",
    pending: "Your account is waiting for administrator approval. You cannot use Priority Datafeed Check until it is activated.",
    disabled: "Your account has been disabled. Contact an administrator.",
    noProfile: "No profile exists for this account. Contact an administrator.",
    unverified: "Your account could not be checked. Try again in a moment.",
    rejectedToken: "The request was refused because no signed-in user token was available."
  };

  function trimSlash(s) { return String(s || "").replace(/\/+$/, ""); }
  function projectRef(url) { var m = /^https?:\/\/([^.\/]+)\./i.exec(String(url || "")); return m ? m[1] : "default"; }
  function defaultClock() {
    return { now: function () { return Date.now(); },
             setTimeout: function (f, ms) { return setTimeout(f, ms); },
             clearTimeout: function (id) { clearTimeout(id); } };
  }
  function memoryStorage() {
    var m = {};
    return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
             setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } };
  }
  function defaultStorage() {
    try { if (root && root.sessionStorage) { return root.sessionStorage; } } catch (e) { /* blocked */ }
    return memoryStorage();
  }

  function validateEmail(email) {
    var e = typeof email === "string" ? email.trim() : "";
    return (!e || e.length > 254 || !EMAIL_RE.test(e)) ? null : e;
  }
  function validateNewPassword(pw, again) {
    if (typeof pw !== "string" || pw.length < 8 || pw.length > 72) {
      return { ok: false, field: "password", message: "Password must be 8 to 72 characters." };
    }
    if (pw !== again) { return { ok: false, field: "confirm", message: "The two passwords do not match." }; }
    return { ok: true };
  }

  // Parse a Supabase redirect fragment / query: "#access_token=...&type=invite" or "#error=...".
  function parseRedirect(hash) {
    var s = String(hash || "").replace(/^[#?]/, "");
    if (!s) { return null; }
    var p = {};
    s.split("&").forEach(function (kv) {
      var i = kv.indexOf("=");
      if (i <= 0) { return; }
      try { p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " ")); } catch (e) { /* skip */ }
    });
    if (p.error || p.error_code) {
      return { error: true, code: String(p.error_code || p.error || ""), description: String(p.error_description || "") };
    }
    if (p.access_token) {
      return { access_token: p.access_token, refresh_token: p.refresh_token || null,
               expires_at: Number(p.expires_at) || 0, expires_in: Number(p.expires_in) || 0, type: p.type || "" };
    }
    return null;
  }

  function create(ctx) {
    ctx = ctx || {};
    var baseUrl = trimSlash(ctx.url);
    var apiKey = String(ctx.key || "");
    var clock = ctx.clock || defaultClock();
    var doFetch = ctx.fetch !== undefined ? ctx.fetch
      : (root && typeof root.fetch === "function" ? function (u, o) { return root.fetch(u, o); } : null);
    var storage = ctx.storage || defaultStorage();
    var loc = ctx.location !== undefined ? ctx.location : (root ? root.location : null);
    var hist = ctx.history !== undefined ? ctx.history : (root ? root.history : null);
    var storageKey = ctx.storageKey || ("pdc-auth-" + projectRef(baseUrl));

    var session = null;          // { accessToken, refreshToken, expiresAt (s), userId, email }
    var state = { gate: "signedOut", email: null, role: null, message: "" };
    var listeners = [];
    var generation = 0;
    var refreshing = null;

    function nowS() { return Math.floor(clock.now() / 1000); }
    function redact(text, extra) {
      var s = String(text == null ? "" : text);
      [apiKey, session && session.accessToken, session && session.refreshToken, extra].forEach(function (x) {
        if (x && typeof x === "string" && x.length >= 4) { s = s.split(x).join("[redacted]"); }
      });
      return s.replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi, "Bearer [redacted]").slice(0, 300);
    }
    function snapshot() { return { gate: state.gate, email: state.email, role: state.role, message: state.message }; }
    function emit() { var s = snapshot(); listeners.slice().forEach(function (cb) { try { cb(s); } catch (e) { /* ignore */ } }); }
    function setState(gate, message, role) {
      state = { gate: gate, email: session ? session.email : null, role: role || null, message: message || "" };
      emit();
    }

    // ---------------- session store (sessionStorage, own key) ----------------
    function persist() {
      if (!session) { return; }
      try { storage.setItem(storageKey, JSON.stringify({ access_token: session.accessToken, refresh_token: session.refreshToken,
              expires_at: session.expiresAt, user: { id: session.userId, email: session.email } })); } catch (e) { /* memory only */ }
    }
    function unpersist() { try { storage.removeItem(storageKey); } catch (e) { /* ignore */ } }
    function readStored() {
      var raw; try { raw = storage.getItem(storageKey); } catch (e) { return null; }
      if (!raw) { return null; }
      try {
        var o = JSON.parse(raw);
        if (!o || typeof o.access_token !== "string" || !o.user || !o.user.id) { return null; }
        return { accessToken: o.access_token, refreshToken: typeof o.refresh_token === "string" ? o.refresh_token : null,
                 expiresAt: Number(o.expires_at) || 0, userId: String(o.user.id), email: o.user.email ? String(o.user.email) : null };
      } catch (e) { return null; }
    }
    function clearLocal(message) { generation++; session = null; refreshing = null; unpersist(); setState("signedOut", message || ""); }

    // ---------------- network ----------------
    function request(url, opts, timeoutMs) {
      return new Promise(function (resolve, reject) {
        if (typeof doFetch !== "function") { reject({ kind: "network" }); return; }
        var done = false;
        var timer = clock.setTimeout(function () { if (!done) { done = true; reject({ kind: "timeout" }); } }, timeoutMs);
        function finish(fn, v) { if (done) { return; } done = true; try { clock.clearTimeout(timer); } catch (e) { /* ignore */ } fn(v); }
        var p;
        try { p = Promise.resolve(doFetch(url, opts)); } catch (e) { finish(reject, { kind: "network" }); return; }
        p.then(function (res) {
          if (!res) { finish(reject, { kind: "network" }); return; }
          var parse; try { parse = typeof res.json === "function" ? Promise.resolve(res.json()) : Promise.resolve(null); } catch (e) { parse = Promise.resolve(null); }
          parse.then(function (b) { return b; }, function () { return null; })
               .then(function (body) { finish(resolve, { ok: !!res.ok, status: res.status, body: body }); });
        }, function () { finish(reject, { kind: "network" }); });
      });
    }
    // apikey identifies the project. Authorization carries ONLY a user access token.
    function headers(userToken) {
      var h = { apikey: apiKey, Accept: "application/json", "Content-Type": "application/json" };
      if (userToken) {
        if (userToken === apiKey) { throw new Error(MSG.rejectedToken); }
        h.Authorization = "Bearer " + userToken;
      }
      return h;
    }
    function reason(body, status, secret) {
      var r = body && (body.error_description || body.msg || body.message || body.error);
      return redact(r ? String(r) : ("Request rejected (HTTP " + status + ")."), secret);
    }
    function sessionFrom(b, fallbackEmail) {
      var expiresAt = Number(b.expires_at) || (nowS() + (Number(b.expires_in) || 3600));
      return { accessToken: b.access_token, refreshToken: typeof b.refresh_token === "string" ? b.refresh_token : null,
               expiresAt: expiresAt, userId: b.user && b.user.id ? String(b.user.id) : null,
               email: b.user && b.user.email ? String(b.user.email) : (fallbackEmail || null) };
    }

    // ---------------- token refresh ----------------
    function refresh() {
      if (refreshing) { return refreshing; }
      if (!session || !session.refreshToken) { return Promise.resolve(false); }
      var gen = generation, rt = session.refreshToken, email = session.email;
      refreshing = request(baseUrl + "/auth/v1/token?grant_type=refresh_token",
        { method: "POST", headers: headers(null), body: JSON.stringify({ refresh_token: rt }) }, AUTH_TIMEOUT_MS)
        .then(function (r) {
          refreshing = null;
          if (gen !== generation) { return false; }
          if (!r.ok || !r.body || typeof r.body.access_token !== "string") { return false; }
          var s = sessionFrom(r.body, email);
          if (!s.userId) { s.userId = session.userId; }
          session = s; persist();
          return true;
        }, function () { refreshing = null; return false; });
      return refreshing;
    }

    // ---------------- profile (status comes only from plfm_profiles, read with the user's token) ----------------
    // quiet = re-check of an existing session: do not flash the "verifying" state.
    function verify(gen, retried, quiet) {
      if (!session) { return Promise.resolve(state.gate); }
      if (!quiet) { setState("verifying", "Checking your account\u2026"); }
      var url = baseUrl + "/rest/v1/plfm_profiles?user_id=eq." + encodeURIComponent(session.userId) + "&select=role,status";
      var h; try { h = headers(session.accessToken); } catch (e) { clearLocal(MSG.rejectedToken); return Promise.resolve("signedOut"); }
      return request(url, { method: "GET", headers: h }, PROFILE_TIMEOUT_MS).then(function (r) {
        if (gen !== generation) { return state.gate; }
        if (r.status === 401) {
          if (retried) { clearLocal(MSG.expired); return "signedOut"; }
          return refresh().then(function (ok) {
            if (gen !== generation) { return state.gate; }
            if (!ok) { clearLocal(MSG.expired); return "signedOut"; }
            return verify(gen, true, quiet);
          });
        }
        if (!r.ok || !Array.isArray(r.body)) { setState("unverified", MSG.unverified); return "unverified"; }
        if (r.body.length === 0) { setState("noProfile", MSG.noProfile); return "noProfile"; }
        var p = r.body[0];
        if (r.body.length !== 1 || !p || !STATUSES[p.status]) { setState("unverified", MSG.unverified); return "unverified"; }
        setState(p.status, p.status === "active" ? "" : MSG[p.status], p.role);
        return p.status;
      }, function () { if (gen === generation) { setState("unverified", MSG.unverified); } return state.gate; });
    }

    function fetchUser(token) {
      var h; try { h = headers(token); } catch (e) { return Promise.resolve(null); }
      return request(baseUrl + "/auth/v1/user", { method: "GET", headers: h }, AUTH_TIMEOUT_MS)
        .then(function (r) { return (r.ok && r.body && r.body.id) ? r.body : null; }, function () { return null; });
    }

    function stripRedirectFromUrl() {
      try {
        if (hist && typeof hist.replaceState === "function" && loc) {
          hist.replaceState(null, "", String(loc.pathname || "") + String(loc.search || "").replace(/([?&])(access_token|refresh_token|error[^=]*)=[^&]*/g, "$1"));
        } else if (loc) { loc.hash = ""; }
      } catch (e) { /* ignore */ }
    }

    // ---------------- public actions ----------------
    function init() {
      var red = loc ? parseRedirect(loc.hash) : null;
      if (red) {
        stripRedirectFromUrl();                      // tokens never stay in the address bar / history
        if (red.error) {
          clearLocal(/expired|otp/i.test(red.code + " " + red.description) ? MSG.inviteExpired : MSG.inviteInvalid);
          return Promise.resolve();
        }
        var gen = ++generation;
        session = { accessToken: red.access_token, refreshToken: red.refresh_token,
                    expiresAt: red.expires_at || (nowS() + (red.expires_in || 3600)), userId: null, email: null };
        return fetchUser(red.access_token).then(function (u) {
          if (gen !== generation) { return; }
          if (!u) { clearLocal(MSG.inviteInvalid); return; }
          session.userId = String(u.id); session.email = u.email ? String(u.email) : null;
          if (red.type === "invite" || red.type === "recovery") {
            setState("setPassword", MSG.setPassword);  // not persisted until a password is set
            return;
          }
          persist();
          return verify(gen).then(function () {});
        });
      }
      var stored = readStored();
      if (!stored) { clearLocal(""); return Promise.resolve(); }
      session = stored;
      var g = ++generation;
      if (!stored.expiresAt || stored.expiresAt - REFRESH_MARGIN_S <= nowS()) {
        return refresh().then(function (ok) {
          if (g !== generation) { return; }
          if (!ok) { clearLocal(MSG.expired); return; }
          return verify(g).then(function () {});
        });
      }
      return verify(g).then(function () {});
    }

    function signIn(email, password) {
      var e = validateEmail(email);
      if (!e) { return Promise.resolve({ ok: false, field: "email", message: "Enter a valid email address." }); }
      if (typeof password !== "string" || !password) { return Promise.resolve({ ok: false, field: "password", message: "Enter your password." }); }
      var gen = ++generation;
      return request(baseUrl + "/auth/v1/token?grant_type=password",
        { method: "POST", headers: headers(null), body: JSON.stringify({ email: e, password: password }) }, AUTH_TIMEOUT_MS)
        .then(function (r) {
          if (gen !== generation) { return { ok: false, message: "Sign-in was cancelled." }; }
          var b = r.body;
          if (!r.ok || !b || typeof b.access_token !== "string" || !b.user || !b.user.id) {
            return { ok: false, message: (r.status === 400 || r.status === 401) ? MSG.badLogin : reason(b, r.status, password) };
          }
          session = sessionFrom(b, e); persist();
          return verify(gen).then(function (gate) {
            return { ok: gate === "active", message: gate === "active" ? "Signed in." : (state.message || MSG.unverified) };
          });
        }, function () { if (gen === generation) { clearLocal(""); } return { ok: false, message: MSG.unreachable }; });
    }

    function setPassword(password, again) {
      if (state.gate !== "setPassword" || !session) { return Promise.resolve({ ok: false, message: MSG.inviteInvalid }); }
      var v = validateNewPassword(password, again);
      if (!v.ok) { return Promise.resolve(v); }
      var gen = generation, h;
      try { h = headers(session.accessToken); } catch (e) { return Promise.resolve({ ok: false, message: MSG.rejectedToken }); }
      return request(baseUrl + "/auth/v1/user", { method: "PUT", headers: h, body: JSON.stringify({ password: password }) }, AUTH_TIMEOUT_MS)
        .then(function (r) {
          if (gen !== generation) { return { ok: false, message: "Cancelled." }; }
          if (r.status === 401) { clearLocal(MSG.inviteExpired); return { ok: false, message: MSG.inviteExpired }; }
          if (!r.ok) { return { ok: false, field: "password", message: reason(r.body, r.status, password) }; }
          persist();
          return verify(gen).then(function (gate) {
            return { ok: true, message: MSG.passwordSet + (gate === "active" ? "" : " " + (state.message || "")) };
          });
        }, function () { return { ok: false, message: MSG.unreachable }; });
    }

    function signOut(message) {
      var old = session;
      clearLocal(message === undefined ? MSG.signedOut : message);   // local first, synchronously
      if (!old || typeof doFetch !== "function") { return Promise.resolve(); }
      var h; try { h = headers(old.accessToken); } catch (e) { return Promise.resolve(); }
      return request(baseUrl + "/auth/v1/logout", { method: "POST", headers: h }, AUTH_TIMEOUT_MS).then(function () {}, function () {});
    }

    function refreshProfile() { return session ? verify(generation, false, state.gate === "active") : Promise.resolve(state.gate); }

    function getAccessToken() {
      if (!session || !session.accessToken || state.gate === "setPassword") { return Promise.reject(new Error("Not signed in.")); }
      if (session.expiresAt - REFRESH_MARGIN_S > nowS()) { return Promise.resolve(session.accessToken); }
      var gen = generation;
      return refresh().then(function (ok) {
        if (gen !== generation || !ok || !session) { clearLocal(MSG.expired); throw new Error(MSG.expired); }
        return session.accessToken;
      });
    }

    function handleUnauthorized() {
      if (!session) { return Promise.resolve(null); }
      var gen = generation;
      return refresh().then(function (ok) {
        if (gen !== generation || !ok || !session) { clearLocal(MSG.expired); return null; }
        return session.accessToken;
      });
    }

    function onChange(cb) {
      if (typeof cb !== "function") { return function () {}; }
      listeners.push(cb);
      return function () { var i = listeners.indexOf(cb); if (i >= 0) { listeners.splice(i, 1); } };
    }

    return { init: init, signIn: signIn, setPassword: setPassword, signOut: signOut, refreshProfile: refreshProfile,
             getAccessToken: getAccessToken, handleUnauthorized: handleUnauthorized, getState: snapshot, onChange: onChange };
  }

  return { create: create, parseRedirect: parseRedirect, validateNewPassword: validateNewPassword, MSG: MSG,
           AUTH_TIMEOUT_MS: AUTH_TIMEOUT_MS, REFRESH_MARGIN_S: REFRESH_MARGIN_S };
});
