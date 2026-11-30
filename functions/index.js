import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

initializeApp();
const db = getFirestore();
const auth = getAuth();
const options = { region: 'asia-south1', maxInstances: 2, timeoutSeconds: 30 };
const hash = value => createHash('sha256').update(value).digest('hex');
const emailFor = username => `${username}@members.igct.invalid`;
const rejected = () => new HttpsError('failed-precondition', 'Ask your admin friend for a fresh PIN reset code.');
const joinPassword = defineSecret('IGCT_JOIN_PASSWORD');

export const joinClubByInvite = onCall(options, async request => {
  const uid = request.auth?.uid;
  const { username, nickname, invite } = request.data || {};
  const parsed = typeof invite === 'string' && /^(?:([A-Za-z0-9]{20})\.)?([A-Za-z0-9_-]{32})$/.exec(invite);
  if (!uid || typeof username !== 'string' || !/^[a-z0-9_]{3,16}$/.test(username) ||
      request.auth.token.email !== emailFor(username) || typeof nickname !== 'string' ||
      nickname.trim().length < 2 || nickname.length > 20 || !parsed) {
    throw new HttpsError('invalid-argument', 'Check your registration details and invite code.');
  }
  const teamId = parsed[1] || 'legacy';
  const proof = hash(parsed[2]);
  const scope = teamPath(teamId);
  const team = db.doc(`teams/${teamId}`);
  const route = db.doc(`userTeams/${uid}`);
  const legacyMember = db.doc(`members/${uid}`);
  const member = db.doc(`${scope}members/${uid}`);
  const settings = db.doc(`${scope}system/club`);
  return db.runTransaction(async tx => {
    const [metadata, link, oldMembership, membership, club, ticket] = await Promise.all([
      tx.get(team), tx.get(route), tx.get(legacyMember), tx.get(member),
      tx.get(settings), tx.get(db.doc(`${scope}invites/${proof}`))
    ]);
    const status = metadata.data()?.status || (teamId === 'legacy' ? 'active' : '');
    if (!['active', 'pending'].includes(status) || !club.exists) {
      throw new HttpsError('failed-precondition', 'This team is not accepting new members. Ask your admin.');
    }
    if ((link.exists && link.data().teamId !== teamId) || (teamId !== 'legacy' && oldMembership.exists)) {
      throw new HttpsError('failed-precondition', 'This username already belongs to another team.');
    }
    if (membership.exists) {
      if (membership.data().status === 'active') return { joined: true };
      throw new HttpsError('failed-precondition', 'This membership was removed. Ask your admin to restore it.');
    }
    if (club.data().inviteHash !== proof || ticket.data()?.active !== true) {
      throw new HttpsError('failed-precondition', 'That invite code expired or is incorrect. Ask for a fresh code.');
    }
    const first = status === 'pending' && teamId !== 'legacy';
    const createdAt = FieldValue.serverTimestamp();
    tx.create(member, { uid, role: first ? 'admin' : 'member', status: 'active',
      chatMuted: false, uploadsDisabled: false, inviteProof: proof, createdAt });
    tx.set(db.doc(`${scope}profiles/${uid}`), { uid, username, nickname: nickname.trim(), avatar: '⭐', createdAt });
    if (teamId !== 'legacy' && !link.exists) tx.create(route, { teamId });
    if (first) {
      tx.update(team, { status: 'active', updatedAt: createdAt });
      tx.update(settings, { adminUid: uid });
    }
    return first ? { joined: true, invite } : { joined: true };
  });
});

export const registerClubMember = onCall({ ...options, secrets: [joinPassword] }, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Please sign in first.');
  const { username, nickname, password, invite = '' } = request.data || {};
  const groupName = typeof request.data?.teamName === 'string'
    ? request.data.teamName.trim().replace(/\s+/gu, ' ') : '';
  if (typeof username !== 'string' || !/^[a-z0-9_]{3,16}$/.test(username) ||
      typeof nickname !== 'string' || nickname.length < 2 || nickname.length > 20 ||
      typeof invite !== 'string' || (invite && !/^[A-Za-z0-9_-]{32}$/.test(invite)) ||
      typeof password !== 'string' || password.length > 80 ||
      request.auth.token.email !== emailFor(username)) {
    throw new HttpsError('invalid-argument', 'Check your registration details.');
  }
  const expected = joinPassword.value().trim();
  if (!expected) throw new HttpsError('unavailable', 'Club registration is not configured yet.');
  if (!invite && !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’.!-]{1,39}$/u.test(groupName)) {
    throw new HttpsError('invalid-argument', 'Enter a team name with 2 to 40 characters.');
  }

  // Track attempts even when the supplied password is invalid.
  const source = hash(request.rawRequest.ip || 'unknown');
  const bucket = Math.floor(Date.now() / (15 * 60 * 1000));
  await db.runTransaction(async tx => {
    const ref = db.doc(`clubJoinAttempts/${source}`);
    const previous = (await tx.get(ref)).data();
    const count = previous?.bucket === bucket ? previous.count : 0;
    if (count >= 12) throw new HttpsError('resource-exhausted', 'Too many attempts. Try again in 15 minutes.');
    tx.set(ref, { bucket, count: count + 1 });
  });
  if (!timingSafeEqual(Buffer.from(hash(password), 'hex'), Buffer.from(hash(expected), 'hex'))) {
    throw new HttpsError('permission-denied', 'The join password did not match.');
  }

  if (invite) throw new HttpsError('invalid-argument', 'Use the invite signup form to join a team.');
  const team = db.collection('teams').doc();
  const route = db.doc(`userTeams/${uid}`);
  const generated = randomBytes(24).toString('base64url');
  const generatedHash = hash(generated);
  return db.runTransaction(async tx => {
    const [existingRoute, legacyMember] = await Promise.all([tx.get(route), tx.get(db.doc(`members/${uid}`))]);
    if (existingRoute.exists || legacyMember.exists) {
      throw new HttpsError('failed-precondition', 'This account already belongs to a team. Use a new username to create another team.');
    }
    const createdAt = FieldValue.serverTimestamp();
    tx.create(team, { groupName, status: 'active', createdAt, creatorUid: uid });
    tx.create(route, { teamId: team.id });
    tx.create(team.collection('system').doc('club'), { groupName, adminUid: uid, inviteHash: generatedHash, createdAt });
    tx.create(team.collection('system').doc('groupInfo'), { groupName, createdAt });
    tx.create(team.collection('members').doc(uid), {
      uid, role: 'admin', status: 'active', chatMuted: false, uploadsDisabled: false, createdAt
    });
    tx.create(team.collection('profiles').doc(uid), { uid, username, nickname, avatar: '🦊', createdAt });
    tx.create(team.collection('invites').doc(generatedHash), { active: true, createdBy: uid, createdAt });
    return { joined: true, invite: team.id + '.' + generated };
  });
});

async function resetTeam(tx, uid, expectedTeam) {
  const route = await tx.get(db.doc(`userTeams/${uid}`));
  const teamId = route.data()?.teamId || 'legacy';
  if (expectedTeam && expectedTeam !== teamId) throw rejected();
  const team = await tx.get(db.doc(`teams/${teamId}`));
  if (team.exists ? team.data().status !== 'active' : teamId !== 'legacy') throw rejected();
  return teamId;
}
const teamPath = teamId => teamId === 'legacy' ? '' : `teams/${teamId}/`;

export const allowPinReset = onCall(options, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.data?.uid;
  if (typeof uid !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(uid) || uid === request.auth.uid) {
    throw new HttpsError('invalid-argument', 'Choose another active teammate.');
  }
  const code = randomBytes(16).toString('hex').toUpperCase();
  await db.runTransaction(async tx => {
    const teamId = await resetTeam(tx, request.auth.uid);
    const scope = teamPath(teamId);
    const [admin, member, profile] = await Promise.all([
      tx.get(db.doc(`${scope}members/${request.auth.uid}`)),
      tx.get(db.doc(`${scope}members/${uid}`)),
      tx.get(db.doc(`${scope}profiles/${uid}`))
    ]);
    if (admin.data()?.status !== 'active' || admin.data()?.role !== 'admin') {
      throw new HttpsError('permission-denied', 'Only a team admin can allow a reset.');
    }
    const username = profile.data()?.username;
    if (member.data()?.status !== 'active' || !/^[a-z0-9_]{3,16}$/.test(username || '')) {
      throw new HttpsError('failed-precondition', 'That teammate is not active.');
    }
    const reset = db.doc(`pinResets/${username}`);
    const previous = (await tx.get(reset)).data();
    const now = Date.now();
    if ((previous?.busyUntil || 0) > now) throw new HttpsError('aborted', 'A PIN reset is already in progress. Try again in a minute.');
    tx.set(reset, { uid, teamId, approvedBy: request.auth.uid, digest: hash(code), expires: now + 15 * 60 * 1000 });
  });
  return { code: code.match(/.{1,4}/g).join('-') };
});

function resetInput(data) {
  const username = typeof data?.username === 'string' ? data.username.trim().toLowerCase().replace(/^@/, '') : '';
  const code = typeof data?.code === 'string' && data.code.length <= 80 ? data.code.replace(/[\s-]/g, '').toUpperCase() : '';
  if (!/^[a-z0-9_]{3,16}$/.test(username) || !/^[A-F0-9]{32}$/.test(code)) throw rejected();
  return { username, code };
}
function validCode(record, code) {
  return record?.expires > Date.now() && /^[a-f0-9]{64}$/.test(record.digest || '') &&
    timingSafeEqual(Buffer.from(record.digest, 'hex'), Buffer.from(hash(code), 'hex'));
}
async function readApproval(tx, reset, username, code) {
  const record = (await tx.get(reset)).data();
  if (!validCode(record, code)) throw rejected();
  const scope = teamPath(await resetTeam(tx, record.approvedBy, record.teamId || 'legacy'));
  const [member, approver, profile] = await Promise.all([
    tx.get(db.doc(`${scope}members/${record.uid}`)),
    tx.get(db.doc(`${scope}members/${record.approvedBy}`)),
    tx.get(db.doc(`${scope}profiles/${record.uid}`))
  ]);
  if (member.data()?.status !== 'active' || approver.data()?.status !== 'active' ||
      approver.data()?.role !== 'admin' || profile.data()?.username !== username) throw rejected();
  return record;
}

export const checkPinReset = onCall(options, async request => {
  const { username, code } = resetInput(request.data);
  await db.runTransaction(tx => readApproval(tx, db.doc(`pinResets/${username}`), username, code));
  return { allowed: true };
});

export const finishPinReset = onCall(options, async request => {
  const { username, code } = resetInput(request.data);
  const password = request.data?.password;
  if (typeof password !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(password)) {
    throw new HttpsError('invalid-argument', 'Choose a new four-digit PIN.');
  }
  const reset = db.doc(`pinResets/${username}`);
  const uid = await db.runTransaction(async tx => {
    const record = await readApproval(tx, reset, username, code);
    // Consume first so simultaneous requests cannot both change the password.
    tx.set(reset, { uid: record.uid, busyUntil: Date.now() + 60000 });
    return record.uid;
  });
  try {
    const account = await auth.getUser(uid);
    if (account.disabled || account.email !== emailFor(username)) throw rejected();
    await auth.updateUser(uid, { password });
    await auth.revokeRefreshTokens(uid);
    await reset.delete();
  } catch (error) {
    console.error('PIN reset could not finish', error.code || 'unknown');
    throw new HttpsError('unavailable', 'Try signing in with the new PIN. If it fails, ask your admin for a fresh code.');
  }
  return { changed: true };
});

export { manageSuperAdmin } from './super-admin.js';
