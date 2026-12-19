// language: JavaScript, file: oauth.js, runtime: Node 18+ (global fetch), target: Discord OAuth2 API v10
const API = 'https://discord.com/api/v10';

function env() {
  const public_url = (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
  return {
    client_id: process.env.DISCORD_CLIENT_ID || '',
    client_secret: process.env.DISCORD_CLIENT_SECRET || '',
    public_url,
    // the link shown in Discord (panel button, /verifyconfig). Falls back to the real OAuth host.
    verify_url: (process.env.VERIFY_URL || public_url).replace(/\/+$/, ''),
  };
}

function redirect_uri() {
  return `${env().public_url}/auth/callback`;
}

function is_configured() {
  const e = env();
  return Boolean(e.client_id && e.client_secret);
}

function authorize_url(scopes, state) {
  const e = env();
  const params = new URLSearchParams({
    client_id: e.client_id,
    response_type: 'code',
    redirect_uri: redirect_uri(),
    scope: scopes.join(' '),
    state,
    prompt: 'consent',
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

async function token_request(params) {
  const e = env();
  const res = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...params,
      client_id: e.client_id,
      client_secret: e.client_secret,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error_description || data.error || `token request failed (${res.status})`);
    err.status = res.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

function exchange_code(code) {
  return token_request({ grant_type: 'authorization_code', code, redirect_uri: redirect_uri() });
}

function refresh_access_token(refresh_token) {
  return token_request({ grant_type: 'refresh_token', refresh_token });
}

async function get_json(path, access_token) {
  const res = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${access_token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `discord request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function fetch_user(access_token) {
  return get_json('/users/@me', access_token);
}

function fetch_user_guilds(access_token) {
  return get_json('/users/@me/guilds', access_token);
}

module.exports = {
  env,
  redirect_uri,
  is_configured,
  authorize_url,
  exchange_code,
  refresh_access_token,
  fetch_user,
  fetch_user_guilds,
};
