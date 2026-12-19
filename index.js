// language: JavaScript, file: index.js, runtime: Node 18+, target: Discord API v10
require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  EmbedBuilder,
} = require('discord.js');

const config = require('./config.json');
const { register_proof, command_builders: proof_commands } = require('./proof');
const { register_winner, command_builders: winner_commands } = require('./winner');
const { register_tickets, command_builders: ticket_commands } = require('./tickets');
const { register_loggers } = require('./logs');
const { register_verify, command_builders: verify_commands } = require('./verify');
const { start_web } = require('./web');

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'joins.json');
const JOIN_RECORD_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// guildId -> Map<inviteCode, { uses, inviterId }>
const inviteCache = new Map();
// guildId -> vanityUses
const vanityCache = new Map();

// ---------- persistence ----------

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadJoinRecords() {
  ensureDataDir();
  if (!fs.existsSync(DATA_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return {};
  }
}

let joinRecords = loadJoinRecords();
let saveTimer = null;

function saveJoinRecords() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const now = Date.now();
    for (const guildId of Object.keys(joinRecords)) {
      for (const memberId of Object.keys(joinRecords[guildId])) {
        if (now - joinRecords[guildId][memberId].joinedAt > JOIN_RECORD_TTL_MS) {
          delete joinRecords[guildId][memberId];
        }
      }
      if (Object.keys(joinRecords[guildId]).length === 0) delete joinRecords[guildId];
    }
    ensureDataDir();
    fs.writeFileSync(DATA_FILE, JSON.stringify(joinRecords, null, 2));
  }, 1500);
}

function rememberJoin(guildId, memberId, record) {
  joinRecords[guildId] ??= {};
  joinRecords[guildId][memberId] = record;
  saveJoinRecords();
}

function takeJoinRecord(guildId, memberId) {
  const record = joinRecords[guildId]?.[memberId] ?? null;
  if (record) {
    delete joinRecords[guildId][memberId];
    saveJoinRecords();
  }
  return record;
}

// ---------- invite tracking ----------

function canReadInvites(guild) {
  const me = guild.members?.me;
  return Boolean(me && me.permissions.has(PermissionsBitField.Flags.ManageGuild));
}

async function refreshInviteCache(guild) {
  if (!canReadInvites(guild)) {
    console.warn(`[invites] missing Manage Server in "${guild.name}" — invite tracking disabled there`);
    return null;
  }

  let invites;
  try {
    invites = await guild.invites.fetch();
  } catch (err) {
    console.warn(`[invites] fetch failed in "${guild.name}": ${err.message}`);
    return null;
  }

  const map = new Map();
  for (const invite of invites.values()) {
    map.set(invite.code, {
      uses: invite.uses ?? 0,
      inviterId: invite.inviter?.id ?? null,
    });
  }
  inviteCache.set(guild.id, map);
  return map;
}

async function refreshVanity(guild) {
  if (!guild.features?.includes('VANITY_URL')) return null;
  try {
    const data = await guild.fetchVanityData();
    vanityCache.set(guild.id, data.uses ?? 0);
    return data;
  } catch {
    return null;
  }
}

function totalInvitesFor(guildId, userId) {
  const map = inviteCache.get(guildId);
  if (!map || !userId) return 0;
  let total = 0;
  for (const invite of map.values()) {
    if (invite.inviterId === userId) total += invite.uses;
  }
  return total;
}

async function resolveInviter(guild, member) {
  const before = inviteCache.get(guild.id) ?? new Map();
  let after = await refreshInviteCache(guild);
  if (!after) {
    return { inviterId: null, code: null, total: 0, source: 'unknown' };
  }

  // pick the invite with the biggest use increase — several invites can move at once
  const pick_best = (map) => {
    let matched = null;
    let best_delta = 0;
    for (const [code, invite] of map) {
      const previous = before.get(code)?.uses ?? 0;
      const delta = invite.uses - previous;
      if (delta > best_delta) {
        best_delta = delta;
        matched = { code, ...invite };
      }
    }
    return matched;
  };

  let matched = pick_best(after);
  // Discord can lag the invite.use counter for a moment — give it one more look
  if (!matched) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    after = await refreshInviteCache(guild);
    if (after) matched = pick_best(after);
  }

  if (matched?.inviterId) {
    return {
      inviterId: matched.inviterId,
      code: matched.code,
      total: totalInvitesFor(guild.id, matched.inviterId),
      source: 'invite',
    };
  }

  // vanity / discovery fallback
  const beforeVanity = vanityCache.get(guild.id) ?? 0;
  const vanity = await refreshVanity(guild);
  if (vanity && (vanity.uses ?? 0) > beforeVanity) {
    return { inviterId: null, code: 'vanity', total: 0, source: 'vanity' };
  }

  if (matched) {
    return { inviterId: null, code: matched.code, total: 0, source: 'deleted-inviter' };
  }

  return { inviterId: null, code: null, total: 0, source: 'unknown' };
}

// ---------- message builders ----------

function emoji(key) {
  return config.emojis?.[key] ?? '';
}

// "3 years, 2 months" — Discord timestamp alone drops the month precision
function account_age(createdAt) {
  if (!createdAt) return 'Unknown';
  const now = new Date();
  let years = now.getFullYear() - createdAt.getFullYear();
  let months = now.getMonth() - createdAt.getMonth();
  let days = now.getDate() - createdAt.getDate();

  if (days < 0) {
    months -= 1;
    days += new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  const parts = [];
  if (years) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`);
  if (months) parts.push(`${months} ${months === 1 ? 'month' : 'months'}`);
  if (days || parts.length === 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  return parts.join(', ');
}

function buildWelcomeMessage(member, inviterId, total) {
  const inviterLine =
    inviterId ? `<@${inviterId}>` : '_Unknown / Vanity Link_';
  const createdTs = member.user?.createdTimestamp
    ? Math.floor(member.user.createdTimestamp / 1000)
    : null;
  const ageLine = createdTs
    ? `${account_age(member.user.createdAt)} · created <t:${createdTs}:d>`
    : 'Unknown';
  const avatar = member.displayAvatarURL({ size: 256 });

  return new EmbedBuilder()
    .setColor(config.colors?.welcome ?? '#57F287')
    .setAuthor({ name: `Welcome — ${member.user.username}`, iconURL: avatar })
    .setDescription(
      [
        `${emoji('welcome')} **Welcome:** <@${member.id}>`,
        `${emoji('age')} **Account Age:** ${ageLine}`,
        `${emoji('invited')} **Invited By:** ${inviterLine}`,
        `${emoji('total')} **Total Invites:** ${total}`,
      ].join('\n'),
    )
    .setThumbnail(avatar)
    .setFooter({ text: config.brandFooter })
    .setTimestamp();
}

function buildLeaveMessage(member, record, memberCount) {
  const inviterLine = record?.inviterId ? `<@${record.inviterId}>` : '_Unknown_';
  const joinedLine = record?.joinedAt
    ? `<t:${Math.floor(record.joinedAt / 1000)}:R>`
    : '_Unknown_';
  const avatar = member.displayAvatarURL({ size: 256 });

  return new EmbedBuilder()
    .setColor(config.colors?.leave ?? '#ED4245')
    .setAuthor({ name: `Goodbye — ${member.user.username}`, iconURL: avatar })
    .setDescription(
      [
        `${emoji('leave')} **Goodbye:** <@${member.id}>`,
        `${emoji('invited')} **Invited By:** ${inviterLine}`,
        `${emoji('total')} **Joined:** ${joinedLine} · **Members Now:** ${memberCount}`,
      ].join('\n'),
    )
    .setThumbnail(avatar)
    .setFooter({ text: config.brandFooter })
    .setTimestamp();
}

async function sendTo(channelId, payload, label) {
  if (!channelId || channelId.startsWith('UPISI_')) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    console.warn(`[${label}] channel ${channelId} not found or not text based`);
    return;
  }
  try {
    await channel.send(payload);
  } catch (err) {
    console.warn(`[${label}] send failed: ${err.message}`);
  }
}

// ---------- client ----------

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.GuildMember, Partials.Message, Partials.Channel],
});

register_proof(client, config);
register_winner(client, config);
register_tickets(client, config);
register_loggers(client, config);
register_verify(client, config);

client.once('clientReady', async (c) => {
  console.log(`[ready] ${c.user.tag} online in ${c.guilds.cache.size} guild(s)`);
  c.user.setPresence({
    activities: [{ name: 'VNHAX', type: 3 }],
    status: 'online',
  });

  try {
    const commands = [
      ...proof_commands(),
      ...winner_commands(),
      ...ticket_commands(),
      ...verify_commands(),
    ].map((b) => b.toJSON());
    if (config.guildId) {
      await c.application.commands.set(commands, config.guildId);
    } else {
      await c.application.commands.set(commands);
    }
    console.log(`[commands] ${commands.length} slash command(s) registered`);
  } catch (err) {
    console.warn(`[commands] registration failed: ${err.message}`);
  }

  // log channels may live in another guild — warn once at boot instead of failing silently later
  const log_targets = [
    ['message', config.logs?.messageChannelId],
    ['ticket', config.logs?.ticketChannelId],
    ['winner', config.logs?.winnerChannelId],
    ['proof', config.logs?.proofChannelId],
  ];
  for (const [name, id] of log_targets) {
    if (!id) continue;
    const channel = await c.channels.fetch(id).catch(() => null);
    console.log(`[logs] ${name} -> ${channel ? `#${channel.name}` : `UNREACHABLE (${id})`}`);
  }

  try {
    const ids = c.guilds.cache.size
      ? [...c.guilds.cache.keys()]
      : [...(await c.guilds.fetch()).keys()];

    for (const id of ids) {
      const guild = c.guilds.cache.get(id) ?? (await c.guilds.fetch(id).catch(() => null));
      if (!guild) continue;
      await refreshInviteCache(guild);
      await refreshVanity(guild);
    }
  } catch (err) {
    console.warn(`[ready] invite preload failed: ${err.message}`);
  }
});

client.on('guildCreate', async (guild) => {
  console.log(`[guild] joined "${guild.name}"`);
  await refreshInviteCache(guild);
  await refreshVanity(guild);
});

client.on('inviteCreate', (invite) => {
  if (!invite.guild) return;
  const map = inviteCache.get(invite.guild.id) ?? new Map();
  map.set(invite.code, {
    uses: invite.uses ?? 0,
    inviterId: invite.inviter?.id ?? null,
  });
  inviteCache.set(invite.guild.id, map);
});

client.on('inviteDelete', (invite) => {
  if (!invite.guild) return;
  inviteCache.get(invite.guild.id)?.delete(invite.code);
});

// joins are processed one at a time per guild — two fast joins must not read the same invite snapshot
const joinQueues = new Map();
function enqueue_join(guild_id, task) {
  const previous = joinQueues.get(guild_id) ?? Promise.resolve();
  const next = previous.then(task, task).finally(() => {
    if (joinQueues.get(guild_id) === next) joinQueues.delete(guild_id);
  });
  joinQueues.set(guild_id, next);
  return next;
}

client.on('guildMemberAdd', (member) => {
  enqueue_join(member.guild.id, async () => {
    try {
      const result = await resolveInviter(member.guild, member);

      rememberJoin(member.guild.id, member.id, {
        inviterId: result.inviterId,
        code: result.code,
        source: result.source,
        joinedAt: Date.now(),
      });

      console.log(
        `[welcome] ${member.user.tag} joined · inviter=${result.inviterId ?? 'unknown'} · code=${result.code ?? '-'} · source=${result.source}`,
      );
      if (result.source === 'unknown' && !canReadInvites(member.guild)) {
        console.warn('[welcome] bot needs Manage Server to read invites — Invited By stays Unknown');
      }

      const embed = buildWelcomeMessage(member, result.inviterId, result.total);
      await sendTo(config.welcomeChannelId, { embeds: [embed] }, 'welcome');
    } catch (err) {
      console.warn(`[welcome] ${err.message}`);
    }
  });
});

client.on('guildMemberRemove', async (member) => {
  try {
    const record = takeJoinRecord(member.guild.id, member.id);
    const embed = buildLeaveMessage(member, record, member.guild.memberCount);
    await sendTo(config.leaveChannelId, { embeds: [embed] }, 'leave');
  } catch (err) {
    console.warn(`[leave] ${err.message}`);
  }
});

client.on('error', (err) => console.warn(`[client] ${err.stack ?? err.message}`));
process.on('unhandledRejection', (err) => console.warn('[unhandled]', err?.message ?? err));
process.on('uncaughtException', (err) => console.warn('[uncaught]', err?.message ?? err));

// ---------- verify site + dashboard (also serves as keep-alive) ----------

// Render/Fly/Railway proxies reach the app over IPv4 — bind 0.0.0.0 or the edge answers 404 no-server
start_web(client, config);

const token = process.env.DISCORD_TOKEN;
if (!token || token === 'your_bot_token_here') {
  console.error('[fatal] DISCORD_TOKEN missing. copy .env.example to .env and paste your token.');
  process.exit(1);
}

client.login(token).catch((err) => {
  console.error(`[fatal] login failed: ${err.message}`);
  process.exit(1);
});
