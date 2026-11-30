import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hashPassword, verifyPassword } from './password.ts'

test('bcrypt hashes round-trip and a missing hash does not match', async () => {
  const hash = await hashPassword('correct horse')
  assert.equal(hash.startsWith('$2'), true)
  assert.equal(await verifyPassword('correct horse', hash), true)
  assert.equal(await verifyPassword('nope', hash), false)
  assert.equal(await verifyPassword('correct horse', null), false)
})
