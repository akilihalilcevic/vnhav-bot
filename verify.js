// language: JavaScript, file: verify.js, runtime: Node 18+, target: Discord API v10
// verification panel + pull logic shared by bot commands and the web dashboard
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  MessageFlags,
  PermissionsBitField,
  ChannelType,
} = require('discord.js');
const db = require('./db');
const oauth = require('./oauth');
const { encrypt, decrypt } = require('./crypto');

const PULL_DELAY_MS = 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function account_avatar_url(account) {
  if (account.avatar) return `https://cdn.discordapp.com/avatars/${account.user_id}/${account.avatar}.png?size=128`;
  let index = 0;
  try {
    index = Number((BigInt(account.user_id) >> 22n) % 6n);
  } catch {}
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function account_age_days(user_id) {
  try {
    const created = Number(BigInt(user_id) >> 22n) + 1420070400000;
    return (Date.now() - created) / 86_400_000;
  } catch {
    return 0;
  }
}

async function ensure_access_token(account) {
  if (account.token_expires_at > Date.now() + 60_000) {
    const token = decrypt(account.access_token);
    if (token) return token;
  }
  if (!account.refresh_token) return null;
  const refresh = decrypt(account.refresh_token);
  if (!refresh) return null;
  const fresh = await oauth.refresh_access_token(refresh).catch(() => null);
  if (!fresh?.access_token) return null;

  const expires_at = Date.now() + (fresh.expires_in ?? 604_800) * 1000;
  const new_refresh = fresh.refresh_token ? encrypt(fresh.refresh_token) : account.refresh_token;
  db.update_tokens(account.guild_id, account.user_id, encrypt(fresh.access_token), new_refresh, expires_at);
  return fresh.access_token;
}

function get_guild(client, guild_id) {
  return client.guilds.cache.get(guild_id) ?? null;
}

async function add_member(client, guild_id, user_id, access_token) {
  const guild = get_guild(client, guild_id);
  if (!guild) return { guild, ok: false, error: 'bot is not in that server' };
  try {
    const member = await guild.members.add(user_id, { accessToken: access_token, force: true });
    return { guild, ok: true, member };
  } catch (err) {
    return { guild, ok: false, error: err.message || 'join failed' };
  }
}

// Re-adds one verified account to its main guild (with role) and to the backup guild.
async function pull_account(client, account) {
  const access_token = await ensure_access_token(account).catch(() => null);
  if (!access_token) {
    return { ok: false, error: 'token revoked — the user must verify again', results: [] };
  }

  const settings = db.get_settings(account.guild_id);
  const results = [];

  const main = await add_member(client, account.guild_id, account.user_id, access_token);
  if (main.ok) {
    let role_error = null;
    if (settings.member_role_id || settings.unverified_role_id) {
      const member = main.member ?? (await main.guild.members.fetch(account.user_id).catch(() => null));
      if (member) {
        if (settings.member_role_id) {
          await member.roles.add(settings.member_role_id).catch((err) => {
            role_error = err.message;
          });
        }
        if (
          settings.unverified_role_id &&
          settings.unverified_role_id !== settings.member_role_id &&
          member.roles.cache.has(settings.unverified_role_id)
        ) {
          await member.roles.remove(settings.unverified_role_id).catch(() => {});
        }
      } else if (settings.member_role_id) {
        role_error = 'member not found after join';
      }
    }
    results.push({ label: 'main', guild_id: account.guild_id, ok: true, role_error });
  } else {
    results.push({ label: 'main', guild_id: account.guild_id, ok: false, error: main.error });
  }

  if (settings.backup_guild_id && settings.backup_guild_id !== account.guild_id) {
    const backup = await add_member(client, settings.backup_guild_id, account.user_id, access_token);
    results.push({
      label: 'backup',
      guild_id: settings.backup_guild_id,
      ok: backup.ok,
      error: backup.error,
    });
  }

  db.mark_pull(account.guild_id, account.user_id);
  return { ok: results.some((r) => r.ok), results };
}

async function pull_all(client, guild_id) {
  const accounts = db.list_oldest_pulled(guild_id, 500);
  let pulled = 0;
  let failed = 0;
  const errors = [];
  for (const account of accounts) {
    const result = await pull_account(client, account).catch((err) => ({ ok: false, error: err.message, results: [] }));
    if (result.ok) pulled += 1;
    else {
      failed += 1;
      errors.push(`${account.username ?? account.user_id}: ${result.error ?? 'failed'}`);
    }
    await sleep(PULL_DELAY_MS);
  }
  return { total: accounts.length, pulled, failed, errors };
}

async function can_manage(client, user_id, guild_id) {
  const guild = get_guild(client, guild_id);
  if (!guild) return false;
  if (guild.ownerId === user_id) return true;
  const member = await guild.members.fetch(user_id).catch(() => null);
  return Boolean(member && member.permissions.has(PermissionsBitField.Flags.ManageGuild));
}

function panel_url(guild_id) {
  return `${oauth.env().verify_url}/verify/${guild_id}`;
}

function build_panel(client, guild, settings) {
  const name = guild.name;

  const embed = new EmbedBuilder()
    .setColor('#2b2d31')
    .setTitle(`Welcome to ${name} 👑`)
    .setDescription(
      [
        "Glad to have you here! Before you can explore the server, we need to make sure you're a real Discord member.",
        '',
        'Click the **Verify** button below to authorize with Discord. It only checks your own Discord account — nothing else — and it unlocks the rest of the server right away.',
        '',
        `**${name}** 👑 • Secure verification`,
      ].join('\n'),
    );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Verify')
      .setStyle(ButtonStyle.Link)
      .setURL(panel_url(guild.id)),
  );

  return { embeds: [embed], components: [row] };
}

function command_builders() {
  return [
    new SlashCommandBuilder()
      .setName('verifypanel')
      .setDescription('Set the member role and post the verification panel')
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
      .setDMPermission(false)
      .addRoleOption((o) => o.setName('role').setDescription('Role given AFTER verification (e.g. Members)').setRequired(true))
      .addRoleOption((o) =>
        o
          .setName('unverified')
          .setDescription('Role given when someone JOINS, removed after verify (e.g. Unverified)')
          .setRequired(false),
      )
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setDescription('Channel for the panel (default: current channel)')
          .addChannelTypes(ChannelType.GuildText),
      )
      .addStringOption((o) => o.setName('title').setDescription('Panel title').setMaxLength(100))
      .addStringOption((o) => o.setName('description').setDescription('Panel description').setMaxLength(1000)),
    new SlashCommandBuilder()
      .setName('verifyconfig')
      .setDescription('Show verification settings for this server')
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName('verified')
      .setDescription('List recently verified accounts')
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName('pull')
      .setDescription('Pull one verified account back into this server')
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
      .setDMPermission(false)
      .addUserOption((o) => o.setName('user').setDescription('Verified member to pull').setRequired(true)),
    new SlashCommandBuilder()
      .setName('pullall')
      .setDescription('Pull all verified accounts back into this server')
      .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
      .setDMPermission(false),
  ];
}

function result_line(result) {
  const name = result.label === 'backup' ? 'Backup' : 'Main';
  const status = result.ok
    ? result.role_error
      ? `joined, role failed (${result.role_error})`
      : 'joined'
    : `failed (${result.error})`;
  return `**${name}** (<#${result.guild_id}>): ${status}`;
}

function register_verify(client, config) {
  async function handle_verifypanel(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = interaction.guild;
    const role = interaction.options.getRole('role');
    const unverified = interaction.options.getRole('unverified');
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    const title = interaction.options.getString('title');
    const description = interaction.options.getString('description');

    if (unverified && unverified.id === role.id) {
      await interaction.editReply({ content: '**The unverified role and the member role must be different roles.**' });
      return;
    }

    const bot_member = guild.members.me;
    if (!bot_member?.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
      await interaction.editReply({
        content: '**Warning:** the bot needs the **Manage Roles** permission to give roles.',
      });
      return;
    }
    for (const target_role of [role, unverified].filter(Boolean)) {
      if (target_role.position >= bot_member.roles.highest.position) {
        await interaction.editReply({
          content: `**Warning:** the bot's role must sit above <@&${target_role.id}>. Move the bot role higher, then run the command again.`,
        });
        return;
      }
    }

    const settings = db.get_settings(guild.id);
    settings.member_role_id = role.id;
    if (unverified) settings.unverified_role_id = unverified.id;
    settings.verify_channel_id = channel.id;
    db.save_settings(settings);

    const payload = build_panel(client, guild, settings);
    if (title) payload.embeds[0].setTitle(title);
    if (description) payload.embeds[0].setDescription(description);

    try {
      await channel.send(payload);
    } catch (err) {
      await interaction.editReply({
        content: `Could not post the panel in <#${channel.id}>: ${err.message}`,
      });
      return;
    }

    await interaction.editReply({
      content: [
        `**Verification panel posted in <#${channel.id}>.**`,
        `**Member role (after verify):** <@&${role.id}>`,
        `**Unverified role (on join):** ${settings.unverified_role_id ? `<@&${settings.unverified_role_id}>` : '_not set_'}`,
        `**Verify link:** ${panel_url(guild.id)}`,
      ].join('\n'),
      allowedMentions: { parse: [] },
    });
  }

  async function handle_verifyconfig(interaction) {
    const settings = db.get_settings(interaction.guild.id);
    const role = settings.member_role_id ? `<@&${settings.member_role_id}>` : '_not set_';
    const unverified = settings.unverified_role_id ? `<@&${settings.unverified_role_id}>` : '_not set_';
    const channel = settings.verify_channel_id ? `<#${settings.verify_channel_id}>` : '_not set_';
    const backup_guild = settings.backup_guild_id
      ? client.guilds.cache.get(settings.backup_guild_id)?.name ?? settings.backup_guild_id
      : null;

    const embed = new EmbedBuilder()
      .setColor('#57F287')
      .setTitle('**Verification settings**')
      .addFields(
        { name: 'Member role', value: role, inline: true },
        { name: 'Unverified role', value: unverified, inline: true },
        { name: 'Panel channel', value: channel, inline: true },
        { name: 'Backup server', value: backup_guild ?? '_not set_', inline: true },
        { name: 'Min account age', value: `${settings.min_account_age_days} day(s)`, inline: true },
        { name: 'Verified accounts', value: String(db.count_accounts(interaction.guild.id)), inline: true },
        { name: 'Verify link', value: panel_url(interaction.guild.id) },
      )
      .setFooter({ text: 'Change roles, backup server and min age on the web dashboard.' });

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }

  async function handle_verified(interaction) {
    const accounts = db.list_accounts(interaction.guild.id).slice(0, 15);
    if (!accounts.length) {
      await interaction.reply({
        content: '**No verified accounts yet.** Post the panel with `/verifypanel`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const lines = accounts.map((a, i) => {
      const pulled = a.last_pull_at ? `<t:${Math.floor(a.last_pull_at / 1000)}:R>` : 'never';
      return `**${i + 1}.** ${a.global_name ?? a.username} (@${a.username}) · \`${a.user_id}\` · verified <t:${Math.floor(a.verified_at / 1000)}:R> · pulled: ${pulled}`;
    });
    const embed = new EmbedBuilder()
      .setColor('#57F287')
      .setTitle(`**Verified accounts — ${db.count_accounts(interaction.guild.id)} total**`)
      .setDescription(lines.join('\n').slice(0, 4000))
      .setFooter({ text: 'Full list + pull buttons on the web dashboard' });
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  async function handle_pull(interaction) {
    const user = interaction.options.getUser('user');
    const account = db.get_account(interaction.guild.id, user.id);
    if (!account) {
      await interaction.reply({
        content: `**${user.username} has no verified account on this server.**`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await pull_account(client, account).catch((err) => ({ ok: false, error: err.message, results: [] }));
    const lines = result.results.length ? result.results.map(result_line) : [`**Failed:** ${result.error}`];
    await interaction.editReply({
      content: [`**Pull — ${user.username}**`, ...lines].join('\n'),
      allowedMentions: { parse: [] },
    });
  }

  async function handle_pullall(interaction) {
    const total = db.count_accounts(interaction.guild.id);
    if (!total) {
      await interaction.reply({ content: '**No verified accounts to pull.**', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const summary = await pull_all(client, interaction.guild.id);
    const lines = [
      `**Pull all — done**`,
      `**Pulled:** ${summary.pulled} / ${summary.total}`,
      `**Failed:** ${summary.failed}`,
    ];
    if (summary.errors.length) {
      lines.push('', ...summary.errors.slice(0, 10).map((e) => `• ${e}`));
    }
    await interaction.editReply({ content: lines.join('\n').slice(0, 2000), allowedMentions: { parse: [] } });
  }

  // unverified role on join; verified members who rejoin get the member role back automatically
  client.on('guildMemberAdd', async (member) => {
    try {
      if (member.user?.bot) return;
      const settings = db.get_settings(member.guild.id);
      const account = db.get_account(member.guild.id, member.id);
      if (account && settings.member_role_id) {
        await member.roles.add(settings.member_role_id, 'verified member rejoined').catch(() => {});
        return;
      }
      if (settings.unverified_role_id && member.guild.roles.cache.has(settings.unverified_role_id)) {
        await member.roles.add(settings.unverified_role_id, 'unverified on join').catch((err) => {
          console.warn(`[verify] unverified role failed: ${err.message}`);
        });
      }
    } catch (err) {
      console.warn(`[verify] guildMemberAdd: ${err.message}`);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (!interaction.isChatInputCommand() || !interaction.guild) return;
      switch (interaction.commandName) {
        case 'verifypanel':
          return await handle_verifypanel(interaction);
        case 'verifyconfig':
          return await handle_verifyconfig(interaction);
        case 'verified':
          return await handle_verified(interaction);
        case 'pull':
          return await handle_pull(interaction);
        case 'pullall':
          return await handle_pullall(interaction);
        default:
          return;
      }
    } catch (err) {
      console.warn(`[verify] ${err.stack ?? err.message}`);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction
          .reply({ content: `**Error:** ${err.message}`, flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
    }
  });
}

module.exports = {
  register_verify,
  command_builders,
  pull_account,
  pull_all,
  can_manage,
  account_avatar_url,
  account_age_days,
  panel_url,
  build_panel,
};
