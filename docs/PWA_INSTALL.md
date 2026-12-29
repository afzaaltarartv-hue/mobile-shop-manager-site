# Installing the PWA

The app is a Progressive Web App. It runs in any modern browser and can be installed with an app icon on Android and iPhone.

## Android (Chrome / Edge)

1. Open the deployed HTTPS link in Chrome.
2. If the app is not connected yet, enter the Supabase URL and anon/publishable key, or use the owner setup screen.
3. Tap the browser menu (⋮) → **Install app** / **Add to Home screen**.
4. Confirm. The Shop Manager icon appears with other apps. Open it from the home screen.
5. For cashier use: tap **Continue as Cashier**, then ask the owner to approve the device under **Employees & Devices**.

## iPhone / iPad (Safari)

1. Open the deployed HTTPS link in Safari (not an in-app browser such as Facebook or WhatsApp).
2. Tap the **Share** button → **Add to Home Screen** → **Add**.
3. Open the new home-screen icon and connect/unlock the shop as usual.
4. For cashier use: tap **Continue as Cashier**, then let the owner approve the device.

iOS may use a generated screenshot-style icon for the shortcut because Safari's home-screen icon handling is stricter than Android's. The app itself is fully functional.

## What works offline

- The app shell, manifest and logo are cached by the service worker, so the installed app can open offline and show the connection state.
- **Business data is not stored in the browser as a primary database.** Product stock, sales, khata balances and reports always come from Supabase.
- If the internet is unavailable, a clear offline banner appears and **sales/payments cannot be finalized**. This is deliberate: the app does not queue offline sales, so it cannot double-sell or silently lose a bill.
- Supabase responses are never cached by the service worker. When the connection returns, pages refresh on focus and via Supabase Realtime subscriptions.

## Device approval and reinstall rules

Cashier access is tied to an approved device session:

- Owner approval is required once per browser/app installation.
- The approval survives refreshes and normal app restarts.
- Clearing browser site data, using private/incognito mode, or reinstalling the app creates a new device identity. It will appear as a pending device and must be approved again.
- A lost or replaced phone can be revoked immediately from the owner's **Employees & Devices** screen.

## Updates

When a new version is deployed, reopening the installed app loads the new app shell. If the old shell is still shown, close and reopen the PWA once or clear the cached site data from the browser settings (doing so requires re-approval for cashier mode).
