import { randomUUID } from 'node:crypto'
import { proto } from 'zapo-js'

const BLOKS_VERSIONING_ID = 'b95615ba78ad09529ba5e8540450c3d35292592ccff1aaf72016b43cac22838b'

export function isHtmlDocument(document) {
  if (!document || typeof document !== 'object') return false
  const mimetype = typeof document.mimetype === 'string'
    ? document.mimetype.split(';')[0].trim().toLowerCase()
    : ''
  if (mimetype === 'text/html') return true
  const fileName = typeof document.fileName === 'string' ? document.fileName.trim().toLowerCase() : ''
  return fileName.endsWith('.html')
}

export function buildHtmlMessage(html, fallbackText, botJid, responseId = randomUUID()) {
  const unified = {
    response_id: responseId,
    sections: [
      {
        __typename: 'GenAIUnifiedResponseSection',
        view_model: {
          __typename: 'GenAISingleLayoutViewModel',
          primitive: {
            __typename: 'FOAHtmlPrimitiveDemoDONOTUSE',
            trusted_sources: [],
            payload: String(html ?? '').trim()
          }
        }
      }
    ]
  }
  return {
    messageContextInfo: {
      botMetadata: {
        pluginMetadata: {},
        botRenderingConfigMetadata: {
          bloksVersioningId: BLOKS_VERSIONING_ID,
          pixelDensity: 2
        }
      }
    },
    botForwardedMessage: {
      message: {
        richResponseMessage: {
          messageType: proto.AIRichResponseMessageType.AI_RICH_RESPONSE_TYPE_STANDARD,
          submessages: [
            {
              messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT,
              messageText: fallbackText
            }
          ],
          unifiedResponse: { data: Buffer.from(JSON.stringify(unified), 'utf8') },
          contextInfo: {
            isForwarded: true,
            forwardingScore: 1,
            forwardOrigin: proto.ContextInfo.ForwardOrigin.META_AI,
            forwardedAiBotMessageInfo: { botJid }
          }
        }
      }
    }
  }
}

export function buildHtmlEditMessage(originalMessage, chatJid, messageId) {
  return {
    botForwardedMessage: {
      message: {
        protocolMessage: {
          key: {
            remoteJid: chatJid,
            fromMe: true,
            id: messageId
          },
          type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
          editedMessage: originalMessage
        }
      }
    }
  }
}
