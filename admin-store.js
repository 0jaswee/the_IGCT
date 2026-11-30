import {
  collection, doc, documentId, getDoc, getDocs, limit, orderBy, query,
  runTransaction, serverTimestamp, startAfter, writeBatch
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

function teamName(value) {
  const name = value.trim().replace(/\s+/gu, ' ');
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.!-]{1,39}$/u.test(name)) {
    throw new Error('Enter a team name with 2 to 40 characters.');
  }
  return name;
}

async function newInvite() {
  const random = crypto.getRandomValues(new Uint8Array(24));
  const raw = btoa(String.fromCharCode(...random)).replaceAll('+', '-').replaceAll('/', '_');
  const bytes = new TextEncoder().encode(raw);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return { raw, proof: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') };
}

function pageAfter(path, cursor) {
  const bounds = cursor ? [startAfter(cursor)] : [];
  return getDocs(query(path, orderBy(documentId()), ...bounds, limit(51)));
}

export function teamManagement(db, auth) {
  const teams = collection(db, 'teams');
  const collectionFor = (id, name) => id === 'legacy' ? collection(db, name) : collection(teams, id, name);
  const settings = id => doc(collectionFor(id, 'system'), 'club');
  const inviteRef = (id, proof) => doc(collectionFor(id, 'invites'), proof);
  const groupInfo = id => doc(collectionFor(id, 'system'), 'groupInfo');
  function record(write, actor, teamId, action) {
    write.set(doc(collection(db, 'superAdminAudit')), { actor, teamId, action, time: serverTimestamp() });
  }

  return async (action, { teamId, value, uid, field, cursor } = {}) => {
    const actor = auth.currentUser?.uid;
    if (!actor) throw new Error('Sign in to manage teams.');

    if (action === 'listTeams') {
      const [page, legacy, index] = await Promise.all([
        pageAfter(teams, cursor), cursor ? null : getDoc(settings('legacy')),
        cursor ? null : getDoc(doc(teams, 'legacy'))
      ]);
      const docs = page.docs.slice(0, 50);
      const results = docs.filter(team => team.id !== 'legacy').map(team => ({
        id: team.id, name: team.data().groupName, status: team.data().status
      }));
      if (legacy?.exists()) results.unshift({ id: 'legacy', name: index.data()?.groupName || legacy.data().groupName || 'IGCT', status: index.data()?.status || 'active' });
      return { teams: results, next: page.size > 50 ? docs.at(-1).id : '' };
    }

    if (action === 'createTeam') {
      const name = teamName(value);
      const team = doc(teams);
      const { raw, proof } = await newInvite();
      const createdAt = serverTimestamp();
      const batch = writeBatch(db);
      batch.set(team, { groupName: name, status: 'pending', createdAt, creatorUid: actor });
      batch.set(settings(team.id), { groupName: name, inviteHash: proof, createdAt });
      batch.set(groupInfo(team.id), { groupName: name, createdAt });
      batch.set(inviteRef(team.id, proof), { active: true, createdBy: actor, createdAt, firstAdmin: true });
      record(batch, actor, team.id, action);
      await batch.commit();
      return { team: { id: team.id, name, status: 'pending' }, code: `${team.id}.${raw}` };
    }

    if (!/^(legacy|[A-Za-z0-9]{20})$/.test(teamId || '')) throw new Error('Choose a team.');
    const profiles = collectionFor(teamId, 'profiles');
    const members = collectionFor(teamId, 'members');
    const team = doc(teams, teamId);
    const club = settings(teamId);

    if (action === 'listMembers') {
      const page = await pageAfter(members, cursor);
      const docs = page.docs.slice(0, 50);
      const results = await Promise.all(docs.map(async member => {
        const profile = (await getDoc(doc(profiles, member.id))).data();
        return { ...member.data(), uid: member.id, nickname: profile?.nickname || 'Removed profile',
          username: profile?.username || '', hasProfile: Boolean(profile) };
      }));
      return { members: results, next: page.size > 50 ? docs.at(-1).id : '' };
    }

    const invite = action === 'rotateInvite' ? await newInvite() : null;
    return runTransaction(db, async tx => {
      const [meta, config] = await Promise.all([tx.get(team), tx.get(club)]);
      if (!config.exists() || (teamId !== 'legacy' && !meta.exists())) throw new Error('Team not found.');
      const previous = meta.data()?.status || 'active';
      const updatedAt = serverTimestamp();
      let status = previous;

      if (action === 'deleteTeam' || action === 'restoreTeam') {
        status = action === 'deleteTeam' ? 'deleted' :
          (teamId === 'legacy' || config.data().adminUid ? 'active' : 'pending');
        tx.set(team, { groupName: config.data().groupName || 'IGCT', status, updatedAt }, { merge: true });
      } else if (action === 'renameTeam') {
        const name = teamName(value);
        tx.set(team, { groupName: name, status, updatedAt }, { merge: true });
        tx.update(club, { groupName: name });
        tx.set(groupInfo(teamId), { groupName: name }, { merge: true });
      } else if (action === 'updateMember') {
        const member = doc(members, uid);
        const profile = doc(profiles, uid);
        if (!(await tx.get(member)).exists()) throw new Error('Member not found.');
        if ((field === 'nickname' || (field === 'status' && value === 'active')) && !(await tx.get(profile)).exists()) {
          throw new Error('This member profile was deleted earlier.');
        }
        if (field === 'nickname') tx.update(profile, { nickname: value.trim() });
        else tx.update(member, { [field]: value });
      } else if (invite) {
        if (status === 'deleted') throw new Error('Restore the team first.');
        const old = config.data().inviteHash;
        if (/^[a-f0-9]{64}$/.test(old || '')) {
          const oldInvite = await tx.get(inviteRef(teamId, old));
          if (oldInvite.exists()) tx.update(oldInvite.ref, { active: false });
        }
        tx.set(inviteRef(teamId, invite.proof), { active: true, createdBy: actor, createdAt: updatedAt, firstAdmin: status === 'pending' });
        tx.update(club, { inviteHash: invite.proof });
      } else {
        throw new Error('Unknown management action.');
      }
      record(tx, actor, teamId, action);
      return { status, code: invite && (teamId === 'legacy' ? invite.raw : `${teamId}.${invite.raw}`) };
    });
  };
}
