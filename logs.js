// language: JavaScript, file: logs.js, runtime: Node 18+, target: Discord API v10
// message / ticket / winner / proof logging into four dedicated channels
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  AuditLogEvent,
  PermissionsBitField,
} = require('discord.js');
const { extract_image_url } = require('./media');

const MAX_TEXT = 3800;
const MAX_FIELD = 1000;

async function send_log(client, channelId, payload, label) {
  if (!channelId) return false;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    console.warn(`[logs] ${label}: channel ${channelId} unreachable (is the bot in that server?)`);
    return false;
  }
  try {
    await channel.send(payload);
    return true;
  } catch (err) {
    console.warn(`[logs] ${label}: send failed — ${err.message}`);
    return false;
  }
}

function jump_row(message) {
  if (!message.guildId) return null;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Jump to message')
      .setURL(`https://discord.com/channels/${message.guildId}/${message.channelId}/${message.id}`)
      .setStyle(ButtonStyle.Link),
  );
}

function attachments_field(message) {
  const files = [...message.attachments.values()];
  if (!files.length) return null;

  return {
    name: `**ATTACHMENTS (${files.length})**`,
    value: files
      .map((file) => {
        const kind = (file.contentType ?? '').split('/')[0] || 'file';
        return `• [${file.name}](${file.url}) · ${kind} · ${Math.round(file.size / 1024)}kb`;
      })
      .join('\n')
      .slice(0, MAX_FIELD),
  };
}

function message_embed(message, opts) {
  const embed = new EmbedBuilder()
    .setColor(opts.color)
    .setAuthor({
      name: `${opts.prefix}${message.author.username} (${message.author.id})`,
      iconURL: message.author.displayAvatarURL({ size: 128 }),
    })
    .setDescription(message.content ? message.content.slice(0, MAX_TEXT) : '_No text — attachment only_')
    .addFields(
      { name: '**CHANNEL**', value: `<#${message.channelId}>`, inline: true },
      { name: '**MESSAGE ID**', value: `\`${message.id}\``, inline: true },
    )
    .setTimestamp(message.createdTimestamp);

  const files = [...message.attachments.values()];
  const first_image = files.find((file) => (file.contentType ?? '').startsWith('image/'));
  if (first_image) embed.setImage(first_image.url);

  const field = attachments_field(message);
  if (field) embed.addFields(field);

  return embed;
}

function ticket_topic(channel) {
  if (typeof channel.topic !== 'string') return null;
  const type = channel.topic.match(/type:(\w+)/)?.[1];
  const opener = channel.topic.match(/opener:(\d+)/)?.[1];
  if (!type || !opener) return null;
  return { type, opener };
}

function is_ticket_channel(channel) {
  return Boolean(ticket_topic(channel));
}

async function find_role_executor(guild, target_id) {
  try {
    if (!guild.members.me?.permissions.has(PermissionsBitField.Flags.ViewAuditLog)) return null;
    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberRoleUpdate, limit: 5 });
    const entry = logs.entries.find(
      (e) => e.targetId === target_id && Date.now() - e.createdTimestamp < 15_000,
    );
    return entry?.executor ?? null;
  } catch {
    return null;
  }
}

function register_loggers(client, config) {
  const logs = config.logs ?? {};
  const watched = new Set(logs.watchChannels ?? []);

  client.on('messageCreate', async (message) => {
    try {
      if (!message.guild || message.author?.bot) return;

      if (watched.has(message.channelId)) {
        await send_log(
          client,
          logs.messageChannelId,
          {
            embeds: [message_embed(message, { color: '#5865F2', prefix: '' })],
            components: [jump_row(message)].filter(Boolean),
          },
          'message',
        );
      }

      const topic = ticket_topic(message.channel);
      if (topic) {
        await send_log(
          client,
          logs.ticketChannelId,
          {
            embeds: [
              message_embed(message, {
                color: '#FEE75C',
                prefix: '',
              }).setFooter({ text: `Ticket ${topic.type} · opener ${topic.opener}` }),
            ],
            components: [jump_row(message)].filter(Boolean),
          },
          'ticket-message',
        );
      }
    } catch (err) {
      console.warn(`[logs] messageCreate: ${err.message}`);
    }
  });

  client.on('messageDelete', async (message) => {
    try {
      if (!message.guild || message.author?.bot) return;

      const target = message.partial ? await message.fetch().catch(() => null) : message;
      if (!target) return;
      if (target.author?.bot) return;

      const is_watched = watched.has(target.channelId);
      const topic = ticket_topic(target.channel);

      const embed = message_embed(target, { color: '#ED4245', prefix: 'DELETED · ' })
        .setTitle('**MESSAGE DELETED**');

      const destination = !is_watched && topic ? logs.ticketChannelId : logs.messageChannelId;

      await send_log(
        client,
        destination,
        { embeds: [embed], components: [] },
        'message-delete',
      );
    } catch (err) {
      console.warn(`[logs] messageDelete: ${err.message}`);
    }
  });

  // role add / remove log — executor resolved from the audit log when the bot has View Audit Log
  client.on('guildMemberUpdate', async (old_member, new_member) => {
    try {
      if (!new_member.guild || new_member.user?.bot) return;
      const added = new_member.roles.cache.filter((role) => !old_member.roles.cache.has(role.id));
      const removed = old_member.roles.cache.filter((role) => !new_member.roles.cache.has(role.id));
      if (!added.size && !removed.size) return;

      const executor = await find_role_executor(new_member.guild, new_member.id);
      const lines = [];
      if (added.size) lines.push(`**Added:** ${added.map((r) => `<@&${r.id}>`).join(' ')}`);
      if (removed.size) lines.push(`**Removed:** ${removed.map((r) => `<@&${r.id}>`).join(' ')}`);

      const embed = new EmbedBuilder()
        .setColor(added.size ? '#57F287' : '#ED4245')
        .setAuthor({
          name: `${new_member.user.username} (${new_member.id})`,
          iconURL: new_member.user.displayAvatarURL({ size: 128 }),
        })
        .setTitle('**MEMBER ROLES UPDATED**')
        .setDescription(lines.join('\n'))
        .addFields(
          { name: '**MEMBER**', value: `<@${new_member.id}>`, inline: true },
          { name: '**BY**', value: executor ? `${executor.username} (${executor.id})` : 'Unknown (bot needs View Audit Log)', inline: true },
        )
        .setFooter({ text: new_member.guild.name })
        .setTimestamp();

      await send_log(client, logs.messageChannelId, { embeds: [embed] }, 'role-update');
    } catch (err) {
      console.warn(`[logs] guildMemberUpdate: ${err.message}`);
    }
  });
}

async function log_ticket_open(client, config, { user, type, channel, guild }) {
  const embed = new EmbedBuilder()
    .setColor('#57F287')
    .setAuthor({ name: `${user.username} (${user.id})`, iconURL: user.displayAvatarURL({ size: 128 }) })
    .setTitle('**TICKET OPENED**')
    .addFields(
      { name: '**MEMBER**', value: `<@${user.id}>`, inline: true },
      { name: '**TYPE**', value: `\`${type.label}\``, inline: true },
      { name: '**CHANNEL**', value: `<#${channel.id}>`, inline: true },
    )
    .setFooter({ text: `${guild.name} · ${guild.id}` })
    .setTimestamp();

  await send_log(
    client,
    config.logs?.ticketChannelId,
    {
      embeds: [embed],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel('Open ticket channel')
            .setURL(`https://discord.com/channels/${guild.id}/${channel.id}`)
            .setStyle(ButtonStyle.Link),
        ),
      ],
    },
    'ticket-open',
  );
}

async function log_ticket_close(client, config, { closer, channel, opener_id, guild, transcript }) {
  const embed = new EmbedBuilder()
    .setColor('#ED4245')
    .setAuthor({
      name: `${closer.username} (${closer.id})`,
      iconURL: closer.displayAvatarURL({ size: 128 }),
    })
    .setTitle('**TICKET CLOSED**')
    .addFields(
      { name: '**CLOSED BY**', value: `<@${closer.id}>`, inline: true },
      { name: '**OPENER**', value: opener_id ? `<@${opener_id}>` : '—', inline: true },
      { name: '**CHANNEL**', value: `#${channel.name}`, inline: true },
    )
    .setFooter({ text: `${guild.name} · ${guild.id}` })
    .setTimestamp();

  const payload = { embeds: [embed] };

  if (transcript?.text) {
    payload.files = [
      new AttachmentBuilder(Buffer.from(transcript.text, 'utf8'), {
        name: transcript.filename ?? `transcript-${channel.name}.txt`,
      }),
    ];
    embed.setDescription(
      `**${transcript.count ?? 0} message(s)** saved to \`${payload.files[0].name}\` — full log below.`,
    );
  }

  await send_log(client, config.logs?.ticketChannelId, payload, 'ticket-close');

  // the same conversation as readable chat text, not just a file
  if (transcript?.text) {
    for (const group of chunk_embeds(transcript.text)) {
      await send_log(
        client,
        config.logs?.ticketChannelId,
        { embeds: group },
        'ticket-transcript',
      );
    }
  }
}

function chunk_embeds(text, chunk_size = 3900) {
  const lines = text.split('\n');
  const chunks = [];
  let current = '';

  for (const line of lines) {
    if (current.length + line.length + 1 > chunk_size) {
      chunks.push(current);
      current = '';
    }
    current += `${line}\n`;
  }
  if (current.trim()) chunks.push(current);

  // Discord caps the whole message at 6000 characters across every embed
  const groups = [];
  let group = [];
  let total = 0;

  for (let i = 0; i < chunks.length; i++) {
    const body = chunks[i].slice(0, 4000);

    if (group.length >= 10 || total + body.length > 5800) {
      groups.push(group);
      group = [];
      total = 0;
    }

    group.push(
      new EmbedBuilder()
        .setColor('#2B2D31')
        .setDescription(body)
        .setFooter({ text: `Transcript part ${i + 1}/${chunks.length}` }),
    );
    total += body.length;
  }

  if (group.length) groups.push(group);
  return groups;
}

async function log_winner_click(client, config, { user, channels, seconds }) {
  const embed = new EmbedBuilder()
    .setColor('#57F287')
    .setAuthor({ name: `${user.username} (${user.id})`, iconURL: user.displayAvatarURL({ size: 128 }) })
    .setTitle('**WINNER UNLOCK CLICKED**')
    .setDescription(
      [
        `**MEMBER:** <@${user.id}>`,
        `**UNLOCKED:** ${channels.map((c) => `<#${c.id}>`).join(' · ') || '—'}`,
        `**DURATION:** ${seconds}s`,
      ].join('\n'),
    )
    .setFooter({ text: 'Unlocks auto-relock after the timer' })
    .setTimestamp();

  await send_log(client, config.logs?.winnerChannelId, { embeds: [embed] }, 'winner');
}

async function log_review(client, config, { user, product, score, text, example, message }) {
  const embed = new EmbedBuilder()
    .setColor('#EB459E')
    .setAuthor({ name: `${user.username} (${user.id})`, iconURL: user.displayAvatarURL({ size: 128 }) })
    .setTitle(`**PROOF POSTED — ${score}/5**`)
    .addFields(
      { name: '**PRODUCT**', value: `\`${product}\``, inline: true },
      { name: '**RATING**', value: `**${score} / 5**`, inline: true },
      { name: '**REVIEW**', value: String(text).slice(0, MAX_FIELD) },
      { name: '**EXAMPLES**', value: (example || '_none_').slice(0, MAX_FIELD) },
    )
    .setTimestamp();

  const review_image = extract_image_url(example);
  if (review_image) embed.setImage(review_image);

  const row = message
    ? new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setLabel('Open proof message')
          .setURL(
            `https://discord.com/channels/${message.guildId}/${message.channelId}/${message.id}`,
          )
          .setStyle(ButtonStyle.Link),
      )
    : null;

  await send_log(
    client,
    config.logs?.proofChannelId,
    { embeds: [embed], components: row ? [row] : [] },
    'proof',
  );
}

module.exports = {
  register_loggers,
  log_ticket_open,
  log_ticket_close,
  log_winner_click,
  log_review,
  is_ticket_channel,
  chunk_embeds,
};
