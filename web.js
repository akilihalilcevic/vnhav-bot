// language: JavaScript, file: web.js, runtime: Node 18+, target: VNHAX verify site + admin dashboard
const express = require('express');
const db = require('./db');
const oauth = require('./oauth');
const { encrypt, random_token } = require('./crypto');
const verify = require('./verify');

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function fmt_time(ms) {
  if (!ms) return 'never';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parse_cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function current_session(req) {
  const sid = parse_cookies(req).vx_sid;
  if (!sid) return null;
  return db.get_session(sid);
}

function session_avatar(session) {
  if (session.avatar) return `https://cdn.discordapp.com/avatars/${session.user_id}/${session.avatar}.png?size=64`;
  return 'https://cdn.discordapp.com/embed/avatars/0.png';
}

function guild_icon(guild, size = 256) {
  return guild?.iconURL({ size }) ?? 'https://cdn.discordapp.com/embed/avatars/0.png';
}

const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Playfair+Display:wght@600;700;800&display=swap" rel="stylesheet">';

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#07070b;color:#ececf1;font:15px/1.6 'Inter',-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:#9db4ff;text-decoration:none}
a:hover{text-decoration:underline}
.serif{font-family:'Playfair Display',Georgia,'Times New Roman',serif}
.wrap{max-width:1000px;margin:0 auto;padding:28px 18px 70px;position:relative;z-index:1}
.pageglow{position:fixed;inset:0;z-index:0;pointer-events:none;background:
  radial-gradient(55% 38% at 18% -5%, rgba(124,58,237,.34), transparent 65%),
  radial-gradient(45% 32% at 85% 0%, rgba(168,85,247,.22), transparent 65%),
  radial-gradient(40% 30% at 50% 110%, rgba(88,101,242,.14), transparent 70%)}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:30px}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:17px;letter-spacing:.4px;color:#fff}
.brand i{width:30px;height:30px;border-radius:9px;background:linear-gradient(135deg,#57F287,#7c3aed);display:inline-block;box-shadow:0 0 22px rgba(124,58,237,.45)}
.card{background:linear-gradient(180deg,rgba(22,22,28,.86),rgba(13,13,18,.92));border:1px solid rgba(255,255,255,.07);border-radius:20px;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.04)}
.card+.card{margin-top:16px}
h1{font-size:30px;line-height:1.15;margin:0 0 10px;color:#fff}
h2{font-size:17px;margin:0 0 14px;color:#fff}
h3{font-size:14.5px;margin:0 0 8px;color:#fff}
.muted{color:#9a9aae}
.small{font-size:13px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:11px;padding:11px 18px;font-weight:700;font-size:14px;cursor:pointer;color:#0b0d10;background:#57F287;font-family:inherit}
.btn:hover{filter:brightness(1.06);text-decoration:none}
.btn.blue{background:#5865F2;color:#fff}
.btn.ghost{background:rgba(255,255,255,.05);color:#ececf1;border:1px solid rgba(255,255,255,.1)}
.btn.danger{background:#ED4245;color:#fff}
.btn.sm{padding:6px 12px;font-size:12.5px;border-radius:8px}
.gold{display:inline-flex;align-items:center;justify-content:center;width:100%;max-width:340px;margin:0 auto;padding:13px 22px;border:0;border-radius:12px;cursor:pointer;font-weight:700;font-size:14.5px;letter-spacing:.3px;color:#1b1405;background:linear-gradient(180deg,#ecd28d 0%,#bd9641 55%,#8c6b25 100%);box-shadow:0 14px 34px rgba(190,150,60,.28), inset 0 1px 0 rgba(255,255,255,.4);font-family:inherit;text-decoration:none}
.gold:hover{filter:brightness(1.08);text-decoration:none}
.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
.hero{padding:48px 26px;text-align:center}
.hero h1{font-size:40px;letter-spacing:-.5px}
.hero p{max-width:580px;margin:0 auto 24px}
label{display:block;font-size:13px;color:#a8a8bd;margin:14px 0 6px}
input[type=text],input[type=number],select{width:100%;background:#0c0c12;border:1px solid rgba(255,255,255,.1);color:#ececf1;border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit}
input[type=checkbox]{width:18px;height:18px;accent-color:#57F287;vertical-align:middle;margin-right:6px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid rgba(255,255,255,.06);font-size:13.5px;vertical-align:middle}
th{color:#8b8ba0;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.4px}
.avatar{width:32px;height:32px;border-radius:50%;vertical-align:middle;margin-right:8px;background:#222}
.code{font-family:Consolas,monospace;font-size:12px;color:#a9a9be;background:#0c0c12;padding:2px 6px;border-radius:6px}
.alert{border-radius:11px;padding:12px 14px;font-size:14px;margin:14px 0}
.alert.err{background:rgba(58,20,23,.7);color:#ffb4b6;border:1px solid rgba(255,110,120,.3)}
.alert.ok{background:rgba(18,48,31,.7);color:#9ff0bd;border:1px solid rgba(80,220,140,.3)}
.stat{display:inline-block;background:#0c0c12;border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:12px 16px;min-width:130px;margin:0 8px 8px 0}
.stat b{display:block;font-size:22px;color:#fff}
.foot{margin-top:34px;color:#5f5f73;font-size:12.5px;text-align:center}

/* auth / verify full screen */
.auth-bg{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#050508;position:relative;overflow:hidden}
.auth-bg::before{content:"";position:absolute;inset:-25% -10%;pointer-events:none;background:
  radial-gradient(58% 42% at 28% 8%, rgba(124,58,237,.55), transparent 62%),
  radial-gradient(46% 38% at 74% 4%, rgba(168,85,247,.34), transparent 66%),
  radial-gradient(42% 36% at 52% 96%, rgba(88,101,242,.2), transparent 70%)}
.vcard{position:relative;z-index:1;width:100%;max-width:470px;background:linear-gradient(180deg,rgba(20,20,26,.92),rgba(10,10,14,.96));border:1px solid rgba(255,255,255,.08);border-radius:22px;padding:24px 26px 30px;box-shadow:0 34px 90px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.05);text-align:center;backdrop-filter:blur(14px)}
.vcard .toast{text-align:left}
.vtoast{display:flex;align-items:center;gap:11px;padding:11px 14px;border-radius:12px;margin-bottom:28px;font-size:12.5px;line-height:1.4}
.vtoast.success{background:linear-gradient(180deg,rgba(16,58,36,.88),rgba(9,36,23,.9));border:1px solid rgba(80,220,140,.25);color:#c9f7da}
.vtoast.error{background:linear-gradient(180deg,rgba(66,18,22,.9),rgba(44,12,15,.92));border:1px solid rgba(255,110,120,.28);color:#ffc9cd}
.vtoast .ticon{width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex:0 0 22px;background:rgba(255,255,255,.1);color:#fff}
.vtoast b{display:block;color:#fff;font-size:13.5px;font-weight:700;margin-bottom:1px}
.vlogo{width:88px;height:88px;border-radius:50%;margin:0 auto 18px;display:flex;align-items:center;justify-content:center;background:#101016;border:1px solid rgba(255,255,255,.1);overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.4)}
.vlogo img{width:100%;height:100%;object-fit:cover}
.vtitle{font-family:'Playfair Display',Georgia,'Times New Roman',serif;font-size:36px;line-height:1.12;margin:0 0 12px;color:#fff;letter-spacing:-.3px}
.vsub{color:#a3a3b6;font-size:14px;margin:0 0 26px}
.vfoot{margin-top:18px;color:#6a6a80;font-size:12px;line-height:1.55}
`;

function layout(title, body, session) {
  const nav = session
    ? `<div class="row small"><img class="avatar" style="width:28px;height:28px" src="${esc(session_avatar(session))}" alt=""><span>${esc(session.username ?? '')}</span><a class="btn ghost sm" href="/dashboard">Dashboard</a><a class="btn ghost sm" href="/auth/logout">Logout</a></div>`
    : `<a class="btn blue sm" href="/auth/login">Login with Discord</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — VNHAX Verify</title>${FONTS}<style>${CSS}</style></head><body><div class="pageglow"></div><div class="wrap"><div class="top"><a class="brand" href="/"><i></i>VNHAX VERIFY</a>${nav}</div>${body}<div class="foot">VNHAX Verify · account linking + member restore</div></div></body></html>`;
}

function auth_page(title, inner) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — VNHAX Verify</title>${FONTS}<style>${CSS}</style></head><body class="auth-bg">${inner}</body></html>`;
}

function auth_error(title, message, back_url, back_label = 'Try again') {
  return auth_page(title, `
    <div class="vcard">
      <div class="vtoast error"><span class="ticon">!</span><div><b>${esc(title)}</b>${esc(message)}</div></div>
      <h1 class="vtitle">Verification</h1>
      <p class="vsub">${esc(message)}</p>
      ${back_url ? `<a class="gold" href="${esc(back_url)}">${esc(back_label)}</a>` : ''}
    </div>`);
}

function start_web(client, config) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  // ---------- landing ----------

  app.get('/', (req, res) => {
    const session = current_session(req);
    const configured = oauth.is_configured();
    const body = `
      <div class="card hero">
        <h1 class="serif">Verification that keeps your members.</h1>
        <p class="muted">New members get the Unverified role. One click on Verify links their Discord account, swaps the role to Member — and you can pull them back into the server at any time.</p>
        <div class="row" style="justify-content:center">
          <a class="btn" href="/dashboard">Open dashboard</a>
          ${session ? '' : '<a class="btn blue" href="/auth/login">Login with Discord</a>'}
        </div>
        ${configured ? '' : '<div class="alert err" style="max-width:620px;margin:20px auto 0">Set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in .env to enable OAuth.</div>'}
      </div>
      <div class="card">
        <h2>How it works</h2>
        <div class="grid">
          <div><h3>1 · Join</h3><p class="muted small">A new member joins and gets the Unverified role automatically.</p></div>
          <div><h3>2 · One click</h3><p class="muted small">They press Verify and authorize with Discord. No codes to type.</p></div>
          <div><h3>3 · Verified</h3><p class="muted small">The bot removes Unverified, adds Member and links the account.</p></div>
          <div><h3>4 · Pull back</h3><p class="muted small">If a verified member leaves, pull them back — with the role — from the panel.</p></div>
        </div>
      </div>`;
    res.send(layout('Home', body, session));
  });

  // ---------- verification page (one click, no typing) ----------

  app.get('/verify', (req, res) => {
    res.send(auth_page('Verify', `<div class="vcard"><h1 class="vtitle">Verify</h1><p class="vsub">Open the verify link from the server panel.</p></div>`));
  });

  app.get('/verify/:guildId', (req, res) => {
    const guild_id = req.params.guildId;
    const guild = client.guilds.cache.get(guild_id);
    if (!guild) {
      return res.status(404).send(auth_error('Server not found', 'The bot is not in that server, or the link is wrong.', '/'));
    }
    if (!oauth.is_configured()) {
      return res.status(503).send(auth_error('Not configured', 'OAuth is not configured on the server yet.', '/'));
    }

    const settings = db.get_settings(guild_id);
    const error = req.query.error ? String(req.query.error) : null;
    const error_text = {
      denied: 'You cancelled the Discord login.',
      expired: 'The link expired. Press Verify again.',
      default: 'Something went wrong. Press Verify again.',
    }[error ?? 'default'];

    const role = guild.roles.cache.get(settings.member_role_id);
    const min_age = settings.min_account_age_days > 0
      ? `<p class="vfoot">Your Discord account must be at least ${settings.min_account_age_days} day(s) old.</p>`
      : '';

    const body = `
      <div class="vcard">
        ${error ? `<div class="vtoast error"><span class="ticon">!</span><div><b>Error</b>${esc(error_text)}</div></div>` : ''}
        <div class="vlogo"><img src="${esc(guild_icon(guild))}" alt=""></div>
        <h1 class="vtitle">${esc(guild.name)}</h1>
        <p class="vsub">Press Verify and authorize with Discord to unlock the server${role ? ` and get the <b>${esc(role.name)}</b> role` : ''}.</p>
        <form method="post" action="/verify/${esc(guild_id)}/start">
          <button class="gold" type="submit">Verify</button>
        </form>
        ${min_age}
        <p class="vfoot">It only checks your own Discord account — nothing else. Your account stays linked to this server so the owner can pull you back if you leave.</p>
      </div>`;
    res.send(auth_page(`Verify — ${guild.name}`, body));
  });

  app.post('/verify/:guildId/start', (req, res) => {
    const guild_id = req.params.guildId;
    const guild = client.guilds.cache.get(guild_id);
    if (!guild) return res.status(404).send(auth_error('Server not found', 'The bot is not in that server.', '/'));
    if (!oauth.is_configured()) return res.status(503).send(auth_error('Not configured', 'OAuth is not configured.', '/'));

    const state = random_token(24);
    db.create_state(state, 'verify', guild_id, 10 * 60_000);
    res.redirect(oauth.authorize_url(['identify', 'email', 'guilds.join'], state));
  });

  // ---------- auth ----------

  app.get('/auth/login', (req, res) => {
    if (!oauth.is_configured()) return res.status(503).send(auth_error('Not configured', 'Set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in .env.', '/'));
    const state = random_token(24);
    db.create_state(state, 'login', null, 10 * 60_000);
    res.redirect(oauth.authorize_url(['identify'], state));
  });

  app.get('/auth/logout', (req, res) => {
    const sid = parse_cookies(req).vx_sid;
    if (sid) db.delete_session(sid);
    res.setHeader('Set-Cookie', 'vx_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    res.redirect('/');
  });

  app.get('/auth/callback', async (req, res) => {
    try {
      const { code, state, error } = req.query;
      const st = state ? db.pop_state(String(state)) : null;

      if (error) {
        if (st?.kind === 'verify' && st.guild_id) return res.redirect(`/verify/${st.guild_id}?error=denied`);
        return res.redirect('/');
      }
      if (!st) {
        return res.status(400).send(auth_error('Link expired', 'This link is no longer valid. Go back to the server and press Verify again.', '/'));
      }
      if (!code) return res.status(400).send(auth_error('Missing code', 'Discord did not return a code.', '/'));

      let tokens;
      try {
        tokens = await oauth.exchange_code(String(code));
      } catch (err) {
        console.warn(`[web] token exchange failed: ${err.message}`);
        if (st.kind === 'verify' && st.guild_id) return res.redirect(`/verify/${st.guild_id}?error=default`);
        return res.status(400).send(auth_error('Discord login failed', err.message, '/'));
      }

      let user;
      try {
        user = await oauth.fetch_user(tokens.access_token);
      } catch (err) {
        console.warn(`[web] user fetch failed: ${err.message}`);
        return res.status(502).send(auth_error('Discord error', 'Could not read your Discord profile. Go back and try again.', '/'));
      }

      if (st.kind === 'login') {
        const sid = random_token(32);
        db.create_session(sid, user.id, user.username, user.avatar ?? null);
        res.setHeader('Set-Cookie', `vx_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
        return res.redirect('/dashboard');
      }

      if (st.kind === 'verify') {
        const guild_id = st.guild_id;
        const guild = client.guilds.cache.get(guild_id);
        if (!guild) return res.status(404).send(auth_error('Server not found', 'The bot is not in that server anymore.', '/'));

        const settings = db.get_settings(guild_id);
        if (settings.min_account_age_days > 0 && verify.account_age_days(user.id) < settings.min_account_age_days) {
          return res.status(403).send(auth_error(
            'Account too new',
            `This server requires a Discord account that is at least ${settings.min_account_age_days} day(s) old.`,
            `/verify/${guild_id}`,
          ));
        }

        const existing = db.get_account(guild_id, user.id);
        db.upsert_account({
          guild_id,
          user_id: user.id,
          username: user.username,
          global_name: user.global_name ?? null,
          email: user.email ?? null,
          avatar: user.avatar ?? null,
          access_token: encrypt(tokens.access_token),
          refresh_token: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
          token_expires_at: Date.now() + (tokens.expires_in ?? 604_800) * 1000,
          verified_at: Date.now(),
        });

        let joined = false;
        let join_error = null;
        let role_ok = false;
        let role_error = null;
        try {
          const member = await guild.members.add(user.id, { accessToken: tokens.access_token, force: true });
          joined = true;
          if (settings.member_role_id || settings.unverified_role_id) {
            const target = member ?? (await guild.members.fetch(user.id).catch(() => null));
            if (target) {
              if (settings.member_role_id) {
                try {
                  await target.roles.add(settings.member_role_id);
                  role_ok = true;
                } catch (err) {
                  role_error = err.message;
                }
              }
              if (
                settings.unverified_role_id &&
                settings.unverified_role_id !== settings.member_role_id &&
                target.roles.cache.has(settings.unverified_role_id)
              ) {
                await target.roles.remove(settings.unverified_role_id).catch(() => {});
              }
            } else if (settings.member_role_id) {
              role_error = 'member not found in server';
            }
          }
        } catch (err) {
          join_error = err.message;
        }

        const role = guild.roles.cache.get(settings.member_role_id);
        const toast = !joined
          ? `<div class="vtoast error"><span class="ticon">!</span><div><b>Error</b>Account is linked, but joining the server failed: ${esc(join_error)}</div></div>`
          : settings.member_role_id && !role_ok
            ? `<div class="vtoast error"><span class="ticon">!</span><div><b>Error</b>You are in the server, but the role could not be added: ${esc(role_error)}</div></div>`
            : `<div class="vtoast success"><span class="ticon">&#10003;</span><div><b>Success</b>You have ${existing ? 'already ' : ''}verified in ${esc(guild.name)}</div></div>`;

        const sub = joined && (role_ok || !settings.member_role_id)
          ? `Signed in as <b>${esc(user.global_name ?? user.username)}</b> (@${esc(user.username)})${role ? ` · role <b>${esc(role.name)}</b>` : ''}`
          : `Signed in as <b>${esc(user.global_name ?? user.username)}</b> (@${esc(user.username)})`;

        const body = `
          <div class="vcard">
            ${toast}
            <div class="vlogo"><img src="${esc(guild_icon(guild))}" alt=""></div>
            <h1 class="vtitle">${esc(guild.name)}</h1>
            <p class="vsub">${sub}</p>
            <a class="gold" href="https://discord.com/channels/${esc(guild_id)}">Return to Discord</a>
            <p class="vfoot">Your account is linked to ${esc(guild.name)}. The owner can pull you back if you leave.</p>
          </div>`;
        return res.send(auth_page('Verified', body));
      }

      return res.status(400).send(auth_error('Unknown state', 'Go back and try again.', '/'));
    } catch (err) {
      console.warn(`[web] callback error: ${err.stack ?? err.message}`);
      return res.status(500).send(auth_error('Server error', 'Something went wrong while linking your account.', '/'));
    }
  });

  // ---------- dashboard ----------

  app.get('/dashboard', async (req, res) => {
    const session = current_session(req);
    if (!session) return res.redirect('/auth/login');

    const entries = [];
    for (const guild of client.guilds.cache.values()) {
      if (await verify.can_manage(client, session.user_id, guild.id)) entries.push(guild);
    }

    const cards = entries.length
      ? entries
          .map((guild) => {
            const count = db.count_accounts(guild.id);
            return `<a class="card row" href="/dashboard/${esc(guild.id)}" style="text-decoration:none;color:inherit">
              <img src="${esc(guild_icon(guild, 128))}" alt="" style="width:52px;height:52px;border-radius:50%">
              <div><b>${esc(guild.name)}</b><div class="small muted">${count} verified account(s)</div></div>
            </a>`;
          })
          .join('')
      : '<div class="card"><p class="muted">No servers found where you can manage verification. The bot must be in the server and you need the Manage Server permission.</p></div>';

    const body = `
      <div class="row" style="justify-content:space-between;margin-bottom:14px"><h1 class="serif" style="margin:0">Your servers</h1></div>
      <div class="grid">${cards}</div>`;
    res.send(layout('Dashboard', body, session));
  });

  app.get('/dashboard/:guildId', async (req, res) => {
    const session = current_session(req);
    if (!session) return res.redirect('/auth/login');
    const guild_id = req.params.guildId;
    if (!(await verify.can_manage(client, session.user_id, guild_id))) {
      return res.status(403).send(auth_error('No access', 'You need the Manage Server permission on that server.', '/dashboard'));
    }

    const guild = client.guilds.cache.get(guild_id);
    const settings = db.get_settings(guild_id);
    const accounts = db.list_accounts(guild_id);
    const link = verify.panel_url(guild_id);

    const role_options = (selected) =>
      guild.roles.cache
        .filter((r) => r.id !== guild.id && !r.managed)
        .sort((a, b) => b.position - a.position)
        .map((r) => `<option value="${esc(r.id)}" ${r.id === selected ? 'selected' : ''}>${esc(r.name)}</option>`)
        .join('');

    const channels = guild.channels.cache
      .filter((c) => c.type === 0)
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .map((c) => `<option value="${esc(c.id)}" ${c.id === settings.verify_channel_id ? 'selected' : ''}>#${esc(c.name)}</option>`)
      .join('');

    const backup_guilds = client.guilds.cache
      .map((g) => `<option value="${esc(g.id)}" ${g.id === settings.backup_guild_id ? 'selected' : ''}>${esc(g.name)}</option>`)
      .join('');

    const rows = accounts.length
      ? accounts
          .map((a) => {
            const avatar = verify.account_avatar_url(a);
            const display = esc(a.global_name ?? a.username ?? a.user_id);
            return `<tr data-user="${esc(a.user_id)}">
              <td><img class="avatar" src="${esc(avatar)}" alt=""><b>${display}</b><div class="small muted">@${esc(a.username ?? '')}</div></td>
              <td><span class="code">${esc(a.user_id)}</span>${a.email ? `<div class="small muted">${esc(a.email)}</div>` : ''}</td>
              <td class="small">${esc(fmt_time(a.verified_at))}</td>
              <td class="small pull-cell">${a.last_pull_at ? esc(fmt_time(a.last_pull_at)) : '<span class="muted">never</span>'}</td>
              <td style="white-space:nowrap">
                <button class="btn sm pull-btn" data-user="${esc(a.user_id)}" data-name="${display}">Pull</button>
                <button class="btn danger sm delete-btn" data-user="${esc(a.user_id)}" data-name="${display}">Delete</button>
              </td>
            </tr>`;
          })
          .join('')
      : '<tr><td colspan="5" class="muted">No verified accounts yet. Post the panel in Discord with /verifypanel.</td></tr>';

    const body = `
      <div class="row" style="justify-content:space-between;margin-bottom:14px">
        <div class="row"><img src="${esc(guild_icon(guild, 128))}" alt="" style="width:46px;height:46px;border-radius:50%"><h1 class="serif" style="margin:0">${esc(guild.name)}</h1></div>
        <a class="btn ghost sm" href="/dashboard">&larr; All servers</a>
      </div>

      <div class="card">
        <h2>Statistics</h2>
        <div><span class="stat"><b>${accounts.length}</b>verified accounts</span><span class="stat"><b>${accounts.filter((a) => a.last_pull_at).length}</b>pulled at least once</span></div>
        <label>Verify link (shown in Discord — set by VERIFY_URL / PUBLIC_URL in .env)</label>
        <div class="row"><input type="text" readonly value="${esc(link)}" id="verify-link" onclick="this.select()" style="flex:1;min-width:220px"></div>
      </div>

      <div class="card">
        <h2>Settings</h2>
        <form id="settings-form">
          <label>Unverified role (given automatically when someone joins)</label>
          <select id="unverified_role_id"><option value="">— none —</option>${role_options(settings.unverified_role_id ?? '')}</select>
          <label>Member role (given after verification, Unverified is removed)</label>
          <select id="member_role_id"><option value="">— none —</option>${role_options(settings.member_role_id ?? '')}</select>
          <label>Panel channel</label>
          <select id="verify_channel_id"><option value="">— none —</option>${channels}</select>
          <label>Backup server (pulled together with the main server)</label>
          <select id="backup_guild_id"><option value="">— none —</option>${backup_guilds}</select>
          <label>Minimum Discord account age in days (0 = off)</label>
          <input type="number" id="min_account_age_days" min="0" max="3650" value="${Number(settings.min_account_age_days) || 0}">
          <div class="row" style="margin-top:18px"><button class="btn" type="submit">Save settings</button><span id="save-msg" class="small muted"></span></div>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between;margin-bottom:10px">
          <h2 style="margin:0">Verified accounts (${accounts.length})</h2>
          <button class="btn blue sm" id="pull-all">Pull all</button>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead><tr><th>Account</th><th>Discord ID / email</th><th>Verified</th><th>Last pull</th><th></th></tr></thead>
            <tbody id="accounts-body">${rows}</tbody>
          </table>
        </div>
        <div id="accounts-msg" class="small muted" style="margin-top:10px"></div>
      </div>

      <script>
      (function () {
        var guildId = ${JSON.stringify(guild_id)};

        async function post(path, body) {
          var res = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body || {}),
          });
          var data = await res.json().catch(function () { return {}; });
          if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
          return data;
        }

        document.getElementById('settings-form').addEventListener('submit', async function (e) {
          e.preventDefault();
          var msg = document.getElementById('save-msg');
          msg.textContent = 'Saving...';
          try {
            await post('/api/' + guildId + '/settings', {
              unverified_role_id: document.getElementById('unverified_role_id').value,
              member_role_id: document.getElementById('member_role_id').value,
              verify_channel_id: document.getElementById('verify_channel_id').value,
              backup_guild_id: document.getElementById('backup_guild_id').value,
              min_account_age_days: Number(document.getElementById('min_account_age_days').value) || 0,
            });
            msg.textContent = 'Saved.';
            msg.style.color = '#9ff0bd';
          } catch (err) {
            msg.textContent = 'Error: ' + err.message;
            msg.style.color = '#ffb4b6';
          }
        });

        function describe(results) {
          return results.map(function (r) {
            var label = r.label === 'backup' ? 'backup' : 'main';
            if (r.ok) return label + ': joined' + (r.role_error ? ' (role failed: ' + r.role_error + ')' : '');
            return label + ': failed (' + (r.error || 'error') + ')';
          }).join(' · ');
        }

        document.getElementById('accounts-body').addEventListener('click', async function (e) {
          var pullBtn = e.target.closest('.pull-btn');
          var delBtn = e.target.closest('.delete-btn');
          var msg = document.getElementById('accounts-msg');
          if (pullBtn) {
            var userId = pullBtn.dataset.user;
            pullBtn.disabled = true;
            pullBtn.textContent = '...';
            msg.textContent = 'Pulling ' + pullBtn.dataset.name + '...';
            msg.style.color = '#9a9aae';
            try {
              var data = await post('/api/' + guildId + '/pull', { user_id: userId });
              msg.textContent = pullBtn.dataset.name + ' — ' + (data.results && data.results.length ? describe(data.results) : (data.error || 'failed'));
              msg.style.color = data.ok ? '#9ff0bd' : '#ffb4b6';
              var cell = pullBtn.closest('tr').querySelector('.pull-cell');
              if (cell) cell.textContent = 'just now';
            } catch (err) {
              msg.textContent = 'Pull failed: ' + err.message;
              msg.style.color = '#ffb4b6';
            }
            pullBtn.disabled = false;
            pullBtn.textContent = 'Pull';
          }
          if (delBtn) {
            if (!confirm('Delete ' + delBtn.dataset.name + ' from verified accounts? This only removes the stored link.')) return;
            var delId = delBtn.dataset.user;
            delBtn.disabled = true;
            try {
              await post('/api/' + guildId + '/delete', { user_id: delId });
              var row = delBtn.closest('tr');
              if (row) row.remove();
              msg.textContent = 'Removed ' + delBtn.dataset.name + '.';
              msg.style.color = '#9a9aae';
            } catch (err) {
              msg.textContent = 'Delete failed: ' + err.message;
              msg.style.color = '#ffb4b6';
              delBtn.disabled = false;
            }
          }
        });

        document.getElementById('pull-all').addEventListener('click', async function () {
          var btn = this;
          var msg = document.getElementById('accounts-msg');
          btn.disabled = true;
          btn.textContent = 'Pulling...';
          msg.textContent = 'Pulling every verified account (about 0.5s each)...';
          msg.style.color = '#9a9aae';
          try {
            var data = await post('/api/' + guildId + '/pullall', {});
            msg.textContent = 'Pulled ' + data.pulled + ' / ' + data.total + ' — failed: ' + data.failed + (data.errors && data.errors.length ? ' · ' + data.errors.slice(0, 5).join(' | ') : '');
            msg.style.color = data.failed ? '#ffb4b6' : '#9ff0bd';
            setTimeout(function () { location.reload(); }, 1500);
          } catch (err) {
            msg.textContent = 'Pull all failed: ' + err.message;
            msg.style.color = '#ffb4b6';
          }
          btn.disabled = false;
          btn.textContent = 'Pull all';
        });
      })();
      </script>`;

    res.send(layout(`Dashboard — ${guild.name}`, body, session));
  });

  // ---------- API ----------

  function api_guard(handler) {
    return async (req, res) => {
      try {
        const session = current_session(req);
        if (!session) return res.status(401).json({ error: 'not logged in' });
        const guild_id = req.params.guildId;
        if (!(await verify.can_manage(client, session.user_id, guild_id))) {
          return res.status(403).json({ error: 'no access to that server' });
        }
        return await handler(req, res, guild_id);
      } catch (err) {
        console.warn(`[web] api error: ${err.stack ?? err.message}`);
        return res.status(500).json({ error: err.message });
      }
    };
  }

  app.post('/api/:guildId/settings', api_guard(async (req, res, guild_id) => {
    const guild = client.guilds.cache.get(guild_id);
    if (!guild) return res.status(404).json({ error: 'bot is not in that server' });
    const body = req.body ?? {};
    const settings = db.get_settings(guild_id);
    settings.member_role_id = guild.roles.cache.has(body.member_role_id) ? body.member_role_id : null;
    settings.unverified_role_id = guild.roles.cache.has(body.unverified_role_id) ? body.unverified_role_id : null;
    if (settings.unverified_role_id && settings.unverified_role_id === settings.member_role_id) {
      settings.unverified_role_id = null;
    }
    settings.verify_channel_id = guild.channels.cache.has(body.verify_channel_id) ? body.verify_channel_id : null;
    settings.backup_guild_id = body.backup_guild_id && client.guilds.cache.has(body.backup_guild_id) ? body.backup_guild_id : null;
    settings.require_captcha = 0;
    settings.min_account_age_days = Math.max(0, Math.min(3650, Number(body.min_account_age_days) || 0));
    db.save_settings(settings);
    res.json({ ok: true });
  }));

  app.post('/api/:guildId/pull', api_guard(async (req, res, guild_id) => {
    const user_id = String(req.body?.user_id ?? '');
    const account = db.get_account(guild_id, user_id);
    if (!account) return res.status(404).json({ error: 'account not found' });
    const result = await verify.pull_account(client, account);
    res.json(result);
  }));

  app.post('/api/:guildId/pullall', api_guard(async (req, res, guild_id) => {
    const summary = await verify.pull_all(client, guild_id);
    res.json(summary);
  }));

  app.post('/api/:guildId/delete', api_guard(async (req, res, guild_id) => {
    const user_id = String(req.body?.user_id ?? '');
    db.delete_account(guild_id, user_id);
    res.json({ ok: true });
  }));

  app.use((req, res) => {
    res.status(404).send(auth_error('Not found', 'That page does not exist.', '/', 'Home'));
  });

  const port = Number(process.env.PORT) || 3000;
  return new Promise((resolve) => {
    const server = app
      .listen(port, '0.0.0.0', () => {
        console.log(`[web] site listening on 0.0.0.0:${port} · public url: ${oauth.env().public_url}`);
        resolve(server);
      })
      .on('error', (err) => {
        console.warn(`[web] listen failed: ${err.message}`);
        resolve(null);
      });
  });
}

module.exports = { start_web };
