import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { defineString } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { authorizeSwitch } from './authorize-switch.js';

const frontlineOrigin = 'https://frontline.mancinigroup.org';
const energiaOrigin = 'https://energia.mancinigroup.org';
const frontlineSigner = defineString('APP_SWITCH_FRONTLINE_SIGNER');
const energiaSigner = defineString('APP_SWITCH_ENERGIA_SIGNER');
const runtimeAccount = defineString('APP_SWITCH_RUNTIME_ACCOUNT');
// Explicitly enroll shared profiles, in addition to the authorizations in each app.
const allowedEmails = defineString('APP_SWITCH_ALLOWED_EMAILS');

let apps;
function firebaseApps() {
  apps ??= {
    frontline: initializeApp({
      credential: applicationDefault(),
      projectId: 'gen-lang-client-0773217916',
      serviceAccountId: frontlineSigner.value(),
    }, 'frontline'),
    energia: initializeApp({
      credential: applicationDefault(),
      projectId: 'mancinigroup-energia',
      serviceAccountId: energiaSigner.value(),
    }, 'energia'),
  };
  return apps;
}

const authDenials = new Set([
  'auth/argument-error',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/invalid-id-token',
  'auth/user-disabled',
  'auth/user-not-found',
]);

export const exchangeAppSession = onRequest({
  region: 'europe-west1',
  serviceAccount: runtimeAccount,
  invoker: 'public',
  maxInstances: 2,
}, async (req, res) => {
  const origin = req.get('origin');
  if (origin !== frontlineOrigin && origin !== energiaOrigin) {
    res.sendStatus(403);
    return;
  }
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Vary', 'Origin');
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'Authorization');
    res.sendStatus(204);
    return;
  }
  if (req.method !== 'POST') {
    res.sendStatus(405);
    return;
  }

  const token = req.get('authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1];
  if (!token) {
    res.sendStatus(401);
    return;
  }

  try {
    const { frontline, energia } = firebaseApps();
    const energiaIsSource = origin === energiaOrigin;
    const [source, destination] = energiaIsSource ? [energia, frontline] : [frontline, energia];
    const result = await authorizeSwitch({
      sourceAuth: getAuth(source),
      destinationAuth: getAuth(destination),
      energiaIsSource,
      getEnergiaProfile: async (uid) => (await getFirestore(energia).doc(`appAccess/${uid}`).get()).data(),
      allowedEmails: allowedEmails.value(),
      token,
    });
    if (!result) {
      res.sendStatus(403);
      return;
    }
    res.status(result.code ? 403 : 200).json(result);
  } catch (error) {
    if (authDenials.has(error?.code)) {
      res.sendStatus(403);
      return;
    }
    console.error('App session exchange failed', error?.code);
    res.sendStatus(503);
  }
});
