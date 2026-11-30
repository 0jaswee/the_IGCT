import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// Run as the Firebase project owner using authorized Application Default Credentials.
const projectId = 'igct-game-changers-club';
initializeApp({ projectId, credential: applicationDefault() });
const auth = getAuth();
const account = await auth.getUserByEmail('ojaswee@superadmin.igct.invalid');
if (account.disabled) throw new Error('The admin account is disabled.');
await auth.setCustomUserClaims(account.uid, { ...account.customClaims, superAdmin: true });
console.log('Super-admin access granted to the ojaswee account. Sign in again to load it.');
