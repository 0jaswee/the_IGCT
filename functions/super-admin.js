import { randomBytes, createHash } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, FieldPath, getFirestore } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';

const isTeamId = value => typeof value === 'string' && /^(legacy|[A-Za-z0-9]{20})$/.test(value);
const isUid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const collectionFor = (db, teamId, name) =>
  teamId === 'legacy' ? db.collection(name) : db.collection('teams').doc(teamId).collection(name);

function teamName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.!-]{1,39}$/u.test(name)) {
    throw new HttpsError('invalid-argument', 'Enter a team name with 2 to 40 characters.');
  }
  return name;
}

export const manageSuperAdmin = onCall({ region: 'asia-south1', maxInstances: 2 }, async request => {
  const actor = request.auth?.uid;
  if (!actor || request.auth.token.superAdmin !== true) {
    throw new HttpsError('permission-denied', 'Super-admin access required.');
  }
  const account = await getAuth().getUser(actor);
  if (account.disabled || account.customClaims?.superAdmin !== true ||
      request.auth.token.auth_time < Date.parse(account.tokensValidAfterTime) / 1000) {
    throw new HttpsError('permission-denied', 'Sign in again with an active super-admin account.');
  }
  const db = getFirestore();
  const { action, teamId, uid, field, value, cursor } = request.data || {};
  if (action === 'createTeam') {
    const name = teamName(value);
    const team = db.collection('teams').doc();
    const raw = randomBytes(24).toString('base64url');
    const proof = createHash('sha256').update(raw).digest('hex');
    const createdAt = FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.create(team, { groupName: name, status: 'pending', createdAt, creatorUid: actor });
    batch.create(team.collection('system').doc('club'), { groupName: name, inviteHash: proof, createdAt });
    batch.create(team.collection('system').doc('groupInfo'), { groupName: name, createdAt });
    batch.create(team.collection('invites').doc(proof), { active: true, createdBy: actor, createdAt });
    batch.create(db.collection('superAdminAudit').doc(), { actor, teamId: team.id, action, time: createdAt });
    await batch.commit();
    return { team: { id: team.id, name, status: 'pending' }, code: `${team.id}.${raw}` };
  }
  if (action === 'listTeams') {
    let query = db.collection('teams').orderBy(FieldPath.documentId()).limit(51);
    if (isTeamId(cursor)) query = query.startAfter(cursor);
    const [results, legacy, legacyIndex] = await Promise.all([
      query.get(),
      cursor ? null : db.doc('system/club').get(),
      cursor ? null : db.doc('teams/legacy').get()
    ]);
    const page = results.docs.slice(0, 50);
    const teams = page.filter(team => team.id !== 'legacy')
      .map(team => ({ id: team.id, name: team.data().groupName, status: team.data().status }));
    if (legacy?.exists) {
      teams.unshift({ id: 'legacy', name: legacyIndex.data()?.groupName || legacy.data().groupName,
        status: legacyIndex.data()?.status || 'active' });
    }
    return { teams, next: results.size > 50 ? page.at(-1).id : '' };
  }

  if (!isTeamId(teamId)) throw new HttpsError('invalid-argument', 'Choose a team.');
  const team = db.doc(`teams/${teamId}`);
  const club = collectionFor(db, teamId, 'system').doc('club');
  const info = collectionFor(db, teamId, 'system').doc('groupInfo');
  const members = collectionFor(db, teamId, 'members');
  const profiles = collectionFor(db, teamId, 'profiles');
  if (action === 'listMembers') {
    if (!(await club.get()).exists) throw new HttpsError('not-found', 'Team not found.');
    let query = members.orderBy(FieldPath.documentId()).limit(51);
    if (isUid(cursor)) query = query.startAfter(cursor);
    const page = await query.get();
    const rows = page.docs.slice(0, 50);
    const names = rows.length ? await db.getAll(...rows.map(row => profiles.doc(row.id))) : [];
    return {
      members: rows.map((row, i) => {
        const member = row.data();
        const profile = names[i].data();
        return { uid: row.id, username: profile?.username || '', nickname: profile?.nickname || 'Removed profile',
          role: member.role, status: member.status, chatMuted: member.chatMuted === true,
          uploadsDisabled: member.uploadsDisabled === true, hasProfile: Boolean(profile) };
      }),
      next: page.size > 50 ? rows.at(-1).id : ''
    };
  }

  const audit = db.collection('superAdminAudit').doc();
  return db.runTransaction(async tx => {
    const [metadata, settings] = await Promise.all([tx.get(team), tx.get(club)]);
    if (!settings.exists || (teamId !== 'legacy' && !metadata.exists)) {
      throw new HttpsError('not-found', 'Team not found.');
    }
    const status = metadata.data()?.status || 'active';
    const time = FieldValue.serverTimestamp();
    let detail = {};
    if (action === 'deleteTeam' || action === 'restoreTeam') {
      const wanted = action === 'deleteTeam' ? 'deleted' :
        (teamId === 'legacy' || settings.data().adminUid ? 'active' : 'pending');
      tx.set(team, { groupName: settings.data().groupName || 'IGCT', status: wanted, updatedAt: time }, { merge: true });
      detail = { status: wanted };
    } else if (action === 'renameTeam') {
      const name = teamName(value);
      tx.set(team, { groupName: name, status, updatedAt: time }, { merge: true });
      tx.update(club, { groupName: name });
      tx.set(info, { groupName: name }, { merge: true });
      detail = { name };
    } else if (action === 'updateMember') {
      if (!isUid(uid)) throw new HttpsError('invalid-argument', 'Choose a member.');
      const allowed = (['chatMuted', 'uploadsDisabled'].includes(field) && typeof value === 'boolean') ||
        (field === 'role' && ['admin', 'member'].includes(value)) ||
        (field === 'status' && ['active', 'removed'].includes(value)) ||
        (field === 'nickname' && typeof value === 'string' && value.trim().length >= 2 && value.length <= 20);
      if (!allowed) throw new HttpsError('invalid-argument', 'Invalid member change.');
      const [member, profile] = await Promise.all([tx.get(members.doc(uid)), tx.get(profiles.doc(uid))]);
      if (!member.exists) throw new HttpsError('not-found', 'Member not found.');
      if ((field === 'nickname' || (field === 'status' && value === 'active')) && !profile.exists) {
        throw new HttpsError('failed-precondition', 'This member profile was deleted earlier.');
      }
      if (field === 'nickname') tx.update(profile.ref, { nickname: value.trim() });
      else tx.update(member.ref, { [field]: value });
      detail = { uid, field, value };
    } else if (action === 'rotateInvite') {
      if (status === 'deleted') throw new HttpsError('failed-precondition', 'Restore the team first.');
      const invites = collectionFor(db, teamId, 'invites');
      const raw = randomBytes(24).toString('base64url');
      const proof = createHash('sha256').update(raw).digest('hex');
      const previous = settings.data().inviteHash;
      if (/^[a-f0-9]{64}$/.test(previous || '')) tx.set(invites.doc(previous), { active: false }, { merge: true });
      tx.create(invites.doc(proof), { active: true, createdBy: actor, createdAt: time });
      tx.update(club, { inviteHash: proof });
      tx.create(audit, { actor, teamId, action, time });
      return { code: teamId === 'legacy' ? raw : teamId + '.' + raw };
    } else throw new HttpsError('invalid-argument', 'Unknown management action.');
    tx.create(audit, { actor, teamId, action, detail, time });
    return { ok: true, ...detail };
  });
});

