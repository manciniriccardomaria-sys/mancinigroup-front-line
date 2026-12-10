const normalizeEmail = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';

export async function authorizeSwitch({
  sourceAuth,
  destinationAuth,
  energiaIsSource,
  getEnergiaProfile,
  allowedEmails,
  token,
}) {
  const claims = await sourceAuth.verifyIdToken(token, true);
  const email = normalizeEmail(claims.email);
  if (!email || claims.firebase.sign_in_provider === 'anonymous' ||
      !allowedEmails.split(',').map(normalizeEmail).includes(email)) {
    return null;
  }

  const [source, destination] = await Promise.all([
    sourceAuth.getUser(claims.uid),
    destinationAuth.getUserByEmail(email),
  ]);
  if (source.disabled || destination.disabled ||
      normalizeEmail(source.email) !== email || normalizeEmail(destination.email) !== email) {
    return null;
  }
  if (!source.emailVerified || !destination.emailVerified) {
    return { code: 'email-unverified' };
  }

  const profile = await getEnergiaProfile(energiaIsSource ? source.uid : destination.uid);
  if (profile?.active !== true || normalizeEmail(profile.email) !== email) {
    return null;
  }
  return { uid: destination.uid, customToken: await destinationAuth.createCustomToken(destination.uid) };
}
