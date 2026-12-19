// language: JavaScript, file: proof.js, runtime: Node 18+, target: Discord API v10
// /proof panel (horizontal), REVIEW modal, 3h per-member cooldown, /resetlimit
const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  SlashCommandBuilder,
  MessageFlags,
} = require('discord.js');
const { log_review } = require('./logs');
const { extract_image_url } = require('./media');

const REVIEW_BUTTON_ID = 'proof:review';
const REVIEW_MODAL_ID = 'proof:modal';
const FIELD_REVIEW = 'proof:text';
const FIELD_EXAMPLE = 'proof:example';
const FIELD_PRODUCT = 'proof:product';
const FIELD_RATING = 'proof:rating';

const PRODUCTS = ['BYPASS', 'HACK', 'IOS HACK', 'ANDROID HACK'];
const RATINGS = [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5];
const MAX_TEXT = 1000;

const DATA_DIR = path.join(__dirname, 'data');
const COOLDOWN_FILE = path.join(DATA_DIR, 'proof_cooldowns.json');

// ---------- cooldown store ----------

let cooldowns = load_cooldowns();

function load_cooldowns() {
  try {
    return JSON.parse(fs.readFileSync(COOLDOWN_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function save_cooldowns() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(COOLDOWN_FILE, JSON.stringify(cooldowns, null, 2));
  } catch (err) {
    console.warn(`[proof] cooldown save failed: ${err.message}`);
  }
}

function cooldown_key(scope, userId) {
  return `${scope}:${userId}`;
}

function cooldown_left(scope, userId, hours) {
  const until = (cooldowns[cooldown_key(scope, userId)] ?? 0) + hours * 3_600_000;
  return Math.max(0, until - Date.now());
}

// ---------- render helpers ----------

function star_bar(score, icons) {
  const full = Math.floor(score);
  const half = score - full >= 0.5 ? 1 : 0;
  const empty = Math.max(0, 5 - full - half);
  return `${icons.full.repeat(full)}${icons.half.repeat(half)}${icons.empty.repeat(empty)}`;
}

function rating_color(score, colors) {
  if (score >= 4.5) return colors.review_high ?? '#57F287';
  if (score >= 3) return colors.review_mid ?? '#FEE75C';
  return colors.review_low ?? '#ED4245';
}

function resolve_image(client, config) {
  const raw = (config.proof?.imageUrl ?? '').trim();
  if (/^https?:\/\//i.test(raw)) return { url: raw, files: [] };

  const file = path.join(__dirname, 'assets', raw || 'proof.png');
  if (fs.existsSync(file)) {
    return { url: `attachment://${path.basename(file)}`, files: [file] };
  }

  const guild = client.guilds.cache.get(config.guildId);
  const icon = guild?.iconURL({ size: 512 });
  return icon ? { url: icon, files: [] } : { url: null, files: [] };
}

function build_panel(client, config) {
  const proof = config.proof ?? {};
  const image = resolve_image(client, config);
  const hours = proof.cooldownHours ?? 3;

  const embed = new EmbedBuilder()
    .setColor(proof.color ?? '#57F287')
    .setAuthor({
      name: proof.authorName ?? 'VNHAX — PROOF',
      iconURL: client.user?.displayAvatarURL({ size: 128 }),
    })
    .setTitle(`**${proof.title ?? 'Are We a Legit?'}**`)
    .setDescription(
      [
        '**EVERY ORDER. EVERY BUYER. EVERY RATING.**',
        '**Real orders, real words — one place.**',
        '',
        '🛒 **Press REVIEW** → pick your product, rate us **0.5 – 5** and drop your proof.',
      ].join('\n'),
    )
    .addFields(
      {
        name: '**WHAT WE SELL**',
        value: '`BYPASS` · `HACK` · `IOS HACK` · `ANDROID HACK`',
        inline: true,
      },
      { name: '**RATING**', value: '**0.5 – 5.0** ⭐', inline: true },
      { name: '**LIMIT**', value: `**1 proof / ${hours}h**`, inline: true },
    )
    .setFooter({ text: config.brandFooter })
    .setTimestamp();

  if (image.url) embed.setThumbnail(image.url);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(REVIEW_BUTTON_ID)
      .setLabel(proof.buttonLabel ?? 'REVIEW')
      .setStyle(ButtonStyle.Success),
  );

  return { embeds: [embed], components: [row], files: image.files };
}

function build_review_modal(config) {
  const icons = config.stars ?? { full: '⭐', half: '⯨', empty: '☆' };

  return new ModalBuilder()
    .setCustomId(REVIEW_MODAL_ID)
    .setTitle(config.proof?.modalTitle ?? 'ADD REVIEW')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Review')
        .setDescription('Tell people about us — what you bought, how it went')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(FIELD_REVIEW)
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Fast delivery, worked first try, support answered in 2 minutes...')
            .setRequired(true)
            .setMaxLength(MAX_TEXT),
        ),
      new LabelBuilder()
        .setLabel('Examples')
        .setDescription('Screenshot, link or proof — optional')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(FIELD_EXAMPLE)
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('https://imgur.com/... or short text')
            .setRequired(false)
            .setMaxLength(MAX_TEXT),
        ),
      new LabelBuilder()
        .setLabel('Product')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId(FIELD_PRODUCT)
            .setPlaceholder('What did you buy?')
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(PRODUCTS.map((name) => ({ label: name, value: name }))),
        ),
      new LabelBuilder()
        .setLabel('Rating')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId(FIELD_RATING)
            .setPlaceholder('Rate us from 0.5 to 5')
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
              RATINGS.map((score) => ({
                label: `${star_bar(score, icons)}  ${score}/5`,
                value: String(score),
              })),
            ),
        ),
    );
}

function build_review_embed(review, config) {
  const icons = config.stars ?? { full: '⭐', half: '⯨', empty: '☆' };
  const stars = star_bar(review.score, icons);
  const avatar = review.user.displayAvatarURL({ size: 256 });
  const examples = review.example ? review.example.slice(0, MAX_TEXT) : '_No example attached_';
  const image = extract_image_url(review.example);

  const embed = new EmbedBuilder()
    .setColor(rating_color(review.score, config.colors ?? {}))
    .setAuthor({ name: `Review by ${review.user.username}`, iconURL: avatar })
    .setTitle(`**${stars}  ${review.score} / 5**`)
    .setThumbnail(avatar)
    .addFields(
      { name: '**PRODUCT**', value: `\`${review.product}\``, inline: true },
      { name: '**RATING**', value: `**${review.score} / 5**`, inline: true },
      { name: '**REVIEW**', value: review.text.slice(0, MAX_TEXT) },
      { name: '**EXAMPLES**', value: examples },
    )
    .setFooter({ text: config.brandFooter })
    .setTimestamp();

  if (image) embed.setImage(image);
  return embed;
}

// ---------- interaction handlers ----------

function register_proof(client, config) {
  const proof = config.proof ?? {};
  const owner_id = proof.ownerId;
  const scope = proof.channelId ?? 'proof';
  const limit_hours = proof.cooldownHours ?? 3;

  function limit_remaining(userId) {
    return cooldown_left(scope, userId, limit_hours);
  }

  async function deny_limit(interaction, left) {
    const until = Math.floor((Date.now() + left) / 1000);
    await interaction.reply({
      content: `**Slow down.** You already posted a proof. Next one unlocks <t:${until}:R> (<t:${until}:t>).`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  async function post_panel(interaction) {
    if (interaction.user.id !== owner_id) {
      await interaction.reply({
        content: '**Only the VNHAX owner can post this panel.**',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const channel = await interaction.client.channels.fetch(proof.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      await interaction.reply({
        content: `Channel ${proof.channelId} not reachable.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await channel.send(build_panel(client, config));
    await interaction.reply({
      content: `Panel posted in <#${proof.channelId}>.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function open_review_modal(interaction) {
    const left = limit_remaining(interaction.user.id);
    if (left > 0) return deny_limit(interaction, left);
    await interaction.showModal(build_review_modal(config));
  }

  async function submit_review(interaction) {
    const left = limit_remaining(interaction.user.id);
    if (left > 0) return deny_limit(interaction, left);

    const score = Number(interaction.fields.getStringSelectValues(FIELD_RATING)[0]);
    const product = interaction.fields.getStringSelectValues(FIELD_PRODUCT)[0];

    const embed = build_review_embed(
      {
        user: interaction.user,
        score,
        product,
        text: interaction.fields.getTextInputValue(FIELD_REVIEW),
        example: interaction.fields.getTextInputValue(FIELD_EXAMPLE).trim(),
      },
      config,
    );

    const channel = await interaction.client.channels.fetch(proof.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      await interaction.reply({
        content: '**Proof channel is not reachable, ping an admin.**',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const review_message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });

    cooldowns[cooldown_key(scope, interaction.user.id)] = Date.now();
    save_cooldowns();

    await log_review(client, config, {
      user: interaction.user,
      product,
      score,
      text: interaction.fields.getTextInputValue(FIELD_REVIEW),
      example: interaction.fields.getTextInputValue(FIELD_EXAMPLE).trim(),
      message: review_message,
    });

    const next = Math.floor((Date.now() + limit_hours * 3_600_000) / 1000);
    await interaction.reply({
      content: `**Review posted.** Next proof unlocks <t:${next}:R>.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function reset_limit(interaction) {
    if (interaction.user.id !== owner_id) {
      await interaction.reply({
        content: '**Only the VNHAX owner can reset limits.**',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const target = interaction.options.getUser('user', true);
    delete cooldowns[cooldown_key(scope, target.id)];
    save_cooldowns();

    await interaction.reply({
      content: `**Limit reset for <@${target.id}>.** They can post a proof now.`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        if (interaction.commandName === 'proof') return await post_panel(interaction);
        if (interaction.commandName === 'resetlimit') return await reset_limit(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId === REVIEW_BUTTON_ID) {
        return await open_review_modal(interaction);
      }
      if (interaction.isModalSubmit() && interaction.customId === REVIEW_MODAL_ID) {
        return await submit_review(interaction);
      }
    } catch (err) {
      console.warn(`[proof] ${err.stack ?? err.message}`);
    }
  });

  client.once('clientReady', async () => {
    console.log('[proof] ready · /proof + /resetlimit');
  });
}

function command_builders() {
  return [
    new SlashCommandBuilder()
      .setName('proof')
      .setDescription('Post the "Are We a Legit?" review panel (owner only)')
      .setDefaultMemberPermissions(0)
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName('resetlimit')
      .setDescription("Reset a member's proof cooldown (owner only)")
      .setDefaultMemberPermissions(0)
      .setDMPermission(false)
      .addUserOption((option) =>
        option.setName('user').setDescription('Member to reset').setRequired(true),
      ),
  ];
}

module.exports = {
  register_proof,
  build_panel,
  build_review_modal,
  build_review_embed,
  star_bar,
  cooldown_left,
  command_builders,
};
