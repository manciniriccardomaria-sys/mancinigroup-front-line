import { createHmac, timingSafeEqual } from 'node:crypto';
import access from './frontline-access.json' with { type: 'json' };

const frontlineEmails = new Set([...access.employees, ...access.admins].map(({ email }) => email));
const pairingWindowMs = 10 * 60 * 1000;
const normalizeEmail = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';

function proofSigner(secret) {
  function sign(value) {
    return createHmac('sha256', secret).update(value).digest('base64url');
  }

  return {
    create(data) {
      const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
      return `${encoded}.${sign(encoded)}`;
    },
    read(proof) {
      if (!proof || proof.length > 1024) return null;
      const match = /^([\w-]+)\.([\w-]{43})$/.exec(proof);
      if (!match) return null;
      const [, data, signature] = match;
      if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(data)))) return null;
      return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    },
    fingerprint(data) {
      return sign(JSON.stringify(data));
    },
  };
}

export async function authorizeSwitch({
  sourceAuth,
  destinationAuth,
  energiaIsSource,
  getEnergiaProfile,
  token,
  secret,
  receipt,
  challenge,
}) {
  const claims = await sourceAuth.verifyIdToken(token, true);
  const email = normalizeEmail(claims.email);
  if (!frontlineEmails.has(email) || claims.firebase.sign_in_provider === 'anonymous') return null;

  const [source, destination] = await Promise.all([
    sourceAuth.getUser(claims.uid),
    destinationAuth.getUserByEmail(email),
  ]);
  if (source.disabled || destination.disabled ||
      normalizeEmail(source.email) !== email || normalizeEmail(destination.email) !== email) {
    return null;
  }

  const [energia, frontline] = energiaIsSource ? [source, destination] : [destination, source];
  const profile = await getEnergiaProfile(energia.uid);
  if (profile?.active !== true || normalizeEmail(profile.email) !== email) return null;

  const signer = proofSigner(secret);
  const pair = signer.fingerprint([
    email, frontline.uid, frontline.tokensValidAfterTime, energia.uid, energia.tokensValidAfterTime,
  ]);
  const from = energiaIsSource ? 'energia' : 'frontline';
  const to = energiaIsSource ? 'frontline' : 'energia';

  if (challenge) {
    const pending = signer.read(challenge);
    if (pending?.type !== 'challenge' || pending.pair !== pair ||
        pending.target !== from || pending.expiresAt <= Date.now()) return null;

    return { receipt: signer.create({ type: 'receipt', pair }) };
  }

  const link = signer.read(receipt);
  if ((source.emailVerified && destination.emailVerified) || (link?.type === 'receipt' && link.pair === pair)) {
    return {
      uid: destination.uid,
      customToken: await destinationAuth.createCustomToken(destination.uid),
      receipt: signer.create({ type: 'receipt', pair }),
    };
  }

  return {
    uid: destination.uid,
    challenge: signer.create({ type: 'challenge', pair, target: to, expiresAt: Date.now() + pairingWindowMs }),
  };
}
