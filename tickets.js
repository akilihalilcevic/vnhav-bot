// language: JavaScript, file: tickets.js, runtime: Node 18+, target: Discord API v10
// ticket panel: 3 buttons -> private channel for opener + staff roles, close with confirm
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  SlashCommandBuilder,
  MessageFlags,
  PermissionsBitField,
  ChannelType,
} = require('discord.js');
const { log_ticket_open, log_ticket_close } = require('./logs');

const OPEN_PREFIX = 'ticket:open:';
const SELECT_ID = 'ticket:select';
const CLOSE_BUTTON_ID = 'ticket:close';
const CONFIRM_CLOSE_ID = 'ticket:close:yes';
const CANCEL_CLOSE_ID = 'ticket:close:no';

const TYPES = {
  purchase: {
    label: 'PURCHASE',
    emoji: '🛒',
    prefix: 'purchase',
    hint: 'Buy BYPASS, HACK, IOS HACK or ANDROID HACK',
    blurb: 'Tell us which product you want — **BYPASS**, **HACK**, **IOS HACK** or **ANDROID HACK** — and your payment method.',
  },
  team: {
    label: 'JOIN TEAM',
    emoji: '👥',
    prefix: 'team',
    hint: 'Apply as developer, seller, support or designer',
    blurb: 'Tell us what you do — developer, seller, support, designer — and show previous work.',
  },
  question: {
    label: 'GENERAL QUESTION',
    emoji: '❓',
    prefix: 'question',
    hint: 'Ask anything about products, keys or delivery',
    blurb: 'Ask anything about products, keys, setup or delivery time.',
  },
};

// Mathematical bold serif — Latin + digits only, Arabic/punctuation untouched
function bold_serif(text) {
  return [...text]
    .map((ch) => {
      const code = ch.codePointAt(0);
      if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d400 + code - 65);
      if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d41a + code - 97);
      if (code >= 48 && code <= 57) return String.fromCodePoint(0x1d7ce + code - 48);
      return ch;
    })
    .join('');
}

function slug(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20) || 'user';
}

function select_row(config) {
  const tickets = config.tickets ?? {};
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(SELECT_ID)
      .setPlaceholder(tickets.placeholder ?? 'Choose a ticket type...')
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions(
        Object.entries(TYPES).map(([key, type]) => ({
          label: type.label,
          value: key,
          emoji: type.emoji,
          description: type.hint,
        })),
      ),
  );
}

function build_panel(client, config) {
  const tickets = config.tickets ?? {};

  const embed = new EmbedBuilder()
    .setColor(tickets.color ?? '#57F287')
    .setTitle(bold_serif(tickets.title ?? '・ VNHAX Cheats Ticket System'))
    .setDescription(bold_serif(tickets.description ?? ''))
    .setFooter({ text: tickets.footer ?? 'DEVELOPER: ! # INCLUDE </>' });

  const icon = client.guilds.cache.get(config.guildId)?.iconURL({ size: 512 });
  if (icon) embed.setThumbnail(icon);

  return { embeds: [embed], components: [select_row(config)] };
}

function ticket_embed(interaction, type, config) {
  const tickets = config.tickets ?? {};

  return new EmbedBuilder()
    .setColor(tickets.color ?? '#57F287')
    .setAuthor({
      name: `${type.label} TICKET`,
      iconURL: interaction.user.displayAvatarURL({ size: 128 }),
    })
    .setDescription(
      [
        `**Welcome** <@${interaction.user.id}> — staff has been notified.`,
        '',
        type.blurb,
        '',
        '**Do not ping staff twice.** Someone answers as soon as possible.',
        '**Only staff can close this ticket.**',
      ].join('\n'),
    )
    .addFields(
      { name: '**OPENED BY**', value: `<@${interaction.user.id}>`, inline: true },
      { name: '**TYPE**', value: `\`${type.label}\``, inline: true },
      { name: '**STAFF**', value: (tickets.supportRoleIds ?? []).map((id) => `<@&${id}>`).join(' ') || '—' },
    )
    .setFooter({ text: config.brandFooter })
    .setTimestamp();
}

function stamp(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function collect_transcript(channel, meta) {
  const messages = [];
  let before;

  while (messages.length < 1000) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    messages.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  messages.reverse();

  const humans = messages.filter((message) => !message.author.bot);
  const lines = [
    'VNHAX TICKET TRANSCRIPT',
    '=======================',
    `Ticket channel : #${channel.name}`,
    `Type           : ${meta.type}`,
    `Opened by      : ${meta.opener_id}`,
    `Closed by      : ${meta.closer}`,
    `Closed at      : ${stamp(Date.now())}`,
    `Messages       : ${humans.length}`,
    '',
    '-----------------------',
    '',
  ];

  for (const message of humans) {
    lines.push(`[${stamp(message.createdTimestamp)}] ${message.author.username} (${message.author.id})`);
    if (message.content) lines.push(message.content);
    for (const file of message.attachments.values()) {
      lines.push(`  -> attachment: ${file.name} (${file.url})`);
    }
    if (!message.content && message.attachments.size === 0) lines.push('  (no text)');
    lines.push('');
  }

  if (!humans.length) lines.push('(no messages)');

  return {
    text: lines.join('\n'),
    filename: `vnhav-ticket-${channel.name}-${Date.now()}.txt`,
    count: humans.length,
  };
}

function close_row() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(CLOSE_BUTTON_ID)
      .setLabel('CLOSE TICKET')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger),
  );
}

function confirm_row(ticketChannelId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${CONFIRM_CLOSE_ID}:${ticketChannelId}`)
      .setLabel('YES, DELETE')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`${CANCEL_CLOSE_ID}:${ticketChannelId}`)
      .setLabel('CANCEL')
      .setStyle(ButtonStyle.Secondary),
  );
}

function is_staff(member, config) {
  const ids = config.tickets?.supportRoleIds ?? [];
  return member.roles.cache.some((role) => ids.includes(role.id));
}

function find_open_ticket(guild, config, userId, typeKey) {
  const category = config.tickets?.categoryId;
  return guild.channels.cache.find(
    (channel) =>
      channel.parentId === category &&
      typeof channel.topic === 'string' &&
      channel.topic.includes(`opener:${userId}`) &&
      channel.topic.includes(`type:${typeKey}`),
  );
}

function command_builders() {
  return [
    new SlashCommandBuilder()
      .setName('ticketpanel')
      .setDescription('Post the VNHAX ticket panel (owner only)')
      .setDefaultMemberPermissions(0)
      .setDMPermission(false),
  ];
}

function register_tickets(client, config) {
  const tickets = config.tickets ?? {};
  const owner_id = tickets.ownerId;

  async function post_panel(interaction) {
    if (interaction.user.id !== owner_id) {
      await interaction.reply({
        content: '**Only the VNHAX owner can run this.**',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const channel = await interaction.guild.channels
      .fetch(tickets.channelId)
      .catch(() => null);

    if (!channel || !channel.isTextBased()) {
      await interaction.reply({
        content: `Channel ${tickets.channelId} not reachable.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await channel.send(build_panel(client, config));
    await interaction.reply({
      content: `**Ticket panel posted in <#${tickets.channelId}>.**`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  async function open_ticket(interaction, type_key) {
    const type = TYPES[type_key];
    const guild = interaction.guild;
    const existing = find_open_ticket(guild, config, interaction.user.id, type_key);

    if (existing) {
      await interaction.reply({
        content: `**You already have an open ${type.label} ticket:** <#${existing.id}>`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const reply = [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'AttachFiles',
      'EmbedLinks',
    ];

    const staff_reply = [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'AttachFiles',
      'EmbedLinks',
      'ManageMessages',
    ];

    let channel;
    try {
      channel = await guild.channels.create({
        name: `${type.prefix}-${slug(interaction.user.username)}`,
        type: ChannelType.GuildText,
        parent: tickets.categoryId ?? null,
        topic: `type:${type_key} opener:${interaction.user.id}`,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
          { id: interaction.user.id, allow: reply },
          { id: client.user.id, allow: staff_reply },
          ...(tickets.supportRoleIds ?? []).map((id) => ({ id, allow: staff_reply })),
        ],
      });
    } catch (err) {
      await interaction.reply({
        content: `**Could not create the ticket channel:** ${err.message}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const panel = guild.channels.cache.get(tickets.channelId);
    if (panel) {
      await channel.setPosition(panel.position + 1).catch(() => {});
    }

    await channel.send({
      content: [
        `<@${interaction.user.id}>`,
        ...(tickets.supportRoleIds ?? []).map((id) => `<@&${id}>`),
      ].join(' '),
      embeds: [ticket_embed(interaction, type, config)],
      components: [close_row()],
    });

    await log_ticket_open(client, config, {
      user: interaction.user,
      type,
      channel,
      guild,
    });

    await interaction.reply({
      content: `**Ticket opened:** <#${channel.id}>`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  async function ask_close(interaction) {
    const member = interaction.member;
    const allowed =
      is_staff(member, config) ||
      member.permissions.has(PermissionsBitField.Flags.ManageChannels);

    if (!allowed) {
      await interaction.reply({
        content: '**Only VNHAX staff can close tickets.** Wait for a staff member.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply({
      content: '**Close this ticket?** The channel is deleted permanently.',
      components: [confirm_row(interaction.channelId)],
      flags: MessageFlags.Ephemeral,
    });
  }

  async function confirm_close(interaction) {
    const [, , , channel_id] = interaction.customId.split(':');
    const member = interaction.member;
    const allowed =
      is_staff(member, config) ||
      member.permissions.has(PermissionsBitField.Flags.ManageChannels);

    if (!allowed || channel_id !== interaction.channelId) {
      await interaction.reply({
        content: '**Only VNHAX staff can close tickets.**',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply({
      content: '**Closing ticket — building transcript...**',
      flags: MessageFlags.Ephemeral,
    });

    const opener_id = interaction.channel.topic?.match(/opener:(\d+)/)?.[1];
    const type = interaction.channel.topic?.match(/type:(\w+)/)?.[1] ?? 'unknown';

    const transcript = await collect_transcript(interaction.channel, {
      type,
      opener_id,
      closer: `${interaction.user.username} (${interaction.user.id})`,
    });

    await log_ticket_close(client, config, {
      closer: interaction.user,
      channel: interaction.channel,
      opener_id,
      guild: interaction.guild,
      transcript,
    });

    await interaction.channel.delete(`ticket closed by ${interaction.user.tag}`).catch(() => {});
  }

  async function cancel_close(interaction) {
    await interaction.update({
      content: '**Cancelled — ticket stays open.**',
      components: [],
    });
  }

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isChatInputCommand() && interaction.commandName === 'ticketpanel') {
        return await post_panel(interaction);
      }
      if (interaction.isStringSelectMenu() && interaction.customId === SELECT_ID) {
        await open_ticket(interaction, interaction.values[0]);
        await interaction.message
          .edit({ components: [select_row(config)] })
          .catch(() => {});
        return;
      }
      if (interaction.isButton()) {
        if (interaction.customId.startsWith(OPEN_PREFIX)) {
          return await open_ticket(interaction, interaction.customId.slice(OPEN_PREFIX.length));
        }
        if (interaction.customId === CLOSE_BUTTON_ID) return await ask_close(interaction);
        if (interaction.customId.startsWith(`${CONFIRM_CLOSE_ID}:`)) return await confirm_close(interaction);
        if (interaction.customId.startsWith(`${CANCEL_CLOSE_ID}:`)) return await cancel_close(interaction);
      }
    } catch (err) {
      console.warn(`[tickets] ${err.stack ?? err.message}`);
    }
  });
}

module.exports = { register_tickets, build_panel, command_builders, bold_serif };
