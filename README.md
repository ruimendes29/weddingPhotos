# PhotoSwipe — Wedding Photo Sharing SaaS

A private photo-sharing web app built with **Angular 21** + **Firebase** (free plan).  
Upload your photos, swipe right (public) or left (private) to choose what guests see, then share a link.

---

## Tech Stack

| Layer | Technology | Free tier |
|---|---|---|
| Frontend | Angular 21 (standalone) | — |
| Auth | Firebase Authentication | 10k MAU free |
| Database | Firestore | 1 GB storage, 50k reads/day |
| File Storage | Firebase Storage | 5 GB, 1 GB/day download |
| Hosting | Firebase Hosting | 10 GB / month |

---

## 1 — Firebase Setup (one-time, ~5 min)

### 1.1 Create a Firebase project

1. Go to <https://console.firebase.google.com> and click **Add project**.
2. Give it a name (e.g. `my-wedding-photos`).
3. Disable Google Analytics if you don't need it → **Create project**.

### 1.2 Enable Authentication

1. In the left sidebar: **Build → Authentication → Get started**.
2. Under **Sign-in method**, enable **Email/Password**.

### 1.3 Enable Firestore

1. **Build → Firestore Database → Create database**.
2. Choose **Start in production mode** (the `firestore.rules` file in this repo covers security).
3. Pick any region close to you.

### 1.4 Enable Storage

1. **Build → Storage → Get started**.
2. Accept the default rules (they will be overwritten by `storage.rules`).

### 1.5 Register a Web app & copy config

1. **Project Overview → Add app → Web** (`</>`).
2. Give it a nickname and click **Register app**.
3. Copy the `firebaseConfig` object shown on screen.
4. Open `src/environments/environment.ts` and paste the values:

```ts
export const environment = {
  production: false,
  firebase: {
    apiKey: 'AIza...',
    authDomain: 'my-project.firebaseapp.com',
    projectId: 'my-project',
    storageBucket: 'my-project.appspot.com',
    messagingSenderId: '123456789',
    appId: '1:123456789:web:abc123',
  },
};
```

Do the same for `src/environments/environment.prod.ts`.

---

## 2 — Local Development

```bash
npm install
ng serve
# Open http://localhost:4200
```

---

## 3 — Deploy Rules + Hosting

```bash
# Install Firebase CLI once
npm install -g firebase-tools

# Login
firebase login

# Initialize (select your project)
firebase use --add

# Deploy rules and the built app
npm run build
firebase deploy
```

After deploy, Firebase will print your public URL (e.g. `https://my-project.web.app`).

---

## 4 — How It Works

```
Owner logs in → Creates album → Uploads photos
             → Swipe screen: swipe RIGHT = public, LEFT = private
             → Copies share link → Sends to guests

Guests open link → Gallery shows only public photos + lightbox viewer
```

### Routes

| URL | Description |
|---|---|
| `/login` | Owner sign in / register |
| `/dashboard` | Manage albums, copy share links |
| `/upload/:albumId` | Drag-and-drop photo upload |
| `/swipe/:albumId` | Tinder-style swipe to set visibility |
| `/gallery/:token` | Public guest gallery (no login needed) |

---

## 5 — Firestore Indexes

The app uses compound queries. Run the app once and Firestore will show index-creation links in the browser console. Click each link to auto-create the required indexes:

- `photos` collection: `albumId ASC, isPublic ASC, uploadedAt ASC`
- `photos` collection: `albumId ASC, uploadedAt ASC`
- `albums` collection: `ownerId ASC, createdAt DESC`

---

## 6 — Project Structure

```
src/
├── app/
│   ├── core/
│   │   ├── services/
│   │   │   ├── auth.service.ts      # Firebase Auth wrapper
│   │   │   └── photo.service.ts     # Firestore + Storage CRUD
│   │   └── guards/
│   │       └── auth.guard.ts        # Redirects unauthenticated users
│   ├── features/
│   │   ├── login/                   # Sign in / register page
│   │   ├── dashboard/               # Album list, create, share link
│   │   ├── upload/                  # Drag-drop upload with progress
│   │   ├── swipe/                   # Tinder-style swipe UI
│   │   └── gallery/                 # Public guest photo grid + lightbox
│   ├── app.config.ts                # Firebase providers wired here
│   └── app.routes.ts                # Lazy-loaded routes
├── environments/
│   ├── environment.ts               # ← PASTE YOUR FIREBASE CONFIG HERE
│   └── environment.prod.ts
firestore.rules                      # Firestore security rules
storage.rules                        # Storage security rules
firebase.json                        # Firebase hosting + rules config
```


To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
