'use strict';

async function handleUpdate(update, { config, store }) {
  const message = update && update.message;

  if (
    !message ||
    typeof message.text !== 'string' ||
    !message.from ||
    message.from.is_bot
  ) {
    return null;
  }

  const command = message.text
    .trim()
    .split(/\s+/)[0]
    .split('@')[0]
    .toLowerCase();

  if (!['/start', '/earn', '/balance', '/referrals'].includes(command)) {
    return null;
  }

  if (!message.chat || message.chat.type !== 'private') {
    return command === '/start'
      ? reply(message, 'Open Oceanworkers in a private chat with the bot.')
      : null;
  }

  const user = message.from;

  const account = await store.findOrCreateByTelegramId(
    user.id,
    user
  );

  const appUrl = config.publicUrl
    ? `${config.publicUrl}/`
    : null;

  const appKeyboard = appUrl
    ? [[{
        text: '🌊 Open Oceanworkers',
        web_app: { url: appUrl }
      }]]
    : undefined;

  if (command === '/start') {
    const startText =
      'Welcome to Oceanworkers 🌊\n\n' +
      'Explore the Reef, discover tasks in the Dive and collect Pearls.\n\n' +
      'Your underwater economy starts here.';

    return reply(message, startText, appKeyboard);
  }

  if (command === '/balance') {
    const wallet = await store.getWallet(account.id);

    return reply(
      message,
      `Your balance: ${wallet.balanceMicro / 1000000} Pearls`,
      appKeyboard
    );
  }

  if (command === '/referrals') {
    const stats = await store.getReferralStats(account.id);

    return reply(
      message,
      `You have invited ${stats.total} Oceanworkers.`,
      appKeyboard
    );
  }

  if (command === '/earn') {
    if (!config.moonetix.enabled) {
      return reply(
        message,
        'The external offerwall is not configured yet. You can still explore available tasks in Oceanworkers.',
        appKeyboard
      );
    }

    if (!account.age_confirmed_at) {
      return reply(
        message,
        'Open Oceanworkers and complete the age confirmation before accessing the offerwall.',
        appKeyboard
      );
    }

    const { buildWallLink } = require('./moonetix');

    const link = buildWallLink({
      appId: config.moonetix.appId,
      linkSalt: config.moonetix.linkSalt,
      userId: String(account.id),
      subs: { sub1: 'telegram_bot' }
    });

    return reply(
      message,
      'Your personal offerwall link is ready.',
      [[{
        text: 'Open offerwall',
        url: link
      }]]
    );
  }

  return null;
}

function reply(message, text, keyboard) {
  const result = {
    method: 'sendMessage',
    chat_id: message.chat.id,
    text
  };

  if (keyboard) {
    result.reply_markup = {
      inline_keyboard: keyboard
    };
  }

  return result;
}

module.exports = { handleUpdate };
