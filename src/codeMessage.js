import { randomUUID } from 'node:crypto'
import { proto } from 'zapo-js'

const BLOKS_VERSIONING_ID = 'b95615ba78ad09529ba5e8540450c3d35292592ccff1aaf72016b43cac22838b'

export const CodeHighlightType = {
  DEFAULT: 0,
  KEYWORD: 1,
  METHOD: 2,
  STRING: 3,
  NUMBER: 4,
  COMMENT: 5
}

const HIGHLIGHT_NAMES = ['DEFAULT', 'KEYWORD', 'METHOD', 'STRING', 'NUMBER', 'COMMENT']

const JAVASCRIPT_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends',
  'finally', 'for', 'from', 'function', 'get', 'if', 'import', 'in',
  'instanceof', 'let', 'new', 'of', 'return', 'set', 'static', 'super',
  'switch', 'this', 'throw', 'try', 'typeof', 'undefined', 'var', 'void',
  'while', 'yield', 'true', 'false', 'null'
])

const TOKEN_PATTERN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+|[\s\S])/g

export function tokenizeCode(code, language = 'javascript') {
  const keywords = language === 'javascript' || language === 'js' ? JAVASCRIPT_KEYWORDS : new Set()
  const blocks = []
  const push = (highlightType, codeContent) => {
    if (!codeContent) return
    const last = blocks[blocks.length - 1]
    if (last && last.highlightType === highlightType) {
      last.codeContent += codeContent
    } else {
      blocks.push({ highlightType, codeContent })
    }
  }
  const source = String(code ?? '')
  let index = 0
  for (const match of source.matchAll(TOKEN_PATTERN)) {
    if (match.index > index) push(CodeHighlightType.DEFAULT, source.slice(index, match.index))
    index = match.index + match[0].length
    if (match[1] !== undefined) {
      push(CodeHighlightType.COMMENT, match[1])
    } else if (match[2] !== undefined) {
      push(CodeHighlightType.STRING, match[2])
    } else if (match[3] !== undefined) {
      push(CodeHighlightType.NUMBER, match[3])
    } else if (match[4] !== undefined) {
      if (keywords.has(match[4])) {
        push(CodeHighlightType.KEYWORD, match[4])
      } else if (/^\s*\(/.test(source.slice(index))) {
        push(CodeHighlightType.METHOD, match[4])
      } else {
        push(CodeHighlightType.DEFAULT, match[4])
      }
    } else {
      push(CodeHighlightType.DEFAULT, match[5])
    }
  }
  if (index < source.length) push(CodeHighlightType.DEFAULT, source.slice(index))
  return blocks
}

export function buildCodeMessage(code, { language = 'javascript', title = '', botJid, responseId = randomUUID() } = {}) {
  const blocks = tokenizeCode(code, language)
  const sections = []
  const submessages = []
  if (title) {
    submessages.push({
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT,
      messageText: title
    })
    sections.push({
      __typename: 'GenAIUnifiedResponseSection',
      view_model: {
        __typename: 'GenAISingleLayoutViewModel',
        primitive: {
          __typename: 'GenAIMarkdownTextUXPrimitive',
          text: title,
          inline_entities: []
        }
      }
    })
  }
  submessages.push({
    messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_CODE,
    codeMetadata: {
      codeLanguage: language,
      codeBlocks: blocks
    }
  })
  sections.push({
    __typename: 'GenAIUnifiedResponseSection',
    view_model: {
      __typename: 'GenAISingleLayoutViewModel',
      primitive: {
        __typename: 'GenAICodeUXPrimitive',
        language,
        code_blocks: blocks.map((block) => ({
          content: block.codeContent,
          type: HIGHLIGHT_NAMES[block.highlightType] || 'DEFAULT'
        }))
      }
    }
  })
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
          submessages,
          unifiedResponse: {
            data: Buffer.from(JSON.stringify({ response_id: responseId, sections }), 'utf8')
          },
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
