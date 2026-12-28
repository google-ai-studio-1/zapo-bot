import { proto } from 'zapo-js'

const MAX_TAG_LENGTH = 30
const TAG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ']*$/u

export default {
  name: 'gmt',
  description: 'Set your group member tag in this group',
  usage: '.gmt <tag> (inside a group, max 30 characters)',
  async execute(ctx) {
    if (!ctx.isGroup) {
      await ctx.reply('This command only works inside a group.')
      return
    }
    const tag = ctx.args.join(' ').trim().replace(/\s+/g, ' ')
    if (!tag) {
      await ctx.reply('Usage: .gmt <tag>')
      return
    }
    if ([...tag].length > MAX_TAG_LENGTH) {
      await ctx.reply('Member tags can be at most 30 characters.')
      return
    }
    if (!TAG_PATTERN.test(tag)) {
      await ctx.reply('Member tags cannot contain special characters, checkmarks, or links.')
      return
    }
    try {
      await ctx.client.message.send(ctx.chatJid, {
        protocolMessage: {
          type: proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE,
          memberLabel: {
            label: tag,
            labelTimestamp: Math.floor(Date.now() / 1000)
          }
        }
      }, {
        customNodes: [{
          tag: 'meta',
          attrs: {
            tag_reason: 'user_update',
            appdata: 'member_tag'
          }
        }]
      })
    } catch (error) {
      ctx.logger?.warn('setting group member tag failed', { message: error.message })
      await ctx.reply('Could not set your member tag (' + error.message + ').')
      return
    }
    await ctx.reply('Your member tag in this group is now "' + tag + '".')
  }
}
