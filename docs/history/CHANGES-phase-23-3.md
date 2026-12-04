# Phase 23-3: notifications outside the app

Written without a runner or CI. Nothing was built or run. Nothing was sent to a real address or phone.

New: a stored customer message now also sends an email (SendGrid) and a phone push (Expo) to each member who may read conversations and has not switched the channel off. One email per 15 minutes and one push per minute per person at most. The text names no customer. Email and push stay OFF until the worker has SENDGRID_API_KEY and EMAIL_FROM (push needs no key).

Not here: the phone app saving its push token (needs the package expo-notifications and a device build), other notification kinds, a purge of old rows.

See PROJECT-BRIEF.md items 248 to 252.
