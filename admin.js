import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut,
  reauthenticateWithCredential, EmailAuthProvider, updatePassword
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js';
import { firebaseConfig } from './firebase-config.js';

const app = initializeApp(firebaseConfig, 'igct-super-admin');
const auth = getAuth(app);
const endpoint = httpsCallable(getFunctions(app, 'asia-south1'), 'manageSuperAdmin');
const get = id => document.getElementById(id);
const notice = message => { get('admin-notice').textContent = message; };
const call = async (action, data = {}) => (await endpoint({ action, ...data })).data;
const adminEmail = id => id.trim().toLowerCase() + '@superadmin.igct.invalid';
let teamCursor = '';
let memberCursor = '';
let selected = null;
let teams = [];
let viewVersion = 0;

function adminError(error) {
  switch (error.code) {
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'Check your admin ID and password.';
    case 'auth/operation-not-allowed':
      return 'Ask the Firebase project owner to enable Email/Password sign-in.';
    case 'auth/network-request-failed':
    case 'functions/unavailable':
    case 'functions/deadline-exceeded':
      return 'Could not reach Firebase. Try again in a moment.';
    case 'functions/internal':
      return 'Firebase could not complete the request. Ask the project owner to check the manageSuperAdmin logs.';
    case 'functions/not-found':
      if (!error.message?.includes('Team')) return 'Ask the Firebase project owner to check the manageSuperAdmin deployment in asia-south1.';
      break;
  }
  return error.message || 'The request could not be completed.';
}

function button(text, run) {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'button button-light';
  control.textContent = text;
  control.onclick = () => busy(control, run);
  return control;
}
async function busy(control, run) {
  if (control.disabled) return;
  control.disabled = true;
  notice('');
  try { await run(); }
  catch (error) { notice(adminError(error)); }
  finally { control.disabled = false; }
}

get('admin-login').onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  busy(event.submitter, async () => {
    if (!/^[a-z0-9_]{3,30}$/i.test(fields.get('id').trim())) throw new Error('Enter a valid admin ID.');
    const session = await signInWithEmailAndPassword(auth, adminEmail(fields.get('id')), fields.get('password'));
    form.elements.password.value = '';
    if ((await session.user.getIdTokenResult()).claims.superAdmin !== true) {
      await signOut(auth);
      throw new Error('This account does not have super-admin access.');
    }
  });
};
get('admin-signout').onclick = () => signOut(auth);
get('admin-password').onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  busy(event.submitter, async () => {
    const user = auth.currentUser;
    const password = fields.get('replacement');
    if (password.length < 12 || password !== fields.get('confirmation')) {
      throw new Error('Use at least 12 characters and enter the same new password twice.');
    }
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, fields.get('current')));
    await updatePassword(user, password);
    form.reset();
    await signOut(auth);
    notice('Password changed. Sign in with the new password.');
  });
};

async function loadTeams(append = false) {
  const page = await call('listTeams', append ? { cursor: teamCursor } : {});
  teamCursor = page.next;
  teams = append ? [...teams, ...page.teams] : page.teams;
  const list = get('admin-teams');
  list.replaceChildren();
  get('more-teams').hidden = !teamCursor;
  if (!teams.length) list.textContent = 'No teams have been created yet.';
  for (const team of teams) {
    const row = document.createElement('div');
    row.className = 'management-row';
    const name = document.createElement('strong');
    const label = { deleted: ' (deleted)', pending: ' (waiting for first admin)' };
    name.textContent = team.name + (label[team.status] || '');
    row.append(name, button('View members', () => pickTeam(team)));
    list.append(row);
  }
}
async function pickTeam(team, invite = '') {
  selected = team;
  viewVersion++;
  get('admin-team-detail').hidden = false;
  get('member-heading').textContent = team.name + ' members';
  get('rename-team').elements.name.value = team.name;
  get('team-status').textContent = team.status === 'deleted' ? 'Restore team' : 'Delete team';
  get('rotate-code').disabled = team.status === 'deleted';
  get('new-invite-code').textContent = '';
  if (invite) showInvite(invite);
  get('admin-members').textContent = 'Loading members…';
  await loadMembers();
}
async function loadMembers(append = false) {
  const teamId = selected.id;
  const version = viewVersion;
  const page = await call('listMembers', { teamId, ...(append ? { cursor: memberCursor } : {}) });
  if (version !== viewVersion) return;
  memberCursor = page.next;
  const list = get('admin-members');
  if (!append) list.replaceChildren();
  get('more-members').hidden = !memberCursor;
  if (!page.members.length && !append) list.textContent = 'No members.';
  for (const member of page.members) {
    const row = document.createElement('div');
    row.className = 'management-row';
    const name = document.createElement('span');
    name.textContent = [member.nickname, member.username && '@' + member.username, member.role, member.status].filter(Boolean).join(' · ');
    const actions = document.createElement('div');
    actions.className = 'management-actions';
    async function update(field, value) {
      await call('updateMember', { teamId, uid: member.uid, field, value });
      if (version === viewVersion) await loadMembers();
      notice('Member updated.');
    }
    actions.append(
      button(member.role === 'admin' ? 'Make member' : 'Make admin', () => update('role', member.role === 'admin' ? 'member' : 'admin')),
      button(member.chatMuted ? 'Unmute chat' : 'Mute chat', () => update('chatMuted', !member.chatMuted)),
      button(member.uploadsDisabled ? 'Allow art' : 'Pause art', () => update('uploadsDisabled', !member.uploadsDisabled))
    );
    if (member.hasProfile) {
      actions.append(button('Edit nickname', async () => {
        const nickname = prompt('New nickname', member.nickname)?.trim();
        if (nickname && nickname !== member.nickname) await update('nickname', nickname);
      }));
      actions.append(button(member.status === 'active' ? 'Remove member' : 'Restore member', async () => {
        const removing = member.status === 'active';
        if (removing && !confirm('Remove this member from the team? You can restore their access here.')) return;
        await update('status', removing ? 'removed' : 'active');
      }));
    }
    row.append(name, actions);
    list.append(row);
  }
}
get('more-teams').onclick = event => busy(event.currentTarget, () => loadTeams(true));
get('more-members').onclick = event => busy(event.currentTarget, () => loadMembers(true));

function showInvite(code) {
  const invite = new URL('join.html', location.href);
  invite.searchParams.set('invite', code);
  const link = document.createElement('a');
  link.href = invite.href;
  link.textContent = 'Open invite';
  get('new-invite-code').replaceChildren('Invite code: ' + code + ' ', link);
}

get('create-team').onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  const value = new FormData(form).get('name').trim();
  busy(event.submitter, async () => {
    const { team, code } = await call('createTeam', { value });
    form.reset();
    await pickTeam(team, code);
    await loadTeams();
    notice('Team created. Share this invite with its first admin.');
  });
};
get('rename-team').onsubmit = event => {
  event.preventDefault();
  const team = selected;
  const value = new FormData(event.currentTarget).get('name').trim();
  busy(event.submitter, async () => {
    await call('renameTeam', { teamId: team.id, value });
    await loadTeams();
    if (selected?.id === team.id) await pickTeam({ ...team, name: value });
    notice('Team name saved.');
  });
};
get('team-status').onclick = event => {
  const team = selected;
  const removing = team.status !== 'deleted';
  if (removing && !confirm('Delete this team and block member access? You can restore it from this dashboard.')) return;
  busy(event.currentTarget, async () => {
    const { status } = await call(removing ? 'deleteTeam' : 'restoreTeam', { teamId: team.id });
    await loadTeams();
    if (selected?.id === team.id) await pickTeam({ ...team, status });
    notice(removing ? 'Team deleted. It can be restored here.' : 'Team restored.');
  });
};
get('rotate-code').onclick = event => {
  const team = selected;
  if (!confirm('Replace the team invite? Its old code and QR link will stop working.')) return;
  busy(event.currentTarget, async () => {
    const { code } = await call('rotateInvite', { teamId: team.id });
    if (selected?.id === team.id) showInvite(code);
  });
};
onAuthStateChanged(auth, async user => {
  const version = ++viewVersion;
  const allowed = user && (await user.getIdTokenResult().catch(() => null))?.claims.superAdmin === true;
  if (version !== viewVersion) return;
  get('admin-login').hidden = Boolean(allowed);
  get('admin-dashboard').hidden = !allowed;
  get('admin-signout').hidden = !allowed;
  get('admin-team-detail').hidden = true;
  get('admin-teams').replaceChildren();
  get('admin-members').replaceChildren();
  get('new-invite-code').textContent = '';
  selected = null;
  if (allowed) await busy(get('more-teams'), loadTeams);
});
