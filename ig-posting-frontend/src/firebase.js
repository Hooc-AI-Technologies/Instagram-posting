const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyASp19ZP2VITvkdTix189zJ48f7xzXltVI",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "instagram-posting-194c8.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "instagram-posting-194c8",
};

export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey);

function getAuthInstance() {
  const fb = window.firebase;
  if (!fb) {
    throw new Error("Firebase SDK failed to load. Check internet connection.");
  }
  if (!fb.apps.length) {
    fb.initializeApp(firebaseConfig);
  }
  return fb.auth();
}

export async function signInWithGooglePopup() {
  const auth = getAuthInstance();
  const provider = new window.firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await auth.signInWithPopup(provider);
  return result.user.getIdToken();
}

export async function signOutFirebase() {
  try {
    const auth = getAuthInstance();
    await auth.signOut();
  } catch {
    // ignore
  }
}
