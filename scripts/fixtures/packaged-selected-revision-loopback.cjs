// Preloaded only into the test MCP process. Keep its real HTTP client and response parser.
'use strict'
const assert = require('node:assert/strict')
const { appendFileSync, writeFileSync } = require('node:fs')
const { Socket } = require('node:net')

const endpoint = new URL(process.env.QA_SELECTED_REVISION_ENDPOINT)
const audit = process.env.QA_SELECTED_REVISION_NETWORK_AUDIT
assert.equal(endpoint.hostname, '127.0.0.1')
assert.equal(endpoint.protocol, 'http:')
assert(endpoint.port)
const connect = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  // net.connect(options) can pass an already normalized [options, callback] tuple.
  const input = Array.isArray(args[0]) ? args[0] : args
  const options = typeof input[0] === 'object' ? input[0] : { port: input[0], host: input[1] }
  if (options?.host !== endpoint.hostname || Number(options.port) !== Number(endpoint.port) || options.path) {
    appendFileSync(audit, 'blocked\n')
    throw new Error('Selected-revision QA allows only its own loopback socket.')
  }
  appendFileSync(audit, 'loopback\n')
  return connect.apply(this, args)
}
writeFileSync(audit, 'ready\n', { flag: 'wx' })
