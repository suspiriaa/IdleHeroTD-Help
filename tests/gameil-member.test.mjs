// GameIl member: whether a Type::name of an assembly is a method, a field or nothing, so a new name a
// person confirmed for a moved ref can be checked against the new build. Runs on the il-map fixture.
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMapFixture, runGameIl } from '../scripts/pipeline/tools.mjs'

async function memberKind(name) {
  const { stdout } = await runGameIl(['member', '--assembly', await buildMapFixture('New'), '--name', name])
  return JSON.parse(stdout)
}

test('member tells a method, a field and a name the assembly lacks apart', async () => {
  assert.deepEqual(await memberKind('ab::ac'), { name: 'ab::ac', kind: 'method' })
  assert.deepEqual(await memberKind('ab::score'), { name: 'ab::score', kind: 'field' })
  assert.deepEqual(await memberKind('ab::nothing'), { name: 'ab::nothing', kind: 'none' })
  assert.deepEqual(await memberKind('zz::ac'), { name: 'zz::ac', kind: 'none' })
})
