# CivicSecure

CivicSecure is a community-poll prototype with a local demo and an optional Firebase-backed private-ballot flow. The interface follows the supplied CivicSecure references: larger type, clear poll creation, candidate photos and promises, ballot preview, a review step, private receipt, results, and an organizer dashboard.

## Current Firebase project setup

The configured Firebase project (`voteing-94b23`) is on the free Spark plan. Email/password Authentication is enabled, and a Firestore database in Mumbai (`asia-south1`) has been created with the included client rules deployed. Copy `.env.example` to `.env` and add your Firebase Web App values; the ignored `firebase-config.js` is generated from it before deployment. Firebase browser keys are public identifiers, not secrets: the site must deliver them to visitors, so they remain visible in the deployed page. Protect data with Authentication, Security Rules, App Check, and API key restrictions. Never put Admin SDK credentials or private signing keys in browser config.

The current Spark setup does not have the Cloud Functions backend enabled. As a result, signing in with Firebase works, but creating remote polls, checking voter eligibility against a private roster, issuing anonymous credentials, submitting encrypted ballots, and publishing verifiable results are not available. The app labels this clearly and keeps those actions in local demo mode. Phone OTP is off. To enable the secure remote flow, upgrade the Firebase project to Blaze, deploy the included Functions, configure App Check, and set `secureFunctionsEnabled` (and `phoneAuthEnabled` if desired) in `firebase-config.js` only after those services are ready. Hosting the static interface itself does not require Blaze.

The static app is deployed at [https://voteing-94b23.web.app](https://voteing-94b23.web.app). To publish later changes, run `npm run deploy:hosting` from this folder after copying `.env.example` to `.env` and installing dependencies. The command builds the ignored browser config from `.env`, then deploys Hosting.

## Run the local demo

Serve this folder with any static file server and open `index.html`. Choose **Explore in demo mode**. The demo stores polls and selections in this browser’s local storage. It is for trying the interface only: votes are not encrypted, do not use an eligibility roster, and demo receipts cannot be verified.

The app is plain HTML, CSS, and JavaScript. Candidate photos are resized in the browser. The blind-signature library is bundled locally in `vendor/` so voting does not load cryptography code from a third-party CDN. To rebuild the bundle after changing its pinned version, run `npm install` and `npm run build:crypto`.

## Firebase setup

1. Create a Firebase project, register a Web App, create Firestore, and enable **Email/Password** sign-in. Enable **Phone** only if you intend to configure the optional OTP flow. Configure email verification and authorized HTTPS domains.
2. Copy `.env.example` to `.env` and fill in the Firebase Web App values. Register the website in Firebase App Check with reCAPTCHA Enterprise and set `FIREBASE_APPCHECK_SITE_KEY`; set `FIREBASE_SUPPORT_EMAIL` to enable the help link.
3. Set up the Cloud Functions project on the Blaze plan, install the Firebase CLI, select the project with `firebase use --add`, then install dependencies with `npm --prefix functions install`.
4. Generate election keys locally:

   ```powershell
   node functions/tools/generate-keys.mjs
   ```

   Keep the files under `functions/secrets/` out of source control and store backups offline with access limited to the election trustees. The trustee private key is also downloaded once when an organizer creates an election.
5. Store the generated server keys in Secret Manager:

   ```powershell
   firebase functions:secrets:set ROSTER_HMAC_KEY --data-file functions/secrets/roster-hmac-key.txt
   firebase functions:secrets:set BLIND_RSA_PRIVATE_JWK --data-file functions/secrets/blindrsa-private.json
   firebase functions:secrets:set AUDIT_ED25519_PRIVATE_PEM --data-file functions/secrets/audit-signing-private.pem
   ```

6. Deploy the rules, functions, and static website:

   ```powershell
   firebase deploy --only firestore:rules,functions,hosting
   ```

   Functions enforce App Check. The site key must be registered for the deployed domain. The deployment uses Node.js 22 functions.

## Create and run a poll

Sign in as the organizer, choose **Create a poll**, enter the question and open/close times, then add one verified email address or full phone number per eligible voter. The roster is sent to the server for keyed hashing; the browser does not publish its entries. Add candidate names, optional photos, introductions, and promises. Review the live preview and publish.

The organizer’s browser downloads a trustee key file. Back it up securely outside the website. Voters sign in with a verified email or SMS phone number; the server compares that verified identity against the admin-managed roster. OTP proves control of the contact method, while the roster check determines eligibility.

Voters review a selection, then the browser encrypts the choice to the election public key. It requests a blind-signed one-time credential while authenticated, signs out, and submits the encrypted ballot without the Firebase voter account. Firestore rules deny direct client writes to polls, ballots, results, and voter records.

After voting closes, an organizer can download encrypted ballots and the signed event log. A trustee uses the private key offline to tally the ciphertexts, then enters final totals in the results page. Observers can independently decrypt and compare those totals:

```powershell
node functions/tools/verify-tally.mjs <encrypted-ballot-export.json> <trustee-key.json> <signed-audit-log.json>
node functions/tools/verify-audit-log.mjs <signed-audit-log.json>
```

The tally verifier decrypts every ballot, checks the exported ciphertext digest and totals, and validates that those same totals, ballot count, and digest appear in the signed `results-published` audit event.

Only after the offline tally checks out should the organizer publish the results. The server checks that the totals cover every received ballot and records the ciphertext-set digest with a signed Merkle event root. Each voter’s random private receipt checks inclusion of the encrypted-ballot event without returning the choice.

## Identity, language, accessibility, and help

- Phone OTP and verified email sign-in are supported. Eligibility is always checked against the organizer’s list.
- An authenticator app can be enrolled as a second factor. Firebase TOTP MFA requires Firebase Authentication with Identity Platform enabled and a verified email. It is optional in this prototype.
- Main navigation and key screen labels are available in English and Spanish. Candidate names, promises, and poll wording stay in the organizer’s language.
- The app includes a skip link, screen-reader labels and status announcements, visible keyboard focus, arrow-key candidate selection, larger type, reduced-motion styling, and browser-side photo resizing.
- Password recovery uses Firebase’s reset email. For a changed phone or lost authenticator, the voter contacts the configured organizer support address. The receipt and ballot are never needed for account recovery. Keep the same browser profile until the ballot is submitted: a lost profile can also lose an uncast anonymous credential, which cannot safely be reissued without risking a duplicate ballot. If that happens, the organizer must decide whether to restart the poll.

## What the security model does and does not claim

The eligibility roster stores keyed hashes of contact identifiers. Blind RSA signing is based on the RFC 9474 protocol and separates the identity check from the later ballot request. The ballot collection contains encrypted choice data, a random nullifier, and a receipt hash; it does not contain a Firebase UID or voter name. Election events are added to a Merkle tree, and each root is signed with an Ed25519 key held in Secret Manager. Open/close events are logged by a scheduled function, so their recorded observation may follow the scheduled time by a few minutes.

This design reduces direct identity-to-choice linkage and makes later changes to stored events detectable when observers retain signed roots. It does not eliminate network timing or service-operator correlation. The election uses one trustee decryption key, not threshold decryption; anyone holding that private key can decrypt the ballot export. The audit signing key and Firebase project administrators remain trusted. The system does not provide a zero-knowledge proof that every ciphertext encodes a valid option; the offline tally verifier fails if a ballot does not decrypt to a listed choice. Root signatures are not externally anchored outside the Firebase project.

This is not certified election software. Do not use it for government, union, corporate, or other high-stakes elections. A real election needs independent security review, a tested key ceremony, threshold trustees, verifiable ballot proofs, independent root anchoring, operational incident handling, and accessibility review.

## Project files

- `index.html`, `styles.css`, `app.js`: static site and user flows
- `firebase-config.js`: Firebase web settings, App Check site key, and support email
- `functions/index.js`: eligibility, blind credential issuance, encrypted ballot, receipt, turnout, tally publishing, and audit endpoints
- `functions/tools/`: signing-key generator and independent audit/tally verifiers
- `firestore.rules`: denies client-side election writes and protects server-only records
- `vendor/`: self-hosted browser bundle and licenses for blind RSA
