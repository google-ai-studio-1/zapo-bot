export async function resolveMetaAiBotJid(client) {
  const bots = await client.bot.listBots()
  const bot = bots.find((entry) => entry.isDefault)
  return bot?.fbidJid ?? bot?.jid ?? null
}
