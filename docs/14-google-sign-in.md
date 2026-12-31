# Google sign-in (phase 273): what the owner must set up

Status: code written. NOT typechecked, NOT run, NOT tried with Google. No new env variable and no migration.
This is ACCOUNT sign-in. The Google Sheets connection (its own client, scopes, callback, GOOGLE_* backend settings) is untouched and separate.

## Google Cloud
1. A project, then "Google Auth Platform": app name, support email, audience External. Only the basic scopes (openid, email, profile). Publish the app (in Testing only listed test users can sign in).
2. Create an OAuth client of type **Web application** (a new one, not the Sheets client). One client serves web and phone, because both go through Supabase.
3. Authorized redirect URI: `https://lotmzthlheoheabrqxrz.supabase.co/auth/v1/callback`
4. Keep the Client ID and Client Secret. The secret goes ONLY into the Supabase dashboard.

## Supabase
1. Authentication > Sign In / Providers > Google: enable, paste Client ID and Secret.
2. Keep **Confirm email** ON for the Email provider (see account linking).
3. Authentication > URL Configuration: Site URL = the web address. Redirect URLs:
   - `https://<your web address>/auth/callback` (keep the existing `/auth/reset` entry)
   - `http://localhost:3000/auth/callback` (only for local work)
   - `chatdukan://auth/callback`
   - for Expo Go only: the `exp://.../--/auth/callback` address the phone prints

## Phone app
Scheme `chatdukan` is already in `mobile/app.json`. New packages: `expo-web-browser`, `expo-crypto` (run `npx expo install --fix` once; a new development build is needed). If CI stops on a frozen lockfile, run the "Lockfile" workflow.

## Flows
- Web: button on the home page > Google > `/auth/callback?code=` > PKCE exchange > the main client stores the session > `/`.
- Phone: system browser > `chatdukan://auth/callback?code=` > exchange > session in SecureStore.
- Both use a second Supabase client only for the exchange, so password reset and confirmation links work as before.
- The button is not shown in the embedded Shopify screen or on the Sheets callback page.

## Account linking and security
- Supabase links Google to an existing account with the same email automatically, and removes unconfirmed identities when it does (protection against a pre-made account). This relies on **Confirm email** being ON. No linking code of our own.
- A person with two-step verification is still asked for it (the backend rule is unchanged).
- A first-time Google user gets a `profiles` row on the first API call (existing `ensureProfile`).
