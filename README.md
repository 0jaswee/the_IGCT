# IGCT Game Changers Club

Mobile-first club site for **THE INVENCIABLE GAME CHANGERS TEAM (IGCT)**. It uses GitHub Pages for the website and Firebase Authentication + Cloud Firestore for shared profiles, group chat, doodles, game scores, and member controls.

## Build 14 on Firebase Spark

This build uses Firebase Authentication and Firestore for the Super Admin dashboard, team creation, and invite signup. Keep the existing Firebase project and `ojaswee` account. The Super Admin permission set on that account is required for team management.

1. Publish this ZIP's `firestore.rules` in Firebase Console → Firestore Database → Rules. Alternatively, from this folder in an authorized Cloud Shell run `npx --yes firebase-tools@latest deploy --project igct-game-changers-club --only firestore:rules`.
2. Upload the website files to the GitHub Pages publishing folder. Include `admin-store.js`. Verify that the homepage says Build 14. The remaining instructions for Functions deployment describe older builds.
3. Sign in through Super Admin Login. Open the existing IGCT team to manage its members, or use Create team and share the generated invite with the intended team admin. The first person to accept the invite becomes the team admin. Later signups with that invite become members.

New teams are created from the Super Admin dashboard. Team creation by a shared password is disabled in the member signup form. Invite signup, member sign-in, and the Super Admin's own Change password work with Spark. Resetting another member's PIN through the website still requires the existing Cloud Functions. Automatic Sunday results still use the existing GitHub Actions workflow and its credentials.

## Included features

- Separate welcome, join, login, and club pages.
- Username + four-digit PIN sign-in. The PIN is expanded with PBKDF2 in the browser before it is used as the Firebase Authentication password; no email address is requested from a child.
- First account initializes the group and becomes admin. Create that account before sharing the public join QR.
- Admin can promote another member, pause/resume a member's group chat, pause/resume that member's doodle uploads, or remove them from the club.
- Admin can make a fresh QR invitation. Join links need the code included in the QR.
- Group chat with admin message removal.
- Quick Brain Boost trivia, daily Kindness Quest, Doodle Duel, and a team-star board.
- Responsive mobile navigation and original anime-inspired animal avatars.
- Firestore and Storage rules included in this repository.

## Firebase project already registered

The Firebase web app configuration is in `firebase-config.js`. Firebase API keys for web apps are not server secrets; access is controlled by Authentication and Security Rules. Do not add service-account keys to this repository.

The project is on the Spark no-cost plan, with a Firestore database in Mumbai and Email/Password Authentication enabled. The web app is registered. To deploy the database rules, open the Firebase project's Firestore **Rules** tab, paste `firestore.rules`, and click **Publish**. Keep Firestore rules in this repository in sync with the console rules.

## Publish on GitHub Pages

1. Upload all files in this folder to the root of a GitHub repository.
2. In the repository, choose **Settings → Pages**.
3. Select **Deploy from a branch**, choose `main` and `/ (root)`, then save.
4. Open the published website once the deployment finishes.
5. The intended group founder should join first, then open **Team → Team leader tools → Make a new team QR**. Do not share the QR until the first admin account is created.

GitHub Pages URLs use HTTPS, which the Firebase web SDK requires for secure authentication and PIN derivation.

## Photo uploads and free-plan limit

Photo uploads are deliberately off. Firebase now requires the pay-as-you-go Blaze plan to create/use Cloud Storage for Firebase. I did not link a billing account or enable a paid plan. `storage.rules` is supplied for a grown-up to review if they later choose to enable Storage and billing. Until then, kids can share small doodles saved in Firestore; member upload controls govern those doodles.

## Important child-safety notes

- Use nicknames only. Do not ask kids to enter full names, school, home address, phone number, birth date, or social accounts.
- The four-digit PIN is convenient for kids but is not strong account security. The group is intended to be adult-supervised, and the founder should keep the invite QR within the group.
- This starter does not include private one-to-one chat, voice/video, or location sharing.
- Admin tools are designed for a small, supervised club. Review all content and member controls before inviting children.

## Files

- `index.html`, `join.html`, `login.html`, `club.html` — separate pages.
- `styles.css`, `club-games.css` — responsive styling and game/club components.
- `app.js`, `firebase-config.js` — Firebase setup and app behavior.
- `firestore.rules`, `storage.rules` — server-side data access rules.

## Weekly art

Members can share five canvas doodles and vote for up to ten different teammate drawings in each Sunday-to-Saturday round. Deleting a drawing frees a slot. Votes can be edited until Sunday at 12:00 a.m. India time.

## Profile pictures

Members can upload or remove a small profile picture under Me. Publish the included Firestore rules to enable these updates. Gallery images are not accepted as art posts. The Art & Vote tab opens voting on Sundays, India time.

## Doodle Studio and stars

Open doodle.html through Try today's doodle. Use Brush, Fill, Eraser, Circle, Box, Undo, or Clear. Share up to five drawings per round. Publish the included firestore.rules to enable daily star tracking. Stars carry forward on the leaderboard. Activities award stars once per day, India time. The activities are casual and answers run in the browser.

## Install IGCT

Tap Install IGCT on the home page after deploying to GitHub Pages. The app opens on its own home screen. Sign-in, sharing and team data require internet access.

Publish the included Firestore rules for server enforcement of one star award per activity per India calendar day.

## Weekly cleanup and winner award

A new round starts at Sunday 12:00 a.m. India time. The scheduled workflow awards 100, 50 and 25 stars to the top three drawings with votes. The drawings remain in the Sunday results gallery. Other drawings and old ballots are deleted. Ties use drawing ID order. If fewer than three drawings received votes, fewer prizes are awarded. Each drawing earns its award even if the same artist places more than once.

1. Commit the ZIP contents to the default branch, including the hidden .github folder.
2. Publish the included firestore.rules in the IGCT Firebase console alongside the website update.
3. Create a dedicated Google Cloud service account in the IGCT project. Grant Cloud Datastore User for Firestore. If your organization permits service account keys, add its JSON key to the repository's Actions secrets as IGCT_FIREBASE_CREDENTIALS. Never commit the key or add it to any website file.
4. Enable Actions and run Close IGCT art week once from the Actions tab. The schedule runs Sundays around 00:07 and 02:07 India time. Scheduled starts can be delayed. The job processes only completed rounds, so it can be rerun if needed.

The previous single-vote ballots for an already-running round are counted when the voter has no replacement ballot. Older art leaves the current Art Corner when the week changes. Results, database cleanup, and awards appear after the scheduled job succeeds. Previously deleted art cannot be recovered. Art Corner shows the latest 12 ranked rounds.

## Admin PIN recovery

In Team, an active admin can use Allow PIN reset for another active teammate. Share the 15-minute code privately. On the login screen, the teammate opens Forgot your PIN?, enters their username and code, then chooses a new PIN. A fresh approval replaces the previous code. The functions use Firebase Admin to update the same account, so profile and stars are preserved.

Deploy the recovery functions from the project root with the Firebase CLI:

  firebase deploy --project igct-game-changers-club --only functions:allowPinReset,functions:checkPinReset,functions:finishPinReset

Firebase requires Blaze billing to deploy Cloud Functions. Use a runtime service account with Firebase Authentication Admin and Cloud Datastore User permissions for this project. The functions run on Firebase and the web files can stay on GitHub Pages. Publish the included Firestore rules as part of the update. No service account key is needed in the website or in this ZIP for PIN recovery.

Build 5 appears at the bottom of the home and login pages. Upload the contents of the ZIP directly to the GitHub Pages publishing folder so index.html and sw.js are at its root. Build 5 confirms the new frontend loaded. PIN resets still require the Firebase functions.


## Join an existing team or create one

Build 9 lets new members enter a team invite code, or scan the QR, and join on Firebase Spark. Keep the Team creation password blank for this flow. Existing members continue to log in with their username and PIN.

The separate Team creation password is only for the first admin creating a new club. Once the club exists, the backend refuses creating a second club. To enable that feature, deploy the Firebase Cloud Functions on Blaze and set the private secret interactively:

  firebase functions:secrets:set IGCT_JOIN_PASSWORD --project igct-game-changers-club
  firebase deploy --project igct-game-changers-club --only functions

The creation password is stored in Firebase Secret Manager. Publish the included firestore.rules when updating the site. Invite signup does not need Cloud Functions. To verify the new web files, look for Build 9 on the home or login screen.

## Build 9: Team name and reasoning challenge

The creation form requires a team name. It is saved in Firestore and shown in the club header. Build 11 supports multiple clubs with one team per member username. QR and invite signup still use Firestore directly.

Daily Puzzle now rotates through number patterns, reverse operations, ordering, and multi-step puzzles. A wrong answer shows a hint, and completing the puzzle shows an explanation. The existing daily award remains 3 stars.

### Deploy creation and PIN reset

1. Confirm the intended Firebase project has Blaze and that you are signed into Firebase CLI.
2. Set the existing team-creation password as the IGCT_JOIN_PASSWORD secret interactively. Keep it out of GitHub.
3. Install the function dependencies and deploy these callable endpoints to asia-south1:

   npm --prefix functions install
   firebase functions:secrets:set IGCT_JOIN_PASSWORD --project igct-game-changers-club
   firebase deploy --project igct-game-changers-club --only functions:registerClubMember,functions:allowPinReset,functions:checkPinReset,functions:finishPinReset

4. In the Firebase/Google Cloud console, confirm the functions' runtime service account can access Firestore. The PIN completion function also needs Firebase Authentication Admin permissions to update and revoke tokens. Check Cloud Functions logs if a callable returns an error.
5. Upload the web files to the GitHub Pages publishing folder. The home and login footer should show Build 9. With a signed-in team admin, use Allow PIN reset on another active member. Test creating a team only in a fresh project or test database to avoid touching existing membership.

These changes do not require new Firestore rules for the name field or puzzle. The archive includes the existing matching rules for fresh deployments.

## Build 13: Super Admin and separate teams

Choose Super Admin Login on the homepage, or open admin.html directly, to manage all teams. Each newly created team has its own members, chat, votes, drawings, and scores. Existing IGCT data stays in the Legacy team, and existing invite codes still work for that team. A username belongs to one team. To create another team, use another member username. Each team still requires the Firebase creation secret.

The Super Admin page uses a separate Firebase sign-in session. Signing in or out there leaves the member's session on the same browser intact.

Use Create team to make an empty team and share its invite with the person who should become its first team admin. After the first signup, anyone else using that invite joins as a regular member. Super Admin can edit a member's nickname, change their role, mute chat, pause uploads, and remove or restore access.

Delete team disables member access and new joins immediately. Restore team makes it available again. Team records and drawings remain stored. The dashboard can rename teams, replace invites, change member roles, restore or pause membership, and repair chat or art permissions. Changes are recorded in superAdminAudit. The weekly art workflow processes active teams separately.

### Activate the super-admin account

1. In Firebase Authentication, enable Email/Password and add the user `ojaswee@superadmin.igct.invalid` if the account is missing. Set a private initial password in Firebase.
2. With project-owner Application Default Credentials configured, run npm --prefix functions install and then node functions/grant-super-admin.mjs. This grants the server-side superAdmin claim to that one account.
3. Confirm Cloud Functions is available on Blaze. Set `IGCT_JOIN_PASSWORD` if it is missing from Firebase. It is used for password-gated team creation from the member signup page. Deploy from this folder before uploading the website:
   
   firebase deploy --project igct-game-changers-club --only functions,firestore:rules

4. Confirm `joinClubByInvite`, `registerClubMember`, and `manageSuperAdmin` are deployed to `asia-south1`. The invite function uses the team code without reading the creation secret.
5. Upload the website files to the GitHub Pages publishing folder. Check that the homepage footer shows Build 13 and choose Super Admin Login. Sign in as `ojaswee` and check that the dashboard loads the team list. Use Change password to update the administrator password.

### If team creation fails

Check registerClubMember in Firebase Functions and read its logs. Confirm it is deployed in asia-south1, the configured creation secret is attached, and its runtime identity can read and write Firestore. PIN reset also requires Firebase Authentication Admin access for its runtime identity. For recent creation errors, use:

   firebase functions:log --project igct-game-changers-club --only registerClubMember

Deploy the new web files and Firestore rules together. They contain the scope lookup used for each team. Do not commit service account keys or passwords.
