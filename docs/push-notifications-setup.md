# Push notifications setup

Smart Farm uses Expo Push Service for Android and iOS. The database creates one push-delivery queue row per inbox notification and the scheduled worker sends opted-in notifications to registered devices.

## App dependency and native build

From the app directory:

```powershell
npx expo install expo-notifications
npx expo-doctor
```

Commit the updated `app/package-lock.json`. Remote push notifications require a development/production build; they do not work in Expo Go on Android.

After the native dependency is installed, rebuild the development client:

```powershell
eas build --profile development --platform android
```

## Android credentials

The Android app id is `com.smartfarm.app`. Create or select a Firebase project, register this Android app id, create a Firebase Cloud Messaging v1 service-account key, then upload it through:

```powershell
eas credentials --platform android
```

Keep the service-account JSON private. Do not commit it to Git.

## iOS credentials

For iOS, configure an APNs authentication key through:

```powershell
eas credentials --platform ios
```

This requires an Apple Developer Program account. The same Expo token registration code is used on both platforms.

## Supabase dispatch secret

The `push-dispatch` Edge Function checks a shared secret. Generate a 32-byte random value in PowerShell:

```powershell
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$secret = -join ($bytes | ForEach-Object { $_.ToString("x2") })
npx supabase secrets set "PUSH_WORKER_SECRET=$secret" --project-ref czrzabklbaqtivgjkyno
```

Then, in the development project's SQL Editor, store the same value in Vault:

```sql
select vault.create_secret(
  'https://czrzabklbaqtivgjkyno.supabase.co',
  'project_url'
);

select vault.create_secret(
  '<paste the same 64-character value generated above>',
  'push_worker_secret'
);
```

Do not put the generated secret in Git or share it in chat. The existing cron job invokes the worker every minute. If the Vault entries already exist, update them rather than creating duplicate names.

## Verification

1. Install the rebuilt development app on a physical Android device.
2. Open **Ειδοποιήσεις** and choose **Ενεργοποίηση push στο κινητό**.
3. Allow the operating-system permission.
4. Choose **Αποστολή δοκιμαστικής ειδοποίησης**. The app reports whether Expo accepted the request; check the phone itself to confirm display.
5. Trigger a normal DEMO weather alert and verify it appears both in the in-app inbox and as a push notification.

Expo acceptance is not a guarantee of device delivery. The worker stores provider acceptance/failure and disables tokens that Expo reports as unregistered. Push delivery never starts, pauses, or stops irrigation.
