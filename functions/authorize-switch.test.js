import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeSwitch } from './authorize-switch.js';

const email = 'staff@example.com';

function fixture({ energiaIsSource = false, source = {}, destination = {}, profile = {}, allowedEmails = email } = {}) {
  const minted = [];
  const input = {
    energiaIsSource,
    allowedEmails,
    token: 'source-session',
    sourceAuth: {
      verifyIdToken: async (token, checkRevoked) => {
        assert.equal(token, 'source-session');
        assert.equal(checkRevoked, true);
        return { uid: 'source-uid', email, firebase: { sign_in_provider: 'password' } };
      },
      getUser: async (uid) => {
        assert.equal(uid, 'source-uid');
        return { uid, email, emailVerified: true, ...source };
      },
    },
    destinationAuth: {
      getUserByEmail: async (lookupEmail) => {
        assert.equal(lookupEmail, email);
        return { uid: 'destination-uid', email, emailVerified: true, ...destination };
      },
      createCustomToken: async (uid) => {
        minted.push(uid);
        return 'destination-session';
      },
    },
    getEnergiaProfile: async (uid) => {
      assert.equal(uid, energiaIsSource ? 'source-uid' : 'destination-uid');
      return { active: true, email, ...profile };
    },
  };
  return { input, minted };
}

for (const energiaIsSource of [false, true]) {
  test(`uses the destination UID with ${energiaIsSource ? 'Energia' : 'Frontline'} as source`, async () => {
    const { input, minted } = fixture({ energiaIsSource });
    assert.deepEqual(await authorizeSwitch(input), { uid: 'destination-uid', customToken: 'destination-session' });
    assert.deepEqual(minted, ['destination-uid']);
  });
}

test('rejects a revoked source session before minting a token', async () => {
  const { input, minted } = fixture();
  input.sourceAuth.verifyIdToken = async () => { throw new Error('revoked'); };
  await assert.rejects(() => authorizeSwitch(input), /revoked/);
  assert.deepEqual(minted, []);
});

for (const [name, overrides, expected] of [
  ['unverified source', { source: { emailVerified: false } }, { code: 'email-unverified' }],
  ['unverified destination', { destination: { emailVerified: false } }, { code: 'email-unverified' }],
  ['disabled destination', { destination: { disabled: true } }, null],
  ['mismatched email', { destination: { email: 'other@example.com' } }, null],
  ['inactive Energia profile', { profile: { active: false } }, null],
  ['non-enrolled address', { allowedEmails: 'other@example.com' }, null],
]) {
  test(`rejects ${name} before minting a token`, async () => {
    const { input, minted } = fixture(overrides);
    assert.deepEqual(await authorizeSwitch(input), expected);
    assert.deepEqual(minted, []);
  });
}
