import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeSwitch } from './authorize-switch.js';
import access from './frontline-access.json' with { type: 'json' };

const email = access.employees[0].email;
const frontline = { uid: 'frontline-uid', email, emailVerified: false };
const energia = { uid: 'energia-uid', email, emailVerified: true };

function fixture({ energiaIsSource = false, front = {}, energy = {}, profile = {}, claimsEmail = email } = {}) {
  const minted = [];
  const users = [{ ...frontline, ...front }, { ...energia, ...energy }];
  const [source, destination] = energiaIsSource ? users.toReversed() : users;
  const input = {
    energiaIsSource,
    secret: 'test-secret',
    token: 'source-session',
    sourceAuth: {
      verifyIdToken: async (token, checkRevoked) => {
        assert.equal(token, 'source-session');
        assert.equal(checkRevoked, true);
        return { uid: source.uid, email: claimsEmail, firebase: { sign_in_provider: 'password' } };
      },
      getUser: async (uid) => {
        assert.equal(uid, source.uid);
        return source;
      },
    },
    destinationAuth: {
      getUserByEmail: async (lookupEmail) => {
        assert.equal(lookupEmail, email);
        return destination;
      },
      createCustomToken: async (uid) => {
        minted.push(uid);
        return 'destination-session';
      },
    },
    getEnergiaProfile: async (uid) => {
      assert.equal(uid, users[1].uid);
      return { active: true, email, ...profile };
    },
  };
  return { input, minted };
}

for (const energiaIsSource of [false, true]) {
  const sourceName = energiaIsSource ? 'Energia' : 'Frontline';
  const uid = energiaIsSource ? frontline.uid : energia.uid;

  test(`switches immediately from ${sourceName} when both accounts are already verified`, async () => {
    const { input, minted } = fixture({ energiaIsSource, front: { emailVerified: true } });
    const result = await authorizeSwitch(input);
    assert.deepEqual(minted, [uid]);
    assert.equal(result.uid, uid);
    assert.equal(result.customToken, 'destination-session');
    assert.ok(result.receipt);
  });

  test(`links existing sessions from ${sourceName} without changing email verification`, async () => {
    const source = fixture({ energiaIsSource });
    const destination = fixture({ energiaIsSource: !energiaIsSource });
    const pending = await authorizeSwitch(source.input);
    assert.equal(pending.uid, uid);
    assert.ok(pending.challenge);
    assert.deepEqual(source.minted, []);

    assert.equal(await authorizeSwitch({ ...source.input, challenge: pending.challenge }), null);
    assert.equal(await authorizeSwitch({ ...destination.input, challenge: pending.challenge + 'a' }), null);
    const { receipt } = await authorizeSwitch({ ...destination.input, challenge: pending.challenge });
    assert.ok(receipt);
    assert.deepEqual(destination.minted, []);

    assert.equal((await authorizeSwitch({ ...source.input, receipt })).uid, uid);
    assert.deepEqual(source.minted, [uid]);

    const revoked = fixture({ energiaIsSource, front: { tokensValidAfterTime: 'Thu, 01 Jan 2026 10:00:00 GMT' } });
    assert.ok((await authorizeSwitch({ ...revoked.input, receipt })).challenge);
    assert.deepEqual(revoked.minted, []);

    const wrongAccount = fixture({ energiaIsSource: !energiaIsSource, front: { uid: 'other-uid' } });
    assert.equal(await authorizeSwitch({ ...wrongAccount.input, challenge: pending.challenge }), null);
  });
}

test('rejects a revoked source session before minting a token', async () => {
  const { input, minted } = fixture();
  input.sourceAuth.verifyIdToken = async () => { throw new Error('revoked'); };
  await assert.rejects(() => authorizeSwitch(input), /revoked/);
  assert.deepEqual(minted, []);
});

for (const [name, overrides] of [
  ['disabled destination', { energy: { disabled: true } }],
  ['mismatched email', { energy: { email: 'other@example.com' } }],
  ['inactive Energia profile', { profile: { active: false } }],
  ['unapproved Frontline address', { claimsEmail: 'other@example.com' }],
]) {
  test(`rejects ${name} before minting a token`, async () => {
    const { input, minted } = fixture(overrides);
    assert.equal(await authorizeSwitch(input), null);
    assert.deepEqual(minted, []);
  });
}
