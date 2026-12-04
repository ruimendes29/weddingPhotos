// ─────────────────────────────────────────────────────────────────────────────
// Firebase (Auth + Firestore only — Storage is replaced by Cloudinary)
// ─────────────────────────────────────────────────────────────────────────────
// Cloudinary — free image storage, no credit card required:
// 1. Sign up at https://cloudinary.com (free plan)
// 2. Dashboard shows your Cloud Name
// 3. Settings → Upload → Add upload preset → Mode: Unsigned → Save → copy name
// ─────────────────────────────────────────────────────────────────────────────
export const environment = {
  production: false,
  firebase: {
    apiKey: "AIzaSyA9N7J2-ZIy12JBvAB-4_zzt4MCo_1KV_s",
    authDomain: "weddingphotos-25e52.firebaseapp.com",
    projectId: "weddingphotos-25e52",
    messagingSenderId: "12367956477",
    appId: "1:12367956477:web:b7758b555193d787247194",
    measurementId: "G-HHBF1KBB2W"
  },
  cloudinary: {
    cloudName: 'drgp9gaka',       // e.g. 'dxyz123abc'
    uploadPreset: 'mzwjojyr', // e.g. 'wedding_unsigned'
  },
};
