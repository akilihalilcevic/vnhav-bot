// language: JavaScript, file: winner.js, runtime: Node 18+, target: Discord API v10
// winner-winner panel: one click grants the clicker 60s of proof-channel access, then relocks
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  MessageFlags,
  PermissionsBitField,
  OverwriteType,
} = require('discord.js');
const { log_winner_click } = require('./logs');

const UNLOCK_BUTTON_ID = 'winner:unlock';
const DEFAULT_SECONDS = 60;
const MAX_LINK_BUTTONS = 5;

// guildId:userId:channelId -> Timeout
const relockTimers = new Map();

function build_panel(client, config) {
  const winner = config.winner ?? {};
  const seconds = winner.unlockSeconds ?? DEFAULT_SECONDS;
  const channelCount = (winner.channelIds ?? []).length;

  const embed = new EmbedBuilder()
    .setColor(winner.color ?? '#57F287')
    .setAuthor({
      name: winner.authorName ?? 'VNHAX — PROOFS',
      iconURL: client.user?.displayAvatarURL({ size: 128 }),
    })
    .setTitle(`**${winner.title ?? 'WINNER WINNER PROOFS'}**`)
    .setDescription(
      winner.description ??
        `**Click ${winner.buttonLabel ?? 'SHOW ME VNHAX PROOF'} below to temporarily unlock the proof channels for ${seconds} seconds.**`,
    )
    .addFields(
      { name: '**UNLOCK TIME**', value: `**${seconds}s** ⏱`, inline: true },
      { name: '**WHO SEES IT**', value: '**Only you** 👤', inline: true },
      { name: '**CHANNELS**', value: `**${channelCount}** 📂`, inline: true },
    )
    .setFooter({ text: config.brandFooter })
    .setTimestamp();

  const icon = client.guilds.cache.get(config.guildId)?.iconURL({ size: 512 });
  if (icon) embed.setThumbnail(icon);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(UNLOCK_BUTTON_ID)
      .setLabel(winner.buttonLabel ?? 'SHOW ME VNHAX PROOF')
      .setEmoji(winner.buttonEmoji ?? '🔓')
      .setStyle(ButtonStyle.Success),
  );

  return { embeds: [embed], components: [row] };
}

async function target_channels(guild, config) {
  const out = [];
  for (const id of config.winner?.channelIds ?? []) {
    const channel = await guild.channels.fetch(id).catch(() => null);
    if (channel) out.push(channel);
  }
  return out;
}

function schedule_relock(guild, channelId, userId, seconds) {
  const key = `${guild.id}:${userId}:${channelId}`;
  const existing = relockTimers.get(key);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(async () => {
    relockTimers.delete(key);
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel) return;
    await channel.permissionOverwrites.delete(userId, 'proof access expired').catch(() => {});
  }, seconds * 1000);

  if (typeof timer.unref === 'function') timer.unref();
  relockTimers.set(key, timer);
}

function command_builders() {
  return [
    new SlashCommandBuilder()
      .setName('setupwinner')
      .setDescription('Post the winner-winner panel (owner only)')
      .setDefaultMemberPermissions(0)
      .setDMPermission(false)
      .addBooleanOption((option) =>
        option
          .setName('lock')
          .setDescription('Hide the proof channels from @everyone (default: true)')
          .setRequired(false),
      ),
  ];
}

function register_winner(client, config) {
  const winner = config.winner ?? {};
  const owner_id = winner.ownerId;
  const seconds = winner.unlockSeconds ?? DEFAULT_SECONDS;
  const can_send = winner.unlockedCanSend ?? false;

  async function unlock(interaction) {
    const guild = interaction.guild;
    const channels = await target_channels(guild, config);

    if (!channels.length) {
      await interaction.reply({
        content: '**No proof channels configured yet.** Add channel IDs to `winner.channelIds` in config.json.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const row = new ActionRowBuilder();
    for (const channel of channels.slice(0, MAX_LINK_BUTTONS)) {
      await channel.permissionOverwrites
        .edit(
          interaction.user,
          {
            ViewChannel: true,
            ReadMessageHistory: true,
            SendMessages: can_send,
          },
          { reason: `temporary proof access (${seconds}s)` },
        )
        .catch((err) => console.warn(`[winner] overwrite failed on ${channel.id}: ${err.message}`));

      schedule_relock(guild, channel.id, interaction.user.id, seconds);

      row.addComponents(
        new ButtonBuilder()
          .setLabel(channel.name.slice(0, 80))
          .setURL(`https://discord.com/channels/${guild.id}/${channel.id}`)
          .setStyle(ButtonStyle.Link),
      );
    }

    const until = Math.floor((Date.now() + seconds * 1000) / 1000);

    await interaction.reply({
      content: [
        `✅ **Access Granted!** These **${channels.length}** channel(s) are unlocked for **${seconds} seconds**.`,
        `🔒 Only **you** can see them. Relock <t:${until}:R>.`,
      ].join('\n'),
      components: row.components.length ? [row] : [],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });

    await log_winner_click(client, config, {
      user: interaction.user,
      channels,
      seconds,
    });
  }

  async function setup_winner(interaction) {
    if (interaction.user.id !== owner_id) {
      await interaction.reply({
        content: '**Only the VNHAX owner can run this.**',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lock = interaction.options.getBoolean('lock') ?? true;
    const channel = await interaction.guild.channels
      .fetch(winner.channelId)
      .catch(() => null);

    if (!channel || !channel.isTextBased()) {
      await interaction.reply({
        content: `Channel ${winner.channelId} not reachable.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await channel.send(build_panel(client, config));

    const locked = [];
    if (lock) {
      for (const target of await target_channels(interaction.guild, config)) {
        await target.permissionOverwrites
          .edit(interaction.guild.roles.everyone, { ViewChannel: false }, { reason: 'proof vault locked' })
          .catch((err) => console.warn(`[winner] lock failed on ${target.id}: ${err.message}`));
        locked.push(`<#${target.id}>`);
      }
    }

    await interaction.reply({
      content: [
        `**Panel posted in <#${winner.channelId}>.**`,
        locked.length ? `**Locked:** ${locked.join(' · ')}` : '**Lock skipped** — channels stay public.',
      ].join('\n'),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  // leftover per-member allows survive a crash; clear them so nobody keeps free access
  client.once('clientReady', async () => {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) return;

    for (const channel of await target_channels(guild, config)) {
      for (const [id, overwrite] of channel.permissionOverwrites.cache) {
        if (
          overwrite.type === OverwriteType.Member &&
          overwrite.allow.has(PermissionsBitField.Flags.ViewChannel)
        ) {
          await channel.permissionOverwrites.delete(id, 'stale proof access cleanup').catch(() => {});
        }
      }
    }
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isButton() && interaction.customId === UNLOCK_BUTTON_ID) {
        return await unlock(interaction);
      }
      if (interaction.isChatInputCommand() && interaction.commandName === 'setupwinner') {
        return await setup_winner(interaction);
      }
    } catch (err) {
      console.warn(`[winner] ${err.stack ?? err.message}`);
    }
  });
}

module.exports = { register_winner, build_panel, command_builders, UNLOCK_BUTTON_ID };
