import assert from 'node:assert/strict'
import { WA_DISCONNECT_REASONS } from 'zapo-js'
import { isRetryableConnectError, shouldRetryDisconnect } from '../src/connectPolicy.js'

const permanent = [
  WA_DISCONNECT_REASONS.FAILURE_BANNED,
  WA_DISCONNECT_REASONS.FAILURE_NOT_AUTHORIZED,
  WA_DISCONNECT_REASONS.FAILURE_LOCKED,
  WA_DISCONNECT_REASONS.FAILURE_CLIENT_TOO_OLD,
  WA_DISCONNECT_REASONS.FAILURE_BAD_USER_AGENT,
  WA_DISCONNECT_REASONS.STREAM_ERROR_DEVICE_REMOVED,
  WA_DISCONNECT_REASONS.STREAM_ERROR_FORCE_LOGOUT,
  WA_DISCONNECT_REASONS.STREAM_ERROR_REPLACED,
  WA_DISCONNECT_REASONS.PRIMARY_IDENTITY_KEY_CHANGE,
  WA_DISCONNECT_REASONS.CLIENT_DISCONNECTED
]
for (const reason of permanent) {
  assert.equal(shouldRetryDisconnect(reason), false, reason + ': expected no retry for a dead session')
}

const transient = [
  WA_DISCONNECT_REASONS.FAILURE_SERVICE_UNAVAILABLE,
  WA_DISCONNECT_REASONS.STREAM_ERROR_OTHER,
  WA_DISCONNECT_REASONS.STREAM_ERROR_ACK,
  WA_DISCONNECT_REASONS.STREAM_ERROR_XML_NOT_WELL_FORMED,
  WA_DISCONNECT_REASONS.COMMS_STOPPED
]
for (const reason of transient) {
  assert.equal(shouldRetryDisconnect(reason), true, reason + ': expected a retry for a transient disconnect')
}
assert.equal(shouldRetryDisconnect(undefined), true, 'unknown reason: expected a retry')
assert.equal(shouldRetryDisconnect('something_new'), true, 'unknown reason: expected a retry')

assert.equal(isRetryableConnectError(new Error('comms connection timeout after 10000ms')), true, 'timeout: expected a retry')
assert.equal(isRetryableConnectError(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED' })), true, 'refused: expected a retry')
assert.equal(isRetryableConnectError(Object.assign(new Error('getaddrinfo ENOTFOUND web.whatsapp.com'), { code: 'ENOTFOUND' })), true, 'dns: expected a retry')
assert.equal(isRetryableConnectError(new Error('socket open failed')), true, 'socket: expected a retry')
assert.equal(isRetryableConnectError(new Error('start comms superseded by newer lifecycle')), false, 'superseded: expected no retry')
assert.equal(isRetryableConnectError(new Error('comms not started')), false, 'not started: expected no retry')
assert.equal(isRetryableConnectError(new Error('not authorized')), false, 'auth: expected no retry')
assert.equal(isRetryableConnectError(null), false, 'null: expected no retry')

console.log('connect policy tests passed')
