const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const STORE = { polls: "commonplace-polls-v2", votes: "commonplace-votes-v2" };
const FIREBASE_VERSION = "13.4.0";
const SECURE_FUNCTIONS_REGION = "us-central1";
const CREDENTIAL_PREFIX = "civicsecure-voting-credential-v1:";
const RECEIPT_PREFIX = "civicsecure-private-receipt-v1:";
const UI_COPY = {
  es: {
    "dashboard-heading": "Encuestas disponibles", "builder-heading": "Crear una encuesta", "review-heading": "Revisa tu selección",
    "confirmation-heading": "Recibimos tu voto", "results-heading": "Resultados de la encuesta", "how-heading": "Confianza y privacidad",
    "breadcrumb-dashboard": "Encuestas", "breadcrumb-builder": "Crear encuesta", "breadcrumb-poll": "Votar", "breadcrumb-review": "Revisar voto", "breadcrumb-confirmation": "Voto registrado", "breadcrumb-results": "Resultados", "breadcrumb-how": "Ayuda",
    "nav-dashboard": "Encuestas", "nav-builder": "Crear encuesta", "nav-poll": "Abrir encuesta", "nav-results": "Resultados", "nav-how": "Ayuda",
    "dashboard-lede": "Revisa las opciones y sus promesas antes de votar.", "builder-lede": "Configura fechas, añade opciones y revisa la vista previa.",
    "add-candidate": "＋ Añadir otra persona", "clear-builder": "Empezar de nuevo", "share-poll": "Copiar enlace", "clone-poll": "Duplicar encuesta",
    "security-note": "Para elecciones oficiales, utiliza un sistema auditado e independiente.", "return-to-polls": "Volver a las encuestas →",
  },
};
function preferredLanguage() { try { return localStorage.getItem("civicsecure-language") === "es" ? "es" : "en"; } catch { return "en"; } }
const state = {
  language: preferredLanguage(),
  user: null,
  isDemo: false,
  firebase: null,
  securityKeys: null,
  anonymousBallotInProgress: false,
  mfaResolver: null,
  pendingTotpSecret: null,
  polls: [],
  selectedPollId: null,
  selectedOptionId: null,
  receiptCode: "",
  resultPollId: null,
  draftCandidates: [],
  authMode: "signin",
  phoneConfirmation: null,
  recaptchaVerifier: null,
  resendTimer: null,
  renderedPollId: null,
  unsubscribePolls: null,
  unsubscribeResults: {},
  toastTimer: null,
  votedPollIds: new Set(),
  deepLinkOpened: false,
};
function applyLanguage(language = state.language) {
  state.language = language === "es" ? "es" : "en";
  try { localStorage.setItem("civicsecure-language", state.language); } catch { /* Language still applies for this page view. */ }
  document.documentElement.lang = state.language;
  const selector = $("#language-select"); if (selector) selector.value = state.language;
  const common = state.language === "es" ? UI_COPY.es : {
    "dashboard-heading": "Available polls", "builder-heading": "Create a new poll", "review-heading": "Review your choice", "confirmation-heading": "Your ballot was received", "results-heading": "Poll results", "how-heading": "Trust & privacy",
    "breadcrumb-dashboard": "Available polls", "breadcrumb-builder": "Create a poll", "breadcrumb-poll": "Cast your vote", "breadcrumb-review": "Review your vote", "breadcrumb-confirmation": "Vote recorded", "breadcrumb-results": "Past results", "breadcrumb-how": "Trust & privacy",
    "nav-dashboard": "Available polls", "nav-builder": "Create a poll", "nav-poll": "Open a poll", "nav-results": "Past results", "nav-how": "Trust & privacy",
    "dashboard-lede": "Review the choices, check the closing date, and vote when you’re ready.", "builder-lede": "Set dates, add choices, and review the preview before sharing.",
    "add-candidate": "＋ Add another person", "clear-builder": "Start over", "share-poll": "Copy poll link", "clone-poll": "Duplicate poll", "security-note": "For official elections, use a purpose-built, independently audited voting system.", "return-to-polls": "Return to polls →",
  };
  const assign = (id, value) => { const element = document.getElementById(id); if (element) element.textContent = value; };
  for (const [id, value] of Object.entries(common)) assign(id, value);
  const headingMap = ["dashboard-heading", "builder-heading", "review-heading", "confirmation-heading", "results-heading", "how-heading"];
  for (const id of headingMap) assign(id, common[id]);
  for (const button of $$(".sidebar .nav-list [data-screen]")) {
    const label = common[`nav-${button.dataset.screen}`];
    if (label && button.lastChild?.nodeType === Node.TEXT_NODE) button.lastChild.textContent = label;
  }
  const breadcrumb = document.getElementById("breadcrumb-current");
  const screen = document.querySelector(".screen.active")?.id?.replace("screen-", "") || "dashboard";
  if (breadcrumb) breadcrumb.textContent = common[`breadcrumb-${screen}`] || common["breadcrumb-dashboard"];
  const builderLead = document.querySelector("#screen-builder .page-lede"); if (builderLead) builderLead.textContent = common["builder-lede"];
  const dashboardLead = document.querySelector("#screen-dashboard .page-lede"); if (dashboardLead) dashboardLead.textContent = common["dashboard-lede"];
  const candidateButton = document.getElementById("add-candidate"); if (candidateButton) candidateButton.textContent = common["add-candidate"];
  const clear = document.getElementById("clear-builder"); if (clear) clear.textContent = common["clear-builder"];
  const share = document.getElementById("share-poll"); if (share) share.textContent = common["share-poll"];
  const clone = document.getElementById("clone-poll"); if (clone) clone.textContent = common["clone-poll"];
  const helpButton = document.querySelector("#screen-how > .button"); if (helpButton) helpButton.textContent = state.language === "es" ? "Volver al panel →" : "Back to dashboard →";
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
function escapeAttr(value = "") { return escapeHtml(value); }
function safePhoto(photo) {
  return typeof photo === "string" && /^data:image\/(jpeg|png|webp);base64,/i.test(photo) ? photo : "";
}
function initials(name = "?") { return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase() || "?"; }
function newId() { return globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
function makeReceiptCode() {
  const bytes = new Uint8Array(4);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `CS-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}
function getMillis(value) {
  if (typeof value === "number") return value;
  if (value && typeof value.toMillis === "function") return value.toMillis();
  const parsed = Date.parse(value || "");
  return Number.isNaN(parsed) ? 0 : parsed;
}
function formatDate(value, withTime = false) {
  const millis = getMillis(value);
  if (!millis) return "Not set";
  return new Intl.DateTimeFormat(undefined, withTime ? { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", year: "numeric" }).format(new Date(millis));
}
function pollStatus(poll) {
  const now = Date.now();
  if (!poll.published) return { label: "Draft", className: "closed", open: false };
  if (now < getMillis(poll.startsAt)) return { label: "Scheduled", className: "scheduled", open: false };
  if (now >= getMillis(poll.endsAt)) return { label: "Closed", className: "closed", open: false };
  return { label: "Open", className: "", open: true };
}
function localPolls() {
  try { const data = JSON.parse(localStorage.getItem(STORE.polls)); return Array.isArray(data) ? data : []; }
  catch { return []; }
}
function saveLocalPolls(polls) { localStorage.setItem(STORE.polls, JSON.stringify(polls)); }
function seedDemoPolls() {
  const now = Date.now();
  const options = [
    { id: "garden-option-maya", name: "Maya Chen", tagline: "Teacher · Garden volunteer", bio: "Maya has helped run the school garden for five years and wants the shared space to welcome every age.", promise: "I’ll add raised beds that are easier to reach, host one free gardening afternoon each month, and share a simple seasonal plan so neighbors can take part." },
    { id: "garden-option-david", name: "David Okafor", tagline: "Shop owner · New neighbor", bio: "David supports practical, low-cost improvements that help the garden serve the whole block.", promise: "I’ll organize a tool-sharing shelf, ask nearby businesses to sponsor seeds and soil, and keep a public list of what the garden needs before anyone spends money." },
    { id: "garden-option-elena", name: "Elena Rivera", tagline: "Community organizer · Lifelong resident", bio: "Elena wants the garden to reflect local food traditions and stay open to nearby families.", promise: "I’ll invite residents to choose what we grow, set aside space for community-picked vegetables, and create a weekly open hour for families and first-time gardeners." },
  ].map(option => ({ photo: "", ...option }));
  return [{
    id: "sample-greenfield-garden",
    title: "Greenfield Community Garden",
    question: "Which idea should guide our shared garden this summer?",
    description: "Help choose the next steps for our neighborhood garden. Read each person’s promise and select one choice.",
    startsAt: now - 24 * 60 * 60 * 1000,
    endsAt: now + 6 * 24 * 60 * 60 * 1000,
    options,
    optionIds: options.map(option => option.id),
    tallies: Object.fromEntries(options.map(option => [option.id, 0])),
    published: true,
    ownerUid: "demo-sample",
    createdAt: now - 24 * 60 * 60 * 1000,
    updatedAt: now - 24 * 60 * 60 * 1000,
  }];
}
function localVotes() {
  try { const data = JSON.parse(localStorage.getItem(STORE.votes)); return data && typeof data === "object" ? data : {}; }
  catch { return {}; }
}
function saveLocalVotes(votes) { localStorage.setItem(STORE.votes, JSON.stringify(votes)); }
function localVoteKey(pollId) { return `${state.user?.uid || "guest"}:${pollId}`; }
function getPoll(id) { return state.polls.find(poll => poll.id === id); }
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 3100);
}

function configuredFirebase(config) {
  return config && ["apiKey", "authDomain", "projectId", "appId"].every(key => typeof config[key] === "string" && config[key].trim() && !config[key].startsWith("YOUR_"));
}
async function initializeFirebase() {
  const config = window.POLL_FIREBASE_CONFIG;
  const supportEmail = typeof config?.supportEmail === "string" ? config.supportEmail.trim() : "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
    $("#support-link").href = `mailto:${encodeURIComponent(supportEmail)}?subject=CivicSecure%20voter%20support`;
    $("#support-link").hidden = false; $("#support-config-note").hidden = true;
  } else { $("#support-link").hidden = true; }
  if (!configuredFirebase(config)) {
    $("#connection-copy").textContent = "Firebase not connected · local demo available";
    return;
  }
  $("#connection-copy").textContent = "Connecting to Firebase…";
  try {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
    const [appSdk, authSdk, firestoreSdk, functionsSdk] = await Promise.all([
      import(base + "/firebase-app.js"), import(base + "/firebase-auth.js"), import(base + "/firebase-firestore.js"), import(base + "/firebase-functions.js"),
    ]);
    const app = appSdk.initializeApp(config);
    let appCheckReady = false;
    if (config.appCheckSiteKey) {
      try {
        const appCheckSdk = await import(base + "/firebase-app-check.js");
        appCheckSdk.initializeAppCheck(app, { provider: new appCheckSdk.ReCaptchaEnterpriseProvider(config.appCheckSiteKey), isTokenAutoRefreshEnabled: true });
        appCheckReady = true;
      } catch (error) { console.error("Firebase App Check setup failed", error); }
    }
    const auth = authSdk.getAuth(app);
    const db = firestoreSdk.getFirestore(app);
    const functions = functionsSdk.getFunctions(app, SECURE_FUNCTIONS_REGION);
    const phoneAuthEnabled = config.phoneAuthEnabled === true;
    const secureFunctionsEnabled = config.secureFunctionsEnabled === true;
    state.firebase = { appSdk, authSdk, firestoreSdk, functionsSdk, auth, db, functions, appCheckReady, phoneAuthEnabled, secureFunctionsEnabled };
    $("#auth-connection").classList.add("cloud-ready");
    $("#connection-copy").textContent = secureFunctionsEnabled
      ? "Firebase connected · sign in to continue"
      : "Firebase email sign-in connected · poll creation is in local demo mode on Spark";
    $("#toggle-phone-mode").hidden = !phoneAuthEnabled;
    authSdk.onAuthStateChanged(auth, user => {
      if (user) enterApp(user, false);
      else if (!state.isDemo && !state.anonymousBallotInProgress) showAuth();
    });
    if (secureFunctionsEnabled && !state.firebase.appCheckReady) {
      $("#connection-copy").textContent = "Firebase connected · configure App Check to enable private online voting";
      $("#auth-connection").classList.remove("cloud-ready");
    }
  } catch (error) {
    console.error("Firebase connection error", error);
    $("#connection-copy").textContent = "Firebase could not connect · demo mode is available";
    showAuthError("Firebase setup could not connect. Check the web config and try demo mode.");
  }
}

async function callSecureFunction(name, data = {}) {
  if (!state.firebase) throw new Error("Connect Firebase to continue.");
  if (!state.firebase.secureFunctionsEnabled) throw new Error("Online poll publishing and voting are not enabled on Firebase Spark. Use demo mode for a local poll, or enable the Cloud Functions backend on Blaze.");
  if (!state.firebase.appCheckReady) throw new Error("Secure online voting is disabled until you add an App Check reCAPTCHA Enterprise site key in firebase-config.js and register it in Firebase.");
  const callable = state.firebase.functionsSdk.httpsCallable(state.firebase.functions, name, { timeout: 120000 });
  const response = await callable(data);
  return response.data;
}

function showAuth() {
  state.user = null;
  $("#app-shell").hidden = true;
  $("#auth-screen").hidden = false;
}
function showAuthError(message = "") { $("#auth-error").textContent = message; }
function enterApp(user, demo) {
  state.user = user;
  state.isDemo = demo;
  state.selectedOptionId = null;
  state.receiptCode = "";
  state.renderedPollId = null;
  state.votedPollIds = new Set();
  state.deepLinkOpened = false;
  $("#auth-screen").hidden = true;
  $("#app-shell").hidden = false;
  const name = demo ? (user.displayName || "Demo member") : (user.displayName || user.email?.split("@")[0] || "Member");
  $("#profile-name").textContent = name;
  $("#profile-email").textContent = user.email || (demo ? "Local demo account" : "Signed in");
  $("#profile-avatar").textContent = initials(name);
  const secureFunctionsEnabled = Boolean(state.firebase?.secureFunctionsEnabled);
  $("#eligibility-roster-fields").hidden = demo || !secureFunctionsEnabled;
  $("#free-tier-note").hidden = demo || secureFunctionsEnabled;
  $("#builder-free-tier-note").hidden = demo || secureFunctionsEnabled;
  $("#publish-poll-button").disabled = !demo && !secureFunctionsEnabled;
  $("#publish-poll-button").innerHTML = !demo && !secureFunctionsEnabled ? "Available in local demo" : "Publish poll <span>→</span>";
  $("#account-security").hidden = demo;
  $("#account-security").textContent = !demo && user.multiFactor?.enrolledFactors?.length ? "Authenticator enabled" : "Authenticator setup";
  $("#mode-pill").innerHTML = demo ? "<i></i> LOCAL DEMO" : !secureFunctionsEnabled ? "<i></i> FIREBASE EMAIL · SPARK" : state.firebase?.appCheckReady ? "<i></i> CHECKING SECURE BACKEND" : "<i></i> APP CHECK REQUIRED";
  $("#mode-pill").classList.toggle("cloud-ready", !demo);
  $("#account-security").hidden = demo;
  $("#account-security").textContent = !demo && user.multiFactor?.enrolledFactors?.length ? "Authenticator enabled" : "Authenticator setup";
  $("#resend-verification").hidden = demo || !user.email || user.emailVerified;
  if (!demo && secureFunctionsEnabled) checkSecureBackend();
  if (state.unsubscribePolls) { state.unsubscribePolls(); state.unsubscribePolls = null; }
  Object.values(state.unsubscribeResults).forEach(unsubscribe => unsubscribe());
  state.unsubscribeResults = {};
  openScreen("dashboard");
  if (demo) {
    state.polls = localPolls();
    if (!localStorage.getItem(STORE.polls)) {
      state.polls = seedDemoPolls();
      saveLocalPolls(state.polls);
    }
    renderDashboard();
    maybeOpenDeepLink();
  } else {
    subscribePolls();
  }
}

async function checkSecureBackend() {
  if (!state.firebase?.secureFunctionsEnabled || !state.firebase?.appCheckReady) return;
  try {
    const keys = await callSecureFunction("getVotingSecurityKeys");
    state.securityKeys = keys;
    $("#mode-pill").innerHTML = "<i></i> SECURE BALLOT BACKEND READY";
  } catch (error) {
    console.warn("Secure voting backend is not ready", error);
    $("#mode-pill").innerHTML = "<i></i> BACKEND SETUP REQUIRED";
  }
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isSignup = mode === "signup";
  $("#auth-title").textContent = isSignup ? "Create your account" : "Sign in to your polls";
  $("#auth-submit").innerHTML = `${isSignup ? "Create account" : "Sign in"} <span>→</span>`;
  $("#toggle-auth-mode").textContent = isSignup ? "Sign in" : "Create an account";
  $("#auth-switch-copy").textContent = isSignup ? "Already have an account?" : "New to CivicSecure?";
  $("#name-label").hidden = !isSignup;
  $("#name-input").hidden = !isSignup;
  $("#name-input").required = isSignup;
  $("#name-input").autocomplete = isSignup ? "name" : "off";
  $("#auth-password").autocomplete = isSignup ? "new-password" : "current-password";
  $("#forgot-password").hidden = isSignup;
  showAuthError("");
}
function authMessage(error) {
  const messages = {
    "auth/invalid-credential": "That email and password combination was not recognized.",
    "auth/email-already-in-use": "An account already uses that email. Try signing in instead.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/network-request-failed": "Network connection failed. Check your internet and try again.",
    "auth/user-not-found": "No account was found for that email.",
    "auth/wrong-password": "That password was not recognized.",
    "auth/operation-not-allowed": "Enable Phone sign-in in Firebase Authentication to use SMS verification.",
    "auth/invalid-phone-number": "Enter a valid phone number with its country code, such as +1 555 010 0123.",
    "auth/too-many-requests": "Firebase has temporarily limited verification requests. Wait a while, then try again.",
    "auth/quota-exceeded": "The Firebase SMS verification quota has been reached for this project.",
    "auth/captcha-check-failed": "The security check expired. Try sending a new code.",
    "auth/code-expired": "That code expired. Request a new verification code.",
    "auth/invalid-verification-code": "That code was not recognized. Check it and try again.",
    "auth/invalid-app-credential": "The security check could not be confirmed. Reload the page and try again.",
  };
  return messages[error?.code] || error?.message || "We couldn’t complete that request. Please try again.";
}
function clearRecaptcha() {
  if (state.recaptchaVerifier) {
    try { state.recaptchaVerifier.clear(); } catch {}
    state.recaptchaVerifier = null;
  }
  const container = $("#recaptcha-container");
  if (container) container.replaceChildren();
}
function startResendCountdown() {
  clearInterval(state.resendTimer);
  let seconds = 60;
  const button = $("#resend-phone-code");
  button.hidden = false;
  button.disabled = true;
  button.textContent = `Resend code in 0:${String(seconds).padStart(2, "0")}`;
  state.resendTimer = setInterval(() => {
    seconds -= 1;
    if (seconds <= 0) {
      clearInterval(state.resendTimer);
      state.resendTimer = null;
      button.disabled = false;
      button.textContent = "Send a new code";
    } else button.textContent = `Resend code in 0:${String(seconds).padStart(2, "0")}`;
  }, 1000);
}
function togglePhoneMode() {
  if (!state.firebase?.phoneAuthEnabled) {
    showAuthError("Phone OTP is not enabled for this Firebase project. Sign in with email or use demo mode.");
    return;
  }
  const showPhone = $("#phone-auth-panel").hidden;
  if (!showPhone) {
    clearRecaptcha();
    clearInterval(state.resendTimer);
    state.resendTimer = null;
    state.phoneConfirmation = null;
    $("#phone-code-row").hidden = true;
    $("#send-phone-code").hidden = false;
    $("#verify-phone-code").hidden = true;
    $("#resend-phone-code").hidden = true;
    $("#phone-code").value = "";
    $("#phone-label").hidden = false;
    $("#phone-input").hidden = false;
    $("#phone-help").hidden = false;
    $("#auth-title").textContent = state.authMode === "signup" ? "Create your account" : "Sign in to your polls";
    $("#auth-subtitle").textContent = "Manage your account with email sign-in. Use demo mode to create and try polls on the free Spark setup.";
  }
  $("#phone-auth-panel").hidden = !showPhone;
  $("#auth-form").hidden = showPhone;
  $("#toggle-phone-mode").textContent = showPhone ? "Use email and password instead" : "Use phone OTP to vote online";
  $("#forgot-password").hidden = showPhone || state.authMode === "signup";
  $("#auth-switch").hidden = showPhone;
  $("#auth-divider").hidden = showPhone;
  $("#phone-error").textContent = "";
  $("#phone-status").textContent = "";
  if (showPhone) $("#phone-input").focus();
}
async function sendPhoneCode() {
  const phone = $("#phone-input").value.replace(/[\s()-]/g, "");
  const errorBox = $("#phone-error");
  errorBox.textContent = "";
  $("#phone-status").textContent = "";
  if (!state.firebase) { errorBox.textContent = "Connect Firebase and enable Phone sign-in to receive an SMS code."; return; }
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) { errorBox.textContent = "Enter your full phone number with country code, for example +1 555 010 0123."; $("#phone-input").focus(); return; }
  const button = $("#send-phone-code");
  const resendButton = $("#resend-phone-code");
  button.disabled = true;
  button.textContent = "Sending code…";
  if (!resendButton.hidden) { resendButton.disabled = true; resendButton.textContent = "Sending code…"; }
  try {
    clearRecaptcha();
    const { authSdk, auth } = state.firebase;
    state.recaptchaVerifier = new authSdk.RecaptchaVerifier(auth, "recaptcha-container", { size: "normal" });
    await state.recaptchaVerifier.render();
    state.phoneConfirmation = await authSdk.signInWithPhoneNumber(auth, phone, state.recaptchaVerifier);
    clearRecaptcha();
    $("#phone-label").hidden = true;
    $("#phone-input").hidden = true;
    $("#phone-help").hidden = true;
    $("#phone-code-row").hidden = false;
    $("#auth-title").textContent = "Verify your code";
    $("#auth-subtitle").textContent = `Enter the 6-digit code sent to ${phone}.`;
    $("#send-phone-code").hidden = true;
    $("#verify-phone-code").hidden = false;
    startResendCountdown();
    $("#phone-status").textContent = `A verification code was sent to ${phone}.`;
    $("#phone-code").focus();
  } catch (error) {
    clearRecaptcha();
    errorBox.textContent = authMessage(error);
    if (!resendButton.hidden) { resendButton.disabled = false; resendButton.textContent = "Try sending again"; }
  } finally {
    button.disabled = false;
    button.textContent = "Send code";
  }
}
async function verifyPhoneCode() {
  const code = $("#phone-code").value.replace(/\s/g, "");
  if (!state.phoneConfirmation) { $("#phone-error").textContent = "Send a verification code first."; return; }
  if (!/^\d{6}$/.test(code)) { $("#phone-error").textContent = "Enter the 6-digit code from your text message."; $("#phone-code").focus(); return; }
  const button = $("#verify-phone-code");
  button.disabled = true;
  button.textContent = "Verifying…";
  $("#phone-error").textContent = "";
  try {
    await state.phoneConfirmation.confirm(code);
    clearRecaptcha();
    clearInterval(state.resendTimer);
    state.resendTimer = null;
    $("#phone-status").textContent = "Phone verified. Opening your polls…";
  } catch (error) {
    $("#phone-error").textContent = authMessage(error);
  } finally {
    button.disabled = false;
    button.textContent = "Verify and continue";
  }
}
async function submitAuth(event) {
  event.preventDefault();
  showAuthError("");
  const email = $("#auth-email").value.trim().toLowerCase();
  const password = $("#auth-password").value;
  const displayName = $("#name-input").value.trim();
  if (!email || !$("#auth-email").validity.valid) { showAuthError("Enter a valid email address."); return; }
  if (password.length < 6) { showAuthError("Your password needs at least 6 characters."); return; }
  if (!state.firebase) { showAuthError("Connect a Firebase project to use account sign-in. Choose demo mode to explore the poll builder now."); return; }
  $("#auth-submit").disabled = true;
  $("#auth-submit").textContent = state.authMode === "signup" ? "Creating account…" : "Signing in…";
  try {
    const { authSdk, auth } = state.firebase;
    if (state.authMode === "signup") {
      const result = await authSdk.createUserWithEmailAndPassword(auth, email, password);
      if (displayName) await authSdk.updateProfile(result.user, { displayName });
      await authSdk.sendEmailVerification(result.user);
      await authSdk.signOut(auth);
      showAuthError("Check your email and verify the address before signing in to vote or create an election.");
    } else {
      await authSdk.signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    if (error.code === "auth/multi-factor-auth-required" && state.firebase) {
      try {
        state.mfaResolver = state.firebase.authSdk.getMultiFactorResolver(state.firebase.auth, error);
        const totpHint = state.mfaResolver.hints.find(hint => hint.factorId === state.firebase.authSdk.TotpMultiFactorGenerator.FACTOR_ID);
        if (!totpHint) throw new Error("This account has an enrolled factor that this page cannot verify.");
        state.mfaTotpHint = totpHint;
        state.pendingTotpSecret = null;
        $("#authenticator-title").textContent = "Verify authenticator code";
        $("#authenticator-copy").textContent = "Enter the current 6-digit code from your authenticator app.";
        $("#authenticator-code").hidden = false;
        $("#authenticator-secret-wrap").hidden = true;
        $("#authenticator-error").textContent = "";
        $("#authenticator-dialog").showModal();
        $("#authenticator-code").focus();
      } catch (mfaError) { showAuthError(authMessage(mfaError)); }
    } else showAuthError(authMessage(error));
  } finally {
    $("#auth-submit").disabled = false;
    $("#auth-submit").innerHTML = `${state.authMode === "signup" ? "Create account" : "Sign in"} <span>→</span>`;
  }
}

async function startAuthenticatorSetup() {
  const user = state.user;
  const sdk = state.firebase?.authSdk;
  if (!user || !sdk) { showToast("Sign in before setting up an authenticator app."); return; }
  if (!user.email || !user.emailVerified) { showToast("Verify your email before enabling an authenticator app."); return; }
  const password = window.prompt("For account security, re-enter your password to set up an authenticator app.");
  if (!password) return;
  try {
    await sdk.reauthenticateWithCredential(user, sdk.EmailAuthProvider.credential(user.email, password));
    const session = await sdk.multiFactor(user).getSession();
    state.pendingTotpSecret = await sdk.TotpMultiFactorGenerator.generateSecret(session);
    $("#authenticator-title").textContent = "Authenticator app setup";
    $("#authenticator-copy").textContent = "Add this key to an authenticator app. Keep it private; it can generate sign-in codes for your account.";
    $("#authenticator-secret").textContent = state.pendingTotpSecret.secretKey;
    $("#authenticator-secret-wrap").hidden = false;
    $("#authenticator-code").hidden = true;
    $("#authenticator-error").textContent = "";
    $("#authenticator-action").textContent = "Verify and enable";
    $("#authenticator-dialog").showModal();
  } catch (error) {
    const message = error.code === "auth/operation-not-allowed" ? "Authenticator MFA needs Firebase Authentication with Identity Platform enabled for this project." : authMessage(error);
    showToast(message);
  }
}
async function completeAuthenticatorAction() {
  const sdk = state.firebase?.authSdk;
  const button = $("#authenticator-action");
  button.disabled = true;
  try {
    if (state.pendingTotpSecret) {
      const code = $("#authenticator-verify-code").value.trim();
      if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from your authenticator app.");
      const assertion = sdk.TotpMultiFactorGenerator.assertionForEnrollment(state.pendingTotpSecret, code);
      await sdk.multiFactor(state.user).enroll(assertion, "Authenticator app");
      state.pendingTotpSecret = null;
      $("#authenticator-dialog").close();
      showToast("Authenticator app added as a second sign-in factor.");
    } else if (state.mfaResolver) {
      const code = $("#authenticator-code").value.trim();
      if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit code from your authenticator app.");
      const assertion = sdk.TotpMultiFactorGenerator.assertionForSignIn(state.mfaTotpHint.uid, code);
      await state.mfaResolver.resolveSignIn(assertion);
      state.mfaResolver = null; state.mfaTotpHint = null;
      $("#authenticator-dialog").close();
    }
  } catch (error) { $("#authenticator-error").textContent = error.message || authMessage(error); }
  finally { button.disabled = false; }
}
async function resetPassword() {
  if (!state.firebase) { showAuthError("Add your Firebase web config to enable password reset."); return; }
  const email = $("#auth-email").value.trim();
  if (!email || !$("#auth-email").validity.valid) { showAuthError("Enter your email address first."); $("#auth-email").focus(); return; }
  try {
    await state.firebase.authSdk.sendPasswordResetEmail(state.firebase.auth, email);
    showAuthError("Password reset email sent. Check your inbox.");
  } catch (error) { showAuthError(authMessage(error)); }
}
function enterDemo() {
  const typedName = $("#name-input").value.trim();
  const typedEmail = $("#auth-email").value.trim().toLowerCase();
  const email = typedEmail && $("#auth-email").validity.valid ? typedEmail : "neighbor@example.com";
  const displayName = typedName || email.split("@")[0].split(/[._-]/).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ") || "Demo member";
  enterApp({ uid: `demo-${email}`, email, displayName }, true);
  showToast("You’re exploring in local demo mode. This account is not authenticated.");
}
async function signOut() {
  if (!state.isDemo && state.firebase) await state.firebase.authSdk.signOut(state.firebase.auth);
  if (state.unsubscribePolls) { state.unsubscribePolls(); state.unsubscribePolls = null; }
  Object.values(state.unsubscribeResults).forEach(unsubscribe => unsubscribe());
  state.unsubscribeResults = {};
  state.user = null;
  state.isDemo = false;
  clearRecaptcha();
  clearInterval(state.resendTimer);
  state.resendTimer = null;
  state.phoneConfirmation = null;
  showAuth();
}

function subscribePolls() {
  const { firestoreSdk: fs, db } = state.firebase;
  state.unsubscribePolls = fs.onSnapshot(fs.collection(db, "polls"), snapshot => {
    const previousTallies = new Map(state.polls.map(poll => [poll.id, poll.tallies || {}]));
    state.polls = snapshot.docs.map(document => ({ id: document.id, ...document.data(), tallies: previousTallies.get(document.id) || {} })).filter(poll => poll.published === true && poll.securityProtocol === "blindrsa-merkle-v1");
    state.polls.sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
    subscribeResults();
    renderDashboard();
    maybeOpenDeepLink();
    if (state.selectedPollId && !$("#screen-poll").hidden) renderPoll();
    if (!$("#screen-results").hidden) renderResults();
  }, error => {
    console.error("Could not load polls", error);
    showToast("Could not load shared polls. Check the Firestore rules in your Firebase project.");
  });
}
function maybeOpenDeepLink() {
  if (state.deepLinkOpened) return;
  const pollId = new URLSearchParams(window.location.search).get("poll");
  if (!pollId) return;
  if (getPoll(pollId)) {
    state.deepLinkOpened = true;
    state.selectedPollId = pollId;
    openScreen("poll");
  }
}
function subscribeResults() {
  const { firestoreSdk: fs, db } = state.firebase;
  const liveIds = new Set(state.polls.map(poll => poll.id));
  for (const [pollId, unsubscribe] of Object.entries(state.unsubscribeResults)) {
    if (!liveIds.has(pollId)) { unsubscribe(); delete state.unsubscribeResults[pollId]; }
  }
  state.polls.forEach(poll => {
    if (state.unsubscribeResults[poll.id]) return;
    state.unsubscribeResults[poll.id] = fs.onSnapshot(fs.collection(db, "polls", poll.id, "results"), snapshot => {
      const current = getPoll(poll.id);
      if (!current) return;
      current.tallies = Object.fromEntries(snapshot.docs.map(document => [document.id, Number(document.data().votes || 0)]));
      renderDashboard();
      if (state.selectedPollId === poll.id && !$("#screen-poll").hidden) renderPoll();
      if (state.resultPollId === poll.id && !$("#screen-results").hidden) renderResults();
    }, error => console.warn("Could not load poll totals", error));
  });
}

function openScreen(screen) {
  const known = ["dashboard", "builder", "poll", "review", "confirmation", "results", "how"];
  if (!known.includes(screen)) return;
  if (screen === "poll" && !getPoll(state.selectedPollId)) screen = "dashboard";
  if (screen === "review") {
    const poll = getPoll(state.selectedPollId);
    const needsPhoneOtp = !state.isDemo && !(state.user?.emailVerified || state.user?.phoneNumber);
    const secureBackendMissing = !state.isDemo && (!state.firebase?.secureFunctionsEnabled || !state.firebase?.appCheckReady || poll?.securityProtocol !== "blindrsa-merkle-v1");
    if (!poll || !state.selectedOptionId || !pollStatus(poll).open || needsPhoneOtp || secureBackendMissing || state.votedPollIds.has(poll.id)) {
      showToast(needsPhoneOtp ? "Sign in with a verified email or phone before continuing." : secureBackendMissing ? "The private ballot backend is not configured for this poll yet." : "Select an available choice before continuing.");
      screen = "poll";
    }
  }
  if (screen === "confirmation" && !state.receiptCode) screen = state.selectedPollId ? "poll" : "dashboard";
  if (screen === "poll" && state.renderedPollId !== state.selectedPollId) {
    state.selectedOptionId = null;
    state.receiptCode = "";
    state.renderedPollId = state.selectedPollId;
  }
  $$(".screen").forEach(section => {
    const active = section.id === `screen-${screen}`;
    section.hidden = !active;
    section.classList.toggle("active", active);
  });
  $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.screen === screen));
  const labels = { dashboard: "Available polls", builder: "Create a poll", poll: "Cast your vote", review: "Review your vote", confirmation: "Vote recorded", results: "Past results", how: "Trust & privacy" };
  $("#breadcrumb-current").textContent = labels[screen];
  applyLanguage();
  if (screen === "dashboard") renderDashboard();
  if (screen === "builder") { if (!state.draftCandidates.length) resetBuilder(); renderCandidateEditors(); renderPreview(); }
  if (screen === "poll") renderPoll();
  if (screen === "review") renderReview();
  if (screen === "confirmation") renderConfirmation();
  if (screen === "results") renderResults();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderDashboard() {
  const totalVotes = state.polls.reduce((sum, poll) => sum + Object.values(poll.tallies || {}).reduce((sub, count) => sub + Number(count || 0), 0), 0);
  const totalCandidates = state.polls.reduce((sum, poll) => sum + (poll.options?.length || 0), 0);
  $("#stat-polls").textContent = String(state.polls.length);
  $("#stat-votes").textContent = totalVotes.toLocaleString();
  $("#stat-candidates").textContent = totalCandidates.toLocaleString();
  const grid = $("#poll-grid");
  if (!state.polls.length) {
    grid.innerHTML = `<div class="empty-state"><div class="empty-icon">＋</div><h3>Your first poll starts here</h3><p>Add a clear question, include the people and their promises, and share it with your group.</p><button class="button button-primary" data-screen="builder">Create your first poll <span>→</span></button></div>`;
    return;
  }
  grid.innerHTML = state.polls.map(poll => {
    const status = pollStatus(poll);
    const votes = Object.values(poll.tallies || {}).reduce((sum, count) => sum + Number(count || 0), 0);
    return `<button class="poll-tile" type="button" data-open-poll="${escapeAttr(poll.id)}"><span class="tile-top"><span class="status-badge ${status.className}">${status.label}</span><span class="tile-date">Closes ${escapeHtml(formatDate(poll.endsAt))}</span></span><h3>${escapeHtml(poll.title || "Untitled poll")}</h3><p>${escapeHtml(poll.question || "Choose an option")}</p><span class="tile-bottom"><span class="tile-votes">${votes.toLocaleString()} ${votes === 1 ? "vote" : "votes"} · ${poll.options?.length || 0} choices</span><span class="tile-open">Open poll ↗</span></span></button>`;
  }).join("");
}

function blankCandidate() { return { id: newId(), name: "", tagline: "", bio: "", promise: "", photo: "" }; }
function localDateTimeValue(date) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
function resetBuilder() {
  $("#poll-form").reset();
  $("#poll-start-input").value = localDateTimeValue(new Date(Date.now() - (new Date().getTimezoneOffset() * 60000) % 60000));
  $("#poll-end-input").value = localDateTimeValue(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
  $("#eligible-voters-input").value = "";
  $("#eligible-count").textContent = "0";
  state.draftCandidates = [blankCandidate(), blankCandidate()];
  renderCandidateEditors();
  renderPreview();
}
function renderCandidateEditors() {
  const list = $("#candidate-editor-list");
  list.innerHTML = state.draftCandidates.map((candidate, index) => {
    const photo = safePhoto(candidate.photo);
    return `<article class="candidate-editor" data-index="${index}"><div class="editor-top"><strong>Person ${index + 1}</strong>${state.draftCandidates.length > 2 ? `<button type="button" class="remove-candidate" data-remove-candidate="${index}">Remove</button>` : ""}</div><div class="editor-fields"><label class="photo-picker ${photo ? "has-photo" : ""}" aria-label="Add a photo for person ${index + 1}"><span class="photo-icon">＋</span><small>${photo ? "Change photo" : "Add photo"}</small>${photo ? `<img src="${escapeAttr(photo)}" alt="Candidate preview" />` : ""}<input type="file" accept="image/png,image/jpeg,image/webp" data-photo-index="${index}" aria-label="Upload a photo" /></label><div class="editor-text-fields"><div><label for="name-${index}">Name <span class="required-mark">*</span></label><input id="name-${index}" data-candidate-field="name" value="${escapeAttr(candidate.name)}" maxlength="70" placeholder="Full name" /></div><div><label for="tagline-${index}">Role or tagline</label><input id="tagline-${index}" data-candidate-field="tagline" value="${escapeAttr(candidate.tagline)}" maxlength="90" placeholder="Parent · Local organizer" /></div><div class="promise-field"><label for="promise-${index}">What they promise <span class="required-mark">*</span></label><textarea id="promise-${index}" data-candidate-field="promise" rows="3" maxlength="800" placeholder="What will they work to do? Be specific so voters can compare.">${escapeHtml(candidate.promise)}</textarea></div><div class="promise-field"><label for="bio-${index}">Short introduction <span class="optional-label">OPTIONAL</span></label><textarea id="bio-${index}" data-candidate-field="bio" rows="2" maxlength="240" placeholder="A few lines about their experience or background.">${escapeHtml(candidate.bio)}</textarea></div></div></div></article>`;
  }).join("");
}
function renderPreview() {
  const roster = [...new Set($("#eligible-voters-input").value.split(/\r?\n/).map(normalizeRosterIdentifier).filter(Boolean))];
  $("#eligible-count").textContent = String(roster.length);
  const title = $("#poll-title-input").value.trim() || "Your poll name";
  const question = $("#poll-question-input").value.trim() || "Your poll question will appear here.";
  const description = $("#poll-description-input").value.trim();
  const people = state.draftCandidates.map(candidate => {
    const photo = safePhoto(candidate.photo);
    return `<div class="preview-person">${photo ? `<img src="${escapeAttr(photo)}" alt="" />` : `<span class="preview-avatar">${candidate.name ? escapeHtml(initials(candidate.name)) : "＋"}</span>`}<div><strong>${escapeHtml(candidate.name || "Person’s name")}</strong><p>${escapeHtml(candidate.tagline || "Role or short introduction")}</p>${candidate.promise ? `<p class="preview-promise">${escapeHtml(candidate.promise)}</p>` : `<p class="preview-promise">Their promise will appear here.</p>`}</div></div>`;
  }).join("");
  $("#poll-preview").innerHTML = `<div class="preview-status">✳ COMMUNITY POLL</div><h3>${escapeHtml(title)}</h3><p class="preview-question">${escapeHtml(question)}</p>${description ? `<p class="preview-description">${escapeHtml(description)}</p>` : ""}${people}<div class="preview-footer">Select one person · Voting is one-time</div>`;
}
async function compressPhoto(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Choose a JPG, PNG, or WebP image.");
  if (file.size > 8 * 1024 * 1024) throw new Error("Choose an image under 8 MB.");
  const bitmap = await createImageBitmap(file);
  const maxSide = 320;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL("image/jpeg", 0.68);
}
function addCandidate() {
  if (state.draftCandidates.length >= 8) { showToast("A poll can include up to 8 people in this version."); return; }
  state.draftCandidates.push(blankCandidate());
  renderCandidateEditors();
  renderPreview();
}
function updateDraftField(event) {
  const field = event.target.dataset.candidateField;
  const editor = event.target.closest(".candidate-editor");
  if (!field || !editor) return;
  const candidate = state.draftCandidates[Number(editor.dataset.index)];
  if (!candidate) return;
  candidate[field] = event.target.value;
  renderPreview();
}
async function handlePhotoChange(event) {
  const input = event.target.closest("[data-photo-index]");
  if (!input?.files?.[0]) return;
  const index = Number(input.dataset.photoIndex);
  try {
    state.draftCandidates[index].photo = await compressPhoto(input.files[0]);
    renderCandidateEditors();
    renderPreview();
  } catch (error) { showToast(error.message); }
}
async function handleRosterFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 1000000) { showToast("Choose a roster file smaller than 1 MB."); event.target.value = ""; return; }
  try {
    const lines = (await file.text()).replace(/^\uFEFF/, "").split(/\r?\n/).filter(line => line.trim());
    const parseLine = line => {
      const cells = []; let value = "", quoted = false;
      for (let index = 0; index < line.length; index += 1) {
        const character = line[index];
        if (character === "\"" && quoted && line[index + 1] === "\"") { value += "\""; index += 1; }
        else if (character === "\"") quoted = !quoted;
        else if (character === "," && !quoted) { cells.push(value.trim()); value = ""; }
        else value += character;
      }
      cells.push(value.trim()); return cells;
    };
    const rows = lines.map(parseLine);
    const header = rows[0].map(cell => cell.toLowerCase());
    const identityColumn = header.findIndex(cell => /email|phone|mobile|identifier/.test(cell));
    const hasHeader = identityColumn >= 0;
    const values = rows.slice(hasHeader ? 1 : 0).map(row => row[hasHeader ? identityColumn : 0]).filter(Boolean);
    if (!values.length) throw new Error("No email addresses or phone numbers were found. Use one identity per row or add an Email/Phone column header.");
    $("#eligible-voters-input").value = values.join("\n");
    renderPreview(); showToast(values.length.toLocaleString() + " roster entries imported. Check the list before publishing.");
  } catch (error) { showToast(error.message || "Could not read this roster file."); }
  finally { event.target.value = ""; }
}
function createPollPayload() {
  const title = $("#poll-title-input").value.trim();
  const question = $("#poll-question-input").value.trim();
  const description = $("#poll-description-input").value.trim();
  const startsAtDate = new Date($("#poll-start-input").value);
  const endsAtDate = new Date($("#poll-end-input").value);
  if (!title || !question) throw new Error("Add a poll name and question first.");
  if (!startsAtDate.getTime() || !endsAtDate.getTime() || endsAtDate <= startsAtDate) throw new Error("Choose a closing time that comes after the opening time.");
  if (state.draftCandidates.length < 2) throw new Error("Add at least two people or choices.");
  const options = state.draftCandidates.map((candidate, index) => {
    if (!candidate.name.trim()) throw new Error(`Add a name for Person ${index + 1}.`);
    if (!candidate.promise.trim()) throw new Error(`Add a promise for ${candidate.name.trim()}.`);
    return { ...candidate, name: candidate.name.trim(), tagline: candidate.tagline.trim(), bio: candidate.bio.trim(), promise: candidate.promise.trim(), photo: safePhoto(candidate.photo) };
  });
  const eligibleVoters = state.isDemo ? [] : [...new Set($("#eligible-voters-input").value.split(/\r?\n/).map(normalizeRosterIdentifier).filter(Boolean))];
  if (!state.isDemo && !eligibleVoters.length) throw new Error("Add the verified email addresses or phone numbers allowed to vote.");
  return { title, question, description, startsAtDate, endsAtDate, options, eligibleVoters, tallies: Object.fromEntries(options.map(option => [option.id, 0])) };
}
function normalizeRosterIdentifier(value) {
  const text = value.trim();
  return text.includes("@") ? text.toLowerCase() : text.replace(/[\s().-]/g, "");
}

let blindRsaModulePromise;
function base64UrlFromBytes(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function bytesFromBase64Url(value) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function bytesFromHex(value) { return Uint8Array.from(value.match(/.{2}/g) || [], byte => parseInt(byte, 16)); }
function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
async function locallyVerifyReceipt(result, pollId) {
  const canonical = stableJson(Object.assign({ protocol: "civicsecure-merkle-v1", pollId, sequence: result.sequence }, result.event));
  const leafBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
  const leafHash = [...leafBytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  if (leafHash !== result.leafHash) return false;
  let computed = result.leafHash;
  for (const item of result.inclusionProof || []) {
    const left = item.side === "left" ? bytesFromHex(item.hash) : bytesFromHex(computed);
    const right = item.side === "left" ? bytesFromHex(computed) : bytesFromHex(item.hash);
    const merged = new Uint8Array(1 + left.length + right.length);
    merged[0] = 1; merged.set(left, 1); merged.set(right, 1 + left.length);
    const hashBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", merged));
    computed = [...hashBytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  }
  if (computed !== result.root) return false;
  const pem = result.auditPublicKeyPem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const publicDer = atob(pem);
  const publicBytes = Uint8Array.from(publicDer, character => character.charCodeAt(0));
  const key = await crypto.subtle.importKey("spki", publicBytes, { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "Ed25519" }, key, bytesFromBase64Url(result.rootSignature), bytesFromHex(result.root));
}
function secureRandomToken(size = 32) { return base64UrlFromBytes(crypto.getRandomValues(new Uint8Array(size))); }
function serializeCrypto(value) { return JSON.stringify(value, (_key, item) => typeof item === "bigint" ? { __bigint: String(item) } : item instanceof Uint8Array ? { __bytes: Array.from(item) } : item); }
function deserializeCrypto(value) { return JSON.parse(value, (_key, item) => item && typeof item === "object" && item.__bigint ? BigInt(item.__bigint) : item && typeof item === "object" && item.__bytes ? Uint8Array.from(item.__bytes) : item); }
function credentialKey(pollId) { return `${CREDENTIAL_PREFIX}${pollId}`; }
function receiptKey(pollId) { return `${RECEIPT_PREFIX}${pollId}`; }
function getStoredCredential(pollId) { try { return JSON.parse(localStorage.getItem(credentialKey(pollId)) || "null"); } catch { return null; } }
function getStoredReceipt(pollId) { return localStorage.getItem(receiptKey(pollId)) || ""; }
async function loadBlindCrypto() {
  blindRsaModulePromise ||= import("./vendor/blindrsa-browser.js");
  return blindRsaModulePromise;
}
async function getPublicSecurityKeys() {
  if (!state.securityKeys) state.securityKeys = await callSecureFunction("getVotingSecurityKeys");
  return state.securityKeys;
}
async function getOrIssueBlindCredential(poll) {
  if (state.isDemo) return null;
  if (!state.user || !(state.user.emailVerified || state.user.phoneNumber)) throw new Error("Sign in with a verified email or phone number before requesting an eligibility check.");
  const cached = getStoredCredential(poll.id);
  const { RSABSSA } = await loadBlindCrypto();
  const suite = RSABSSA.SHA384.PSS.Randomized();
  const keys = await getPublicSecurityKeys();
  const publicKey = await crypto.subtle.importKey("jwk", keys.blindPublicJwk, { name: "RSA-PSS", hash: "SHA-384" }, true, ["verify"]);
  if (cached?.serial && cached?.signature) {
    const prepared = suite.prepare(new TextEncoder().encode(`CivicSecure ballot credential v1|${poll.id}|${cached.serial}`));
    if (await suite.verify(publicKey, bytesFromBase64Url(cached.signature), prepared)) return cached;
  }
  const pendingKey = `${credentialKey(poll.id)}:pending`;
  let pending;
  try { pending = deserializeCrypto(localStorage.getItem(pendingKey) || "null"); } catch { pending = null; }
  let preparedMsg, blindedMsg, inv;
  if (pending?.serial && pending?.preparedMsg && pending?.blindedMsg && pending.inv !== undefined) {
    ({ preparedMsg, blindedMsg, inv } = pending);
  } else {
    const serial = secureRandomToken();
    preparedMsg = suite.prepare(new TextEncoder().encode(`CivicSecure ballot credential v1|${poll.id}|${serial}`));
    ({ blindedMsg, inv } = await suite.blind(publicKey, preparedMsg));
    pending = { serial, preparedMsg, blindedMsg, inv };
    localStorage.setItem(pendingKey, serializeCrypto(pending));
  }
  const issued = await callSecureFunction("issueBlindCredential", { pollId: poll.id, blindedMessage: base64UrlFromBytes(blindedMsg) });
  const finalSignature = await suite.finalize(publicKey, preparedMsg, bytesFromBase64Url(issued.blindSignature), inv);
  if (!await suite.verify(publicKey, finalSignature, preparedMsg)) throw new Error("The eligibility credential signature could not be checked.");
  const credential = { serial: pending.serial, signature: base64UrlFromBytes(finalSignature) };
  localStorage.setItem(credentialKey(poll.id), JSON.stringify(credential));
  localStorage.removeItem(pendingKey);
  return credential;
}
function downloadJson(filename, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function createBallotKeyPair() {
  const pair = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
  return { publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey), privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}
async function publishPoll(event) {
  event.preventDefault();
  try {
    if (!state.isDemo && !state.firebase?.secureFunctionsEnabled) throw new Error("Firebase Spark supports sign-in here, but online poll publishing needs Cloud Functions on Blaze. Sign out and choose Explore in demo mode to create a working local poll.");
    const payload = createPollPayload();
    const newPoll = {
      title: payload.title, question: payload.question, description: payload.description,
      startsAt: state.isDemo ? payload.startsAtDate.getTime() : state.firebase.firestoreSdk.Timestamp.fromDate(payload.startsAtDate),
      endsAt: state.isDemo ? payload.endsAtDate.getTime() : state.firebase.firestoreSdk.Timestamp.fromDate(payload.endsAtDate),
      options: payload.options, optionIds: payload.options.map(option => option.id), tallies: payload.tallies, published: true, ownerUid: state.user.uid,
    };
    if (state.isDemo) {
      const polls = localPolls();
      newPoll.id = newId();
      newPoll.createdAt = Date.now();
      newPoll.updatedAt = Date.now();
      polls.unshift(newPoll);
      saveLocalPolls(polls);
      state.polls = polls;
    } else {
      const keyPair = await createBallotKeyPair();
      const created = await callSecureFunction("createElection", {
        poll: {
          title: payload.title, question: payload.question, description: payload.description,
          startsAt: payload.startsAtDate.getTime(), endsAt: payload.endsAtDate.getTime(), options: payload.options, ballotPublicKey: keyPair.publicJwk,
        },
        eligibleVoters: payload.eligibleVoters,
      });
      newPoll.id = created.pollId;
      newPoll.ballotPublicKey = keyPair.publicJwk;
      newPoll.securityProtocol = "blindrsa-merkle-v1";
      newPoll.eligibleCount = created.eligibleCount;
      newPoll.startsAt = payload.startsAtDate.getTime();
      newPoll.endsAt = payload.endsAtDate.getTime();
      newPoll.createdAt = Date.now();
      newPoll.updatedAt = Date.now();
      downloadJson(`CivicSecure-${created.pollId}-TRUSTEE-PRIVATE-KEY.json`, { protocol: "RSA-OAEP-SHA256", pollId: created.pollId, privateJwk: keyPair.privateJwk, publicJwk: keyPair.publicJwk });
      newPoll.tallies = Object.fromEntries(payload.options.map(option => [option.id, 0]));
      state.polls.unshift(newPoll);
      state.selectedPollId = created.pollId;
    }
    state.selectedPollId = newPoll.id;
    state.selectedOptionId = null;
    state.draftCandidates = [];
    if (state.isDemo) renderDashboard();
    openScreen("poll");
    showToast(state.isDemo ? "Demo poll published in this browser." : "Poll published. Save the downloaded trustee key somewhere offline and secure.");
  } catch (error) {
    showToast(error.message || "Could not publish the poll.");
  }
}

function clonePoll() {
  const poll = getPoll(state.selectedPollId);
  if (!poll) return;
  state.draftCandidates = (poll.options || []).map(option => ({ ...option, id: newId() }));
  $("#poll-title-input").value = `${poll.title || "Community poll"} — copy`;
  $("#poll-question-input").value = poll.question || "";
  $("#poll-description-input").value = poll.description || "";
  const startsAt = new Date(Date.now() + 5 * 60 * 1000);
  $("#poll-start-input").value = localDateTimeValue(startsAt);
  $("#poll-end-input").value = localDateTimeValue(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
  openScreen("builder");
  showToast("Poll copied. Make changes, then publish it as a new poll.");
}
async function copyPollLink() {
  const poll = getPoll(state.selectedPollId);
  if (!poll) return;
  if (state.isDemo) { showToast("Demo polls only live in this browser. Connect Firebase to share a poll online."); return; }
  const link = new URL(window.location.href);
  link.hash = "";
  link.searchParams.set("poll", poll.id);
  try {
    await navigator.clipboard.writeText(link.toString());
    showToast("Poll link copied. People will sign in before they vote.");
  } catch {
    window.prompt("Copy this poll link to share it:", link.toString());
  }
}

async function renderPoll() {
  const poll = getPoll(state.selectedPollId);
  if (!poll) return;
  const status = pollStatus(poll);
  const pendingKey = credentialKey(poll.id) + ":submission";
  let pendingSubmission = null;
  try {
    const pending = JSON.parse(localStorage.getItem(pendingKey) || "null");
    pendingSubmission = pending;
    if (!state.selectedOptionId && pending?.choiceId && poll.options?.some(option => option.id === pending.choiceId)) state.selectedOptionId = pending.choiceId;
    if (pending?.receipt && !getStoredReceipt(poll.id)) state.receiptCode = pending.receipt;
  } catch { /* Ignore an incomplete local retry record. */ }
  if (pendingSubmission?.receipt && !status.open) state.votedPollIds.add(poll.id);
  $("#poll-heading").textContent = poll.title || "Community poll";
  $("#poll-description").textContent = poll.description || "Review the question and promises before you choose.";
  $("#poll-question").textContent = poll.question || "Choose one option.";
  $("#poll-dates").textContent = `${status.label} · Opens ${formatDate(poll.startsAt, true)} · Closes ${formatDate(poll.endsAt, true)}`;
  $("#poll-status-eyebrow").textContent = status.open ? "OPEN FOR VOTING" : status.label.toUpperCase();
  let hasVoted = state.votedPollIds.has(poll.id);
  if (!state.isDemo && state.firebase && state.user) {
    const savedReceipt = getStoredReceipt(poll.id);
    if (savedReceipt) { hasVoted = true; state.receiptCode = savedReceipt; state.votedPollIds.add(poll.id); }
  } else if (state.isDemo) {
    const vote = localVotes()[localVoteKey(poll.id)];
    hasVoted = Boolean(vote);
    if (hasVoted) {
      state.votedPollIds.add(poll.id);
      state.receiptCode = vote.receiptCode || state.receiptCode;
    } else if (!state.votedPollIds.has(poll.id)) state.receiptCode = "";
  }
  if (state.selectedPollId !== poll.id || $("#screen-poll").hidden) return;
  const needsPhoneOtp = !state.isDemo && !(state.user?.emailVerified || state.user?.phoneNumber);
  const secureBackendMissing = !state.isDemo && (!state.firebase?.secureFunctionsEnabled || !state.firebase?.appCheckReady || poll.securityProtocol !== "blindrsa-merkle-v1");
  const pollSteps = $$("#screen-poll .vote-stepper span");
  if (pollSteps.length === 3) {
    pollSteps[0].className = needsPhoneOtp ? "step-current" : "step-complete";
    pollSteps[0].innerHTML = needsPhoneOtp ? "<i>1</i> Verify identity" : state.isDemo ? "<i>✓</i> Demo mode" : "<i>✓</i> Identity verified";
    pollSteps[1].className = hasVoted ? "step-complete" : needsPhoneOtp || !status.open ? "step-next" : "step-current";
    pollSteps[1].innerHTML = hasVoted ? "<i>✓</i> Vote recorded" : "<i>2</i> Cast your vote";
    pollSteps[2].className = hasVoted ? "step-complete" : "step-next";
  }
  const cards = (poll.options || []).map(option => {
    const image = safePhoto(option.photo);
    const photo = image ? `<img class="public-photo" src="${escapeAttr(image)}" alt="Photo of ${escapeAttr(option.name)}" />` : `<span class="public-avatar" aria-hidden="true">${escapeHtml(initials(option.name))}</span>`;
    const promise = option.promise || "No promise added.";
    return `<article class="public-candidate ${state.selectedOptionId === option.id ? "selected" : ""}" data-choice-card="${escapeAttr(option.id)}" tabindex="${status.open && !hasVoted && !needsPhoneOtp && !secureBackendMissing ? "0" : "-1"}" role="${status.open && !hasVoted && !needsPhoneOtp && !secureBackendMissing ? "radio" : "article"}" aria-checked="${state.selectedOptionId === option.id}"><span class="candidate-choice" aria-hidden="true">✓</span><div class="public-candidate-top">${photo}<div><h3>${escapeHtml(option.name)}</h3><span class="candidate-tagline">${escapeHtml(option.tagline || "Community candidate")}</span></div></div>${option.bio ? `<p class="candidate-bio">${escapeHtml(option.bio)}</p>` : ""}<div class="promise-box"><span>THEIR PROMISE</span><p>${escapeHtml(promise)}</p></div></article>`;
  }).join("");
  $("#public-candidate-grid").innerHTML = cards || `<div class="empty-state">This poll has no choices yet.</div>`;
  $("#cast-vote").disabled = !status.open || hasVoted || needsPhoneOtp || secureBackendMissing || !state.selectedOptionId;
  $("#cast-vote").innerHTML = hasVoted ? "Vote recorded ✓" : status.open ? "Continue to review <span>→</span>" : `${status.label}`;
  $("#vote-selection-copy").textContent = hasVoted ? "Your encrypted ballot is recorded for this poll." : needsPhoneOtp ? "Sign in with a verified email or phone number first." : secureBackendMissing ? "Private ballot setup is incomplete for this poll." : state.selectedOptionId ? `You selected ${(poll.options || []).find(option => option.id === state.selectedOptionId)?.name || "a person"}.` : status.open ? "Choose a person to continue." : `Voting is ${status.label.toLowerCase()}.`;
  $("#vote-status-copy").textContent = hasVoted ? "Use your private receipt to check ballot inclusion." : needsPhoneOtp ? "A verified contact is checked against the organizer’s voter list." : secureBackendMissing ? "Online ballots need the secure Firebase backend. This Firebase project is currently on Spark; use demo mode to try the local flow." : status.open ? "Your encrypted ballot is submitted without your account." : `Voting ${status.label.toLowerCase()} · Closes ${formatDate(poll.endsAt, true)}.`;
  $("#switch-to-phone").hidden = true;
  $("#view-vote-confirmation").hidden = !hasVoted || !state.receiptCode;
}

function renderReview() {
  const poll = getPoll(state.selectedPollId);
  const option = poll?.options?.find(item => item.id === state.selectedOptionId);
  if (!poll || !option) { openScreen("poll"); return; }
  $("#review-poll-title").textContent = poll.title || "Community poll";
  $("#review-question").textContent = poll.question || "Review your choice.";
  const photo = safePhoto(option.photo);
  const visual = photo ? `<img src="${escapeAttr(photo)}" alt="Photo of ${escapeAttr(option.name)}" />` : `<span class="public-avatar" aria-hidden="true">${escapeHtml(initials(option.name))}</span>`;
  $("#review-choice").innerHTML = `${visual}<div><span class="eyebrow muted-eyebrow">YOUR SELECTION</span><h3>${escapeHtml(option.name)}</h3><p>${escapeHtml(option.tagline || "Community choice")}</p><div class="promise-box"><span>THEIR PROMISE</span><p>${escapeHtml(option.promise || "No promise added.")}</p></div></div>`;
  $("#review-security-note").textContent = state.isDemo
    ? "Demo votes are saved in this browser and can be changed by clearing local data. This is not a secure online or official ballot."
    : "The organizer’s voter list is checked before issuing a blind credential. Your browser encrypts the choice and submits it without your signed-in account. This community poll is not certified election software.";
  const steps = $$("#screen-review .vote-stepper span");
  if (steps.length === 3) {
    steps[0].innerHTML = state.isDemo ? "<i>✓</i> Demo mode" : "<i>✓</i> Identity verified";
    steps[0].className = "step-complete";
    steps[1].className = "step-complete";
    steps[2].className = "step-current";
  }
}

function renderConfirmation() {
  const poll = getPoll(state.selectedPollId);
  if (!poll || !state.receiptCode) { openScreen("dashboard"); return; }
  $("#confirmation-note").textContent = state.isDemo
    ? `Your demo vote for “${poll.title}” was saved in this browser only. It has no server receipt.`
    : `Your encrypted ballot for “${poll.title}” was received without your voter account.`;
  $("#receipt-code").textContent = state.receiptCode;
  $("#verify-receipt").hidden = state.isDemo;
  $("#receipt-check-status").textContent = state.isDemo ? "Demo receipt: this browser-only reference cannot be checked against an election record." : "Keep this private code. It does not contain your selection.";
}

async function downloadEncryptedBallots() {
  const poll = getPoll(state.resultPollId);
  if (!poll || Date.now() < getMillis(poll.endsAt)) { showToast("Encrypted ballots are available to download after voting closes."); return; }
  try {
    const fs = state.firebase.firestoreSdk;
    const snapshot = await fs.getDocs(fs.collection(state.firebase.db, "polls", poll.id, "ballots"));
    const ballots = snapshot.docs.map(doc => doc.data());
    downloadJson(`CivicSecure-${poll.id}-encrypted-ballots.json`, { pollId: poll.id, options: (poll.options || []).map(option => ({ id: option.id, name: option.name })), ballots, publishedTally: poll.publishedTally ? { totals: poll.finalTotals, ciphertextSetDigest: poll.ciphertextSetDigest } : null });
  } catch (error) { showToast(error.message || "Could not download encrypted ballots."); }
}
async function downloadSignedAuditLog() {
  const poll = getPoll(state.resultPollId);
  if (!poll) return;
  try {
    const fs = state.firebase.firestoreSdk;
    const [snapshot, keys] = await Promise.all([fs.getDocs(fs.collection(state.firebase.db, "polls", poll.id, "auditEvents")), getPublicSecurityKeys()]);
    const events = snapshot.docs.map(doc => doc.data()).sort((a, b) => a.sequence - b.sequence);
    downloadJson(`CivicSecure-${poll.id}-signed-audit-log.json`, { protocol: "civicsecure-merkle-v1", pollId: poll.id, auditPublicKeyPem: keys.auditPublicKeyPem, events });
  } catch (error) { showToast(error.message || "Could not download the election audit log."); }
}
async function publishFinalTally() {
  const poll = getPoll(state.resultPollId);
  if (!poll || Date.now() < getMillis(poll.endsAt)) { showToast("You can publish results after voting closes."); return; }
  let totals;
  try { totals = JSON.parse($("#tally-json").value); } catch { showToast("Paste valid JSON totals, with one whole-number count per choice ID."); return; }
  const button = $("#publish-tally"); button.disabled = true; button.textContent = "Publishing signed totals…";
  try {
    const result = await callSecureFunction("publishElectionResults", { pollId: poll.id, totals });
    const current = getPoll(poll.id);
    current.finalTotals = totals; current.tallies = totals; current.publishedTally = true; current.ballotCount = result.ballotCount; current.ciphertextSetDigest = result.ciphertextSetDigest;
    $("#tally-json").value = ""; renderResults(); showToast("Final totals published with a signed event-log root.");
  } catch (error) { showToast(error.message || "Could not publish final totals."); }
  finally { button.disabled = false; button.textContent = "Publish final totals"; }
}
async function renderSecureResults(poll) {
  $("#results-integrity-status").textContent = poll.publishedTally ? "TALLY PUBLISHED · SIGNED LOG" : "ENCRYPTED BALLOTS · NO TALLY YET";
  $("#results-footnote").textContent = poll.publishedTally ? "Published totals are matched to the ciphertext-set digest. Observers can decrypt the exported ballots offline and compare the tally." : "Individual ballot choices stay encrypted. Candidate totals are withheld until an authorized trustee decrypts and publishes a final tally.";
  const owner = Boolean(state.user?.uid && state.user.uid === poll.ownerUid);
  const closed = Date.now() >= getMillis(poll.endsAt);
  $("#results-audit-panel").hidden = !owner || state.isDemo || !closed;
  $("#publish-tally").hidden = Boolean(poll.publishedTally);
  $("#download-ballots").disabled = !closed;
  $("#results-poll-title").textContent = poll.title || "Poll results";
  const status = pollStatus(poll);
  const total = Number(poll.ballotCount || 0);
  $("#results-overview").innerHTML = `<article><span>ENCRYPTED BALLOTS</span><strong>${poll.publishedTally ? total.toLocaleString() : owner ? "Loading…" : "Withheld"}</strong></article><article><span>POLL STATUS</span><strong>${escapeHtml(status.label)}</strong></article><article><span>ELIGIBLE VOTERS</span><strong>${owner ? Number(poll.eligibleCount || 0).toLocaleString() : "Private"}</strong></article>`;
  if (poll.publishedTally) {
    const totals = poll.finalTotals || poll.tallies || {};
    const sum = Object.values(totals).reduce((value, count) => value + Number(count || 0), 0);
    $("#results-overview").innerHTML = `<article><span>BALLOTS COUNTED</span><strong>${sum.toLocaleString()}</strong></article><article><span>POLL STATUS</span><strong>${escapeHtml(status.label)}</strong></article><article><span>ELIGIBLE VOTERS</span><strong>${owner ? Number(poll.eligibleCount || 0).toLocaleString() : "Private"}</strong></article>`;
    $("#results-rows").innerHTML = (poll.options || []).map(option => {
      const votes = Number(totals[option.id] || 0); const percent = sum ? Math.round(votes / sum * 100) : 0;
      const face = safePhoto(option.photo) ? `<img src="${escapeAttr(option.photo)}" alt="" loading="lazy" />` : `<span class="public-avatar">${escapeHtml(initials(option.name))}</span>`;
      return `<div class="result-row"><div class="result-person">${face}<span><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(option.tagline || "Candidate")}</small></span></div><div class="result-track" role="img" aria-label="${percent} percent"><span style="width:${percent}%"></span></div><div class="result-score"><strong>${percent}%</strong><small>${votes.toLocaleString()} votes</small></div></div>`;
    }).join("");
  } else {
    $("#results-rows").innerHTML = `<div class="encrypted-results-placeholder"><span aria-hidden="true">▣</span><h3>Ballots are encrypted</h3><p>Candidate choices are not readable by the website while voting is open. After closing, a trustee can decrypt and publish a checkable tally.</p></div>`;
    if (owner && !state.isDemo && state.firebase.appCheckReady) {
      try {
        const metrics = await callSecureFunction("getAdminElectionStatus", { pollId: poll.id });
        if (state.resultPollId === poll.id && !poll.publishedTally) {
          const turnout = metrics.eligible ? (metrics.ballotsReceived / metrics.eligible * 100).toFixed(1) : "0.0";
          $("#results-overview").innerHTML = `<article><span>ENCRYPTED BALLOTS</span><strong>${metrics.ballotsReceived.toLocaleString()}</strong></article><article><span>ELIGIBLE VOTERS</span><strong>${metrics.eligible.toLocaleString()}</strong></article><article><span>TURNOUT</span><strong>${turnout}%</strong></article>`;
        }
      } catch (error) { console.warn("Could not load private admin turnout metrics", error); }
    }
  }
  $(".results-poll-button").hidden = false;
  $(".results-poll-button").onclick = () => { state.selectedPollId = poll.id; openScreen("poll"); };
}

async function verifyReceipt() {
  const poll = getPoll(state.selectedPollId);
  const receipt = state.receiptCode || getStoredReceipt(poll?.id || "");
  if (!poll || !receipt) { $("#receipt-check-status").textContent = "No private receipt is saved in this browser."; return; }
  if (state.isDemo) { $("#receipt-check-status").textContent = "Demo receipts are local references and cannot be checked against a server record."; return; }
  $("#verify-receipt").disabled = true;
  $("#receipt-check-status").textContent = "Checking signed inclusion proof…";
  try {
    const result = await callSecureFunction("verifyBallotReceipt", { pollId: poll.id, receipt });
    if (!result.counted) { $("#receipt-check-status").textContent = "No matching ballot is recorded for this receipt. Contact the poll organizer and share only the receipt code if needed."; return; }
    let localProof = false;
    try { localProof = await locallyVerifyReceipt(result, poll.id); } catch (error) { console.info("This browser could not verify the Ed25519 receipt proof locally.", error); }
    $("#receipt-check-status").textContent = localProof ? `Verified here: encrypted ballot included in signed Merkle root ${result.root.slice(0, 18)}… (record ${result.sequence}).` : `The server found the ballot in signed Merkle root ${result.root.slice(0, 18)}… (record ${result.sequence}). Download the audit log to verify independently.`;
  } catch (error) { $("#receipt-check-status").textContent = error.message || "Receipt verification is temporarily unavailable."; }
  finally { $("#verify-receipt").disabled = false; }
}

function reviewVote() {
  const poll = getPoll(state.selectedPollId);
  if (!poll || !state.selectedOptionId) { showToast("Select one choice before continuing."); return; }
  openScreen("review");
}

function selectOption(id) {
  const poll = getPoll(state.selectedPollId);
  if (!poll || !pollStatus(poll).open || state.votedPollIds.has(poll.id)) return;
  if (!state.isDemo && (!state.firebase?.secureFunctionsEnabled || !state.firebase?.appCheckReady || poll.securityProtocol !== "blindrsa-merkle-v1")) { showToast("Online voting is unavailable on this Firebase Spark setup. Try the local demo flow."); return; }
  try {
    const pending = JSON.parse(localStorage.getItem(credentialKey(poll.id) + ":submission") || "null");
    if (pending?.choiceId && pending.choiceId !== id) { showToast("A ballot submission is pending for the selected choice. Retry that ballot or contact the organizer for help."); return; }
  } catch { /* Ignore an incomplete local retry record. */ }
  if (!state.isDemo && !(state.user?.emailVerified || state.user?.phoneNumber)) { showToast("Use a verified email or phone number to continue."); return; }
  state.selectedOptionId = id;
  $$("[data-choice-card]").forEach(card => {
    const selected = card.dataset.choiceCard === id;
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-checked", String(selected));
  });
  const option = poll.options.find(item => item.id === id);
  $("#vote-selection-copy").textContent = `You selected ${option?.name || "this person"}.`;
  $("#cast-vote").disabled = false;
}
async function submitVote() {
  const poll = getPoll(state.selectedPollId);
  if (!poll || !state.selectedOptionId) return;
  if (!pollStatus(poll).open) { showToast("This poll is not open for voting right now."); return; }
  if (!state.isDemo && !(state.user?.emailVerified || state.user?.phoneNumber)) { showToast("A verified email or phone number is required before voting."); return; }
  if (state.votedPollIds.has(poll.id) || getStoredReceipt(poll.id)) { showToast("A ballot has already been recorded for this poll."); return; }
  $("#confirm-vote").disabled = true;
  $("#confirm-vote").textContent = "Recording ballot…";
  try {
    if (state.isDemo) {
      const votes = localVotes();
      const voteKey = localVoteKey(poll.id);
      if (votes[voteKey]) throw new Error("You have already voted in this poll.");
      const polls = localPolls();
      const storedPoll = polls.find(item => item.id === poll.id);
      if (!storedPoll) throw new Error("This local poll could not be found.");
      storedPoll.tallies = storedPoll.tallies || {};
      storedPoll.tallies[state.selectedOptionId] = Number(storedPoll.tallies[state.selectedOptionId] || 0) + 1;
      storedPoll.updatedAt = Date.now();
      state.receiptCode = makeReceiptCode();
      votes[voteKey] = { choiceId: state.selectedOptionId, createdAt: Date.now(), receiptCode: state.receiptCode };
      saveLocalPolls(polls); saveLocalVotes(votes); state.polls = polls;
    } else {
      if (!poll.ballotPublicKey || poll.securityProtocol !== "blindrsa-merkle-v1") throw new Error("This poll has no configured private-ballot backend. Ask its organizer to create a new secure poll.");
      const pendingKey = credentialKey(poll.id) + ":submission";
      let submission = null;
      try { submission = JSON.parse(localStorage.getItem(pendingKey) || "null"); } catch { submission = null; }
      if (!submission) {
        const credential = await getOrIssueBlindCredential(poll);
        const publicKey = await crypto.subtle.importKey("jwk", poll.ballotPublicKey, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
        const ballot = JSON.stringify({ pollId: poll.id, choiceId: state.selectedOptionId });
        const ciphertext = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, publicKey, new TextEncoder().encode(ballot));
        submission = { serial: credential.serial, signature: credential.signature, ciphertext: base64UrlFromBytes(ciphertext), receipt: secureRandomToken(), choiceId: state.selectedOptionId };
        localStorage.setItem(pendingKey, JSON.stringify(submission));
      }
      state.anonymousBallotInProgress = true;
      await state.firebase.authSdk.signOut(state.firebase.auth);
      state.user = null;
      const result = await callSecureFunction("submitEncryptedBallot", { pollId: poll.id, serial: submission.serial, signature: submission.signature, ciphertext: submission.ciphertext, receipt: submission.receipt });
      state.receiptCode = result.receipt;
      localStorage.setItem(receiptKey(poll.id), result.receipt);
      localStorage.removeItem(pendingKey);
      localStorage.removeItem(credentialKey(poll.id));
      state.user = null;
      state.anonymousBallotInProgress = false;
    }
    state.votedPollIds.add(poll.id);
    state.selectedOptionId = null;
    renderDashboard();
    openScreen("confirmation");
    showToast(state.isDemo ? "Demo vote saved in this browser." : "Encrypted ballot received. Save your private receipt.");
  } catch (error) {
    console.error("Ballot submission could not be completed", error);
    showToast(error.message || "Your ballot could not be recorded. Sign in again to retry safely.");
    if (!state.isDemo && !state.user) {
      state.anonymousBallotInProgress = false;
      const url = new URL(window.location.href); url.searchParams.set("poll", poll.id); history.replaceState(null, "", url);
      showAuth();
    }
    $("#confirm-vote").disabled = false;
    $("#confirm-vote").innerHTML = "Confirm my vote <span>✓</span>";
  }
}

function renderResults() {
  const select = $("#results-poll-select");
  if (!state.polls.length) {
    select.innerHTML = "<option value=''>No polls yet</option>";
    $("#results-overview").innerHTML = "";
    $("#results-poll-title").textContent = "No polls yet";
    $("#results-rows").innerHTML = `<div class="empty-state"><h3>No results to show</h3><p>Create a poll, then votes will appear here.</p><button class="button button-primary" data-screen="builder">Create a poll <span>→</span></button></div>`;
    $(".results-poll-button").hidden = true;
    return;
  }
  const selected = getPoll(state.resultPollId) || state.polls[0];
  state.resultPollId = selected.id;
  select.innerHTML = state.polls.map(poll => `<option value="${escapeAttr(poll.id)}" ${poll.id === selected.id ? "selected" : ""}>${escapeHtml(poll.title)}</option>`).join("");
  if (!state.isDemo && selected.securityProtocol === "blindrsa-merkle-v1") { renderSecureResults(selected); return; }
  $("#results-audit-panel").hidden = true;
  $("#results-integrity-status").textContent = state.isDemo ? "LOCAL DEMO TOTALS" : "COMMUNITY TOTALS";
  $("#results-footnote").textContent = "These are informal community-poll totals, not an independently verified or official election result.";
  const tallies = selected.tallies || {};
  const total = Object.values(tallies).reduce((sum, count) => sum + Number(count || 0), 0);
  const status = pollStatus(selected);
  $("#results-overview").innerHTML = `<article><span>TOTAL VOTES</span><strong>${total.toLocaleString()}</strong></article><article><span>POLL STATUS</span><strong>${escapeHtml(status.label)}</strong></article><article><span>CHOICES</span><strong>${selected.options?.length || 0}</strong></article>`;
  $("#results-poll-title").textContent = selected.title || "Poll results";
  $("#results-rows").innerHTML = (selected.options || []).map(option => {
    const votes = Number(tallies[option.id] || 0);
    const percent = total ? Math.round(votes / total * 100) : 0;
    const photo = safePhoto(option.photo);
    const face = photo ? `<img src="${escapeAttr(photo)}" alt="" />` : `<span class="public-avatar">${escapeHtml(initials(option.name))}</span>`;
    return `<div class="result-row"><div class="result-person">${face}<span><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(option.tagline || "Candidate")}</small></span></div><div class="result-track" role="img" aria-label="${percent} percent"><span style="width:${percent}%"></span></div><div class="result-score"><strong>${percent}%</strong><small>${votes.toLocaleString()} ${votes === 1 ? "vote" : "votes"}</small></div></div>`;
  }).join("") || "<p>No choices added to this poll.</p>";
  $(".results-poll-button").hidden = false;
  $(".results-poll-button").onclick = () => { state.selectedPollId = selected.id; openScreen("poll"); };
}

function wireEvents() {
  $("#auth-form").addEventListener("submit", submitAuth);
  $("#toggle-auth-mode").addEventListener("click", () => setAuthMode(state.authMode === "signin" ? "signup" : "signin"));
  $("#toggle-phone-mode").addEventListener("click", togglePhoneMode);
  $("#send-phone-code").addEventListener("click", sendPhoneCode);
  $("#verify-phone-code").addEventListener("click", verifyPhoneCode);
  $("#resend-phone-code").addEventListener("click", sendPhoneCode);
  $("#demo-login").addEventListener("click", enterDemo);
  $("#forgot-password").addEventListener("click", resetPassword);
  $("#toggle-password").addEventListener("click", () => {
    const input = $("#auth-password");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("#toggle-password").textContent = show ? "Hide" : "Show";
    $("#toggle-password").setAttribute("aria-label", show ? "Hide password" : "Show password");
  });
  $("#sign-out").addEventListener("click", signOut);
  $("#switch-to-phone").addEventListener("click", async () => { await signOut(); togglePhoneMode(); });
  $("#poll-form").addEventListener("submit", publishPoll);
  $("#poll-form").addEventListener("input", renderPreview);
  $("#eligible-voters-file").addEventListener("change", handleRosterFile);
  $("#candidate-editor-list").addEventListener("input", updateDraftField);
  $("#candidate-editor-list").addEventListener("change", handlePhotoChange);
  $("#candidate-editor-list").addEventListener("click", event => {
    const button = event.target.closest("[data-remove-candidate]");
    if (!button) return;
    state.draftCandidates.splice(Number(button.dataset.removeCandidate), 1);
    renderCandidateEditors();
    renderPreview();
  });
  $("#add-candidate").addEventListener("click", addCandidate);
  $("#clear-builder").addEventListener("click", () => { resetBuilder(); showToast("The poll form is ready for a fresh poll."); });
  $("#clone-poll").addEventListener("click", clonePoll);
  $("#share-poll").addEventListener("click", copyPollLink);
  $("#cast-vote").addEventListener("click", reviewVote);
  $("#confirm-vote").addEventListener("click", submitVote);
  $("#change-vote").addEventListener("click", () => openScreen("poll"));
  $("#view-vote-confirmation").addEventListener("click", () => openScreen("confirmation"));
  $("#results-poll-select").addEventListener("change", event => { state.resultPollId = event.target.value; renderResults(); });
  $("#account-security").addEventListener("click", startAuthenticatorSetup);
  $("#resend-verification").addEventListener("click", async () => {
    if (!state.user?.email) return;
    try { await state.firebase.authSdk.sendEmailVerification(state.user); showToast("Verification email sent. Check your inbox."); }
    catch (error) { showToast(authMessage(error)); }
  });
  $("#authenticator-action").addEventListener("click", completeAuthenticatorAction);
  $("#authenticator-dialog").addEventListener("close", () => { $("#authenticator-code").value = ""; $("#authenticator-verify-code").value = ""; });
  $("#verify-receipt").addEventListener("click", verifyReceipt);
  $("#copy-receipt").addEventListener("click", async () => {
    if (!state.receiptCode) return;
    try { await navigator.clipboard.writeText(state.receiptCode); showToast("Private receipt copied."); }
    catch { window.prompt("Copy your private receipt code:", state.receiptCode); }
  });
  $("#download-ballots").addEventListener("click", downloadEncryptedBallots);
  $("#download-audit-log").addEventListener("click", downloadSignedAuditLog);
  $("#publish-tally").addEventListener("click", publishFinalTally);
  $("#language-select").addEventListener("change", event => applyLanguage(event.target.value));
  document.body.addEventListener("click", event => {
    const screenControl = event.target.closest("[data-screen]");
    if (screenControl) { event.preventDefault(); openScreen(screenControl.dataset.screen); return; }
    const pollControl = event.target.closest("[data-open-poll]");
    if (pollControl) { state.selectedPollId = pollControl.dataset.openPoll; openScreen("poll"); }
  });
  $("#public-candidate-grid").addEventListener("click", event => {
    const card = event.target.closest("[data-choice-card]");
    if (card) selectOption(card.dataset.choiceCard);
  });
  $("#public-candidate-grid").addEventListener("keydown", event => {
    const card = event.target.closest("[data-choice-card]");
    if (card && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); selectOption(card.dataset.choiceCard); }
    if (card && ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
      const cards = $$("[data-choice-card][tabindex='0']", $("#public-candidate-grid"));
      const index = cards.indexOf(card);
      const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      const next = cards[(index + direction + cards.length) % cards.length];
      if (next) { event.preventDefault(); next.focus(); selectOption(next.dataset.choiceCard); }
    }
  });
}

wireEvents();
applyLanguage();
resetBuilder();
initializeFirebase();
