function local(value, fallback) {
  const address = value || fallback;
  if (!/^127\.0\.0\.1:\d+$/.test(address))
    throw Error('Firebase checks require a loopback emulator');
  return address;
}
export const databaseHost = local(process.env.FIREBASE_DATABASE_EMULATOR_HOST, '127.0.0.1:9000');
export const authHost = local(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
export const databasePort = Number(databaseHost.split(':')[1]);
